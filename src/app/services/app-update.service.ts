import { Injectable, NgZone } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ModalController } from '@ionic/angular';
import { App } from '@capacitor/app';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { ToastService } from './toast.service';
import { AppUpdate, updatesSupported } from './app-update.plugin';
import {
  AppRelease, CHECK_EVERY_MS, IDLE_UPDATE, UpdateSnooze, UpdateState, errorCode, isNewer, isRequired,
  nextRate, readRelease, shouldOffer, snoozeFor,
} from '../models/app-update';
import type { AppUpdatePageComponent } from '../components/app-update/app-update-page.component';

const SNOOZE_KEY = 'mt_update_snooze';
const VERSION_KEY = 'mt_app_version';

export type UpdatePageMode = 'update' | 'whatsnew';
export type CheckResult = 'available' | 'latest' | 'offline';

/**
 * Keeps the Android app on the newest version, all inside the app (design U2, the
 * full-screen What's new page):
 *  - at start and on resume (at most every 6 h) it asks GET /api/app/latest, which reads
 *    the latest published GitHub release
 *  - a newer version opens the page on its own, unless "Not now" was tapped in the last
 *    3 days for that version; a required one (minVersionCode) opens a page that can't be closed
 *  - Update downloads the APK in the app with a progress bar (it may go on in the
 *    background), the plugin checks it, Install hands it to Android's installer
 *  - the first update asks once for Android's "Install unknown apps" switch
 *  - after an update: "You're on 1.5", with What's new
 * The web app is always the latest, so all of this is Android only.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  readonly supported = updatesSupported();
  private readonly state = new BehaviorSubject<UpdateState>(IDLE_UPDATE);
  readonly state$ = this.state.asObservable();

  installedCode = 0;
  installedName = '';
  /** What's new for the version that's installed (when the server still has it). */
  private currentNotes: AppRelease | null = null;
  private lastCheck = 0;
  private checking: Promise<CheckResult> | null = null;
  private started = false;
  private page: HTMLIonModalElement | null = null;
  private offeredThisRun = 0;
  private sample = { at: 0, bytes: 0 };
  private updatedFrom = 0;

  constructor(
    private http: HttpClient,
    private modals: ModalController,
    private toast: ToastService,
    private zone: NgZone,
  ) {}

  get snapshot(): UpdateState {
    return this.state.value;
  }

  async start(): Promise<void> {
    if (!this.supported || this.started) return;
    this.started = true;
    const info = await AppUpdate.info();
    this.installedCode = Number(info.versionCode) || 0;
    this.installedName = info.versionName || '';
    await AppUpdate.addListener('progress', (p) => this.zone.run(() => this.onProgress(p.downloaded, p.total)));
    await App.addListener('resume', () => this.zone.run(() => void this.onResume()));
    this.noteVersion();
    await this.check();
    this.welcomeBack();
    await this.maybeOffer();
  }

  /** Asks the server (at most every 6 h unless forced). */
  check(force = false): Promise<CheckResult> {
    if (!this.supported) return Promise.resolve('latest');
    if (!force && Date.now() - this.lastCheck < CHECK_EVERY_MS) {
      return Promise.resolve(isNewer(this.snapshot.release, this.installedCode) ? 'available' : 'latest');
    }
    if (!this.checking) {
      this.checking = this.fetchLatest().finally(() => (this.checking = null));
    }
    return this.checking;
  }

  /** Settings → Check for updates: asks now, opens the page when there's one. */
  async checkNow(): Promise<CheckResult> {
    const r = await this.check(true);
    if (r === 'available') await this.openPage('update');
    return r;
  }

  async openPage(mode: UpdatePageMode = 'update'): Promise<void> {
    if (this.page) return;
    const release = mode === 'whatsnew' ? this.currentNotes : this.snapshot.release;
    if (!release) return;
    const required = mode === 'update' && isRequired(release, this.installedCode);
    const { AppUpdatePageComponent } = await import('../components/app-update/app-update.module');
    const m = await this.modals.create({
      component: AppUpdatePageComponent,
      componentProps: { mode, release, required, fromVersion: this.installedName } satisfies Partial<AppUpdatePageComponent>,
      cssClass: 'app-update-modal',
      backdropDismiss: false,
      canDismiss: required ? false : true,
    });
    this.page = m;
    m.onDidDismiss().then(({ role }) => this.zone.run(() => {
      this.page = null;
      // Closed with Back or ✕ before downloading: same as Not now
      if (mode === 'update' && role !== 'background' && role !== 'done' && this.snapshot.stage !== 'downloading' && this.snapshot.stage !== 'ready') {
        this.snooze();
      }
    }));
    await m.present();
  }

  // ── actions from the page ───────────────────────────────────────

  async download(): Promise<void> {
    const s = this.snapshot;
    const rel = s.release;
    if (!rel || s.stage === 'downloading') return;
    this.set({ stage: 'downloading', downloaded: 0, total: rel.apk.size, rate: 0, error: null });
    this.sample = { at: 0, bytes: 0 };
    try {
      await AppUpdate.download({ url: rel.apk.url, versionCode: rel.versionCode, size: rel.apk.size, sha256: rel.apk.sha256 });
      this.set({ stage: 'ready', downloaded: rel.apk.size || this.snapshot.total, error: null });
      if (!this.page) {
        this.toast.success(`${rel.versionName} is ready to install`, {
          detail: 'Takes a few seconds',
          icon: 'arrow-down-circle-outline',
          duration: 0,
          action: { label: 'Install', handler: () => this.zone.run(() => void this.install()) },
        });
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'cancelled') this.set({ stage: 'available' });
      else this.set({ stage: 'error', error: errorCode(err) });
    }
  }

  async install(): Promise<void> {
    const rel = this.snapshot.release;
    if (!rel) return;
    const { allowed } = await AppUpdate.canInstall();
    if (!allowed) {
      this.set({ stage: 'permission' });
      if (!this.page) await this.openPage('update');
      return;
    }
    try {
      await AppUpdate.install({ versionCode: rel.versionCode });
      this.set({ stage: 'ready' });
    } catch (err) {
      const code = errorCode(err);
      if (code === 'missing') this.set({ stage: 'available', error: null });
      else this.set({ stage: 'error', error: code });
    }
  }

  /** The one-time Android switch; installs straight away when it's turned on. */
  async allow(): Promise<void> {
    try {
      const { allowed } = await AppUpdate.allowInstall();
      if (!allowed) return;
      this.set({ stage: 'ready' });
      await this.install();
    } catch (err) {
      this.set({ stage: 'error', error: errorCode(err) === 'unknown' ? 'settings' : errorCode(err) });
    }
  }

  /** Try again after an error: install if the file is there, else download (resuming). */
  async retry(): Promise<void> {
    const rel = this.snapshot.release;
    if (!rel) return;
    const { ready } = await AppUpdate.downloaded({ versionCode: rel.versionCode }).catch(() => ({ ready: false }));
    if (ready) {
      this.set({ stage: 'ready', error: null });
      await this.install();
    } else {
      await this.download();
    }
  }

  notNow(): void {
    this.snooze();
    void this.page?.dismiss(null, 'later');
  }

  /** Keep downloading with the page closed; a toast offers Install when it's done. */
  background(): void {
    void this.page?.dismiss(null, 'background');
  }

  close(): void {
    void this.page?.dismiss(null, 'done');
  }

  // ── internals ───────────────────────────────────────────────────

  private async fetchLatest(): Promise<CheckResult> {
    let release: AppRelease | null;
    try {
      const res = await firstValueFrom(this.http.get<unknown>(`${environment.apiUrl}/app/latest`, { observe: 'response' }));
      release = res.status === 204 ? null : readRelease(res.body);
    } catch {
      return 'offline';
    }
    this.lastCheck = Date.now();
    if (release && release.versionCode === this.installedCode) this.currentNotes = release;
    if (!isNewer(release, this.installedCode)) {
      if (this.snapshot.stage !== 'downloading') this.set({ ...IDLE_UPDATE });
      void AppUpdate.cleanup({}).catch(() => undefined);
      return 'latest';
    }
    const rel = release as AppRelease;
    const s = this.snapshot;
    const same = s.release?.versionCode === rel.versionCode;
    if (!same && s.stage === 'downloading') await AppUpdate.cancel().catch(() => undefined);
    if (!same || s.stage === 'idle') {
      const { ready } = await AppUpdate.downloaded({ versionCode: rel.versionCode }).catch(() => ({ ready: false }));
      this.set({ ...IDLE_UPDATE, stage: ready ? 'ready' : 'available', release: rel, total: rel.apk.size, downloaded: ready ? rel.apk.size : 0 });
    } else {
      this.set({ release: rel });
    }
    void AppUpdate.cleanup({ keep: rel.versionCode }).catch(() => undefined);
    return 'available';
  }

  /** Opens the page on its own, once per version per run, unless snoozed. */
  private async maybeOffer(): Promise<void> {
    const rel = this.snapshot.release;
    if (!rel || this.page) return;
    const required = isRequired(rel, this.installedCode);
    if (!required && this.offeredThisRun === rel.versionCode) return;
    if (!shouldOffer(rel, this.installedCode, this.readSnooze(), Date.now())) return;
    // Don't cover sign-in or another sheet; try again on the next resume
    if (!required && (await this.modals.getTop())) return;
    this.offeredThisRun = rel.versionCode;
    await this.openPage('update');
  }

  private async onResume(): Promise<void> {
    await this.check();
    await this.maybeOffer();
  }

  private onProgress(downloaded: number, total: number): void {
    const s = this.snapshot;
    if (s.stage !== 'downloading') return;
    const now = Date.now();
    let rate = s.rate;
    if (this.sample.at > 0) rate = nextRate(rate, downloaded - this.sample.bytes, now - this.sample.at);
    this.sample = { at: now, bytes: downloaded };
    this.set({ downloaded, total: total > 0 ? total : s.total, rate });
  }

  /** Remembers which version runs now, to say "You're on 1.5" once after an update. */
  private noteVersion(): void {
    const prev = Number(localStorage.getItem(VERSION_KEY)) || 0;
    if (prev > 0 && prev < this.installedCode) this.updatedFrom = prev;
    localStorage.setItem(VERSION_KEY, String(this.installedCode));
    if (this.updatedFrom) localStorage.removeItem(SNOOZE_KEY);
  }

  private welcomeBack(): void {
    if (!this.updatedFrom) return;
    this.updatedFrom = 0;
    const notes = this.currentNotes;
    this.toast.success(`You're on ${this.installedName}`, {
      detail: notes?.title ? `${notes.title}. Thanks for updating!` : 'Thanks for updating!',
      icon: 'sparkles-outline',
      action: notes ? { label: "What's new", handler: () => this.zone.run(() => void this.openPage('whatsnew')) } : undefined,
    });
  }

  private snooze(): void {
    const rel = this.snapshot.release;
    if (!rel || isRequired(rel, this.installedCode)) return;
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(snoozeFor(rel, Date.now())));
  }

  private readSnooze(): UpdateSnooze | null {
    try {
      const s = JSON.parse(localStorage.getItem(SNOOZE_KEY) || 'null');
      return s && Number.isInteger(s.versionCode) && Number.isFinite(s.until) ? s : null;
    } catch {
      return null;
    }
  }

  private set(patch: Partial<UpdateState>): void {
    this.state.next({ ...this.state.value, ...patch });
  }
}

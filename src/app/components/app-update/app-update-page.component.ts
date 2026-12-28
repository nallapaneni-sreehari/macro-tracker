import { Component, Input, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { AppUpdateService, UpdatePageMode } from '../../services/app-update.service';
import {
  AppRelease, AppReleaseFeature, IDLE_UPDATE, UpdateState, errorText, formatSize, percent, sizeHint, timeLeft,
} from '../../models/app-update';

/**
 * The full-screen What's new page (design U2): a green hero with the headline, the
 * release's features, and at the bottom Update → a progress bar in its place → Install now.
 * Also the one-time "allow updates" step, errors with Try again, and (mode 'whatsnew')
 * the same page after an update with just Got it. Opened by AppUpdateService.openPage.
 */
@Component({
  selector: 'app-update-page',
  templateUrl: './app-update-page.component.html',
  styleUrls: ['./app-update-page.component.scss'],
  standalone: false,
})
export class AppUpdatePageComponent implements OnInit, OnDestroy {
  @Input() mode: UpdatePageMode = 'update';
  @Input() release!: AppRelease;
  /** This phone's version is too old to keep working: no Not now, no closing. */
  @Input() required = false;
  @Input() fromVersion = '';

  state: UpdateState = IDLE_UPDATE;
  private sub?: Subscription;

  constructor(readonly updates: AppUpdateService) {}

  ngOnInit(): void {
    this.sub = this.updates.state$.subscribe((s) => (this.state = s));
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get features(): AppReleaseFeature[] {
    const f = this.release?.features || [];
    return f.length ? f : [{ title: 'Fixes and improvements', text: 'A smoother, faster MacroTracker' }];
  }

  get title(): string {
    return this.release?.title || `Version ${this.release?.versionName}`;
  }

  get hint(): string {
    return sizeHint(this.release?.apk.size || 0);
  }

  /** What the bottom of the page shows. */
  get view(): 'whatsnew' | 'available' | 'downloading' | 'ready' | 'permission' | 'error' {
    if (this.mode === 'whatsnew') return 'whatsnew';
    const s = this.state.stage;
    return s === 'idle' ? 'available' : s;
  }

  get pct(): number {
    return this.view === 'ready' ? 100 : percent(this.state.downloaded, this.state.total);
  }

  get progressLine(): string {
    const done = formatSize(this.state.downloaded) || '0 MB';
    const total = formatSize(this.state.total);
    const left = timeLeft(this.state.downloaded, this.state.total, this.state.rate);
    return [total ? `${done} of ${total}` : done, left].filter(Boolean).join(' · ');
  }

  get sizeText(): string {
    return formatSize(this.release?.apk.size || this.state.total);
  }

  get error(): { text: string; retry: boolean } {
    return errorText(this.state.error);
  }

  update(): void {
    void this.updates.download();
  }

  install(): void {
    void this.updates.install();
  }

  allow(): void {
    void this.updates.allow();
  }

  retry(): void {
    void this.updates.retry();
  }

  notNow(): void {
    this.updates.notNow();
  }

  background(): void {
    this.updates.background();
  }

  close(): void {
    if (this.required) return;
    if (this.mode === 'update' && this.state.stage === 'downloading') this.updates.background();
    else if (this.mode === 'update') this.updates.notNow();
    else this.updates.close();
  }
}

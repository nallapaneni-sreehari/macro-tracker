import { Injectable, NgZone } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { ActionPerformed, PushNotifications, PushNotificationSchema, Token } from '@capacitor/push-notifications';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { SettingsService } from './settings.service';
import { ToastService } from './toast.service';
import { DialogService } from './dialog.service';
import { remindersOn } from '../models/nutrition.model';

export type PushState = 'unsupported' | 'off' | 'on' | 'blocked';

const TOKEN_KEY = 'mt_push_token';
const ASKED_KEY = 'mt_push_asked';
const CHANNEL = 'reminders';

/**
 * Push notifications on Android (Firebase Cloud Messaging).
 *
 * The phone gets a token from Firebase and gives it to our server, with its
 * time zone; the server's jobs (macros-tracker-server/jobs) decide what to
 * send and when. Reminders are on by default: after signing in, Android is asked
 * for permission once (13+ shows a prompt; older versions allow it outright).
 * Settings → Reminders turns them off and holds the times, which sync with the
 * rest of the settings.
 *
 * Firebase only exists in builds that have android/app/google-services.json.
 * Calling register() without it crashes the app, so the build writes
 * /native-config.json ({"push": true|false}) and nothing here runs unless it says true.
 */
@Injectable({ providedIn: 'root' })
export class PushService {
  private supportedP?: Promise<boolean>;
  private started = false;
  private waiting?: { resolve: (t: string | null) => void; timer: ReturnType<typeof setTimeout> };

  constructor(
    private http: HttpClient,
    private zone: NgZone,
    private router: Router,
    private auth: AuthService,
    private settings: SettingsService,
    private toast: ToastService,
    private dialog: DialogService,
  ) {}

  /** True on an Android build that has Firebase set up. */
  supported(): Promise<boolean> {
    if (!this.supportedP) {
      this.supportedP = Capacitor.getPlatform() !== 'android'
        ? Promise.resolve(false)
        : fetch('/native-config.json', { cache: 'no-store' })
            .then((r): Promise<{ push?: boolean }> | { push?: boolean } => (r.ok ? r.json() : {}))
            .then((c) => c?.push === true)
            .catch(() => false);
    }
    return this.supportedP;
  }

  /** Where things stand, for Settings. */
  async state(): Promise<PushState> {
    if (!(await this.supported())) return 'unsupported';
    const { receive } = await PushNotifications.checkPermissions();
    if (receive === 'denied') return 'blocked';
    return receive === 'granted' && remindersOn(this.settings.settings$.value) ? 'on' : 'off';
  }

  /**
   * Call once at startup, after the session is restored. Listeners go on first so a
   * tap that launched the app is not missed; then, if reminders are on, the phone
   * re-registers (keeps the token and time zone fresh on the server).
   */
  async start(): Promise<void> {
    if (this.started || !(await this.supported())) return;
    this.started = true;

    await PushNotifications.addListener('registration', (t: Token) => this.onToken(t.value));
    await PushNotifications.addListener('registrationError', (e) => {
      console.warn('[push] registration failed', e?.error);
      this.settle(null);
    });
    await PushNotifications.addListener('pushNotificationReceived', (n) => this.zone.run(() => this.onForeground(n)));
    await PushNotifications.addListener('pushNotificationActionPerformed', (a) => this.zone.run(() => this.onTap(a)));

    await PushNotifications.createChannel({
      id: CHANNEL,
      name: 'Reminders',
      description: "A nudge when a meal isn't logged or you're behind on water",
      importance: 4,
      visibility: 1,
      vibration: true,
    }).catch(() => undefined);

    await this.refresh();
  }

  /**
   * At startup and after signing in: give this phone to the signed-in account.
   * Reminders are on by default, so the first time Android is asked for permission
   * (once; if the user says no, Settings shows how to allow it later).
   */
  async refresh(): Promise<void> {
    if (!(await this.supported()) || !this.auth.isAuthenticated()) return;
    if (!remindersOn(await this.settings.whenLoaded())) return;
    let { receive } = await PushNotifications.checkPermissions();
    if ((receive === 'prompt' || receive === 'prompt-with-rationale') && !localStorage.getItem(ASKED_KEY)) {
      localStorage.setItem(ASKED_KEY, '1');
      await new Promise((r) => setTimeout(r, 1500)); // let the first screen settle before the system prompt
      receive = (await PushNotifications.requestPermissions()).receive;
    }
    if (receive === 'granted') await PushNotifications.register();
  }

  /**
   * Turn reminders on: ask Android for permission (13+ shows a system prompt),
   * register with Firebase and wait for the server to know this phone.
   * Resolves to the new state.
   */
  async enable(): Promise<PushState> {
    if (!(await this.supported())) return 'unsupported';
    await this.start();
    let { receive } = await PushNotifications.checkPermissions();
    if (receive === 'prompt' || receive === 'prompt-with-rationale') {
      localStorage.setItem(ASKED_KEY, '1');
      receive = (await PushNotifications.requestPermissions()).receive;
    }
    if (receive !== 'granted') {
      await this.dialog.confirm({
        title: 'Notifications are blocked',
        message: 'To get reminders, allow notifications for MacroTracker in your phone\'s Settings → Apps → MacroTracker → Notifications.',
        icon: 'notifications-off-outline',
        confirmText: 'OK',
        cancelText: 'Close',
      });
      return 'blocked';
    }
    const token = await new Promise<string | null>((resolve) => {
      this.waiting = { resolve, timer: setTimeout(() => this.settle(null), 15000) };
      PushNotifications.register().catch(() => this.settle(null));
    });
    if (!token) {
      this.toast.error("Couldn't turn on reminders", { detail: 'Check your connection and try again' });
      return 'off';
    }
    await this.setEnabled(true);
    return 'on';
  }

  /** Turn reminders off on this account: the server forgets this phone. */
  async disable(): Promise<void> {
    await this.setEnabled(false);
    await this.forgetDevice();
    if (await this.supported()) await PushNotifications.unregister().catch(() => undefined);
  }

  /** Before signing out (while the session is still valid). */
  async signOut(): Promise<void> {
    await this.forgetDevice();
  }

  /** Settings → "Send a test notification". */
  async sendTest(): Promise<'sent' | 'no-devices' | 'failed'> {
    try {
      const r = await firstValueFrom(this.http.post<{ status: string }>(`${environment.apiUrl}/push/test`, {}));
      return r.status === 'sent' ? 'sent' : 'failed';
    } catch (err: any) {
      return err?.status === 404 ? 'no-devices' : 'failed';
    }
  }

  // ── Internals ──

  private async onToken(token: string): Promise<void> {
    let ok = false;
    if (this.auth.isAuthenticated()) {
      try {
        const info = await App.getInfo().catch(() => null);
        await firstValueFrom(this.http.post(`${environment.apiUrl}/push/devices`, {
          token,
          platform: 'android',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          appVersion: info?.version,
          locale: navigator.language,
        }));
        localStorage.setItem(TOKEN_KEY, token);
        ok = true;
      } catch (err) {
        console.warn('[push] could not save this phone on the server', err);
      }
    }
    this.settle(ok ? token : null);
  }

  private settle(token: string | null): void {
    if (!this.waiting) return;
    clearTimeout(this.waiting.timer);
    this.waiting.resolve(token);
    this.waiting = undefined;
  }

  private async forgetDevice(): Promise<void> {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    localStorage.removeItem(TOKEN_KEY);
    if (!this.auth.isAuthenticated()) return;
    await firstValueFrom(this.http.delete(`${environment.apiUrl}/push/devices`, { body: { token } })).catch(() => undefined);
  }

  private async setEnabled(on: boolean): Promise<void> {
    const s = this.settings.settings$.value;
    if (remindersOn(s) === on) return;
    await this.settings.saveSettings({ ...s, remindersEnabled: on });
  }

  /** A notification arrived while the app is open: Android doesn't show it, so we do. */
  private onForeground(n: PushNotificationSchema): void {
    const data = (n.data || {}) as Record<string, string>;
    this.toast.info(n.title || 'MacroTracker', {
      detail: n.body,
      icon: 'notifications-outline',
      duration: 7000,
      action: data['route'] ? { label: data['action'] === 'log' ? 'Log it' : 'Open', handler: () => this.open(data) } : undefined,
    });
  }

  /** The notification was tapped (the app may have just been launched by it). */
  private onTap(a: ActionPerformed): void {
    this.open((a.notification?.data || {}) as Record<string, string>);
  }

  private open(data: Record<string, string>): void {
    const route = data['route'];
    if (!route || !route.startsWith('/tabs/')) return;
    const queryParams: Record<string, string> = {};
    if (/^\d{4}-\d{2}-\d{2}$/.test(data['date'] || '')) queryParams['date'] = data['date'];
    if (data['action'] === 'log' && data['meal']) queryParams['log'] = data['meal'];
    this.router.navigate([route], { queryParams });
  }
}

import { Injectable, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { App } from '@capacitor/app';
import { combineLatest } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import { getTodayKey } from '../models/nutrition.model';
import { buildSnapshot } from '../models/widget-snapshot';
import { AuthService } from './auth.service';
import { MealService } from './meal.service';
import { SettingsService } from './settings.service';
import { MiloWidget, WidgetAction, widgetsSupported } from './milo-widget.plugin';
import { WidgetPromptService } from './widget-prompt.service';

const GLASS_L = 0.25;

/**
 * Keeps the home screen widgets (Milo's day, the log bar) up to date and opens what
 * their buttons ask for. Call start() once, after the session is restored.
 */
@Injectable({ providedIn: 'root' })
export class WidgetService {
  private started = false;

  constructor(
    private zone: NgZone,
    private router: Router,
    private auth: AuthService,
    private meals: MealService,
    private settings: SettingsService,
    private modals: ModalController,
    private prompt: WidgetPromptService,
  ) {}

  async start(): Promise<void> {
    if (this.started || !widgetsSupported()) return;
    this.started = true;

    // First, so a tap that launched the app is not missed (the plugin keeps it until we listen).
    await MiloWidget.addListener('action', (a) => this.zone.run(() => void this.open(a)));

    combineLatest([this.meals.currentLog$, this.meals.goals$, this.settings.settings$])
      .pipe(debounceTime(400))
      .subscribe(() => void this.sync());

    // Back in the app: pick up water added from the widget while offline, and fetch
    // today again (+ Glass may have changed it on the server meanwhile).
    await App.addListener('resume', () => this.zone.run(() => void this.onResume()));
    await this.applyPendingWater();
    // The invitation to add a widget (Milo's offer on Today, the header chip).
    await this.prompt.start();
  }

  /** Send today's numbers to the widgets. */
  async sync(): Promise<void> {
    if (!widgetsSupported()) return;
    const token = this.auth.getToken();
    const email = this.auth.getUserEmail();
    if (!token || !email || !this.auth.isAuthenticated()) {
      await MiloWidget.clear().catch(() => undefined);
      return;
    }
    const today = getTodayKey();
    const log = this.meals.currentLog$.value;
    // The app may be showing another day; the widgets are only about today.
    const todayLog = log?.date === today ? log : await this.meals.peekDay(today).catch(() => null);
    const snap = buildSnapshot({
      date: today,
      log: todayLog,
      goals: this.meals.goals$.value,
      settings: this.settings.settings$.value,
      api: { url: environment.apiUrl, email, token },
    });
    await MiloWidget.update({ json: JSON.stringify(snap) }).catch((err) => console.warn('[widget] update failed', err));
  }

  private async onResume(): Promise<void> {
    await this.applyPendingWater();
    const today = getTodayKey();
    if (this.auth.isAuthenticated()) await this.meals.refreshDay(today).catch(() => undefined);
    await this.sync();
    // A widget added from the launcher while away: thank, and stop inviting.
    await this.prompt.refresh();
  }

  /** Glasses added from the widget while offline: add them to that day's log now. */
  private async applyPendingWater(): Promise<void> {
    const p = await MiloWidget.takePendingWater().catch(() => null);
    if (!p?.glasses || !p.date || !this.auth.isAuthenticated()) return;
    const shown = this.meals.currentLog$.value?.date;
    const day = await this.meals.peekDay(p.date);
    await this.meals.updateWater(p.date, (day?.waterIntake || 0) + p.glasses * GLASS_L);
    // updateWater makes that day the current one; put back the day the app was showing.
    if (shown && shown !== p.date) await this.meals.loadDay(shown);
  }

  /** A widget button opened the app: Today, then what was asked for. */
  private async open(a: WidgetAction): Promise<void> {
    // Signed out: the app is already showing sign-in, which must stay.
    if (!this.auth.isAuthenticated()) return;
    // A sheet left open (Milo chat, Add a meal…) would cover the log bar.
    for (let i = 0; i < 4 && (await this.modals.getTop()); i++) await this.modals.dismiss().catch(() => undefined);
    const date = getTodayKey();
    const queryParams: Record<string, string> = { date };
    if (a.action === 'log' && a.meal) queryParams['log'] = a.meal;
    else if (a.action === 'voice' || a.action === 'scan' || a.action === 'type') queryParams['widget'] = a.action;
    this.router.navigate(['/tabs/today'], { queryParams });
  }
}

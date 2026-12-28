import { Injectable, NgZone } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { DailyLog, getTodayKey, toDateKey } from '../models/nutrition.model';
import { ChipMode, MIN_DAYS_USED, OfferState, chipFor, offerAfterSave } from '../models/widget-offer';
import { AuthService } from './auth.service';
import { MealService } from './meal.service';
import { StorageService } from './storage.service';
import { ToastService } from './toast.service';
import { MiloWidget, WidgetKind, WidgetStatus, widgetsSupported } from './milo-widget.plugin';

const STATE_KEY = 'mt_widget_offer';

/** What one day's log adds up to, to notice a save (more items or more water). */
interface Tally { date: string; items: number; water: number }

function tally(log: DailyLog): Tally {
  let items = 0;
  (log.meals || []).forEach((m) => (items += (m.items || []).length));
  return { date: log.date, items, water: log.waterIntake || 0 };
}

/**
 * Invites people to add the home screen widgets without getting in their way
 * (designs P1 Milo's offer on Today + P5 the header chip; rules in models/widget-offer.ts).
 * Started by WidgetService on Android.
 */
@Injectable({ providedIn: 'root' })
export class WidgetPromptService {
  /** Widgets on the home screen, and whether the app can add one itself. Null until known. */
  readonly status$ = new BehaviorSubject<WidgetStatus | null>(null);
  /** Milo's offer card on Today. */
  readonly offer$ = new BehaviorSubject<boolean>(false);
  /** The header chip on Today. */
  readonly chip$ = new BehaviorSubject<ChipMode>(null);

  private started = false;
  private daysBefore = 0; // days used before today
  private usedToday = false;
  private last: Tally | null = null;

  constructor(
    private zone: NgZone,
    private auth: AuthService,
    private meals: MealService,
    private storage: StorageService,
    private toast: ToastService,
  ) {}

  get supported(): boolean {
    return widgetsSupported();
  }

  /** Any widget on the home screen. */
  get added(): boolean {
    const s = this.status$.value;
    return !!s && s.miloDay + s.logBar > 0;
  }

  async start(): Promise<void> {
    if (this.started || !widgetsSupported()) return;
    this.started = true;
    // Android says a widget was just added from our invitation.
    await MiloWidget.addListener('pinned', () => this.zone.run(() => void this.refresh()));
    this.meals.currentLog$.subscribe((log) => this.zone.run(() => this.onLog(log)));
    await this.refresh();
  }

  /** Look again at the home screen and the days used (on start, on resume, after an add). */
  async refresh(): Promise<void> {
    if (!widgetsSupported()) return;
    const before = this.status$.value;
    const now = await MiloWidget.status().catch(() => null);
    if (!now) return;
    this.status$.next(now);
    if (before && now.miloDay + now.logBar > before.miloDay + before.logBar) {
      this.thank(now.miloDay > before.miloDay ? 'milo' : 'logbar');
    }
    await this.countDays();
    this.updateChip();
  }

  /** "Not now" on the card: gone for today (that ask is used up). */
  notNow(): void {
    this.save({ ...this.state(), noOn: getTodayKey() });
    this.offer$.next(false);
  }

  /** Put the card away for now without using an ask (something else needs its slot). */
  hideOffer(): void {
    this.offer$.next(false);
  }

  /**
   * Android's own "Add to home screen" dialog. 'manual' when this phone's launcher can't
   * do that, so the caller shows the steps instead.
   */
  async add(kind: WidgetKind): Promise<'asked' | 'manual'> {
    const s = this.status$.value || (await MiloWidget.status().catch(() => null));
    if (!s?.pinSupported) return 'manual';
    const r = await MiloWidget.requestPin({ kind }).catch(() => ({ requested: false }));
    return r.requested ? 'asked' : 'manual';
  }

  private onLog(log: DailyLog | null): void {
    const today = getTodayKey();
    if (!log || log.date !== today) return;
    const t = tally(log);
    const prev = this.last && this.last.date === today ? this.last : null;
    this.last = t;
    if (t.items > 0 && !this.usedToday) {
      this.usedToday = true;
      this.updateChip();
    }
    // The first look at today is the baseline; only something added after it counts.
    if (!prev || (t.items <= prev.items && t.water <= prev.water)) return;
    if (!this.eligible()) return;
    const r = offerAfterSave(this.state(), today);
    this.save(r.state);
    if (r.show && !this.offer$.value) this.offer$.next(true);
  }

  private eligible(): boolean {
    return (
      widgetsSupported() &&
      this.auth.isAuthenticated() &&
      !!this.status$.value &&
      !this.added &&
      this.daysBefore + (this.usedToday ? 1 : 0) >= MIN_DAYS_USED
    );
  }

  private updateChip(): void {
    if (!this.eligible()) {
      this.chip$.next(null);
      if (this.added) this.offer$.next(false);
      return;
    }
    const r = chipFor(this.state(), getTodayKey());
    this.save(r.state);
    this.chip$.next(r.mode);
  }

  /** Days with at least one meal logged in the last 60 days, from this device's totals. */
  private async countDays(): Promise<void> {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const to = toDateKey(d);
    d.setDate(d.getDate() - 59);
    const sums = await this.storage.getLocalSummaries(toDateKey(d), to).catch(() => ({}));
    this.daysBefore = Object.keys(sums).filter((k) => (sums as any)[k]?.meals > 0).length;
    const log = this.meals.currentLog$.value;
    if (log?.date === getTodayKey()) this.usedToday = tally(log).items > 0;
  }

  private thank(kind: WidgetKind): void {
    this.offer$.next(false);
    this.chip$.next(null);
    this.toast.success("Milo's on your home screen", {
      detail: kind === 'logbar' ? 'Speak, scan or type a meal from there.' : 'Speak, scan or add water from there.',
    });
  }

  private state(): OfferState {
    try {
      const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
      if (s && typeof s.asks === 'number') return s;
    } catch {
      /* start over */
    }
    return { asks: 0 };
  }

  private save(s: OfferState): void {
    localStorage.setItem(STATE_KEY, JSON.stringify(s));
  }
}

import { Component, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { MealService } from '../services/meal.service';
import { ToastService } from '../services/toast.service';
import { DialogService } from '../services/dialog.service';
import {
  DailyLog,
  MacroGoals,
  Macros,
  Meal,
  MealTemplate,
  calculateDailyMacros,
  calculateMealMacros,
  getTodayKey,
} from '../models/nutrition.model';

type Status = 'on' | 'under' | 'over' | 'today';

interface DayView {
  key: string;
  date: Date;
  log: DailyLog;
  meals: Meal[]; // only meals that contain food
  totals: Macros;
  status: Status;
  statusText: string;
  progress: number; // 0–100 of the calorie goal
}

interface WeekView {
  start: number;
  label: string;
  summary: string;
  days: DayView[];
}

const WEEKS_PER_PAGE = 4;
/** Logged days fetched per request; older ones load while scrolling. */
const PAGE_DAYS = 35;

/**
 * History: a week-grouped feed of logged days. Tap a day to see its meals and
 * log any of them again; saved meals live in the second tab.
 */
@Component({
  selector: 'app-history',
  templateUrl: './history.page.html',
  styleUrls: ['./history.page.scss'],
  standalone: false,
})
export class HistoryPage implements OnInit, OnDestroy {
  tab: 'days' | 'saved' = 'days';
  loaded = false;
  weeks: WeekView[] = [];
  visibleWeeks = WEEKS_PER_PAGE;
  openKey: string | null = null;
  templates: MealTemplate[] = [];
  goals: MacroGoals = { calories: 2000, protein: 150, carbs: 250, fat: 65 };
  /** Meals logged again in this visit, so their buttons show "Added". */
  added = new Set<string>();

  private days: DayView[] = [];
  /** Every day fetched so far, newest first. */
  private logs: DailyLog[] = [];
  /** The server has older days than the ones fetched. */
  private more = false;
  private fetchingOlder = false;
  private sub?: Subscription;
  private loadId = 0;

  constructor(
    private mealService: MealService,
    private toastService: ToastService,
    private router: Router,
    private dialog: DialogService,
  ) {}

  ngOnInit(): void {
    // Goals arrive asynchronously; re-judge days when they change.
    this.sub = this.mealService.goals$.subscribe((g) => {
      this.goals = g;
      if (this.loaded) this.rebuild(this.logs);
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async ionViewWillEnter(): Promise<void> {
    this.added.clear();
    await this.load();
  }

  get hasMoreWeeks(): boolean {
    return this.visibleWeeks < this.weeks.length || this.more;
  }

  get shownWeeks(): WeekView[] {
    return this.weeks.slice(0, this.visibleWeeks);
  }

  setTab(tab: 'days' | 'saved'): void {
    this.tab = tab;
  }

  toggleDay(day: DayView): void {
    this.openKey = this.openKey === day.key ? null : day.key;
  }

  async loadMore(event: Event): Promise<void> {
    this.visibleWeeks += WEEKS_PER_PAGE;
    if (this.visibleWeeks >= this.weeks.length && this.more) await this.fetchOlder();
    (event.target as HTMLIonInfiniteScrollElement).complete();
  }

  isToday(day: DayView): boolean {
    return day.status === 'today';
  }

  mealKcal(meal: Meal | MealTemplate): number {
    return calculateMealMacros(meal as Meal).calories;
  }

  mealItems(meal: Meal | MealTemplate): string {
    return meal.items.map((i) => i.name).join(', ');
  }

  openMeal(day: DayView, meal: Meal): void {
    this.router.navigate(['/tabs/meal', day.key, meal.id], { queryParams: { from: 'history' } });
  }

  goToToday(): void {
    this.router.navigate(['/tabs/today']);
  }

  openDay(day: DayView): void {
    this.router.navigate(['/tabs/today'], { queryParams: { date: day.key } });
  }

  // ── Log again / saved meals ──

  async logAgain(source: Meal | MealTemplate, addedKey: string): Promise<void> {
    const today = getTodayKey();
    const copy = await this.mealService.copyMealTo(today, source);
    this.added.add(addedKey);
    this.toastService.success(`${source.name} added to today`, {
      detail: `${Math.round(this.mealKcal(source)).toLocaleString()} kcal`,
      action: { label: 'Undo', handler: () => this.undo(today, copy.id, addedKey) },
    });
    await this.load(); // refresh today's card
  }

  private async undo(date: string, mealId: string, addedKey: string): Promise<void> {
    await this.mealService.removeMeal(date, mealId);
    this.added.delete(addedKey);
    await this.load();
  }

  async templateMenu(t: MealTemplate): Promise<void> {
    const n = t.items.length;
    const action = await this.dialog.choose<'rename' | 'delete'>({
      title: t.name,
      message: `Saved meal · ${n} ${n === 1 ? 'item' : 'items'}`,
      icon: 'bookmark-outline',
      options: [
        { value: 'rename', label: 'Rename', icon: 'create-outline', detail: 'Change the saved name' },
        { value: 'delete', label: 'Delete', icon: 'trash-outline', detail: 'Your logged meals stay', danger: true },
      ],
    });
    if (action === 'rename') await this.renameTemplate(t);
    else if (action === 'delete') await this.deleteTemplate(t);
  }

  private async deleteTemplate(t: MealTemplate): Promise<void> {
    await this.mealService.deleteTemplate(t.id);
    this.templates = await this.mealService.getTemplates();
    this.toastService.success(`${t.name} deleted`, {
      icon: 'trash-outline',
      action: {
        label: 'Undo',
        handler: async () => {
          await this.mealService.saveTemplate(t);
          this.templates = await this.mealService.getTemplates();
        },
      },
    });
  }

  private async renameTemplate(t: MealTemplate): Promise<void> {
    const name = await this.dialog.prompt({ title: 'Rename saved meal', icon: 'bookmark-outline', value: t.name, placeholder: 'Name', maxlength: 40 });
    if (name && name !== t.name) {
      await this.mealService.renameTemplate(t.id, name);
      this.templates = await this.mealService.getTemplates();
    }
  }

  // ── Data ──

  private async load(): Promise<void> {
    const id = ++this.loadId;
    const templates = this.mealService.getTemplates();

    // First visit: show this device's copy straight away, then refresh from the server.
    if (!this.loaded) {
      const local = await this.mealService.getDayLogs({ limit: PAGE_DAYS }, true).catch(() => null);
      if (id !== this.loadId) return;
      if (local?.logs.length) this.show(local.logs, local.more);
    }

    // One request for everything on screen (it was one request per logged day).
    const limit = Math.min(400, Math.max(PAGE_DAYS, this.logs.length));
    const page = await this.mealService.getDayLogs({ limit }).catch(() => null);
    const saved = await templates.catch(() => this.templates);
    if (id !== this.loadId) return;
    this.templates = saved;
    if (page) this.show(page.logs, page.more);
    else if (!this.loaded) this.show([], false);
  }

  /** Next page of older days, when scrolling past the last loaded week. */
  private async fetchOlder(): Promise<void> {
    const oldest = this.logs[this.logs.length - 1]?.date;
    if (!oldest || this.fetchingOlder) return;
    this.fetchingOlder = true;
    try {
      const page = await this.mealService.getDayLogs({ before: oldest, limit: PAGE_DAYS });
      const seen = new Set(this.logs.map((l) => l.date));
      this.show(this.logs.concat(page.logs.filter((l) => !seen.has(l.date))), page.more);
    } catch {
      this.toastService.error("Couldn't load older days", { action: { label: 'Retry', handler: () => this.fetchOlder() } });
    } finally {
      this.fetchingOlder = false;
    }
  }

  private show(logs: DailyLog[], more: boolean): void {
    this.logs = logs;
    this.more = more;
    this.rebuild(logs);
    if (!this.loaded) this.openKey = this.weeks[0]?.days[0]?.key ?? null; // open the newest day on first load
    this.loaded = true;
  }

  private rebuild(logs: DailyLog[]): void {
    const todayKey = getTodayKey();
    this.days = logs
      .map((log) => this.toDay(log, todayKey))
      .filter((d): d is DayView => !!d && d.key <= todayKey)
      .sort((a, b) => (a.key < b.key ? 1 : -1));

    const thisWeek = this.weekStart(new Date()).getTime();
    const weeks: WeekView[] = [];
    for (const day of this.days) {
      const start = this.weekStart(day.date).getTime();
      let week = weeks.find((w) => w.start === start);
      if (!week) {
        week = { start, label: this.weekLabel(start, thisWeek), summary: '', days: [] };
        weeks.push(week);
      }
      week.days.push(day);
    }
    for (const w of weeks) {
      const past = w.days.filter((d) => d.status !== 'today');
      if (past.length) {
        const avg = past.reduce((a, d) => a + d.totals.calories, 0) / past.length;
        const on = past.filter((d) => d.status === 'on').length;
        w.summary = `Avg ${Math.round(avg).toLocaleString()} kcal · ${on}/${past.length} on target`;
      }
    }
    this.weeks = weeks;
  }

  private toDay(log: DailyLog, todayKey: string): DayView | null {
    const meals = log.meals.filter((m) => m.items.length > 0);
    if (!meals.length) return null; // days with only empty meals are hidden
    const [y, m, d] = log.date.split('-').map(Number);
    const totals = calculateDailyMacros(log);
    const goal = this.goals.calories || 1;
    const kcal = Math.round(totals.calories);
    let status: Status;
    let statusText: string;
    if (log.date === todayKey) {
      status = 'today';
      statusText = kcal <= goal ? `${(goal - kcal).toLocaleString()} left` : `Over by ${(kcal - goal).toLocaleString()}`;
    } else if (kcal > goal * 1.1) {
      status = 'over';
      statusText = `Over by ${(kcal - goal).toLocaleString()}`;
    } else if (kcal < goal * 0.9) {
      status = 'under';
      statusText = `Under by ${(goal - kcal).toLocaleString()}`;
    } else {
      status = 'on';
      statusText = 'On target';
    }
    return {
      key: log.date,
      date: new Date(y, m - 1, d),
      log,
      meals,
      totals,
      status,
      statusText,
      progress: Math.min(100, (kcal / goal) * 100),
    };
  }

  private weekStart(d: Date): Date {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
    return x;
  }

  private weekLabel(start: number, thisWeek: number): string {
    const weeksAgo = Math.round((thisWeek - start) / (7 * 864e5));
    if (weeksAgo === 0) return 'This week';
    if (weeksAgo === 1) return 'Last week';
    return `Week of ${new Date(start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  }

  /** Stable key for a source meal, so its button can show "Added". */
  mealKey(day: DayView, meal: Meal): string {
    return `${day.key}:${meal.id}`;
  }
}

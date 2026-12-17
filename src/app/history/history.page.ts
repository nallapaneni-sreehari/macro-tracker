import { Component, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { ActionSheetController, AlertController } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { MealService } from '../services/meal.service';
import { ToastService } from '../services/toast.service';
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
  private sub?: Subscription;
  private loadId = 0;

  constructor(
    private mealService: MealService,
    private toastService: ToastService,
    private router: Router,
    private actionSheetCtrl: ActionSheetController,
    private alertCtrl: AlertController,
  ) {}

  ngOnInit(): void {
    // Goals arrive asynchronously; re-judge days when they change.
    this.sub = this.mealService.goals$.subscribe((g) => {
      this.goals = g;
      if (this.loaded) this.rebuild(this.days.map((d) => d.log));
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
    return this.visibleWeeks < this.weeks.length;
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

  loadMore(event: Event): void {
    this.visibleWeeks += WEEKS_PER_PAGE;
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
    this.router.navigate(['/tabs/meal', day.key, meal.id]);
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
    this.toastService.success(`Added ${source.name} to today · ${Math.round(this.mealKcal(source))} kcal`, 5000, {
      label: 'Undo',
      handler: () => this.undo(today, copy.id, addedKey),
    });
    await this.load(); // refresh today's card
  }

  private async undo(date: string, mealId: string, addedKey: string): Promise<void> {
    await this.mealService.removeMeal(date, mealId);
    this.added.delete(addedKey);
    await this.load();
  }

  async templateMenu(t: MealTemplate): Promise<void> {
    const sheet = await this.actionSheetCtrl.create({
      header: t.name,
      buttons: [
        { text: 'Rename', icon: 'pencil-outline', handler: () => { this.renameTemplate(t); } },
        { text: 'Delete', icon: 'trash-outline', role: 'destructive', handler: () => { this.deleteTemplate(t); } },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    await sheet.present();
  }

  private async deleteTemplate(t: MealTemplate): Promise<void> {
    await this.mealService.deleteTemplate(t.id);
    this.templates = await this.mealService.getTemplates();
    this.toastService.success(`Deleted "${t.name}"`, 5000, {
      label: 'Undo',
      handler: async () => {
        await this.mealService.saveTemplate(t);
        this.templates = await this.mealService.getTemplates();
      },
    });
  }

  private async renameTemplate(t: MealTemplate): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Rename saved meal',
      inputs: [{ name: 'name', type: 'text', value: t.name, placeholder: 'Name', attributes: { maxlength: 40 } }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Save',
          handler: async (data) => {
            const name = (data.name || '').trim();
            if (name && name !== t.name) {
              await this.mealService.renameTemplate(t.id, name);
              this.templates = await this.mealService.getTemplates();
            }
          },
        },
      ],
    });
    await alert.present();
  }

  // ── Data ──

  private async load(): Promise<void> {
    const id = ++this.loadId;
    const [dates, templates] = await Promise.all([this.mealService.getLoggedDates(), this.mealService.getTemplates()]);
    const logs = await Promise.all(dates.map((d) => this.mealService.peekDay(d).catch(() => null)));
    if (id !== this.loadId) return;
    this.templates = templates;
    this.rebuild(logs.filter((l): l is DailyLog => !!l));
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

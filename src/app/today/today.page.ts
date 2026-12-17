import { Component, OnInit, OnDestroy } from '@angular/core';
import { AlertController, LoadingController, ModalController } from '@ionic/angular';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { MealService } from '../services/meal.service';
import { AstraPage } from '../astra/astra.page';
import { AddMealSheetComponent, AddMealChoice } from '../components/add-meal-sheet/add-meal-sheet.component';
import { ToastService } from '../services/toast.service';
import { SettingsService } from '../services/settings.service';
import {
  DailyLog,
  Meal,
  MacroGoals,
  Macros,
  MEAL_ICONS,
  calculateDailyMacros,
  calculateMealMacros,
  getTodayKey,
  toDateKey,
} from '../models/nutrition.model';

@Component({
  selector: 'app-today',
  templateUrl: './today.page.html',
  styleUrls: ['./today.page.scss'],
  standalone: false,
})
export class TodayPage implements OnInit, OnDestroy {
  log: DailyLog | null = null;
  goals: MacroGoals = { calories: 2000, protein: 150, carbs: 250, fat: 65, fiber: 30 };
  dailyMacros: Macros = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  selectedDate: string = getTodayKey();
  todayKey: string = getTodayKey();
  mealIcons = MEAL_ICONS;
  waterGoal = 3;
  loaded = false;

  private subs: Subscription[] = [];
  private waterUpdate$ = new Subject<{ date: string; liters: number }>();
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private mealService: MealService,
    private alertCtrl: AlertController,
    private loadingCtrl: LoadingController,
    private modalCtrl: ModalController,
    private router: Router,
    private route: ActivatedRoute,
    private toastService: ToastService,
    private settingsService: SettingsService
  ) {}

  ngOnInit(): void {
    this.subs.push(
      this.mealService.currentLog$.subscribe((log) => {
        this.log = log;
        if (log) {
          this.dailyMacros = calculateDailyMacros(log);
        }
      }),
      this.mealService.goals$.subscribe((g) => (this.goals = g)),
      this.settingsService.settings$.subscribe((st) => (this.waterGoal = st.waterGoal || 3)),
      this.waterUpdate$.pipe(debounceTime(800)).subscribe(({ date, liters }) => {
        this.mealService.updateWater(date, liters);
      })
    );
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
  }

  async openAstra(): Promise<void> {
    const modal = await this.modalCtrl.create({
      component: AstraPage,
      cssClass: 'astra-modal',
    });
    await modal.present();
  }

  async ionViewWillEnter(): Promise<void> {
    // History can open a specific day: /tabs/today?date=YYYY-MM-DD
    const date = this.route.snapshot.queryParamMap.get('date');
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      this.selectedDate = date;
      this.todayKey = getTodayKey();
      this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    }
    const loading = await this.loadingCtrl.create({ message: 'Loading...', duration: 5000 });
    await loading.present();
    await this.mealService.loadDay(this.selectedDate);
    await loading.dismiss();
    this.loaded = true;
  }

  get isToday(): boolean {
    return this.selectedDate === getTodayKey();
  }

  get dayName(): string {
    const [y, m, d] = this.selectedDate.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' });
  }


  private get selectedDateObj(): Date {
    const [y, m, d] = this.selectedDate.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  /** Page title: Today, Yesterday, or the weekday. */
  get dayTitle(): string {
    if (this.isToday) return 'Today';
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (this.selectedDate === toDateKey(y)) return 'Yesterday';
    return this.selectedDateObj.toLocaleDateString('en-US', { weekday: 'long' });
  }

  /** Subtitle under the title, e.g. "Thursday, 17 December". */
  get dateLabel(): string {
    const d = this.selectedDateObj;
    const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('en-GB', opts);
  }

  get caloriePct(): number {
    return this.macroPercent(this.dailyMacros.calories, this.goals.calories);
  }

  /** Short status for the hero pill. */
  get statusLabel(): string {
    if (this.caloriesOver) return 'Over goal';
    if (this.dailyMacros.calories === 0) return this.isToday ? 'Fresh start' : 'Nothing logged';
    if (this.caloriePct >= 90) return 'On target';
    return this.isToday ? 'On track' : 'Under goal';
  }

  get caloriesOverBy(): number {
    return Math.max(0, this.dailyMacros.calories - this.goals.calories);
  }

  /** "Idli, Sambar, Filter coffee" or "Nothing yet". */
  mealSummary(meal: Meal): string {
    if (!meal.items.length) return 'Nothing yet';
    return meal.items.map((i) => i.name).join(', ');
  }

  get waterPct(): number {
    if (!this.log || !this.waterGoal) return 0;
    return Math.min(100, Math.round((this.log.waterIntake / this.waterGoal) * 100));
  }

  goToday(): void {
    this.selectedDate = getTodayKey();
    this.todayKey = this.selectedDate;
    this.onDateChange();
  }

  async onDateChange(): Promise<void> {
    const loading = await this.loadingCtrl.create({ message: 'Loading...', duration: 5000 });
    await loading.present();
    await this.mealService.loadDay(this.selectedDate);
    await loading.dismiss();
  }

  goDay(offset: number): void {
    const d = new Date(this.selectedDate + 'T00:00:00');
    d.setDate(d.getDate() + offset);
    this.selectedDate = toDateKey(d);
    this.todayKey = getTodayKey();
    this.onDateChange();
  }

  async openDatePicker(): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Select Date',
      inputs: [{ name: 'date', type: 'date', value: this.selectedDate }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Go',
          handler: (data) => {
            if (data.date) {
              this.selectedDate = data.date;
              this.todayKey = getTodayKey();
              this.onDateChange();
            }
          },
        },
      ],
    });
    await alert.present();
  }

  macroPercent(current: number, goal: number): number {
    if (!goal) return 0;
    return Math.min(Math.round((current / goal) * 100), 100);
  }

  getMealMacros(meal: Meal): Macros {
    return calculateMealMacros(meal);
  }

  async addMeal(): Promise<void> {
    // Capture the day now so the meal lands on the day the sheet was opened for.
    const date = this.selectedDate;
    const templates = await this.mealService.getTemplates();
    const modal = await this.modalCtrl.create({
      component: AddMealSheetComponent,
      componentProps: {
        dayLabel: this.isToday ? 'today' : this.formatDayLabel(this.selectedDate),
        existingMealNames: (this.log?.meals || []).map((m) => m.name),
        templates,
      },
      cssClass: 'add-meal-sheet-modal',
      breakpoints: [0, 1],
      initialBreakpoint: 1,
      handle: true,
    });
    await modal.present();

    const { data, role } = await modal.onWillDismiss<AddMealChoice>();
    if (role !== 'add' || !data) return;

    try {
      if (data.kind === 'template') {
        await this.mealService.applyTemplate(date, data.template);
        this.toastService.success(`${data.template.name} added`);
      } else {
        await this.mealService.addMeal(date, data.name, data.icon);
        this.toastService.success(`${data.name} added`);
      }
    } catch {
      this.toastService.error('Could not add the meal. Please try again.');
    }
  }

  private formatDayLabel(date: string): string {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  addFoodTo(event: Event, meal: Meal): void {
    event.stopPropagation();
    this.router.navigate(['/tabs/add-food', this.selectedDate, meal.id]);
  }

  openMeal(meal: Meal): void {
    this.router.navigate(['/tabs/meal', this.selectedDate, meal.id]);
  }

  async toggleComplete(event: Event, meal: Meal): Promise<void> {
    event.stopPropagation();
    await this.mealService.toggleMealComplete(this.selectedDate, meal.id);
  }

  onMealTouchStart(event: Event, meal: Meal): void {
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      this.renameMeal(meal);
    }, 600);
  }

  onMealTouchEnd(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  async renameMeal(meal: Meal): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Rename Meal',
      inputs: [
        { name: 'name', type: 'text', value: meal.name, placeholder: 'Meal name' },
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Save',
          handler: (data) => {
            const name = (data.name || '').trim();
            if (name && name !== meal.name) {
              this.mealService.renameMeal(this.selectedDate, meal.id, name, meal.icon);
            }
          },
        },
      ],
    });
    await alert.present();
  }

  async setWaterCustom(): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Set Water Intake',
      inputs: [
        {
          name: 'liters',
          type: 'number',
          value: this.log?.waterIntake ?? 0,
          placeholder: 'Liters (e.g. 3.5)',
          min: 0,
        },
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Set',
          handler: (data) => {
            const val = parseFloat(data.liters);
            if (!isNaN(val) && val >= 0 && this.log) {
              this.log.waterIntake = Math.round(val * 100) / 100;
              this.waterUpdate$.next({ date: this.selectedDate, liters: this.log.waterIntake });
            }
          },
        },
      ],
    });
    await alert.present();
  }

  addWater(): void {
    if (this.log) {
      this.log.waterIntake = Math.max(0, Math.round((this.log.waterIntake + 0.25) * 100) / 100);
      this.waterUpdate$.next({ date: this.selectedDate, liters: this.log.waterIntake });
    }
  }

  removeWater(): void {
    if (this.log) {
      this.log.waterIntake = Math.max(0, Math.round((this.log.waterIntake - 0.25) * 100) / 100);
      this.waterUpdate$.next({ date: this.selectedDate, liters: this.log.waterIntake });
    }
  }

  get completedMeals(): number {
    return this.log?.meals.filter((m) => m.completed).length || 0;
  }

  get totalMeals(): number {
    return this.log?.meals.length || 0;
  }

  get caloriesLeft(): number {
    return Math.max(0, this.goals.calories - this.dailyMacros.calories);
  }

  get caloriesOver(): boolean {
    return this.dailyMacros.calories > this.goals.calories;
  }

  /** SVG ring dashoffset for calorie progress (circumference = 2π×54 ≈ 339) */
  ringOffset(pct: number): number {
    return 339 - Math.min(pct, 100) / 100 * 339;
  }
}

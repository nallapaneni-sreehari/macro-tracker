import { Component, HostListener, OnInit, OnDestroy } from '@angular/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { AlertController, LoadingController, ModalController } from '@ionic/angular';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { MealService } from '../services/meal.service';
import { AstraPage } from '../astra/astra.page';
import { ScanFoodPage } from '../scan-food/scan-food.page';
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
  generateId,
  MealTemplate,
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

  // Swipe-left actions on meal rows
  openMealId: string | null = null;
  dragMealId: string | null = null;
  private dragX = 0;
  private swipe: { id: string; x: number; y: number; base: number; axis: 'x' | 'y' | null; pointerId: number; width: number; ticked: boolean } | null = null;
  private suppressClick = false;
  private static readonly ACTION_W = 78;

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

  async openScan(): Promise<void> {
    const date = this.selectedDate;
    const modal = await this.modalCtrl.create({ component: ScanFoodPage, componentProps: { date } });
    await modal.present();
    const { data } = await modal.onWillDismiss();
    // Past days are not pushed to the screen automatically, so reload the day that was logged to
    if (data?.added && date === this.selectedDate) await this.mealService.loadDay(date);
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
    if (this.suppressClick) return;
    this.router.navigate(['/tabs/add-food', this.selectedDate, meal.id]);
  }

  openMeal(meal: Meal): void {
    this.router.navigate(['/tabs/meal', this.selectedDate, meal.id]);
  }

  async toggleComplete(event: Event, meal: Meal): Promise<void> {
    event.stopPropagation();
    if (this.suppressClick) return;
    if (this.openMealId) {
      this.openMealId = null;
      return;
    }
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

  // ── Swipe actions ──
  trackMeal(_: number, meal: Meal): string {
    return meal.id;
  }

  actionsWidth(meal: Meal): number {
    return (meal.items.length ? 2 : 1) * TodayPage.ACTION_W;
  }

  mealOffset(meal: Meal): number {
    if (this.dragMealId === meal.id) return this.dragX;
    return this.openMealId === meal.id ? -this.actionsWidth(meal) : 0;
  }

  onSwipeDown(event: PointerEvent, meal: Meal): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const width = (event.currentTarget as HTMLElement).offsetWidth;
    const base = this.openMealId === meal.id ? -this.actionsWidth(meal) : 0;
    this.swipe = { id: meal.id, x: event.clientX, y: event.clientY, base, axis: null, pointerId: event.pointerId, width, ticked: base !== 0 };
  }

  onSwipeMove(event: PointerEvent, meal: Meal): void {
    const s = this.swipe;
    if (!s || s.id !== meal.id || s.pointerId !== event.pointerId) return;
    const dx = event.clientX - s.x;
    const dy = event.clientY - s.y;
    if (!s.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (s.axis === 'y') { this.swipe = null; return; }
      this.onMealTouchEnd(); // a sideways drag is not a long-press
      (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
      if (this.openMealId && this.openMealId !== meal.id) this.openMealId = null;
      this.dragMealId = meal.id;
    }
    let x = s.base + dx;
    if (x > 0) x = x / 4; // resist past the resting edge
    this.dragX = x;
    const reveal = this.actionsWidth(meal);
    if (!s.ticked && -x >= reveal) {
      s.ticked = true;
      this.tick();
    } else if (s.ticked && -x < reveal * 0.6) {
      s.ticked = false;
    }
  }

  onSwipeEnd(event: PointerEvent, meal: Meal): void {
    const s = this.swipe;
    if (!s || s.id !== meal.id || s.pointerId !== event.pointerId) return;
    this.swipe = null;
    if (s.axis !== 'x') return;
    this.suppressClick = true;
    setTimeout(() => (this.suppressClick = false), 350);
    const x = this.dragX;
    this.dragMealId = null;
    if (event.type !== 'pointercancel' && -x > s.width * 0.62) {
      // Full swipe: go straight to the delete confirm.
      this.openMealId = meal.id;
      this.confirmDeleteMeal(meal);
      return;
    }
    this.openMealId = -x > this.actionsWidth(meal) * 0.45 ? meal.id : null;
  }

  onMealClick(meal: Meal): void {
    if (this.suppressClick) return;
    if (this.openMealId) {
      this.openMealId = null; // a tap on an open row just closes it
      return;
    }
    this.openMeal(meal);
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocPointerDown(event: PointerEvent): void {
    if (!this.openMealId) return;
    const t = event.target as HTMLElement | null;
    if (t?.closest('.swipe.open')) return;
    this.openMealId = null;
    // A tap on another meal row only closes the open one.
    if (t?.closest('.swipe')) {
      this.suppressClick = true;
      setTimeout(() => (this.suppressClick = false), 450);
    }
  }

  async saveMealTemplate(meal: Meal): Promise<void> {
    this.openMealId = null;
    if (!meal.items.length) return;
    try {
      const template: MealTemplate = { id: generateId(), name: meal.name, icon: meal.icon, items: meal.items.map((i) => ({ ...i })) };
      await this.mealService.saveTemplate(template);
      this.success();
      this.toastService.success(`"${meal.name}" saved as a template`);
    } catch {
      this.toastService.error('Could not save the template. Please try again.');
    }
  }

  async confirmDeleteMeal(meal: Meal): Promise<void> {
    if (!meal.items.length) {
      await this.deleteMeal(meal);
      return;
    }
    const kcal = Math.round(calculateMealMacros(meal).calories);
    const n = meal.items.length;
    const day = this.isToday ? 'today' : this.formatDayLabel(this.selectedDate);
    const alert = await this.alertCtrl.create({
      header: `Delete ${meal.name}?`,
      message: `${n} ${n === 1 ? 'item' : 'items'} · ${kcal.toLocaleString()} kcal will be removed from ${day}.`,
      cssClass: 'confirm-alert',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Delete', role: 'destructive', cssClass: 'alert-danger' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role === 'destructive') {
      await this.deleteMeal(meal);
    } else {
      this.openMealId = null;
    }
  }

  private async deleteMeal(meal: Meal): Promise<void> {
    const date = this.selectedDate;
    const index = this.log?.meals.findIndex((m) => m.id === meal.id) ?? -1;
    this.openMealId = null;
    try {
      await this.mealService.removeMeal(date, meal.id);
    } catch {
      this.toastService.error('Could not delete the meal. Please try again.');
      return;
    }
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    this.toastService.success(`${meal.name} deleted`, 5000, {
      label: 'Undo',
      handler: async () => {
        await this.mealService.restoreMeal(date, meal, index < 0 ? Number.MAX_SAFE_INTEGER : index);
        // restoreMeal reloads that day; switch back if the user moved on to another day.
        if (date !== this.selectedDate) await this.mealService.loadDay(this.selectedDate);
        else if (date !== getTodayKey()) await this.mealService.loadDay(date);
      },
    });
    if (date !== getTodayKey()) await this.mealService.loadDay(date);
  }

  private tick(): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => navigator.vibrate?.(8));
  }

  private success(): void {
    Haptics.notification({ type: NotificationType.Success }).catch(() => {});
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

  /** From the water tube: saved after the swipe settles (debounced). */
  setWater(liters: number): void {
    if (this.log) {
      this.log.waterIntake = Math.max(0, Math.round(liters * 100) / 100);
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

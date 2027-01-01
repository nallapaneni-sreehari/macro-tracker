import { Component, HostListener, OnInit, OnDestroy, ViewChild } from '@angular/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { ModalController, Platform } from '@ionic/angular';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { MealService } from '../services/meal.service';
import { AstraPage } from '../astra/astra.page';
import { ScanFoodPage } from '../scan-food/scan-food.page';
import { AddMealSheetComponent, AddMealChoice } from '../components/add-meal-sheet/add-meal-sheet.component';
import { MiloIdeasComponent } from '../components/milo-ideas/milo-ideas.component';
import { ToastService } from '../services/toast.service';
import { DialogService } from '../services/dialog.service';
import { SettingsService } from '../services/settings.service';
import { LogBarComponent } from '../components/log-bar/log-bar.component';
import { JournalEditorComponent } from '../components/journal-editor/journal-editor.component';
import { JournalService } from '../services/journal.service';
import { WidgetPromptService } from '../services/widget-prompt.service';
import { JOURNAL_TAGS, JournalEntry, JournalTag, MOODS, Mood, moodOf } from '../models/journal.model';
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
  @ViewChild(LogBarComponent) logBar?: LogBarComponent;
  @ViewChild(MiloIdeasComponent) miloIdeas?: MiloIdeasComponent;
  log: DailyLog | null = null;
  goals: MacroGoals = { calories: 2000, protein: 150, carbs: 250, fat: 65, fiber: 30 };
  dailyMacros: Macros = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  selectedDate: string = getTodayKey();
  todayKey: string = getTodayKey();
  mealIcons = MEAL_ICONS;
  waterGoal = 3;
  loaded = false;
  calendarOpen = false;

  /** Journal notes for the day shown (null until loaded) and whether its check-in card was hidden. */
  notes: JournalEntry[] | null = null;
  checkinHidden = false;
  readonly moods = MOODS;

  private subs: Subscription[] = [];
  private backSub?: Subscription;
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
    private dialog: DialogService,
    private platform: Platform,
    private modalCtrl: ModalController,
    private router: Router,
    private route: ActivatedRoute,
    private toastService: ToastService,
    private settingsService: SettingsService,
    private journal: JournalService,
    private widgetPrompt: WidgetPromptService
  ) {}

  /** Milo's offer to go on the home screen is showing (it takes the meal-ideas slot). */
  get widgetOffer$() {
    return this.widgetPrompt.offer$;
  }

  ngOnInit(): void {
    this.subs.push(
      this.mealService.currentLog$.subscribe((log) => {
        this.log = log;
        if (log) {
          this.dailyMacros = calculateDailyMacros(log);
        }
      }),
      // A tapped meal reminder opens /tabs/today?date=…&log=Breakfast, also when Today is already open.
      this.route.queryParamMap.subscribe((p) => {
        const meal = p.get('log');
        if (meal) this.openLogFor(meal, p.get('date'));
        // A home screen widget button: /tabs/today?date=…&widget=voice|scan|type
        const w = p.get('widget');
        if (w === 'voice' || w === 'scan' || w === 'type') this.openFromWidget(w, p.get('date'));
      }),
      this.mealService.goals$.subscribe((g) => (this.goals = g)),
      this.settingsService.settings$.subscribe((st) => (this.waterGoal = st.waterGoal || 3)),
      this.waterUpdate$.pipe(debounceTime(800)).subscribe(({ date, liters }) => {
        this.mealService.updateWater(date, liters);
      }),
      this.journal.changed$.subscribe((date) => {
        if (date === this.selectedDate) this.notes = this.journal.cached(date) ?? this.notes;
      })
    );
    // Back closes a swiped-open meal row before anything else.
    this.backSub = this.platform.backButton.subscribeWithPriority(50, (next) => {
      if (this.openMealId) this.openMealId = null;
      else next();
    });
  }

  /** Open the log bar for a meal, on the day the reminder was about. */
  private async openLogFor(meal: string, date: string | null): Promise<void> {
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= getTodayKey() && date !== this.selectedDate) {
      this.selectedDate = date;
      this.todayKey = getTodayKey();
      this.loadNotes();
      await this.mealService.loadDay(date);
    }
    setTimeout(() => this.logBar?.openFor(meal), 350); // after the page and bar have rendered
  }

  /** Speak, Scan or the log bar's text on a home screen widget: today, then that. */
  private async openFromWidget(what: 'voice' | 'scan' | 'type', date: string | null): Promise<void> {
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    const today = getTodayKey();
    if ((date || today) !== this.selectedDate) {
      this.selectedDate = today;
      this.todayKey = today;
      this.loadNotes();
      await this.mealService.loadDay(today);
    }
    setTimeout(() => {
      if (what === 'scan') void this.openScan();
      else if (what === 'voice') void this.logBar?.startListening();
      else this.logBar?.startTyping();
    }, 350);
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
    this.backSub?.unsubscribe();
  }

  ionViewWillLeave(): void {
    this.openMealId = null;
    this.logBar?.close();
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
    this.loadNotes();
    await this.mealService.loadDay(this.selectedDate);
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

  /** Switching days doesn't block the screen: the day fills in when it arrives. */
  async onDateChange(): Promise<void> {
    this.loadNotes();
    await this.mealService.loadDay(this.selectedDate);
  }

  // ───────────── Journal check-in ─────────────

  /** The day's notes: what's loaded already at once, then the stored copy. */
  private loadNotes(): void {
    const date = this.selectedDate;
    this.notes = this.journal.cached(date) ?? null;
    this.checkinHidden = hiddenCheckins().includes(date);
    this.journal.day(date).then(
      (list) => { if (date === this.selectedDate) this.notes = list; },
      () => { if (date === this.selectedDate && !this.notes) this.notes = []; },
    );
  }

  /** The newest note of the day, shown on the card. */
  get latestNote(): JournalEntry | null {
    return this.notes?.length ? this.notes[this.notes.length - 1] : null;
  }

  noteMood(e: JournalEntry | null): Mood | undefined {
    return moodOf(e?.mood);
  }

  noteTags(e: JournalEntry): JournalTag[] {
    return JOURNAL_TAGS.filter((t) => e.tags.includes(t.id));
  }

  noteTime(e: JournalEntry): string {
    return new Date(e.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  /** "How's your day going?" today, "How was Friday?" for past days. */
  get checkinQuestion(): string {
    if (this.isToday) return "How's your day going?";
    return `How was ${this.dayTitle === 'Yesterday' ? 'yesterday' : this.dayTitle}?`;
  }

  /** Write a note for the day shown; a face tapped on the card comes along as the mood. */
  async writeNote(entry?: JournalEntry, startMood?: number): Promise<void> {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    const modal = await this.modalCtrl.create({
      component: JournalEditorComponent,
      componentProps: { date: this.selectedDate, entry, startMood, kcal: this.dailyMacros.calories },
    });
    await modal.present();
  }

  openJournal(): void {
    this.router.navigate(['/tabs/journal']);
  }

  /** Hide the card for this day only (it comes back the next day). */
  hideCheckin(): void {
    const date = this.selectedDate;
    setHiddenCheckins([...hiddenCheckins().filter((d) => d !== date), date]);
    this.checkinHidden = true;
    this.toastService.info(this.isToday ? 'Check-in hidden for today' : `Check-in hidden for ${this.dayTitle === 'Yesterday' ? 'yesterday' : this.dayTitle}`, {
      detail: 'Your journal is still one tap away, top right.',
      icon: 'eye-off-outline',
      action: {
        label: 'Undo',
        handler: () => {
          setHiddenCheckins(hiddenCheckins().filter((d) => d !== date));
          if (date === this.selectedDate) this.checkinHidden = false;
        },
      },
    });
  }

  goDay(offset: number): void {
    const d = new Date(this.selectedDate + 'T00:00:00');
    d.setDate(d.getDate() + offset);
    this.selectedDate = toDateKey(d);
    this.todayKey = getTodayKey();
    this.onDateChange();
  }

  /** A day tapped in the calendar sheet: go there and close the sheet. */
  onCalendarPick(event: Event): void {
    const value = (event as CustomEvent).detail?.value;
    const date = typeof value === 'string' ? value.slice(0, 10) : '';
    if (date) this.pickDate(date);
  }

  pickDate(date: string): void {
    this.calendarOpen = false;
    this.todayKey = getTodayKey();
    if (date === this.selectedDate) return;
    this.selectedDate = date > this.todayKey ? this.todayKey : date;
    this.onDateChange();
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
        miloIdeas: this.isToday ? this.miloIdeas?.summary ?? null : null,
      },
      cssClass: 'add-meal-sheet-modal',
      breakpoints: [0, 1],
      initialBreakpoint: 1,
      handle: true,
    });
    await modal.present();

    const { data, role } = await modal.onWillDismiss<AddMealChoice>();
    if (role === 'milo') {
      this.widgetPrompt.hideOffer(); // Milo's ideas need the slot back
      await this.miloIdeas?.reveal();
      return;
    }
    if (role !== 'add' || !data) return;

    try {
      if (data.kind === 'template') {
        await this.mealService.applyTemplate(date, data.template);
        this.toastService.success(`${data.template.name} added to ${this.dayWord(date)}`);
      } else {
        await this.mealService.addMeal(date, data.name, data.icon);
        this.toastService.success(`${data.name} added to ${this.dayWord(date)}`);
      }
    } catch {
      this.toastService.error("Couldn't add the meal", { detail: 'Check your connection and try again' });
    }
  }

  /** "today", "yesterday" or "Thu 17 Dec", for toasts about a day. */
  private dayWord(date: string): string {
    if (date === getTodayKey()) return 'today';
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (date === toDateKey(y)) return 'yesterday';
    return this.formatDayLabel(date);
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
    const template: MealTemplate = { id: generateId(), name: meal.name, icon: meal.icon, items: meal.items.map((i) => ({ ...i })) };
    // Answer the tap at once: the save keeps a copy on the phone first, and only a failure
    // there throws (a slow or missing network does not), so the toast is swapped for an error then.
    const toast = this.toastService.success(`${meal.name} saved as a template`, { icon: 'bookmark-outline' });
    try {
      await this.mealService.saveTemplate(template);
    } catch {
      this.toastService.dismiss(toast);
      this.toastService.error("Couldn't save the template", { action: { label: 'Retry', handler: () => this.saveMealTemplate(meal) } });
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
    const ok = await this.dialog.confirm({
      title: `Delete ${meal.name}?`,
      message: `${n} ${n === 1 ? 'item' : 'items'} · ${kcal.toLocaleString()} kcal will be removed from ${day}.`,
      danger: true,
    });
    if (ok) {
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
      this.toastService.error("Couldn't delete the meal", { action: { label: 'Retry', handler: () => this.deleteMeal(meal) } });
      return;
    }
    const n = meal.items.length;
    this.toastService.success(`${meal.name} deleted`, {
      detail: n ? `${n} ${n === 1 ? 'item' : 'items'} · ${Math.round(calculateMealMacros(meal).calories).toLocaleString()} kcal` : undefined,
      icon: 'trash-outline',
      action: { label: 'Undo', handler: async () => {
        await this.mealService.restoreMeal(date, meal, index < 0 ? Number.MAX_SAFE_INTEGER : index);
        // restoreMeal reloads that day; switch back if the user moved on to another day.
        if (date !== this.selectedDate) await this.mealService.loadDay(this.selectedDate);
        else if (date !== getTodayKey()) await this.mealService.loadDay(date);
      } },
    });
    if (date !== getTodayKey()) await this.mealService.loadDay(date);
  }

  private tick(): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => navigator.vibrate?.(8));
  }


  async renameMeal(meal: Meal): Promise<void> {
    const name = await this.dialog.prompt({ title: 'Rename meal', value: meal.name, placeholder: 'Meal name', maxlength: 40 });
    if (name && name !== meal.name) {
      this.mealService.renameMeal(this.selectedDate, meal.id, name, meal.icon);
    }
  }

  async setWaterCustom(): Promise<void> {
    const goal = this.waterGoal;
    const value = await this.dialog.prompt({
      title: 'Set water intake',
      message: `Total for ${this.isToday ? 'today' : this.formatDayLabel(this.selectedDate)} · goal ${goal} L`,
      icon: 'water-outline',
      value: this.log?.waterIntake ?? 0,
      placeholder: 'e.g. 2.5',
      inputMode: 'decimal',
      suffix: 'L',
      chips: [1, 1.5, 2, 2.5, 3].filter((v) => v !== goal).concat(goal).sort((a, b) => a - b)
        .map((v) => ({ label: `${v} L`, value: String(v) })),
    });
    const val = value === null ? NaN : parseFloat(value);
    if (!isNaN(val) && val >= 0 && this.log) {
      this.log.waterIntake = Math.round(val * 100) / 100;
      this.waterUpdate$.next({ date: this.selectedDate, liters: this.log.waterIntake });
    }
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

const HIDDEN_KEY = 'mt_checkin_hidden';

/** Days whose check-in card was hidden (kept on this device, the last 60). */
function hiddenCheckins(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function setHiddenCheckins(dates: string[]): void {
  localStorage.setItem(HIDDEN_KEY, JSON.stringify(dates.slice(-60)));
}

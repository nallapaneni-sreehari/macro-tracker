import { Component, OnInit, OnDestroy } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { DialogService } from '../services/dialog.service';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { SettingsService } from '../services/settings.service';
import { StorageService } from '../services/storage.service';
import { ToastService } from '../services/toast.service';
import { MealService } from '../services/meal.service';
import { AuthService } from '../services/auth.service';
import { PushService, PushState } from '../services/push.service';
import { WidgetPromptService } from '../services/widget-prompt.service';
import { WidgetsSheetComponent } from '../components/widget-prompt/widgets-sheet.component';
import { AppUpdateService } from '../services/app-update.service';
import { IDLE_UPDATE, UpdateState, percent } from '../models/app-update';
import {
  UserProfile,
  AppSettings,
  ThemeMode,
  ColorMode,
  Gender,
  ActivityLevel,
  WeightUnit,
  HeightUnit,
  MEAL_ICONS,
  THEME_OPTIONS,
  DEFAULT_PROFILE,
  DEFAULT_SETTINGS,
  DEFAULT_MEAL_REMINDERS,
  WATER_REMINDER_OPTIONS,
  remindersOn,
  EmailPrefs,
  EMAIL_PREFS_KEY,
  resolveEmailPrefs,
  waterReminderEvery,
  estimateBMR,
  estimateTDEE,
  profileWeightKg,
  profileHeightCm,
} from '../models/nutrition.model';

type SheetKind = 'profile' | 'age' | 'gender' | 'weight' | 'height' | 'activity' | 'water' | 'meals' | 'nutrients' | 'theme' | 'mode' | 'reminders' | 'emails';
type NutrientKey = 'showFiber' | 'showSugar' | 'showSodium';

interface Option<T> { value: T; label: string; hint?: string; }

const LBS_PER_KG = 2.20462;
const CM_PER_FT = 30.48;

/**
 * Settings: grouped list + detail sheets. Every change autosaves (debounced) and
 * confirms with a small "Saved" pill; there are no Save buttons.
 */
@Component({
  selector: 'app-settings',
  templateUrl: './settings.page.html',
  styleUrls: ['./settings.page.scss'],
  standalone: false,
})
export class SettingsPage implements OnInit, OnDestroy {
  profile: UserProfile = { ...DEFAULT_PROFILE };
  settings: AppSettings = { ...DEFAULT_SETTINGS };
  email = '';

  sheet: SheetKind | null = null;
  sheetOpen = false;
  savedVisible = false;

  readonly mealOptions = Object.keys(MEAL_ICONS).filter((k) => k !== 'Custom');
  readonly themeOptions = THEME_OPTIONS;
  readonly genderOptions: Option<Gender>[] = [
    { value: 'male', label: 'Male' },
    { value: 'female', label: 'Female' },
    { value: 'other', label: 'Other' },
    { value: 'prefer-not-to-say', label: 'Prefer not to say' },
  ];
  readonly activityOptions: Option<ActivityLevel>[] = [
    { value: 'sedentary', label: 'Sedentary', hint: 'Desk job, little exercise' },
    { value: 'light', label: 'Lightly active', hint: '1–3 workouts a week' },
    { value: 'moderate', label: 'Moderately active', hint: '3–5 workouts a week' },
    { value: 'active', label: 'Active', hint: '6–7 workouts a week' },
    { value: 'very-active', label: 'Very active', hint: 'Athlete or physical job' },
  ];
  readonly modeOptions: (Option<ColorMode> & { icon: string })[] = [
    { value: 'system', label: 'System', hint: "Match your phone's setting", icon: 'phone-portrait-outline' },
    { value: 'light', label: 'Light', hint: 'Always light', icon: 'sunny-outline' },
    { value: 'dark', label: 'Dark', hint: 'Always dark', icon: 'moon-outline' },
  ];
  readonly nutrientOptions: { key: NutrientKey; label: string; icon: string; tone: string }[] = [
    { key: 'showFiber', label: 'Fiber', icon: 'leaf-outline', tone: 'fiber' },
    { key: 'showSugar', label: 'Sugar', icon: 'cube-outline', tone: 'carbs' },
    { key: 'showSodium', label: 'Sodium', icon: 'water-outline', tone: 'protein' },
  ];
  private subs: Subscription[] = [];
  private profileSave$ = new Subject<void>();
  private settingsSave$ = new Subject<void>();
  private savedTimer?: ReturnType<typeof setTimeout>;
  // Edit counters: while local edits are newer than the last save, ignore service
  // emissions so an in-flight save can't overwrite values the user just changed.
  private profileEdits = 0;
  private profileSavedAt = 0;
  private settingsEdits = 0;
  private settingsSavedAt = 0;
  private repeatTimer?: ReturnType<typeof setTimeout>;

  /** Meal reminders: whether this device can get them, and work in progress. */
  pushState: PushState = 'unsupported';
  pushBusy = false;
  testing = false;
  private readonly reminderMeals = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];
  readonly waterOptions = WATER_REMINDER_OPTIONS;

  constructor(
    private settingsService: SettingsService,
    private storageService: StorageService,
    private dialog: DialogService,
    private toastService: ToastService,
    private modalCtrl: ModalController,
    private authService: AuthService,
    private mealService: MealService,
    private pushService: PushService,
    readonly widgetPrompt: WidgetPromptService,
    readonly appUpdate: AppUpdateService,
  ) {}

  /** In-app updates (Android): the update's progress, for the App section. */
  update: UpdateState = IDLE_UPDATE;
  checkingUpdate = false;

  get appVersion(): string {
    return this.appUpdate.installedName;
  }

  get updateLabel(): string {
    const u = this.update;
    const v = u.release?.versionName || '';
    switch (u.stage) {
      case 'downloading': return `Downloading ${percent(u.downloaded, u.total)}%`;
      case 'ready':
      case 'permission': return `Install ${v}`;
      case 'available':
      case 'error': return `Update to ${v}`;
      default: return this.checkingUpdate ? 'Checking…' : 'Up to date';
    }
  }

  /** Check for updates: opens the What's new page when there is one. */
  async checkUpdates(): Promise<void> {
    if (this.checkingUpdate) return;
    if (this.update.stage !== 'idle') {
      await this.appUpdate.openPage('update');
      return;
    }
    this.checkingUpdate = true;
    try {
      const r = await this.appUpdate.checkNow();
      if (r === 'latest') this.toastService.success("You're on the latest version", { detail: `MacroTracker ${this.appVersion}`, icon: 'checkmark-circle-outline' });
      if (r === 'offline') this.toastService.error("Couldn't check for updates", { detail: "Try again when you're online" });
    } finally {
      this.checkingUpdate = false;
    }
  }

  /** Both home screen widgets, with an Add button each. */
  openWidgets(): void {
    void WidgetsSheetComponent.open(this.modalCtrl);
  }

  ngOnInit(): void {
    this.email = this.storageService.getUserEmail() || '';
    void this.loadEmailPrefs();
    this.subs.push(
      this.settingsService.profile$.subscribe((p) => {
        if (this.profileEdits === this.profileSavedAt) this.profile = { ...p };
      }),
      this.settingsService.settings$.subscribe((s) => {
        if (this.settingsEdits === this.settingsSavedAt) this.settings = { ...s, defaultMeals: [...(s.defaultMeals || [])] };
      }),
      this.profileSave$.pipe(debounceTime(600)).subscribe(() => this.persistProfile()),
      this.settingsSave$.pipe(debounceTime(400)).subscribe(() => this.persistSettings()),
    );
    this.refreshPushState();
    this.subs.push(this.appUpdate.state$.subscribe((u) => (this.update = u)));
  }

  /** Permission can change in the phone's settings while the app is in the background. */
  ionViewWillEnter(): void {
    this.refreshPushState();
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
    this.stopRepeat();
    clearTimeout(this.savedTimer);
  }

  // ── Display helpers ──

  get displayName(): string {
    return this.profile.name?.trim() || this.email.split('@')[0] || 'Your profile';
  }

  get initials(): string {
    const source = this.profile.name?.trim() || this.email;
    const parts = source.split(/[\s@._-]+/).filter(Boolean);
    return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
  }

  get genderLabel(): string {
    return this.genderOptions.find((g) => g.value === this.profile.gender)?.label || 'Not set';
  }

  get activityLabel(): string {
    return this.activityOptions.find((a) => a.value === this.profile.activityLevel)?.label || 'Not set';
  }

  get weightLabel(): string {
    return this.profile.weight ? `${this.profile.weight} ${this.profile.weightUnit}` : 'Not set';
  }

  get heightLabel(): string {
    const h = this.profile.height;
    if (!h) return 'Not set';
    if (this.profile.heightUnit === 'cm') return `${h} cm`;
    const totalIn = Math.round(h * 12);
    return `${Math.floor(totalIn / 12)}′${totalIn % 12}″`;
  }

  get nutrientsLabel(): string {
    const on = this.nutrientOptions.filter((n) => this.settings[n.key]).map((n) => n.label);
    return on.length ? on.join(', ') : 'None';
  }

  get themeName(): string {
    return this.themeOptions.find((t) => t.id === this.settings.theme)?.name || '';
  }

  get themeGradient(): string {
    return this.themeOptions.find((t) => t.id === this.settings.theme)?.gradient || '';
  }

  get colorMode(): ColorMode {
    return this.settings.colorMode || 'system';
  }

  get modeLabel(): string {
    return this.modeOptions.find((m) => m.value === this.colorMode)?.label || 'System';
  }

  /** Midnight OLED only has a dark palette, so the mode has no visible effect with it. */
  get modeLocked(): boolean {
    return this.settings.theme === 'midnight';
  }

  get profileComplete(): boolean {
    return !!(this.profile.age && this.profile.weight && this.profile.height);
  }

  // ── Estimates (shared Mifflin-St Jeor helpers in the model) ──

  get estimatedBMR(): number | null {
    return estimateBMR(this.profile);
  }

  get estimatedTDEE(): number | null {
    return estimateTDEE(this.profile);
  }

  get bmi(): string | null {
    const kg = profileWeightKg(this.profile), cm = profileHeightCm(this.profile);
    if (!kg || !cm) return null;
    return (kg / ((cm / 100) ** 2)).toFixed(1);
  }

  // ── Meal reminders ──

  get remindersLabel(): string {
    if (this.pushState === 'blocked') return 'Blocked';
    if (!this.remindersOn) return 'Off';
    const n = this.trackedReminderMeals.filter((m) => this.reminderTime(m)).length;
    const parts = [n ? `${n} ${n === 1 ? 'meal' : 'meals'}` : '', this.waterEvery ? 'water' : ''].filter(Boolean);
    return parts.length ? parts.join(' + ') : 'On';
  }

  // ── Emails ──

  emailPrefs: EmailPrefs = resolveEmailPrefs(null);
  emailBusy = false;

  get emailsLabel(): string {
    const { weekly, nudges } = this.emailPrefs;
    return weekly && nudges ? 'On' : weekly ? 'Weekly only' : nudges ? 'Milo\'s notes only' : 'Off';
  }

  async loadEmailPrefs(): Promise<void> {
    this.emailPrefs = resolveEmailPrefs(await this.storageService.get<EmailPrefs>(EMAIL_PREFS_KEY).catch(() => null));
  }

  /** Flip one: read the latest first (an unsubscribe link may have changed the other one). */
  async toggleEmail(kind: keyof EmailPrefs): Promise<void> {
    if (this.emailBusy) return;
    this.emailBusy = true;
    try {
      await this.loadEmailPrefs();
      const next = { ...this.emailPrefs, [kind]: !this.emailPrefs[kind] };
      this.emailPrefs = next;
      await this.storageService.set(EMAIL_PREFS_KEY, next);
      this.flashSaved();
    } catch {
      this.toastService.error("Email settings weren't saved", { detail: 'Check your connection and try again.' });
      await this.loadEmailPrefs();
    } finally {
      this.emailBusy = false;
    }
  }

  get remindersOn(): boolean {
    return remindersOn(this.settings);
  }

  get waterEvery(): number | null {
    return waterReminderEvery(this.settings);
  }

  setWaterEvery(value: number | null): void {
    if (value !== this.waterEvery) this.setSetting({ waterReminderEvery: value });
  }

  /** Reminders are offered for the standard meals the user tracks. */
  get trackedReminderMeals(): string[] {
    return this.reminderMeals.filter((m) => this.settings.defaultMeals.includes(m));
  }

  mealIcon(meal: string): string {
    return MEAL_ICONS[meal] || 'restaurant-outline';
  }

  reminderTime(meal: string): string | null {
    const r = this.settings.mealReminders;
    return r && meal in r ? r[meal] : DEFAULT_MEAL_REMINDERS[meal] ?? null;
  }

  /** "10:30" → "10:30 AM" in the phone's own format. */
  timeLabel(hhmm: string | null): string {
    if (!hhmm) return '';
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  toggleMealReminder(meal: string): void {
    this.setReminder(meal, this.reminderTime(meal) ? null : DEFAULT_MEAL_REMINDERS[meal] || '17:30');
  }

  setReminderTime(meal: string, value: string): void {
    if (/^\d{2}:\d{2}$/.test(value)) this.setReminder(meal, value);
  }

  private setReminder(meal: string, time: string | null): void {
    this.setSetting({ mealReminders: { ...DEFAULT_MEAL_REMINDERS, ...(this.settings.mealReminders || {}), [meal]: time } });
  }

  async toggleReminders(): Promise<void> {
    if (this.pushBusy) return;
    this.pushBusy = true;
    try {
      const on = !this.remindersOn;
      if (this.pushState === 'unsupported') {
        // Web: only the account setting changes; the phone app picks it up.
        this.setSetting({ remindersEnabled: on });
        this.toastService.info(on ? 'Reminders on' : 'Reminders off', { detail: on ? 'On your Android phone' : undefined, icon: on ? 'notifications-outline' : 'notifications-off-outline' });
        return;
      }
      if (!on) {
        await this.pushService.disable();
        this.toastService.info('Reminders off', { icon: 'notifications-off-outline' });
      } else if ((await this.pushService.enable()) === 'on') {
        this.toastService.success('Reminders on', { detail: 'Only when a meal is empty or you\'re behind on water', icon: 'notifications-outline' });
      }
      // The service saved the switch; keep this page's copy in step without another save.
      this.settings = { ...this.settings, remindersEnabled: remindersOn(this.settingsService.settings$.value) };
      await this.refreshPushState();
    } finally {
      this.pushBusy = false;
    }
  }

  async sendTest(): Promise<void> {
    if (this.testing) return;
    this.testing = true;
    try {
      const r = await this.pushService.sendTest();
      if (r === 'sent') this.toastService.success('Test sent', { detail: 'It should arrive in a few seconds', icon: 'paper-plane-outline' });
      else if (r === 'no-devices') this.toastService.warning("This phone isn't registered yet", { detail: 'Turn reminders off and on again' });
      else this.toastService.error("Couldn't send a test", { detail: 'Try again in a minute' });
    } finally {
      this.testing = false;
    }
  }

  private async refreshPushState(): Promise<void> {
    this.pushState = await this.pushService.state().catch((): PushState => 'unsupported');
  }

  // ── Sheets ──

  openSheet(kind: SheetKind): void {
    // Give empty numeric fields a sensible starting point so the stepper is usable.
    if (kind === 'age' && !this.profile.age) this.setProfile({ age: 25 });
    if (kind === 'weight' && !this.profile.weight) this.setProfile({ weight: this.profile.weightUnit === 'kg' ? 70 : 155 });
    if (kind === 'height' && !this.profile.height) this.setProfile({ height: this.profile.heightUnit === 'cm' ? 170 : 5.58 });
    if (kind === 'emails') void this.loadEmailPrefs();
    this.sheet = kind;
    this.sheetOpen = true;
  }

  closeSheet(): void {
    this.sheetOpen = false;
  }

  onSheetDismissed(): void {
    this.sheetOpen = false;
    this.sheet = null;
  }

  // ── Profile edits (autosave) ──

  step(field: 'age' | 'weight' | 'height' | 'water', direction: 1 | -1): void {
    switch (field) {
      case 'age':
        this.setProfile({ age: this.clamp((this.profile.age || 25) + direction, 13, 100) });
        break;
      case 'weight': {
        const [min, max] = this.profile.weightUnit === 'kg' ? [25, 300] : [55, 660];
        this.setProfile({ weight: this.clamp(Math.round((this.profile.weight || 70) + direction), min, max) });
        break;
      }
      case 'height':
        if (this.profile.heightUnit === 'cm') {
          this.setProfile({ height: this.clamp(Math.round((this.profile.height || 170) + direction), 100, 250) });
        } else {
          const inches = this.clamp(Math.round((this.profile.height || 5.58) * 12) + direction, 39, 98);
          this.setProfile({ height: Math.round((inches / 12) * 1000) / 1000 });
        }
        break;
      case 'water':
        this.setSetting({ waterGoal: this.clamp(Math.round(((this.settings.waterGoal || 3) + direction * 0.25) * 4) / 4, 0.5, 8) });
        break;
    }
  }

  /** Press-and-hold on a stepper button repeats the step (fast scrolling through values). */
  startRepeat(field: 'age' | 'weight' | 'height' | 'water', direction: 1 | -1, event: Event): void {
    event.preventDefault();
    this.stopRepeat();
    this.step(field, direction);
    const tick = (delay: number) => {
      this.repeatTimer = setTimeout(() => {
        this.step(field, direction);
        tick(Math.max(50, delay * 0.85));
      }, delay);
    };
    tick(400);
  }

  stopRepeat(): void {
    clearTimeout(this.repeatTimer);
    this.repeatTimer = undefined;
  }

  setWeightUnit(unit: WeightUnit): void {
    if (unit === this.profile.weightUnit) return;
    const w = this.profile.weight;
    const converted = w ? Math.round(unit === 'lbs' ? w * LBS_PER_KG : w / LBS_PER_KG) : w;
    this.setProfile({ weightUnit: unit, weight: converted });
  }

  setHeightUnit(unit: HeightUnit): void {
    if (unit === this.profile.heightUnit) return;
    const h = this.profile.height;
    const converted = h
      ? unit === 'ft' ? Math.round((h / CM_PER_FT) * 12) / 12 : Math.round(h * CM_PER_FT)
      : h;
    this.setProfile({ heightUnit: unit, height: converted ? Math.round(converted * 1000) / 1000 : converted });
  }

  setGender(gender: Gender): void {
    this.setProfile({ gender });
  }

  setActivity(activityLevel: ActivityLevel): void {
    this.setProfile({ activityLevel });
  }

  setName(name: string): void {
    this.setProfile({ name: (name || '').trim().slice(0, 60) });
  }

  private setProfile(patch: Partial<UserProfile>): void {
    this.profile = { ...this.profile, ...patch };
    this.profileEdits++;
    this.profileSave$.next();
  }

  private async persistProfile(): Promise<void> {
    const version = this.profileEdits;
    try {
      await this.settingsService.saveProfile({ ...this.profile, email: this.email || this.profile.email });
      this.profileSavedAt = version;
      this.flashSaved();
    } catch {
      this.toastService.error("Couldn't save your profile", { detail: 'Check your connection', action: { label: 'Retry', handler: () => this.persistProfile() } });
    }
  }

  // ── App settings (autosave) ──

  isDefaultMeal(meal: string): boolean {
    return this.settings.defaultMeals.includes(meal);
  }

  toggleDefaultMeal(meal: string): void {
    const meals = this.isDefaultMeal(meal)
      ? this.settings.defaultMeals.filter((m) => m !== meal)
      : [...this.settings.defaultMeals, meal];
    this.setSetting({ defaultMeals: meals });
  }

  toggleNutrient(key: NutrientKey): void {
    this.setSetting({ [key]: !this.settings[key] } as Partial<AppSettings>);
  }

  async selectTheme(themeId: ThemeMode): Promise<void> {
    if (themeId === this.settings.theme) return;
    this.settings = { ...this.settings, theme: themeId };
    await this.settingsService.updateTheme(themeId);
    this.flashSaved();
  }

  setColorMode(mode: ColorMode): void {
    if (mode === this.colorMode) return;
    // Apply instantly; the debounced save persists it.
    this.settingsService.applyTheme(this.settings.theme, mode);
    this.setSetting({ colorMode: mode });
  }

  private setSetting(patch: Partial<AppSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.settingsEdits++;
    this.settingsSave$.next();
  }

  private async persistSettings(): Promise<void> {
    const version = this.settingsEdits;
    try {
      await this.settingsService.saveSettings(this.settings);
      this.settingsSavedAt = version;
      this.flashSaved();
    } catch {
      this.toastService.error("Couldn't save your settings", { detail: 'Check your connection', action: { label: 'Retry', handler: () => this.persistSettings() } });
    }
  }

  private flashSaved(): void {
    this.savedVisible = true;
    clearTimeout(this.savedTimer);
    this.savedTimer = setTimeout(() => (this.savedVisible = false), 1400);
  }

  // ── Account ──

  async logout(): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'Log out?',
      message: "You'll need to verify your email again to sign back in.",
      icon: 'log-out-outline',
      confirmText: 'Log out',
    });
    if (!ok) return;
    await this.pushService.signOut(); // this phone stops getting the account's reminders
    await this.authService.clearSession();
    // Nothing of this account stays on the phone (the server keeps it all), and
    // the app starts fresh: every screen and service forgets it, then shows sign-in.
    await this.storageService.wipeLocal().catch(() => undefined);
    window.location.replace('/');
  }

  async exportData(): Promise<void> {
    const json = await this.dialog.withLoading('Exporting your data', () => this.settingsService.exportData(), 'Takes a few seconds', 'download-outline');
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `macrotracker-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.toastService.success('Export saved', { detail: a.download, icon: 'download-outline' });
  }

  /** Sample meals for trying out History and Trends; never overwrites real days. */
  async sampleDataMenu(): Promise<void> {
    const action = await this.dialog.choose<'add' | 'remove'>({
      title: 'Sample data',
      message: 'Example meals on empty days, so History and Trends have something to show. Your own logs are never changed.',
      icon: 'sparkles-outline',
      options: [
        { value: 'add', label: 'Add sample data', icon: 'sparkles-outline', detail: 'Fills empty days in the last 60' },
        { value: 'remove', label: 'Remove sample data', icon: 'trash-outline', detail: 'Only the example meals', danger: true },
      ],
    });
    if (action) await this.runSampleData(action);
  }

  private async runSampleData(action: 'add' | 'remove'): Promise<void> {
    try {
      const n = await this.dialog.withLoading(
        action === 'add' ? 'Adding sample meals' : 'Removing sample meals',
        () => (action === 'add' ? this.mealService.addSampleData(60) : this.mealService.removeSampleData()),
        'Takes a few seconds',
        'sparkles-outline',
      );
      const days = `${n} ${n === 1 ? 'day' : 'days'}`;
      if (!n) this.toastService.info(action === 'add' ? 'No empty days left to fill' : 'No sample data to remove');
      else this.toastService.success(action === 'add' ? 'Sample data added' : 'Sample data removed', {
        detail: action === 'add' ? `Example meals on ${days}` : `Cleared from ${days}`,
        icon: 'sparkles-outline',
      });
    } catch {
      this.toastService.error(action === 'add' ? "Couldn't add sample data" : "Couldn't remove sample data", { action: { label: 'Retry', handler: () => this.runSampleData(action) } });
    }
  }

  async clearAllData(): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'Delete all data?',
      message: 'All your meals, history, goals and settings are deleted for good. This can\'t be undone.',
      confirmText: 'Delete everything',
      danger: true,
    });
    if (!ok) return;
    try {
      await this.dialog.withLoading('Deleting your data', () => this.settingsService.clearAllData(), 'Takes a few seconds', 'trash-outline');
      await this.pushService.refresh().catch(() => undefined); // settings are back to defaults (reminders on): register this phone again
      await this.refreshPushState();
      this.toastService.success('All data deleted', { icon: 'trash-outline' });
    } catch {
      this.toastService.error("Couldn't delete your data", { action: { label: 'Retry', handler: () => this.clearAllData() } });
    }
  }

  private clamp(n: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, n));
  }
}

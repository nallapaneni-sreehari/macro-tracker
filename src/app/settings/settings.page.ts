import { Component, OnInit, OnDestroy } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { DialogService } from '../services/dialog.service';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { SettingsService } from '../services/settings.service';
import { StorageService } from '../services/storage.service';
import { ToastService } from '../services/toast.service';
import { MealService } from '../services/meal.service';
import { LoginPage } from '../login/login.page';
import { AuthService } from '../services/auth.service';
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
  estimateBMR,
  estimateTDEE,
  profileWeightKg,
  profileHeightCm,
} from '../models/nutrition.model';

type SheetKind = 'profile' | 'age' | 'gender' | 'weight' | 'height' | 'activity' | 'water' | 'meals' | 'nutrients' | 'theme' | 'mode';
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

  constructor(
    private settingsService: SettingsService,
    private storageService: StorageService,
    private dialog: DialogService,
    private toastService: ToastService,
    private modalCtrl: ModalController,
    private authService: AuthService,
    private mealService: MealService,
  ) {}

  ngOnInit(): void {
    this.email = this.storageService.getUserEmail() || '';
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

  // ── Sheets ──

  openSheet(kind: SheetKind): void {
    // Give empty numeric fields a sensible starting point so the stepper is usable.
    if (kind === 'age' && !this.profile.age) this.setProfile({ age: 25 });
    if (kind === 'weight' && !this.profile.weight) this.setProfile({ weight: this.profile.weightUnit === 'kg' ? 70 : 155 });
    if (kind === 'height' && !this.profile.height) this.setProfile({ height: this.profile.heightUnit === 'cm' ? 170 : 5.58 });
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
    await this.authService.clearSession();
    const modal = await this.modalCtrl.create({
      component: LoginPage,
      backdropDismiss: false,
      cssClass: 'login-modal-fullscreen',
    });
    await modal.present();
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
      this.toastService.success('All data deleted', { icon: 'trash-outline' });
    } catch {
      this.toastService.error("Couldn't delete your data", { action: { label: 'Retry', handler: () => this.clearAllData() } });
    }
  }

  private clamp(n: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, n));
  }
}

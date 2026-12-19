import { Component, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { MealService } from '../services/meal.service';
import { SettingsService } from '../services/settings.service';
import { ToastService } from '../services/toast.service';
import {
  DEFAULT_PROFILE,
  DietStyle,
  GoalObjective,
  GoalPace,
  GoalPlan,
  MacroGoals,
  UserProfile,
  estimateTDEE,
  profileWeightKg,
} from '../models/nutrition.model';

type Macro = 'protein' | 'carbs' | 'fat';
interface Split { protein: number; carbs: number; fat: number; } // % of calories, sums to 100

const KCAL_PER_G: Record<Macro, number> = { protein: 4, carbs: 4, fat: 9 };
const KCAL_PER_KG = 7700;            // energy in ~1 kg of body fat
const FALLBACK_BURN = 2000;          // used until the profile has age/weight/height
const MIN_CALORIES = 1200;
const MAX_DEFICIT = 0.25;            // never recommend more than 25% below burn

/**
 * Goals: a plan builder. Pick an objective, then a pace; calories and macros are
 * calculated from the user's daily burn (Settings profile) and always add up.
 * Every change autosaves.
 */
@Component({
  selector: 'app-goals',
  templateUrl: './goals.page.html',
  styleUrls: ['./goals.page.scss'],
  standalone: false,
})
export class GoalsPage implements OnInit, OnDestroy {
  goals: MacroGoals = { calories: 2000, protein: 150, carbs: 250, fat: 65, fiber: 30 };
  profile: UserProfile = { ...DEFAULT_PROFILE };
  sheetOpen = false;
  savedVisible = false;

  readonly objectives: { id: GoalObjective; label: string; hint: string; icon: string }[] = [
    { id: 'lose', label: 'Lose fat', hint: 'Eat below your burn', icon: 'trending-down-outline' },
    { id: 'maintain', label: 'Maintain', hint: 'Eat what you burn', icon: 'pause-outline' },
    { id: 'gain', label: 'Build muscle', hint: 'Small surplus, high protein', icon: 'barbell-outline' },
    { id: 'recomp', label: 'Recomp', hint: 'Maintain, high protein', icon: 'sync-outline' },
  ];
  readonly paceLabels = ['Relaxed', 'Steady', 'Fast'];
  private readonly paceDelta: Record<'lose' | 'gain', number[]> = {
    lose: [-250, -500, -750],
    gain: [200, 350, 500],
  };
  private readonly proteinPerKg: Record<GoalObjective, number> = { lose: 2.0, maintain: 1.6, gain: 1.8, recomp: 2.0 };
  readonly styles: { id: DietStyle; label: string; split: Split }[] = [
    { id: 'balanced', label: 'Balanced', split: { protein: 30, carbs: 40, fat: 30 } },
    { id: 'high-protein', label: 'High protein', split: { protein: 35, carbs: 35, fat: 30 } },
    { id: 'low-carb', label: 'Low carb', split: { protein: 35, carbs: 25, fat: 40 } },
    { id: 'keto', label: 'Keto', split: { protein: 25, carbs: 5, fat: 70 } },
    { id: 'endurance', label: 'Endurance', split: { protein: 20, carbs: 55, fat: 25 } },
  ];

  private subs: Subscription[] = [];
  private save$ = new Subject<void>();
  private savedTimer?: ReturnType<typeof setTimeout>;
  private repeatTimer?: ReturnType<typeof setTimeout>;
  private edits = 0;
  private savedAt = 0;

  constructor(
    private mealService: MealService,
    private settingsService: SettingsService,
    private toastService: ToastService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.subs.push(
      this.mealService.goals$.subscribe((g) => {
        // Ignore emissions while local edits are newer than the last save.
        if (this.edits === this.savedAt) this.goals = { ...g };
      }),
      this.settingsService.profile$.subscribe((p) => (this.profile = { ...p })),
      this.save$.pipe(debounceTime(500)).subscribe(() => this.persist()),
    );
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
    this.stopRepeat();
    clearTimeout(this.savedTimer);
  }

  // ── Derived values ──

  get burn(): number | null {
    return estimateTDEE(this.profile);
  }

  get effectiveBurn(): number {
    return this.burn ?? FALLBACK_BURN;
  }

  get plan(): GoalPlan | undefined {
    return this.goals.plan;
  }

  get objective(): GoalObjective | null {
    return this.plan?.objective ?? null;
  }

  get hasPace(): boolean {
    return this.objective === 'lose' || this.objective === 'gain';
  }

  get planStep(): number {
    return this.hasPace ? 3 : 2;
  }

  get objectiveLabel(): string {
    if (!this.plan || this.plan.custom) return 'Custom';
    return this.objectives.find((o) => o.id === this.objective)?.label || 'Custom';
  }

  get calorieDelta(): number {
    return this.goals.calories - this.effectiveBurn;
  }

  /** e.g. "−500 kcal vs your burn · ≈ −0.45 kg/week" */
  get impactText(): string {
    const d = this.calorieDelta;
    if (Math.abs(d) < 100) return 'About your daily burn · weight stays steady';
    const sign = d > 0 ? '+' : '−';
    return `${sign}${Math.abs(Math.round(d)).toLocaleString()} kcal vs your burn · ≈ ${sign}${this.formatWeekly(Math.abs(d))}`;
  }

  get steepDeficit(): boolean {
    return this.goals.calories < MIN_CALORIES || this.calorieDelta < -this.effectiveBurn * MAX_DEFICIT;
  }

  get proteinPerKgText(): string | null {
    const kg = profileWeightKg(this.profile);
    return kg ? (this.goals.protein / kg).toFixed(1) : null;
  }

  get split(): Split {
    const cal = this.goals.protein * 4 + this.goals.carbs * 4 + this.goals.fat * 9 || 1;
    const protein = Math.round((this.goals.protein * 4 / cal) * 100);
    const fat = Math.round((this.goals.fat * 9 / cal) * 100);
    return { protein, fat, carbs: 100 - protein - fat };
  }

  paceWeekly(pace: number): string {
    const delta = this.targetCalories(this.objective === 'gain' ? 'gain' : 'lose', pace) - this.effectiveBurn;
    if (Math.abs(delta) < 50) return 'no change';
    return `${delta > 0 ? '+' : '−'}${this.formatWeekly(Math.abs(delta))}`;
  }

  /** Losing, but the 1,200 kcal floor leaves little or no deficit. */
  get atFloor(): boolean {
    return this.objective === 'lose' && this.goals.calories === MIN_CALORIES && !this.plan?.custom;
  }

  /** Calories for an objective and pace: deficit capped at 25% of burn, never under 1,200. */
  private targetCalories(objective: GoalObjective, pace: number): number {
    const burn = this.effectiveBurn;
    let delta = 0;
    if (objective === 'lose' || objective === 'gain') delta = this.paceDelta[objective][pace];
    if (delta < 0) delta = Math.max(delta, -Math.round(burn * MAX_DEFICIT));
    return Math.max(MIN_CALORIES, this.round10(burn + delta));
  }

  private formatWeekly(dailyKcal: number): string {
    const kg = (dailyKcal * 7) / KCAL_PER_KG;
    return this.profile.weightUnit === 'lbs' ? `${(kg * 2.20462).toFixed(1)} lb/week` : `${kg.toFixed(2)} kg/week`;
  }

  // ── Plan builder ──

  chooseObjective(objective: GoalObjective): void {
    const pace: GoalPace = this.plan?.pace ?? 1;
    this.applyPlan({ objective, pace, style: this.plan?.custom ? null : this.plan?.style ?? null, custom: false });
  }

  choosePace(pace: number): void {
    if (!this.objective) return;
    this.applyPlan({ ...(this.plan as GoalPlan), pace: pace as GoalPace, custom: false });
  }

  chooseStyle(style: DietStyle): void {
    const objective = this.objective ?? 'maintain';
    const next: DietStyle | null = this.plan?.style === style && !this.plan?.custom ? null : style;
    this.applyPlan({ objective, pace: this.plan?.pace ?? 1, style: next, custom: false });
  }

  resetToRecommended(): void {
    this.applyPlan({ objective: this.objective ?? 'maintain', pace: this.plan?.pace ?? 1, style: null, custom: false });
  }

  isStyle(style: DietStyle): boolean {
    return !!this.plan && !this.plan.custom && this.plan.style === style;
  }

  private applyPlan(plan: GoalPlan): void {
    const calories = this.targetCalories(plan.objective, plan.pace);

    let split: Split;
    const style = plan.style ? this.styles.find((s) => s.id === plan.style) : undefined;
    if (style) {
      split = style.split;
    } else {
      const kg = profileWeightKg(this.profile);
      const proteinPct = kg
        ? Math.min(40, Math.max(15, Math.round(((kg * this.proteinPerKg[plan.objective] * 4) / calories) * 100)))
        : 30;
      const fat = 28;
      split = { protein: proteinPct, fat, carbs: 100 - proteinPct - fat };
    }
    this.setGoals({ ...this.fromSplit(calories, split), plan });
  }

  // ── Customize sheet ──

  openCustomize(): void {
    this.sheetOpen = true;
  }

  stepCalories(direction: 1 | -1): void {
    const calories = Math.min(6000, Math.max(800, this.round10(this.goals.calories + direction * 50)));
    this.setGoals({ ...this.fromSplit(calories, this.split), fiber: this.goals.fiber, plan: this.customPlan() });
  }

  /** Move a macro by ±5% of calories; carbs absorb the change (fat when carbs move). */
  stepMacro(macro: Macro, direction: 1 | -1): void {
    const split = { ...this.split };
    const absorb: Macro = macro === 'carbs' ? 'fat' : 'carbs';
    const next = split[macro] + direction * 5;
    const rest = split[absorb] - direction * 5;
    if (next < 5 || next > 75 || rest < 5) return;
    split[macro] = next;
    split[absorb] = rest;
    this.setGoals({ ...this.fromSplit(this.goals.calories, split), fiber: this.goals.fiber, plan: this.customPlan() });
  }

  stepFiber(direction: 1 | -1): void {
    const fiber = Math.min(70, Math.max(10, (this.goals.fiber ?? 30) + direction));
    this.setGoals({ ...this.goals, fiber, plan: this.customPlan() });
  }

  startRepeat(fn: () => void, event: Event): void {
    event.preventDefault();
    this.stopRepeat();
    fn();
    const tick = (delay: number) => {
      this.repeatTimer = setTimeout(() => {
        fn();
        tick(Math.max(60, delay * 0.85));
      }, delay);
    };
    tick(400);
  }

  stopRepeat(): void {
    clearTimeout(this.repeatTimer);
    this.repeatTimer = undefined;
  }

  readonly incCalories = () => this.stepCalories(1);
  readonly decCalories = () => this.stepCalories(-1);

  goToSettings(): void {
    this.router.navigate(['/tabs/settings']);
  }

  // ── Helpers ──

  private customPlan(): GoalPlan {
    return { objective: this.objective ?? 'maintain', pace: this.plan?.pace ?? 1, style: null, custom: true };
  }

  private fromSplit(calories: number, split: Split): MacroGoals {
    return {
      calories,
      protein: Math.round((calories * split.protein) / 100 / KCAL_PER_G.protein),
      carbs: Math.round((calories * split.carbs) / 100 / KCAL_PER_G.carbs),
      fat: Math.round((calories * split.fat) / 100 / KCAL_PER_G.fat),
      // ~14 g fiber per 1,000 kcal (dietary guidelines), kept in a sensible range.
      fiber: Math.min(45, Math.max(20, Math.round((calories * 14) / 1000))),
    };
  }

  private setGoals(goals: MacroGoals): void {
    this.goals = goals;
    this.edits++;
    this.save$.next();
  }

  private async persist(): Promise<void> {
    const version = this.edits;
    try {
      await this.mealService.saveGoals(this.goals);
      this.savedAt = version;
      this.savedVisible = true;
      clearTimeout(this.savedTimer);
      this.savedTimer = setTimeout(() => (this.savedVisible = false), 1400);
    } catch {
      this.toastService.error("Couldn't save your goals", { detail: 'Check your connection', action: { label: 'Retry', handler: () => this.persist() } });
    }
  }

  private round10(n: number): number {
    return Math.round(n / 10) * 10;
  }
}

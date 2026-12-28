import { Component, ElementRef, Input, OnChanges, OnDestroy, OnInit } from '@angular/core';
import { Subscription, combineLatest, interval, Subject } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { MealService } from '../../services/meal.service';
import { MealIdeasService } from '../../services/meal-ideas.service';
import { ToastService } from '../../services/toast.service';
import { DailyLog, MacroGoals, MEAL_ICONS } from '../../models/nutrition.model';
import { IdeasResult, MealIdea, reasonFor, scaleIdea } from '../../models/meal-ideas';

/** What the Add a meal sheet needs to offer Milo's ideas. */
export interface MiloIdeasSummary { meal: string; count: number }

const HIDDEN_KEY = 'mt_milo_ideas_hidden';
const SHOW_FROM_HOUR = 11;

/**
 * Milo's card on Today (design S1): three meal ideas that fit what's left of the
 * day, each logged with one tap or opened to pick a portion. Shown on today only,
 * from 11 am, while at least 150 kcal are left; hidden for the day with the X.
 */
@Component({
  selector: 'app-milo-ideas',
  templateUrl: './milo-ideas.component.html',
  styleUrls: ['./milo-ideas.component.scss'],
  standalone: false,
})
export class MiloIdeasComponent implements OnInit, OnChanges, OnDestroy {
  @Input() date = '';
  @Input() isToday = true;

  result: IdeasResult | null = null;
  hidden = false;
  /** Opened from Add a meal: shown even before 11 am. */
  forced = false;
  busy = false;

  /** The idea open in the sheet, and the portion picked there. */
  sel: MealIdea | null = null;
  portion = 1;
  readonly portions = [
    { by: 0.75, label: 'Smaller' },
    { by: 1, label: 'As shown' },
    { by: 1.25, label: 'Bigger' },
  ];

  private log: DailyLog | null = null;
  private goals: MacroGoals | null = null;
  private skip = new Set<string>();
  private refresh$ = new Subject<void>();
  private subs: Subscription[] = [];

  constructor(
    private host: ElementRef<HTMLElement>,
    private meals: MealService,
    private ideas: MealIdeasService,
    private toast: ToastService,
  ) {}

  ngOnInit(): void {
    this.hidden = hiddenDays().includes(this.date);
    this.subs.push(
      combineLatest([this.meals.currentLog$, this.meals.goals$]).subscribe(([log, goals]) => {
        this.log = log;
        this.goals = goals;
        this.refresh$.next();
      }),
      this.refresh$.pipe(debounceTime(250)).subscribe(() => void this.compute()),
      // The meal the ideas are for follows the clock (lunch, then snack, then dinner).
      interval(5 * 60 * 1000).subscribe(() => this.refresh$.next()),
    );
  }

  ngOnChanges(): void {
    this.hidden = hiddenDays().includes(this.date);
    this.forced = false;
    this.refresh$.next();
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
  }

  get visible(): boolean {
    return this.isToday && !this.hidden && !!this.result?.ideas.length && (this.forced || new Date().getHours() >= SHOW_FROM_HOUR);
  }

  /** For the Add a meal sheet: offered whenever there are ideas today, hidden card or not. */
  get summary(): MiloIdeasSummary | null {
    return this.isToday && this.result?.ideas.length ? { meal: this.result.meal, count: this.result.ideas.length } : null;
  }

  get title(): string {
    return `Milo's ${this.result?.meal.toLowerCase()} ideas`;
  }

  get subtitle(): string {
    const r = this.result;
    if (!r) return '';
    const kcal = `${r.kcalLeft.toLocaleString()} kcal`;
    return r.proteinLeft >= 5 ? `${r.proteinLeft} g protein and ${kcal} left` : `${kcal} left · protein goal done`;
  }

  trackIdea(_: number, i: MealIdea): string {
    return i.key;
  }

  private async compute(): Promise<void> {
    if (!this.isToday || !this.goals) { this.result = null; return; }
    const before = this.result?.meal;
    let r = await this.ideas.ideasFor(this.log, this.goals, this.skip);
    if (r && r.meal !== before && this.skip.size) {
      this.skip.clear(); // a new meal: start over
      r = await this.ideas.ideasFor(this.log, this.goals, this.skip);
    }
    if (r && !r.ideas.length && this.skip.size) {
      this.skip.clear(); // went through them all: back to the best ones
      r = await this.ideas.ideasFor(this.log, this.goals, this.skip);
    }
    this.result = r;
  }

  /** Show three more ideas instead of these. */
  async otherIdeas(): Promise<void> {
    this.result?.ideas.forEach((i) => this.skip.add(i.key));
    await this.compute();
  }

  hide(): void {
    const date = this.date;
    setHiddenDays([...hiddenDays().filter((d) => d !== date), date]);
    this.hidden = true;
    this.toast.info("Milo's ideas hidden for today", {
      detail: 'Find them again in Add a meal.',
      icon: 'eye-off-outline',
      action: {
        label: 'Undo',
        handler: () => {
          setHiddenDays(hiddenDays().filter((d) => d !== date));
          if (date === this.date) this.hidden = false;
        },
      },
    });
  }

  /** From Add a meal: bring the card back (even if hidden or early) and scroll to it. */
  async reveal(): Promise<void> {
    setHiddenDays(hiddenDays().filter((d) => d !== this.date));
    this.hidden = false;
    this.forced = true;
    await this.compute();
    if (!this.result?.ideas.length) {
      this.toast.info('Milo has no ideas right now', { detail: "You're within 150 kcal of today's goal." });
      return;
    }
    setTimeout(() => this.host.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  }

  // ── The sheet for one idea ──

  open(i: MealIdea): void {
    this.portion = 1;
    this.sel = i;
  }

  get shown(): MealIdea | null {
    return this.sel ? scaleIdea(this.sel, this.portion) : null;
  }

  kcalAt(by: number): number {
    return this.sel ? scaleIdea(this.sel, by).calories : 0;
  }

  get reason(): string {
    return this.shown && this.result ? reasonFor(this.shown, this.result) : '';
  }

  get fitPct(): number {
    const r = this.result, s = this.shown;
    return r && s && r.proteinLeft ? Math.min(100, Math.round((s.protein / r.proteinLeft) * 100)) : 0;
  }

  get afterText(): string {
    const r = this.result, s = this.shown;
    if (!r || !s) return '';
    const p = Math.max(0, Math.round(r.proteinLeft - s.protein));
    const k = r.kcalLeft - s.calories;
    const kcal = k >= 0 ? `${k.toLocaleString()} kcal left` : `${(-k).toLocaleString()} kcal over`;
    return r.proteinLeft >= 5 ? `After this: ${p} g protein, ${kcal}` : `After this: ${kcal}`;
  }

  amount(f: MealIdea['items'][number]): string {
    return `${f.servingSize} ${f.servingUnit}`;
  }

  otherFromSheet(): void {
    this.sel = null;
    void this.otherIdeas();
  }

  /** Log an idea to its meal (from the card's + at the usual portion, or from the sheet). */
  async logIdea(i: MealIdea, by = 1): Promise<void> {
    const r = this.result;
    if (this.busy || !r) return;
    this.busy = true;
    const date = this.date;
    const idea = scaleIdea(i, by);
    try {
      const added = await this.meals.addItemsToMeal(date, { name: r.meal, icon: MEAL_ICONS[r.meal] }, idea.items);
      this.sel = null;
      this.toast.success(`${idea.name} added to ${r.meal}`, {
        detail: `${idea.calories.toLocaleString()} kcal · ${Math.round(idea.protein)} g protein`,
        action: { label: 'Undo', handler: () => this.meals.undoAddItems(date, added) },
      });
    } catch {
      this.toast.error("Couldn't add it", { action: { label: 'Retry', handler: () => this.logIdea(i, by) } });
    } finally {
      this.busy = false;
    }
  }
}

/** Days the card was hidden on (this phone, the last 60). */
function hiddenDays(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function setHiddenDays(days: string[]): void {
  localStorage.setItem(HIDDEN_KEY, JSON.stringify(days.slice(-60)));
}

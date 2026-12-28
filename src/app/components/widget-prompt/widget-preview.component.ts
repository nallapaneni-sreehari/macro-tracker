import { Component, Input, OnDestroy, OnInit } from '@angular/core';
import { Subscription, combineLatest } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { DailyLog, getTodayKey } from '../../models/nutrition.model';
import { MiloMood, WidgetSnapshot, buildSnapshot, moodAt } from '../../models/widget-snapshot';
import { MealService } from '../../services/meal.service';
import { SettingsService } from '../../services/settings.service';
import { WidgetKind } from '../../services/milo-widget.plugin';

const GLASS_L = 0.25;

/**
 * A small copy of a home screen widget with today's real numbers, so people see exactly
 * what they'd get. Same texts and moods as the Android widget (MiloDayWidget.wide).
 */
@Component({
  selector: 'app-widget-preview',
  templateUrl: './widget-preview.component.html',
  styleUrls: ['./widget-preview.component.scss'],
  standalone: false,
})
export class WidgetPreviewComponent implements OnInit, OnDestroy {
  @Input() kind: WidgetKind = 'milo';

  mood: MiloMood = 'happy';
  label = 'TODAY';
  labelTone = '';
  big = '';
  unit = '';
  proteinHead = '';
  proteinTail = '';
  carbs = 0;
  fat = 0;
  glasses = 0;
  goalGlasses = 8;
  pct = 0;
  ringTone = '';

  private sub?: Subscription;
  private todayLog: DailyLog | null = null;

  constructor(private meals: MealService, private settings: SettingsService) {}

  ngOnInit(): void {
    this.sub = combineLatest([this.meals.currentLog$, this.meals.goals$, this.settings.settings$])
      .pipe(debounceTime(50))
      .subscribe(([log]) => void this.render(log));
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get face(): string {
    return `assets/milo/milo-${this.mood}.svg`;
  }

  private async render(log: DailyLog | null): Promise<void> {
    const today = getTodayKey();
    // The widget is only about today, whichever day the app is showing.
    if (log?.date === today) this.todayLog = log;
    else if (this.todayLog?.date !== today) this.todayLog = await this.meals.peekDay(today).catch(() => null);
    const s = buildSnapshot({
      date: today,
      log: this.todayLog,
      goals: this.meals.goals$.value,
      settings: this.settings.settings$.value,
      api: null,
    });
    const now = new Date();
    const m = moodAt(s, now.getHours() * 60 + now.getMinutes());
    this.apply(s, m.mood, m.meal);
  }

  private apply(s: WidgetSnapshot, mood: MiloMood, meal?: string): void {
    const fmt = (n: number) => n.toLocaleString();
    const left = s.kcalGoal - s.kcal;
    const over = s.kcalGoal > 0 && s.kcal > s.kcalGoal * 1.1;
    this.mood = mood;
    this.glasses = Math.round(s.waterL / GLASS_L);
    this.goalGlasses = Math.max(1, Math.round(s.waterGoalL / GLASS_L));
    this.carbs = s.carbs;
    this.fat = s.fat;

    this.labelTone = mood === 'happy' ? '' : mood;
    this.label =
      mood === 'hungry' ? `${(meal || 'Meal').toUpperCase()} NOT LOGGED`
      : mood === 'thirsty' ? 'WATER BEHIND'
      : mood === 'proud' ? 'GOALS HIT'
      : 'TODAY';

    const pLeft = Math.max(0, s.proteinGoal - s.protein);
    this.proteinHead = s.proteinGoal <= 0 ? '' : pLeft >= 5 ? `${pLeft} g protein` : 'Protein goal hit';
    if (mood === 'proud') {
      this.big = fmt(s.kcal);
      this.unit = `of ${fmt(s.kcalGoal)}`;
      this.proteinTail = '';
    } else {
      this.big = fmt(Math.abs(left));
      this.unit = left < 0 ? 'kcal over' : 'kcal left';
      this.proteinTail = s.proteinGoal > 0 && pLeft >= 5 ? ' to go' : '';
    }

    const frac = (a: number, b: number) => (b > 0 ? Math.max(0, Math.min(1, a / b)) : 0);
    if (mood === 'proud') {
      this.pct = 100;
      this.ringTone = 'proud';
    } else if (mood === 'thirsty') {
      this.pct = frac(this.glasses, this.goalGlasses) * 100;
      this.ringTone = 'thirsty';
    } else {
      this.pct = frac(s.kcal, s.kcalGoal) * 100;
      this.ringTone = mood === 'hungry' || over ? 'hungry' : '';
    }
  }
}

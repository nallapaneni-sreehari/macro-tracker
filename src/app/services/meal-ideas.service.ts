import { Injectable } from '@angular/core';
import { MealService } from './meal.service';
import { DailyLog, MacroGoals, getTodayKey, toDateKey } from '../models/nutrition.model';
import { IdeasResult, suggestMeals } from '../models/meal-ideas';

/**
 * Milo's "What should I eat?" ideas. Loads the last 30 days once a day (this
 * phone's copy first, then the server's) and works the ideas out on the phone.
 */
@Injectable({ providedIn: 'root' })
export class MealIdeasService {
  private history: { day: string; logs: DailyLog[] } | null = null;
  private loading: Promise<DailyLog[]> | null = null;

  constructor(private meals: MealService) {}

  /** Ideas for what's left today, or null when there's nothing worth suggesting. */
  async ideasFor(log: DailyLog | null, goals: MacroGoals, skip?: Set<string>): Promise<IdeasResult | null> {
    const history = await this.pastDays();
    return suggestMeals({ log, goals, history, now: new Date(), skip });
  }

  /** Days before today, from 30 days ago; cached until the date changes. */
  private async pastDays(): Promise<DailyLog[]> {
    const today = getTodayKey();
    if (this.history?.day === today) return this.history.logs;
    if (this.loading) return this.loading;
    const from = new Date();
    from.setDate(from.getDate() - 30);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const q = { from: toDateKey(from), to: toDateKey(yesterday) };
    this.loading = (async () => {
      let logs: DailyLog[] = [];
      try {
        logs = (await this.meals.getDayLogs(q)).logs;
      } catch {
        logs = await this.meals.getDayLogs(q, true).then((r) => r.logs, () => []);
      }
      this.history = { day: today, logs };
      return logs;
    })().finally(() => (this.loading = null));
    return this.loading;
  }
}

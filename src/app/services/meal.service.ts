import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { LogQuery, StorageService } from './storage.service';
import {
  DaySummary,
  DailyLog,
  Meal,
  FoodItem,
  MacroGoals,
  MealTemplate,
  DEFAULT_GOALS,
  generateId,
  getTodayKey,
  toDateKey,
} from '../models/nutrition.model';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class MealService {
  private readonly GOALS_KEY = 'macro_goals';
  private readonly TEMPLATES_KEY = 'meal_templates';
  private logKey(date: string): string {
    return `daily_log_${date}`;
  }

  currentLog$ = new BehaviorSubject<DailyLog | null>(null);
  goals$ = new BehaviorSubject<MacroGoals>(DEFAULT_GOALS);

  constructor(private storage: StorageService, private http: HttpClient) {
    this.init();
  }

  private async init(): Promise<void> {
    // Load local goals immediately so UI is not blocked
    const localGoals = await this.storage.get<MacroGoals>(this.GOALS_KEY);
    if (localGoals) this.goals$.next(localGoals);

    // Fetch server goals (survives reinstall); server wins if present
    const email = this.storage.getUserEmail();
    if (email) {
      try {
        const res = await firstValueFrom(
          this.http.get<{ value: MacroGoals | null }>(`${environment.apiUrl}/storage/${encodeURIComponent(email)}/macro_goals`)
        );
        if (res?.value) {
          this.goals$.next(res.value);
          await this.storage.setLocal(this.GOALS_KEY, res.value); // just a local copy: don't write it back
        }
      } catch { /* offline — local value already applied */ }
    }

    await this.loadDay(getTodayKey());
  }

  // ── Day management ──

  async loadDay(date: string): Promise<DailyLog> {
    let log = this.normalizeLog(await this.storage.get<DailyLog>(this.logKey(date)));
    if (!log) {
      log = { date, meals: [], waterIntake: 0 };
    }
    this.currentLog$.next(log);
    return log;
  }

  /** Read a day without making it the current day (for charts and summaries). */
  async peekDay(date: string): Promise<DailyLog | null> {
    return this.normalizeLog(await this.storage.get<DailyLog>(this.logKey(date)));
  }

  /**
   * Re-read a day that was changed outside the app (e.g. meals Milo saved on the server).
   * Updates the screen only if that day is the one being shown, so the user's view never jumps.
   */
  async refreshDay(date: string): Promise<void> {
    const shown = this.currentLog$.value?.date;
    if (!shown || shown === date) {
      await this.loadDay(date);
    } else {
      await this.peekDay(date); // still refreshes the offline cache
    }
  }

  /** Older Milo meals were saved with quantity/unit instead of servingSize/servingUnit. */
  private normalizeLog(log: DailyLog | null): DailyLog | null {
    if (!log) return null;
    for (const meal of log.meals || []) {
      meal.items = (meal.items || []).map((i: any) => ({
        ...i,
        servingSize: i.servingSize ?? i.quantity ?? 1,
        servingUnit: i.servingUnit ?? i.unit ?? 'serving',
        autoFetched: i.autoFetched ?? false,
      }));
    }
    return log;
  }

  private async saveLog(log: DailyLog): Promise<void> {
    await this.storage.set(this.logKey(log.date), log);
    if (log.date === getTodayKey()) {
      this.currentLog$.next({ ...log });
    }
  }

  // ── Meal CRUD ──

  async addMeal(date: string, name: string, icon: string): Promise<Meal> {
    const log = await this.loadDay(date);
    const meal: Meal = { id: generateId(), name, icon, items: [], completed: false };
    log.meals.push(meal);
    await this.saveLog(log);
    return meal;
  }

  async removeMeal(date: string, mealId: string): Promise<void> {
    const log = await this.loadDay(date);
    log.meals = log.meals.filter((m) => m.id !== mealId);
    await this.saveLog(log);
  }

  /** Put a removed meal back where it was (for Undo). */
  async restoreMeal(date: string, meal: Meal, index: number): Promise<void> {
    const log = await this.loadDay(date);
    if (log.meals.some((m) => m.id === meal.id)) return;
    log.meals.splice(Math.max(0, Math.min(index, log.meals.length)), 0, meal);
    await this.saveLog(log);
  }

  async toggleMealComplete(date: string, mealId: string): Promise<void> {
    const log = await this.loadDay(date);
    const meal = log.meals.find((m) => m.id === mealId);
    if (meal) {
      meal.completed = !meal.completed;
      await this.saveLog(log);
    }
  }

  async renameMeal(date: string, mealId: string, name: string, icon: string): Promise<void> {
    const log = await this.loadDay(date);
    const meal = log.meals.find((m) => m.id === mealId);
    if (meal) {
      meal.name = name;
      meal.icon = icon;
      await this.saveLog(log);
    }
  }

  // ── Food item CRUD ──

  async addFoodItem(date: string, mealId: string, item: FoodItem): Promise<void> {
    const log = await this.loadDay(date);
    const meal = log.meals.find((m) => m.id === mealId);
    if (meal) {
      meal.items.push(item);
      await this.saveLog(log);
    }
  }

  async updateFoodItem(date: string, mealId: string, item: FoodItem): Promise<void> {
    const log = await this.loadDay(date);
    const meal = log.meals.find((m) => m.id === mealId);
    if (meal) {
      const idx = meal.items.findIndex((i) => i.id === item.id);
      if (idx !== -1) {
        meal.items[idx] = item;
        await this.saveLog(log);
      }
    }
  }

  async removeFoodItem(date: string, mealId: string, itemId: string): Promise<void> {
    const log = await this.loadDay(date);
    const meal = log.meals.find((m) => m.id === mealId);
    if (meal) {
      meal.items = meal.items.filter((i) => i.id !== itemId);
      await this.saveLog(log);
    }
  }

  // ── Water ──

  async updateWater(date: string, liters: number): Promise<void> {
    const log = await this.loadDay(date);
    log.waterIntake = Math.max(0, Math.round(liters * 100) / 100);
    await this.saveLog(log);
  }

  // ── Goals ──

  /** Call this after login so goals + today's log are fetched now that email is known. */
  async reloadAfterLogin(): Promise<void> {
    const email = this.storage.getUserEmail();
    if (email) {
      try {
        const res = await firstValueFrom(
          this.http.get<{ value: MacroGoals | null }>(`${environment.apiUrl}/storage/${encodeURIComponent(email)}/macro_goals`)
        );
        if (res?.value) {
          this.goals$.next(res.value);
          await this.storage.setLocal(this.GOALS_KEY, res.value); // just a local copy: don't write it back
        }
      } catch { /* offline */ }
    }
    await this.loadDay(getTodayKey());
  }

  async saveGoals(goals: MacroGoals): Promise<void> {
    await this.storage.set(this.GOALS_KEY, goals);
    this.goals$.next(goals);

    // Persist to server so goals survive app reinstall
    const email = this.storage.getUserEmail();
    if (email) {
      try {
        await firstValueFrom(
          this.http.put(`${environment.apiUrl}/storage/${encodeURIComponent(email)}/macro_goals`, { value: goals })
        );
      } catch { /* offline — already saved locally */ }
    }
  }

  // ── Templates ──

  async getTemplates(): Promise<MealTemplate[]> {
    return (await this.storage.get<MealTemplate[]>(this.TEMPLATES_KEY)) || [];
  }

  async saveTemplate(template: MealTemplate): Promise<void> {
    const templates = await this.getTemplates();
    templates.push(template);
    await this.storage.set(this.TEMPLATES_KEY, templates);
  }

  async deleteTemplate(templateId: string): Promise<void> {
    let templates = await this.getTemplates();
    templates = templates.filter((t) => t.id !== templateId);
    await this.storage.set(this.TEMPLATES_KEY, templates);
  }

  async renameTemplate(templateId: string, name: string): Promise<void> {
    const templates = await this.getTemplates();
    const t = templates.find((t) => t.id === templateId);
    if (t) {
      t.name = name;
      await this.storage.set(this.TEMPLATES_KEY, templates);
    }
  }

  /**
   * Add items to a meal on a date: the meal with `mealId`, else the first meal with that name
   * (case-insensitive), else a new meal. Returns what is needed to undo it.
   */
  async addItemsToMeal(
    date: string,
    target: { mealId?: string; name: string; icon?: string },
    items: FoodItem[],
  ): Promise<{ mealId: string; itemIds: string[]; createdMeal: boolean }> {
    const log = await this.loadDay(date);
    let meal =
      (target.mealId && log.meals.find((m) => m.id === target.mealId)) ||
      log.meals.find((m) => m.name.toLowerCase() === target.name.toLowerCase());
    const createdMeal = !meal;
    if (!meal) {
      meal = { id: generateId(), name: target.name, icon: target.icon || 'restaurant-outline', items: [], completed: false };
      log.meals.push(meal);
    }
    const added = items.map((i) => ({ ...i, id: generateId() }));
    meal.items.push(...added);
    await this.saveLog(log);
    return { mealId: meal.id, itemIds: added.map((i) => i.id), createdMeal };
  }

  /** Undo addItemsToMeal. */
  async undoAddItems(date: string, added: { mealId: string; itemIds: string[]; createdMeal: boolean }): Promise<void> {
    const log = await this.loadDay(date);
    const meal = log.meals.find((m) => m.id === added.mealId);
    if (!meal) return;
    meal.items = meal.items.filter((i) => !added.itemIds.includes(i.id));
    if (added.createdMeal && !meal.items.length) log.meals = log.meals.filter((m) => m.id !== meal.id);
    await this.saveLog(log);
  }

  /** Add a copy of a meal (from any day or a template) to a date; returns the new meal for undo. */
  async copyMealTo(date: string, source: { name: string; icon: string; items: FoodItem[] }): Promise<Meal> {
    const log = (await this.peekDay(date)) || { date, meals: [], waterIntake: 0 };
    const meal: Meal = {
      id: generateId(),
      name: source.name,
      icon: source.icon,
      items: source.items.map((i) => ({ ...i, id: generateId() })),
      completed: false,
    };
    log.meals.push(meal);
    await this.saveLog(log);
    return meal;
  }

  async applyTemplate(date: string, template: MealTemplate): Promise<void> {
    const log = await this.loadDay(date);
    const meal: Meal = {
      id: generateId(),
      name: template.name,
      icon: template.icon,
      items: template.items.map((i) => ({ ...i, id: generateId() })),
      completed: false,
    };
    log.meals.push(meal);
    await this.saveLog(log);
  }

  // ── History ──

  /**
   * Logged days, newest first, in one request (History).
   * localOnly reads this device's copy: instant, for drawing before the server answers.
   */
  async getDayLogs(q: LogQuery, localOnly = false): Promise<{ logs: DailyLog[]; more: boolean }> {
    const page = localOnly ? await this.storage.getLocalLogs<DailyLog>(q) : await this.storage.getLogs<DailyLog>(q);
    const logs = page.days
      .map((d) => this.normalizeLog({ ...d.log, date: d.log.date || d.date }))
      .filter((l): l is DailyLog => !!l);
    return { logs, more: page.more };
  }

  /** Totals per day for [from, to] in one small request (Trends). */
  getDaySummaries(from: string, to: string, localOnly = false): Promise<Record<string, DaySummary>> {
    return localOnly ? this.storage.getLocalSummaries(from, to) : this.storage.getSummaries(from, to);
  }

  async getLoggedDates(): Promise<string[]> {
    const allKeys = await this.storage.keys();
    return allKeys
      .filter((k) => k.startsWith('daily_log_'))
      .map((k) => k.replace('daily_log_', ''))
      .sort()
      .reverse();
  }

  // ── Sample data (for trying out History and Trends) ──

  /** Every sample meal id starts with this, so sample data can be removed without touching real logs. */
  static readonly SAMPLE_PREFIX = 'sample-';

  /**
   * Fills the past `days` days (not today) with realistic sample meals.
   * Days that already have a log are never touched. Returns how many days were filled.
   */
  async addSampleData(days = 60): Promise<number> {
    const goal = this.goals$.value.calories || 2000;
    const dates: string[] = [];
    for (let i = 1; i <= days; i++) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      dates.push(toDateKey(d));
    }

    const existing = await Promise.all(dates.map((date) => this.peekDay(date)));
    const logs: DailyLog[] = [];
    dates.forEach((date, i) => {
      if (existing[i]) return;
      const log = buildSampleDay(date, goal);
      if (log) logs.push(log);
    });

    // Write in small batches: each write also syncs to the server.
    for (let i = 0; i < logs.length; i += 8) {
      await Promise.all(logs.slice(i, i + 8).map((log) => this.storage.set(this.logKey(log.date), log)));
    }
    return logs.length;
  }

  /** Removes everything addSampleData created and leaves real meals alone. Returns days changed. */
  async removeSampleData(): Promise<number> {
    const isSample = (m: Meal) => m.id.startsWith(MealService.SAMPLE_PREFIX);
    const dates = await this.getLoggedDates();
    const logs = await Promise.all(dates.map((date) => this.peekDay(date)));
    const jobs: Promise<void>[] = [];
    let changed = 0;
    logs.forEach((log, i) => {
      if (!log || !log.meals.some(isSample)) return;
      changed++;
      const real = log.meals.filter((m) => !isSample(m));
      jobs.push(real.length ? this.saveLog({ ...log, meals: real }) : this.storage.remove(this.logKey(dates[i])));
    });
    await Promise.all(jobs);
    await this.loadDay(this.currentLog$.value?.date || getTodayKey());
    return changed;
  }
}

// ── Sample day generator ──

type SampleFood = [name: string, size: number, unit: string, kcal: number, p: number, c: number, f: number, fib: number];

const SAMPLE_MEALS: { name: string; icon: string; share: number; options: SampleFood[][] }[] = [
  { name: 'Breakfast', icon: 'sunny-outline', share: 0.25, options: [
    [['Idli', 3, 'piece', 175, 6, 36, 1, 2], ['Sambar', 1, 'bowl', 140, 7, 20, 4, 5], ['Filter coffee', 1, 'cup', 90, 3, 11, 4, 0]],
    [['Masala dosa', 1, 'piece', 380, 8, 52, 15, 4], ['Coconut chutney', 2, 'tbsp', 70, 1, 3, 6, 2]],
    [['Oats with milk', 1, 'bowl', 300, 12, 45, 8, 6], ['Banana', 1, 'piece', 105, 1, 27, 0, 3], ['Boiled eggs', 2, 'piece', 155, 13, 1, 11, 0]],
    [['Poha', 1, 'plate', 270, 5, 48, 7, 3], ['Greek yogurt', 150, 'g', 145, 15, 6, 6, 0]],
  ] },
  { name: 'Lunch', icon: 'restaurant-outline', share: 0.35, options: [
    [['Chicken biryani', 1, 'plate', 620, 32, 72, 22, 3], ['Raita', 1, 'bowl', 115, 4, 6, 4, 0]],
    [['Rice', 1, 'cup', 205, 4, 45, 0, 1], ['Dal tadka', 1, 'bowl', 190, 10, 24, 6, 6], ['Paneer butter masala', 1, 'bowl', 330, 14, 12, 26, 2], ['Salad', 1, 'bowl', 45, 2, 9, 0, 3]],
    [['Roti', 3, 'piece', 315, 9, 54, 6, 6], ['Rajma', 1, 'bowl', 240, 13, 36, 4, 10], ['Curd', 1, 'bowl', 100, 6, 7, 5, 0]],
    [['Grilled chicken', 200, 'g', 330, 62, 0, 7, 0], ['Brown rice', 1, 'cup', 215, 5, 45, 2, 4], ['Sauteed vegetables', 1, 'bowl', 110, 3, 12, 6, 4]],
  ] },
  { name: 'Snack', icon: 'nutrition-outline', share: 0.12, options: [
    [['Whey shake', 1, 'scoop', 120, 24, 3, 2, 0], ['Apple', 1, 'piece', 95, 0, 25, 0, 4]],
    [['Roasted chana', 50, 'g', 185, 10, 30, 3, 8], ['Masala chai', 1, 'cup', 105, 3, 14, 4, 0]],
    [['Almonds', 30, 'g', 175, 6, 6, 15, 4], ['Banana', 1, 'piece', 105, 1, 27, 0, 3]],
  ] },
  { name: 'Dinner', icon: 'moon-outline', share: 0.28, options: [
    [['Roti', 2, 'piece', 210, 6, 36, 4, 4], ['Palak paneer', 1, 'bowl', 280, 14, 10, 20, 4], ['Dal', 1, 'bowl', 160, 9, 22, 4, 5]],
    [['Fish curry', 1, 'bowl', 290, 30, 8, 15, 1], ['Rice', 1, 'cup', 205, 4, 45, 0, 1]],
    [['Egg bhurji', 3, 'egg', 270, 19, 5, 20, 1], ['Roti', 2, 'piece', 210, 6, 36, 4, 4]],
    [['Chicken tikka', 6, 'piece', 290, 40, 6, 12, 1], ['Quinoa salad', 1, 'bowl', 220, 8, 32, 7, 5]],
  ] },
];

/** Small deterministic PRNG so the same date always produces the same sample day. */
function sampleRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function buildSampleDay(date: string, goal: number): DailyLog | null {
  const rand = sampleRandom(date);
  if (rand() < 0.1) return null; // about 1 day in 10 is skipped, like real life

  // Mostly near the goal, sometimes under, now and then over.
  const roll = rand();
  const dayFactor = roll < 0.6 ? 0.92 + rand() * 0.16 : roll < 0.85 ? 0.7 + rand() * 0.2 : 1.1 + rand() * 0.2;
  const skipSnack = rand() < 0.3;
  const r1 = (n: number) => Math.round(n * 10) / 10;

  const meals: Meal[] = [];
  for (const def of SAMPLE_MEALS) {
    if (def.name === 'Snack' && skipSnack) continue;
    const foods = def.options[Math.floor(rand() * def.options.length)];
    const base = foods.reduce((sum, f) => sum + f[3], 0);
    const scale = (goal * def.share * dayFactor) / base;
    meals.push({
      id: `${MealService.SAMPLE_PREFIX}${date}-${def.name.toLowerCase()}`,
      name: def.name,
      icon: def.icon,
      completed: true,
      items: foods.map(([name, size, unit, kcal, p, c, f, fib], j) => ({
        id: `${MealService.SAMPLE_PREFIX}${date}-${def.name.toLowerCase()}-${j}`,
        name,
        servingSize: unit === 'g' ? Math.max(5, Math.round((size * scale) / 5) * 5) : Math.max(0.5, Math.round(size * scale * 2) / 2),
        servingUnit: unit,
        autoFetched: false,
        macros: {
          calories: Math.round(kcal * scale),
          protein: r1(p * scale),
          carbs: r1(c * scale),
          fat: r1(f * scale),
          fiber: r1(fib * scale),
        },
      })),
    });
  }
  return { date, meals, waterIntake: Math.round((1.5 + rand() * 2) * 4) / 4 };
}

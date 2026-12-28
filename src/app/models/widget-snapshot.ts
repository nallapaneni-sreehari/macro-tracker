/**
 * What the Android home screen widgets show (Milo's day and the log bar).
 *
 * The app sends this snapshot whenever today's log, the goals or the settings
 * change; the widgets draw from it without the app running. Milo's mood is
 * worked out on the phone at draw time from these numbers and windows, so he can
 * turn hungry at 2:30 pm or roll over to a new day at midnight by himself:
 *   proud    calories within 10% of the goal and protein reached
 *   hungry   inside a window below (a meal not logged, same timing as the reminders)
 *   thirsty  inside the water window and behind by `behindL` litres for the time of day
 *   happy    otherwise
 * Pure functions only, so this is easy to test.
 */
import {
  AppSettings,
  DailyLog,
  DEFAULT_MEAL_REMINDERS,
  MacroGoals,
  calculateDailyMacros,
  remindersOn,
  waterReminderEvery,
} from './nutrition.model';

export interface HungryWindow {
  meal: string;
  /** Minutes after local midnight. */
  from: number;
  to: number;
}

export interface WidgetSnapshot {
  v: 1;
  /** The day the numbers are for (YYYY-MM-DD, local). */
  date: string;
  kcal: number;
  kcalGoal: number;
  protein: number;
  proteinGoal: number;
  carbs: number;
  carbsGoal: number;
  fat: number;
  fatGoal: number;
  waterL: number;
  waterGoalL: number;
  /** Milo is hungry for a meal in these windows today... */
  hungry: HungryWindow[];
  /** ...and tomorrow, with nothing logged yet (used once the date has passed). */
  hungryTomorrow: HungryWindow[];
  /** Thirsty when behind on water inside this window; null when water reminders are off. */
  water: { from: number; to: number; behindL: number } | null;
  /** For + Glass, which saves water without opening the app. */
  api: { url: string; email: string; token: string } | null;
}

/** Same as the server's jobs: the order of the day, and which meals count as main meals. */
const MEAL_ORDER = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];
const MAIN_MEALS = new Set(['Breakfast', 'Lunch', 'Dinner']);
/** A missed-meal reminder is due for 2 h after its time (jobs/missed-meals.js WINDOW_MINUTES). */
const HUNGRY_MINUTES = 120;
/** Water reminders run 8 AM to 9 PM (notifications/preferences.js WATER_WINDOW). */
const WATER_FROM = 8 * 60;
const WATER_TO = 21 * 60;
/** Milo looks thirsty once you're two glasses behind for the time of day. */
const WATER_BEHIND_L = 0.5;

function minutesOf(hhmm: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** When Milo is hungry: each tracked meal with a reminder, if it's empty and no later main meal has food. */
export function hungryWindows(log: DailyLog | null, settings: AppSettings): HungryWindow[] {
  if (!remindersOn(settings)) return [];
  const times = { ...DEFAULT_MEAL_REMINDERS, ...(settings.mealReminders || {}) };
  const tracked = settings.defaultMeals?.length ? settings.defaultMeals : ['Breakfast', 'Lunch', 'Dinner'];
  const filled = new Set((log?.meals || []).filter((m) => m.items?.length).map((m) => m.name));
  const ordered = [...MEAL_ORDER.filter((m) => tracked.includes(m)), ...tracked.filter((m) => !MEAL_ORDER.includes(m))];
  const out: HungryWindow[] = [];
  for (const meal of ordered) {
    const at = minutesOf(times[meal]);
    if (at === null || filled.has(meal)) continue;
    const later = MEAL_ORDER.slice(MEAL_ORDER.indexOf(meal) + 1).filter((m) => MAIN_MEALS.has(m));
    if (MEAL_ORDER.includes(meal) && later.some((m) => filled.has(m))) continue;
    out.push({ meal, from: at, to: Math.min(24 * 60, at + HUNGRY_MINUTES) });
  }
  return out;
}

export function buildSnapshot(opts: {
  date: string;
  log: DailyLog | null;
  goals: MacroGoals;
  settings: AppSettings;
  api: WidgetSnapshot['api'];
}): WidgetSnapshot {
  const { date, log, goals, settings, api } = opts;
  const t = log ? calculateDailyMacros(log) : { calories: 0, protein: 0, carbs: 0, fat: 0 };
  const round = (n: number) => Math.round(n || 0);
  return {
    v: 1,
    date,
    kcal: round(t.calories),
    kcalGoal: round(goals.calories),
    protein: round(t.protein),
    proteinGoal: round(goals.protein),
    carbs: round(t.carbs),
    carbsGoal: round(goals.carbs),
    fat: round(t.fat),
    fatGoal: round(goals.fat),
    waterL: Math.round((log?.waterIntake || 0) * 100) / 100,
    waterGoalL: settings.waterGoal || 3,
    hungry: hungryWindows(log, settings),
    hungryTomorrow: hungryWindows(null, settings),
    water: remindersOn(settings) && waterReminderEvery(settings) ? { from: WATER_FROM, to: WATER_TO, behindL: WATER_BEHIND_L } : null,
    api,
  };
}

export type MiloMood = 'happy' | 'hungry' | 'thirsty' | 'proud';

/**
 * Milo's mood at a minute of the day: the same rules the widget applies (Java mirrors
 * this in MiloDayWidget.mood), kept here so they can be tested.
 */
export function moodAt(s: WidgetSnapshot, minute: number, waterL = s.waterL): { mood: MiloMood; meal?: string } {
  if (s.kcalGoal > 0 && s.proteinGoal > 0 && s.kcal >= s.kcalGoal * 0.9 && s.kcal <= s.kcalGoal * 1.1 && s.protein >= s.proteinGoal) {
    return { mood: 'proud' };
  }
  const h = s.hungry.find((w) => minute >= w.from && minute < w.to);
  if (h) return { mood: 'hungry', meal: h.meal };
  const w = s.water;
  if (w && minute >= w.from && minute <= w.to && waterL < s.waterGoalL) {
    const pace = (s.waterGoalL * (minute - w.from)) / (w.to - w.from);
    if (waterL < pace - w.behindL) return { mood: 'thirsty' };
  }
  return { mood: 'happy' };
}

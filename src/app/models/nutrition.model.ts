export interface Macros {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  sugar?: number;
  sodium?: number;
}

export interface FoodItem {
  id: string;
  name: string;
  servingSize: number;
  servingUnit: string;
  macros: Macros;
  autoFetched: boolean;
}

export interface Meal {
  id: string;
  name: string;
  icon: string;
  items: FoodItem[];
  completed: boolean;
  time?: string;
}

export interface DailyLog {
  date: string; // YYYY-MM-DD
  meals: Meal[];
  waterIntake: number; // liters
  notes?: string;
}

export interface MacroGoals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  /** How these goals were built in the Goals plan builder (absent for older/custom goals). */
  plan?: GoalPlan;
}

export type GoalObjective = 'lose' | 'maintain' | 'gain' | 'recomp';
export type GoalPace = 0 | 1 | 2;               // relaxed / steady / fast (lose & gain only)
export type DietStyle = 'balanced' | 'high-protein' | 'low-carb' | 'keto' | 'endurance';

export interface GoalPlan {
  objective: GoalObjective;
  pace: GoalPace;
  style: DietStyle | null;   // null = recommended split for the objective
  custom: boolean;           // true once numbers were edited by hand
}

export interface MealTemplate {
  id: string;
  name: string;
  icon: string;
  items: FoodItem[];
}

export type ThemeMode = 'aurora' | 'ember' | 'midnight' | 'coral' | 'mint';
/** Light/dark preference: 'system' follows the phone's setting. */
export type ColorMode = 'system' | 'light' | 'dark';
export type WeightUnit = 'kg' | 'lbs';
export type HeightUnit = 'cm' | 'ft';
export type Gender = 'male' | 'female' | 'other' | 'prefer-not-to-say';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very-active';

export interface UserProfile {
  email: string;
  name: string;
  age: number | null;
  gender: Gender;
  weight: number | null;
  weightUnit: WeightUnit;
  height: number | null;
  heightUnit: HeightUnit;
  activityLevel: ActivityLevel;
  avatar?: string;
}

export interface AppSettings {
  theme: ThemeMode;
  colorMode?: ColorMode;   // optional: settings saved before this existed mean 'system'
  defaultMeals: string[];
  waterGoal: number;       // liters
  showFiber: boolean;
  showSugar: boolean;
  showSodium: boolean;
  /** Unused: saved as false for everyone before reminders existed. See remindersEnabled. */
  notificationsEnabled: boolean;
  /** Reminders (missed meals, water). On unless the user turns them off: missing = on. */
  remindersEnabled?: boolean;
  /** Remind after this local time ('HH:MM') if the meal is still empty; null = no reminder. Missing = server defaults. */
  mealReminders?: { [meal: string]: string | null };
  /** Minutes between water reminders (60, 90, 120, 180); null = off; missing = every 2 h. */
  waterReminderEvery?: number | null;
}

/**
 * Which optional emails the user wants (stored as "email_prefs", apart from the settings, so
 * an unsubscribe from an email link can't be undone by the app saving its settings).
 * Missing = on. Same as the server's emails/preferences.js.
 */
export interface EmailPrefs {
  /** The weekly report, Monday mornings. */
  weekly: boolean;
  /** "We miss you": up to 4 notes per quiet spell (after 5 quiet days, then 9, 16 and 30 days apart). */
  nudges: boolean;
}
export const EMAIL_PREFS_KEY = 'email_prefs';
export const resolveEmailPrefs = (v: Partial<EmailPrefs> | null | undefined): EmailPrefs => ({
  weekly: v?.weekly !== false,
  nudges: v?.nudges !== false,
});

/** Same defaults as the server's notifications/preferences.js. */
export const DEFAULT_WATER_REMINDER_EVERY = 120;
export const remindersOn = (s: AppSettings): boolean => s.remindersEnabled !== false;
export const waterReminderEvery = (s: AppSettings): number | null =>
  s.waterReminderEvery === undefined ? DEFAULT_WATER_REMINDER_EVERY : s.waterReminderEvery;

/** Same as the server's notifications/preferences.js defaults. */
export const DEFAULT_MEAL_REMINDERS: { [meal: string]: string | null } = { Breakfast: '10:30', Lunch: '14:30', Snack: null, Dinner: '21:30' };
/** Water reminder choices; the server sends them between 8 AM and 9 PM (notifications/preferences.js WATER_WINDOW). */
export const WATER_REMINDER_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Off' },
  { value: 60, label: '1 h' },
  { value: 90, label: '1.5 h' },
  { value: 120, label: '2 h' },
  { value: 180, label: '3 h' },
];

export const DEFAULT_PROFILE: UserProfile = {
  email: '',
  name: '',
  age: null,
  gender: 'prefer-not-to-say',
  weight: null,
  weightUnit: 'kg',
  height: null,
  heightUnit: 'cm',
  activityLevel: 'moderate',
};

export const THEME_OPTIONS: { id: ThemeMode; name: string; emoji: string; primary: string; secondary: string; bg: string; gradient: string }[] = [
  { id: 'aurora', name: 'Aurora Neon', emoji: '\uD83D\uDD2E', primary: '#7C3AED', secondary: '#06B6D4', bg: '#F5F3FF', gradient: 'linear-gradient(135deg, #7C3AED 0%, #6366F1 55%, #06B6D4 100%)' },
  { id: 'ember', name: 'Ember Sunset', emoji: '\uD83D\uDD25', primary: '#EA580C', secondary: '#DB2777', bg: '#FFF7ED', gradient: 'linear-gradient(135deg, #F97316 0%, #EF4444 50%, #DB2777 100%)' },
  { id: 'midnight', name: 'Midnight OLED', emoji: '\uD83C\uDF11', primary: '#0A84FF', secondary: '#64D2FF', bg: '#000000', gradient: 'radial-gradient(circle at 75% 25%, #0A84FF 0%, #0A2A55 45%, #000000 80%)' },
  { id: 'coral', name: 'Coral Peach', emoji: '\uD83E\uDEB8', primary: '#E8483F', secondary: '#FF9F84', bg: '#FFF5F1', gradient: 'linear-gradient(135deg, #E8483F 0%, #F2675A 55%, #F58A6A 100%)' },
  { id: 'mint', name: 'Mint Sage', emoji: '\uD83C\uDF3F', primary: '#4F7F6A', secondary: '#A7C4A0', bg: '#F5F4EE', gradient: 'linear-gradient(135deg, #3F6B57 0%, #4F7F6A 50%, #8DAF86 100%)' },
];

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'aurora',
  colorMode: 'system',
  defaultMeals: ['Breakfast', 'Lunch', 'Dinner'],
  waterGoal: 3,
  showFiber: true,
  showSugar: false,
  showSodium: false,
  notificationsEnabled: false,
};

export const DEFAULT_GOALS: MacroGoals = {
  calories: 2000,
  protein: 150,
  carbs: 250,
  fat: 65,
  fiber: 30,
};

export const MEAL_ICONS: { [key: string]: string } = {
  'Breakfast': 'sunny-outline',
  'Lunch': 'restaurant-outline',
  'Dinner': 'moon-outline',
  'Snack': 'nutrition-outline',
  'Pre-Workout': 'barbell-outline',
  'Post-Workout': 'fitness-outline',
  'Custom': 'add-circle-outline',
};

export function emptyMacros(): Macros {
  return { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 };
}

export function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9);
}

/** YYYY-MM-DD in the user's local time zone (toISOString would give the UTC date). */
export function toDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function getTodayKey(): string {
  return toDateKey(new Date());
}

export function calculateMealMacros(meal: Meal): Macros {
  return meal.items.reduce(
    (totals, item) => ({
      calories: totals.calories + item.macros.calories,
      protein: totals.protein + item.macros.protein,
      carbs: totals.carbs + item.macros.carbs,
      fat: totals.fat + item.macros.fat,
      fiber: (totals.fiber || 0) + (item.macros.fiber || 0),
      sugar: (totals.sugar || 0) + (item.macros.sugar || 0),
      sodium: (totals.sodium || 0) + (item.macros.sodium || 0),
    }),
    emptyMacros()
  );
}

export function calculateDailyMacros(log: DailyLog): Macros {
  return log.meals.reduce(
    (totals, meal) => {
      const mealMacros = calculateMealMacros(meal);
      return {
        calories: totals.calories + mealMacros.calories,
        protein: totals.protein + mealMacros.protein,
        carbs: totals.carbs + mealMacros.carbs,
        fat: totals.fat + mealMacros.fat,
        fiber: (totals.fiber || 0) + (mealMacros.fiber || 0),
        sugar: (totals.sugar || 0) + (mealMacros.sugar || 0),
        sodium: (totals.sodium || 0) + (mealMacros.sodium || 0),
      };
    },
    emptyMacros()
  );
}

/** A day's totals; the server keeps the same shape (GET /api/logs?fields=summary). */
export interface DaySummary {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  water: number;
  /** Meals with at least one item. */
  meals: number;
  items: number;
}

/** Same sums as calculateDailyMacros, plus counts. Must match daySummary() in server.js. */
export function summarizeDay(log: DailyLog | null | undefined): DaySummary {
  const t: DaySummary = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, water: 0, meals: 0, items: 0 };
  if (!log || !Array.isArray(log.meals)) return t;
  for (const meal of log.meals) {
    const items = Array.isArray(meal?.items) ? meal.items : [];
    if (items.length) t.meals++;
    for (const item of items) {
      const m: Partial<Macros> = item?.macros || {};
      t.calories += Number(m.calories) || 0;
      t.protein += Number(m.protein) || 0;
      t.carbs += Number(m.carbs) || 0;
      t.fat += Number(m.fat) || 0;
      t.fiber += Number(m.fiber) || 0;
      t.items++;
    }
  }
  t.water = Number(log.waterIntake) || 0;
  return t;
}

// ── Energy estimates (shared by Settings and Goals) ─────────────────────────

const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, 'very-active': 1.9,
};

export function profileWeightKg(p: UserProfile): number | null {
  if (!p.weight) return null;
  return p.weightUnit === 'lbs' ? p.weight / 2.20462 : p.weight;
}

export function profileHeightCm(p: UserProfile): number | null {
  if (!p.height) return null;
  return p.heightUnit === 'ft' ? p.height * 30.48 : p.height;
}

/** Basal metabolic rate (Mifflin-St Jeor), or null if age/weight/height are missing. */
export function estimateBMR(p: UserProfile): number | null {
  const kg = profileWeightKg(p), cm = profileHeightCm(p);
  if (!kg || !cm || !p.age) return null;
  return Math.round(10 * kg + 6.25 * cm - 5 * p.age + (p.gender === 'male' ? 5 : -161));
}

/** Total daily energy expenditure ("daily burn"), or null if the profile is incomplete. */
export function estimateTDEE(p: UserProfile): number | null {
  const bmr = estimateBMR(p);
  return bmr ? Math.round(bmr * (ACTIVITY_FACTOR[p.activityLevel] || 1.55)) : null;
}

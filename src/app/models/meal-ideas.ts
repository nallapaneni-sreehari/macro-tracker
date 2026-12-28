/**
 * "What should I eat?": Milo's meal ideas for what's left of the day.
 *
 * Pure functions, no network and no AI call: ideas come from meals the user logged
 * in the last 30 days (marked with how often they had them) plus a short list of
 * common Indian meals. Each is scored by how well it fits the calories and protein
 * left for the next meal. Chicken, fish and eggs are only suggested once the
 * user's own history shows they eat them.
 */
import { DailyLog, FoodItem, MacroGoals, calculateDailyMacros } from './nutrition.model';

export type IdeaMeal = 'Breakfast' | 'Lunch' | 'Snack' | 'Dinner';
type Diet = 'veg' | 'egg' | 'nonveg';

export interface MealIdea {
  /** Stable id: the sorted food names. */
  key: string;
  /** "Paneer bhurji + 2 rotis" */
  name: string;
  /** Foods at the usual portion, ready to log. */
  items: FoodItem[];
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** Times the user had this in the last 30 days (0 for Milo's own ideas). */
  timesHad: number;
}

export interface IdeasResult {
  meal: IdeaMeal;
  /** What's left of the whole day. */
  kcalLeft: number;
  proteinLeft: number;
  ideas: MealIdea[];
}

// ── Common foods, one usual serving each (approximate values) ──

interface Food { name: string; size: number; unit: string; kcal: number; p: number; c: number; f: number; fib: number }
const food = (name: string, size: number, unit: string, kcal: number, p: number, c: number, f: number, fib: number): Food =>
  ({ name, size, unit, kcal, p, c, f, fib });

const F = {
  roti: food('Roti', 1, 'piece', 110, 3.1, 18, 3, 2.5),
  rice: food('Rice', 1, 'cup', 205, 4.2, 45, 0.4, 0.6),
  dal: food('Dal', 1, 'katori', 150, 9, 20, 4, 4),
  sabzi: food('Mixed veg sabzi', 1, 'katori', 120, 3, 12, 7, 4),
  salad: food('Salad', 1, 'bowl', 30, 1, 6, 0.2, 2),
  curd: food('Curd', 1, 'katori', 92, 5.2, 7, 4.8, 0),
  raita: food('Cucumber raita', 1, 'katori', 90, 4, 7, 5, 0.5),
  paneerBhurji: food('Paneer bhurji', 1, 'katori', 320, 18, 8, 24, 1),
  paneerTikka: food('Paneer tikka', 6, 'piece', 290, 19, 6, 21, 1),
  soya: food('Soya chunks curry', 1, 'katori', 180, 16, 14, 6, 4),
  rajma: food('Rajma', 1, 'katori', 190, 9, 27, 5, 7),
  chole: food('Chole', 1, 'katori', 210, 9, 28, 7, 8),
  khichdi: food('Dal khichdi', 1, 'bowl', 300, 11, 50, 6, 5),
  curdRice: food('Curd rice', 1, 'bowl', 280, 7, 45, 7, 1),
  chickenCurry: food('Chicken curry', 1, 'katori', 250, 25, 6, 14, 1),
  tandoori: food('Tandoori chicken', 2, 'piece', 260, 32, 4, 12, 0.5),
  fishCurry: food('Fish curry', 1, 'katori', 220, 22, 5, 12, 0.5),
  eggCurry: food('Egg curry', 1, 'katori', 240, 13, 6, 18, 1),
  eggBhurji: food('Egg bhurji', 2, 'egg', 220, 13, 3, 17, 0.5),
  boiledEgg: food('Boiled egg', 1, 'piece', 78, 6.3, 0.6, 5.3, 0),
  idli: food('Idli', 1, 'piece', 58, 2, 12, 0.2, 0.5),
  sambar: food('Sambar', 1, 'katori', 130, 6, 18, 4, 4),
  dosa: food('Dosa', 1, 'piece', 170, 4, 28, 5, 1),
  poha: food('Poha', 1, 'plate', 270, 5, 45, 8, 2),
  upma: food('Upma', 1, 'plate', 250, 6, 38, 8, 3),
  oats: food('Oats with milk', 1, 'bowl', 280, 12, 38, 9, 4),
  moongChilla: food('Moong dal chilla', 1, 'piece', 120, 7, 15, 3.5, 2),
  besanChilla: food('Besan chilla', 1, 'piece', 120, 6, 14, 4.5, 2.5),
  sprouts: food('Sprouts chaat', 1, 'bowl', 150, 10, 24, 1.5, 6),
  chana: food('Roasted chana', 30, 'g', 110, 6, 18, 2, 5),
  banana: food('Banana', 1, 'piece', 105, 1.3, 27, 0.4, 3),
  milk: food('Milk', 1, 'glass', 145, 7.8, 12, 7.5, 0),
};

interface CatalogIdea { name: string; meals: IdeaMeal[]; diet: Diet; parts: [Food, number][] }
const MAIN: IdeaMeal[] = ['Lunch', 'Dinner'];
const idea = (name: string, meals: IdeaMeal[], diet: Diet, ...parts: [Food, number][]): CatalogIdea => ({ name, meals, diet, parts });

/** Milo's own ideas, used next to the user's history. [food, how many servings] */
export const CATALOG: CatalogIdea[] = [
  idea('Idli (3) + sambar', ['Breakfast'], 'veg', [F.idli, 3], [F.sambar, 1]),
  idea('Dosa + sambar', ['Breakfast'], 'veg', [F.dosa, 1], [F.sambar, 1]),
  idea('Moong dal chilla (2) + curd', ['Breakfast', 'Dinner'], 'veg', [F.moongChilla, 2], [F.curd, 1]),
  idea('Besan chilla (2) + curd', ['Breakfast'], 'veg', [F.besanChilla, 2], [F.curd, 1]),
  idea('Oats with milk + banana', ['Breakfast'], 'veg', [F.oats, 1], [F.banana, 1]),
  idea('Poha + a glass of milk', ['Breakfast'], 'veg', [F.poha, 1], [F.milk, 1]),
  idea('Upma + curd', ['Breakfast'], 'veg', [F.upma, 1], [F.curd, 1]),
  idea('Egg bhurji + 2 rotis', ['Breakfast', 'Dinner'], 'egg', [F.eggBhurji, 1], [F.roti, 2]),
  idea('2 boiled eggs + a glass of milk', ['Breakfast', 'Snack'], 'egg', [F.boiledEgg, 2], [F.milk, 1]),
  idea('Dal + 2 rotis + sabzi', MAIN, 'veg', [F.dal, 1], [F.roti, 2], [F.sabzi, 1]),
  idea('Dal + rice + curd', MAIN, 'veg', [F.dal, 1], [F.rice, 1], [F.curd, 1]),
  idea('Rajma + 1 cup rice', MAIN, 'veg', [F.rajma, 1], [F.rice, 1]),
  idea('Chole + 2 rotis', MAIN, 'veg', [F.chole, 1], [F.roti, 2]),
  idea('Paneer bhurji + 2 rotis', MAIN, 'veg', [F.paneerBhurji, 1], [F.roti, 2]),
  idea('Paneer tikka + salad', MAIN, 'veg', [F.paneerTikka, 1], [F.salad, 1]),
  idea('Soya chunks curry + 2 rotis', MAIN, 'veg', [F.soya, 1], [F.roti, 2]),
  idea('Dal khichdi + curd', MAIN, 'veg', [F.khichdi, 1], [F.curd, 1]),
  idea('Curd rice', ['Lunch'], 'veg', [F.curdRice, 1]),
  idea('Chicken curry + 1 cup rice', MAIN, 'nonveg', [F.chickenCurry, 1], [F.rice, 1]),
  idea('Chicken curry + 2 rotis', MAIN, 'nonveg', [F.chickenCurry, 1], [F.roti, 2]),
  idea('Tandoori chicken + salad', MAIN, 'nonveg', [F.tandoori, 1], [F.salad, 1]),
  idea('Fish curry + 1 cup rice', MAIN, 'nonveg', [F.fishCurry, 1], [F.rice, 1]),
  idea('Egg curry + 2 rotis', MAIN, 'egg', [F.eggCurry, 1], [F.roti, 2]),
  idea('Sprouts chaat', ['Snack'], 'veg', [F.sprouts, 1]),
  idea('Roasted chana', ['Snack'], 'veg', [F.chana, 1]),
  idea('Banana + a glass of milk', ['Snack'], 'veg', [F.banana, 1], [F.milk, 1]),
  idea('Curd + 2 boiled eggs', ['Snack', 'Dinner'], 'egg', [F.curd, 1], [F.boiledEgg, 2]),
  idea('Paneer tikka (3 pieces)', ['Snack'], 'veg', [F.paneerTikka, 0.5]),
];

// ── Which meal, and how much of the day it gets ──

export const IDEA_MEALS: IdeaMeal[] = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];
const SHARE: Record<IdeaMeal, number> = { Breakfast: 25, Lunch: 35, Snack: 10, Dinner: 30 };
const SNACK_MAX_KCAL = 350;

const eaten = (log: DailyLog | null, meal: string) =>
  !!log?.meals.some((m) => m.name.toLowerCase() === meal.toLowerCase() && m.items.length);

/** The meal ideas are for: the one due now, or the next one still empty; a snack once dinner is in. */
export function nextMeal(log: DailyLog | null, now: Date): IdeaMeal {
  const h = now.getHours() + now.getMinutes() / 60;
  const due: IdeaMeal = h < 11 ? 'Breakfast' : h < 15.5 ? 'Lunch' : h < 18.5 ? 'Snack' : 'Dinner';
  const later = IDEA_MEALS.slice(IDEA_MEALS.indexOf(due));
  return later.find((m) => !eaten(log, m)) ?? 'Snack';
}

/** The part of what's left that this meal should take, with the main meals still to come. */
function shareFor(meal: IdeaMeal, log: DailyLog | null): number {
  if (meal === 'Snack') return SHARE.Snack / (SHARE.Snack + (eaten(log, 'Dinner') ? 0 : SHARE.Dinner));
  const left = IDEA_MEALS.slice(IDEA_MEALS.indexOf(meal)).filter((m) => m !== 'Snack' && (m === meal || !eaten(log, m)));
  return SHARE[meal] / left.reduce((s, m) => s + SHARE[m], 0);
}

// ── Building ideas ──

const round1 = (n: number) => Math.round(n * 10) / 10;
const COUNTED = /^(piece|pieces|pc|pcs|nos|no|roti|rotis|egg|eggs|slice|slices|idli|idlis)$/i;
const NONVEG = /chicken|mutton|fish|prawn|shrimp|beef|pork|keema|kheema|meat|lamb|crab|tuna|salmon|bacon|\bham\b|sausage|kebab|kabab/i;
const EGG = /\beggs?\b|omelet|omelette|\banda\b/i;

const keyOf = (names: string[]) => names.map((n) => n.trim().toLowerCase()).sort().join('|');

function fromParts(c: CatalogIdea): MealIdea {
  const items: FoodItem[] = c.parts.map(([f, n]) => ({
    id: '',
    name: f.name,
    servingSize: round1(f.size * n),
    servingUnit: f.unit,
    autoFetched: false,
    macros: {
      calories: Math.round(f.kcal * n),
      protein: round1(f.p * n),
      carbs: round1(f.c * n),
      fat: round1(f.f * n),
      fiber: round1(f.fib * n),
    },
  }));
  return { ...totals(items), key: keyOf(items.map((i) => i.name)), name: c.name, items, timesHad: 0 };
}

function totals(items: FoodItem[]) {
  const sum = (k: 'calories' | 'protein' | 'carbs' | 'fat') => items.reduce((s, i) => s + (i.macros?.[k] || 0), 0);
  return { calories: Math.round(sum('calories')), protein: round1(sum('protein')), carbs: round1(sum('carbs')), fat: round1(sum('fat')) };
}

/** "Paneer bhurji + 2 Roti", from the foods of a logged meal. */
export function nameOf(items: FoodItem[]): string {
  const part = (i: FoodItem) => (COUNTED.test(i.servingUnit || '') && i.servingSize > 1 ? `${i.servingSize} ${i.name}` : i.name);
  const names = items.slice(0, 3).map(part);
  return names.join(' + ') + (items.length > 3 ? ` + ${items.length - 3} more` : '');
}

/** Meals logged in past days, as ideas, with how often each was had. Newest copy wins. */
export function historyIdeas(days: DailyLog[], meal: IdeaMeal): MealIdea[] {
  const same = (name: string) => {
    const n = name.trim().toLowerCase();
    return meal === 'Lunch' || meal === 'Dinner' ? n === 'lunch' || n === 'dinner' : n === meal.toLowerCase();
  };
  const byKey = new Map<string, MealIdea>();
  [...days].sort((a, b) => (a.date < b.date ? 1 : -1)).forEach((d) =>
    d.meals.filter((m) => same(m.name) && m.items.length && m.items.length <= 5).forEach((m) => {
      const key = keyOf(m.items.map((i) => i.name));
      const seen = byKey.get(key);
      if (seen) { seen.timesHad++; return; }
      const items = m.items.map((i) => ({ ...i, id: '' }));
      const t = totals(items);
      if (t.calories < 80) return;
      byKey.set(key, { ...t, key, name: nameOf(items), items, timesHad: 1 });
    }),
  );
  return [...byKey.values()];
}

/** What the user's history says they eat: nonveg implies eggs; nothing known means veg. */
export function dietOf(days: DailyLog[]): Set<Diet> {
  const all: string[] = [];
  for (const d of days) for (const m of d.meals) for (const i of m.items) all.push(i.name);
  const names = all.join(' ');
  const ok = new Set<Diet>(['veg']);
  if (NONVEG.test(names)) { ok.add('nonveg'); ok.add('egg'); }
  else if (EGG.test(names)) ok.add('egg');
  return ok;
}

/** Scale an idea's portion (0.75 smaller, 1.25 bigger): every food and total by the same factor. */
export function scaleIdea(i: MealIdea, by: number): MealIdea {
  if (by === 1) return i;
  const items = i.items.map((f) => {
    const macros: Record<string, number> = {};
    for (const [k, v] of Object.entries(f.macros)) {
      macros[k] = k === 'calories' || k === 'sodium' ? Math.round((v as number) * by) : round1((v as number) * by);
    }
    return { ...f, servingSize: round1(f.servingSize * by), macros: macros as unknown as FoodItem['macros'] };
  });
  return { ...i, ...totals(items), items };
}

/**
 * Up to `count` ideas for the next meal, best first, or null when there's no gap
 * worth filling (under 150 kcal left). `skip` holds keys already shown, for "Other ideas".
 */
export function suggestMeals(opts: {
  log: DailyLog | null;
  goals: MacroGoals;
  history: DailyLog[];
  now: Date;
  skip?: Set<string>;
  count?: number;
}): IdeasResult | null {
  const { log, goals, history, now, skip, count = 3 } = opts;
  const today = log ? calculateDailyMacros(log) : { calories: 0, protein: 0 };
  const kcalLeft = Math.round((goals.calories || 0) - today.calories);
  const proteinLeft = Math.max(0, Math.round((goals.protein || 0) - today.protein));
  if (kcalLeft < 150) return null;

  const meal = nextMeal(log, now);
  const share = shareFor(meal, log);
  let budget = Math.max(150, kcalLeft * share);
  if (meal === 'Snack') budget = Math.min(budget, SNACK_MAX_KCAL);
  const needP = proteinLeft * share;

  const diet = dietOf(history);
  const mine = historyIdeas(history, meal);
  const mineKeys = new Set(mine.map((i) => i.key));
  const milo = CATALOG.filter((c) => c.meals.includes(meal) && diet.has(c.diet)).map(fromParts).filter((i) => !mineKeys.has(i.key));

  const scored = [...mine, ...milo]
    .filter((i) => !skip?.has(i.key))
    .filter((i) => i.calories <= kcalLeft + 50 && i.calories <= budget * 1.3 + 40)
    .filter((i) => meal === 'Snack' || i.calories >= Math.min(250, budget * 0.4))
    .map((i) => {
      const kcalFit = 1 - Math.min(1, Math.abs(i.calories - budget) / budget);
      const protFit = needP >= 5 ? Math.min(1, i.protein / needP) : 0.6;
      const density = Math.min(1, (i.protein * 4) / Math.max(1, i.calories) / 0.35);
      const familiar = i.timesHad ? 0.15 + 0.1 * Math.min(1, i.timesHad / 4) : 0;
      return { i, score: 0.4 * protFit + 0.3 * kcalFit + 0.15 * density + familiar };
    })
    .sort((a, b) => b.score - a.score);

  // Three different mains: not paneer bhurji twice with rotis and with rice.
  const picked: MealIdea[] = [];
  const mains = new Set<string>();
  for (const { i } of scored) {
    const main = i.items[0]?.name.trim().toLowerCase();
    if (mains.has(main)) continue;
    mains.add(main);
    picked.push(i);
    if (picked.length === count) break;
  }
  return { meal, kcalLeft, proteinLeft, ideas: picked };
}

/** Milo's one-line reason for an idea. */
export function reasonFor(i: MealIdea, r: Pick<IdeasResult, 'kcalLeft' | 'proteinLeft'>): string {
  const had = i.timesHad >= 2 ? `You've had this ${i.timesHad} times this month. ` : i.timesHad === 1 ? 'You had this recently. ' : '';
  const fits = i.calories <= r.kcalLeft ? 'stays under your calories' : `goes ${i.calories - r.kcalLeft} kcal over`;
  if (r.proteinLeft < 5) return `${had}Your protein is done for today, and this ${fits}.`;
  const pct = Math.round(Math.min(1, i.protein / r.proteinLeft) * 100);
  return `${had}This fills ${pct}% of your protein gap and ${fits}.`;
}

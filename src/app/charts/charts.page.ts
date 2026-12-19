import { Component, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { MealService } from '../services/meal.service';
import { DaySummary, MacroGoals, toDateKey } from '../models/nutrition.model';

type Metric = 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber';
type Status = 'on' | 'under' | 'over';
type Range = 7 | 30 | 90;

interface Day {
  date: Date;
  logged: boolean;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
}

/** A day's bar. Over-target days add a cap: the part above the target band. */
interface Bar { x: number; y: number; w: number; h: number; r: number; cls: string; capH: number; }
interface Label { x: number; text: string; }

const DEFAULT_FIBER = 30;
// Chart geometry (SVG viewBox units)
const W = 300, H = 150, TOP = 8, BOTTOM = 16;

/**
 * Trends: a plan score for the period, one focused chart switched by metric,
 * and a few highlights. Unlogged days are gaps, never zeros.
 */
@Component({
  selector: 'app-charts',
  templateUrl: './charts.page.html',
  styleUrls: ['./charts.page.scss'],
  standalone: false,
})
export class ChartsPage implements OnInit, OnDestroy {
  readonly ranges: { value: Range; label: string }[] = [
    { value: 7, label: '7D' },
    { value: 30, label: '30D' },
    { value: 90, label: '90D' },
  ];
  readonly metrics: { id: Metric; label: string; unit: string }[] = [
    { id: 'calories', label: 'Calories', unit: 'kcal' },
    { id: 'protein', label: 'Protein', unit: 'g' },
    { id: 'carbs', label: 'Carbs', unit: 'g' },
    { id: 'fat', label: 'Fat', unit: 'g' },
    { id: 'fiber', label: 'Fiber', unit: 'g' },
  ];
  readonly chart = { w: W, h: H };
  readonly ringSize = 112;
  readonly ringStroke = 11;

  range: Range = 7;
  metric: Metric = 'calories';
  selected: number | null = null;
  loaded = false;

  goals: MacroGoals = { calories: 2000, protein: 150, carbs: 250, fat: 65, fiber: DEFAULT_FIBER };
  current: Day[] = [];
  previous: Day[] = [];

  // Derived, recomputed on every change
  bars: Bar[] = [];
  labels: Label[] = [];
  bandY = 0;
  bandH = 0;
  goalY = 0;
  score = 0;
  scoreLabel = '';
  loggedCount = 0;
  calorieDays = 0;
  proteinDays = 0;
  streak = 0;

  private history: Day[] = []; // oldest → today, 2 × 90 days
  private loadId = 0;
  private goalsSub?: Subscription;

  constructor(private mealService: MealService, private router: Router) {}

  ngOnInit(): void {
    // Goals load asynchronously (storage, then server), so follow every update.
    this.goalsSub = this.mealService.goals$.subscribe((g) => {
      this.goals = { ...g };
      if (this.loaded) this.compute();
    });
  }

  ngOnDestroy(): void {
    this.goalsSub?.unsubscribe();
  }

  async ionViewWillEnter(): Promise<void> {
    this.selected = null;
    await this.load();
  }

  setRange(range: Range): void {
    if (range === this.range) return;
    this.range = range;
    this.selected = null;
    this.compute();
  }

  setMetric(metric: Metric): void {
    this.metric = metric;
    this.selected = null;
    this.compute();
  }

  select(index: number): void {
    this.selected = this.selected === index ? null : index;
  }

  goToToday(): void {
    this.router.navigate(['/tabs/today']);
  }

  // ── Template helpers ──

  get metricInfo() {
    return this.metrics.find((m) => m.id === this.metric)!;
  }

  get periodWord(): string {
    return this.range === 7 ? 'week' : `${this.range} days`;
  }

  get average(): number {
    return this.avg(this.current, this.metric);
  }

  /** Percent change of the average vs the previous period, or null if there is nothing to compare. */
  get change(): number | null {
    const prev = this.avg(this.previous, this.metric);
    if (!prev || !this.loggedCount) return null;
    return Math.round(((this.average - prev) / prev) * 100);
  }

  get goalFor(): number {
    return this.goal(this.metric);
  }

  get proteinAverage(): number {
    return this.avg(this.current, 'protein');
  }

  get selectedDay(): Day | null {
    return this.selected === null ? null : this.current[this.selected] ?? null;
  }

  get selectedStatus(): Status | null {
    const d = this.selectedDay;
    return d && d.logged ? this.status(d[this.metric], this.metric) : null;
  }

  get hasOver(): boolean {
    return this.metric !== 'protein' && this.metric !== 'fiber';
  }

  get ringDash(): string {
    const r = (this.ringSize - this.ringStroke) / 2;
    const c = 2 * Math.PI * r;
    return `${(c * this.score) / 100} ${c}`;
  }

  get ringRadius(): number {
    return (this.ringSize - this.ringStroke) / 2;
  }

  dayLabel(d: Date): string {
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  // ── Data ──

  private async load(): Promise<void> {
    const id = ++this.loadId;
    const today = new Date();
    const keys: { key: string; date: Date }[] = [];
    for (let i = 179; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      keys.push({ key: toDateKey(d), date: d });
    }
    const from = keys[0].key, to = keys[keys.length - 1].key;
    const apply = (totals: Record<string, DaySummary>) => {
      this.history = keys.map(({ key, date }) => this.toDay(date, totals[key]));
      this.loaded = true;
      this.compute();
    };

    // First visit: draw from this device's copy straight away, then refresh from the server.
    if (!this.loaded) {
      const local = await this.mealService.getDaySummaries(from, to, true).catch(() => ({}));
      if (id !== this.loadId) return;
      if (Object.keys(local).length) apply(local);
    }
    // One small request for all 180 days (it was one request per day).
    const fresh = await this.mealService.getDaySummaries(from, to).catch(() => null);
    if (id !== this.loadId) return; // a newer load started
    if (fresh) apply(fresh);
    else if (!this.loaded) apply({});
  }

  private toDay(date: Date, s: DaySummary | undefined): Day {
    if (!s || !s.items) return { date, logged: false, calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
    return {
      date,
      logged: true,
      calories: Math.round(s.calories),
      protein: Math.round(s.protein),
      carbs: Math.round(s.carbs),
      fat: Math.round(s.fat),
      fiber: Math.round(s.fiber || 0),
    };
  }

  private compute(): void {
    const n = this.range, len = this.history.length;
    this.current = this.history.slice(len - n);
    this.previous = this.history.slice(Math.max(0, len - 2 * n), len - n);

    const logged = this.current.filter((d) => d.logged);
    this.loggedCount = logged.length;
    this.calorieDays = logged.filter((d) => this.status(d.calories, 'calories') === 'on').length;
    this.proteinDays = logged.filter((d) => this.status(d.protein, 'protein') === 'on').length;

    // Plan score: calories in range (45%), protein goal (35%), days logged (20%).
    const base = Math.max(1, logged.length);
    this.score = Math.round(
      ((this.calorieDays / base) * 0.45 + (this.proteinDays / base) * 0.35 + (logged.length / n) * 0.2) * 100,
    );
    this.scoreLabel =
      this.score >= 80 ? 'Excellent' : this.score >= 65 ? 'Good' : this.score >= 45 ? 'Fair' : 'Getting started';

    // Streak of logged days ending today (or yesterday, if today has nothing yet).
    let i = len - 1;
    if (!this.history[i]?.logged) i--;
    let streak = 0;
    for (; i >= 0 && this.history[i].logged; i--) streak++;
    this.streak = streak;

    this.buildChart();
  }

  private buildChart(): void {
    const k = this.metric, goal = this.goal(k), days = this.current, n = days.length;
    const max = Math.max(goal * 1.3, ...days.map((d) => (d.logged ? d[k] : 0))) * 1.04;
    const y = (v: number) => TOP + (H - TOP - BOTTOM) * (1 - v / max);
    const slot = W / n;
    const bw = Math.max(2, slot * (n > 31 ? 0.7 : 0.62));
    const r = Math.min(5, bw / 2);

    const [lo, hi] = this.band(k);
    this.bandY = y(goal * hi);
    this.bandH = y(goal * lo) - y(goal * hi);
    this.goalY = y(goal);

    this.bars = days.map((d, j) => {
      const x = j * slot + (slot - bw) / 2;
      if (!d.logged) return { x, y: H - BOTTOM - 3, w: bw, h: 3, r: 1.5, cls: 'none', capH: 0 };
      const top = y(d[k]);
      const cls = this.status(d[k], k);
      const capH = cls === 'over' ? Math.max(0, this.bandY - top) : 0;
      return { x, y: top, w: bw, h: Math.max(1, H - BOTTOM - top), r, cls, capH };
    });

    this.labels = [];
    days.forEach((d, j) => {
      const text = this.axisLabel(n, j, d.date);
      if (text) this.labels.push({ x: j * slot + slot / 2, text });
    });
  }

  private axisLabel(n: number, j: number, d: Date): string {
    if (n <= 7) return d.toLocaleDateString(undefined, { weekday: 'narrow' });
    if (n <= 31) return j % 7 === (n - 1) % 7 ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
    return d.getDate() === 1 ? d.toLocaleDateString(undefined, { month: 'short' }) : '';
  }

  // ── Rules ──

  private goal(k: Metric): number {
    const g = k === 'fiber' ? this.goals.fiber || DEFAULT_FIBER : this.goals[k];
    return g > 0 ? g : 1;
  }

  /** Target band as fractions of the goal. Protein and fiber are "at least" goals. */
  private band(k: Metric): [number, number] {
    if (k === 'calories') return [0.9, 1.1];
    if (k === 'protein' || k === 'fiber') return [0.9, 1.1];
    return [0.85, 1.15];
  }

  private status(v: number, k: Metric): Status {
    const goal = this.goal(k);
    const [lo, hi] = this.band(k);
    if (v < goal * lo) return 'under';
    if ((k === 'protein' || k === 'fiber') || v <= goal * hi) return 'on';
    return 'over';
  }

  private avg(days: Day[], k: Metric): number {
    const logged = days.filter((d) => d.logged);
    return logged.length ? logged.reduce((a, d) => a + d[k], 0) / logged.length : 0;
  }
}

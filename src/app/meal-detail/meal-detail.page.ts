import { Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { MealService } from '../services/meal.service';
import { ToastService } from '../services/toast.service';
import { BackNavService } from '../services/back-nav.service';
import { DialogService } from '../services/dialog.service';
import {
  Meal,
  FoodItem,
  Macros,
  MacroGoals,
  MealTemplate,
  calculateMealMacros,
  generateId,
  getTodayKey,
} from '../models/nutrition.model';

@Component({
  selector: 'app-meal-detail',
  templateUrl: './meal-detail.page.html',
  styleUrls: ['./meal-detail.page.scss'],
  standalone: false,
})
export class MealDetailPage implements OnInit, OnDestroy {
  date: string = '';
  mealId: string = '';
  meal: Meal | null = null;
  loaded = false;
  mealMacros: Macros = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  goals: MacroGoals = { calories: 2000, protein: 150, carbs: 250, fat: 65, fiber: 30 };

  private sub?: Subscription;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private mealService: MealService,
    private dialog: DialogService,
    private backNav: BackNavService,
    private toastService: ToastService
  ) {}

  ngOnInit(): void {
    this.sub = this.mealService.goals$.subscribe((g) => (this.goals = g));
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  async ionViewWillEnter(): Promise<void> {
    this.date = this.route.snapshot.paramMap.get('date') || '';
    this.mealId = this.route.snapshot.paramMap.get('mealId') || '';
    await this.refresh();
    this.loaded = true;
  }

  async refresh(): Promise<void> {
    const log = await this.mealService.loadDay(this.date);
    this.meal = log.meals.find((m) => m.id === this.mealId) || null;
    if (this.meal) {
      this.mealMacros = calculateMealMacros(this.meal);
    }
  }

  /** "Thursday, 17 December" */
  get dateLabel(): string {
    if (!this.date) return '';
    const [y, m, d] = this.date.split('-').map(Number);
    const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };
    if (y !== new Date().getFullYear()) opts.year = 'numeric';
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', opts);
  }

  get backLabel(): string {
    if (this.route.snapshot.queryParamMap.get('from') === 'history') return 'History';
    return this.date === getTodayKey() ? 'Today' : 'Back';
  }

  /** Share of the daily calorie goal this meal covers. */
  get dayShare(): number {
    if (!this.goals.calories) return 0;
    return Math.round((this.mealMacros.calories / this.goals.calories) * 100);
  }

  /** Calories from each macro, used to size the split bar. */
  get split(): { protein: number; carbs: number; fat: number } {
    const p = this.mealMacros.protein * 4;
    const c = this.mealMacros.carbs * 4;
    const f = this.mealMacros.fat * 9;
    return { protein: p, carbs: c, fat: f };
  }

  addFood(): void {
    this.router.navigate(['/tabs/add-food', this.date, this.mealId], { queryParamsHandling: 'preserve' });
  }

  editItem(item: FoodItem): void {
    this.router.navigate(['/tabs/add-food', this.date, this.mealId, item.id], { queryParamsHandling: 'preserve' });
  }

  async removeItem(event: Event, item: FoodItem): Promise<void> {
    event.stopPropagation();
    const kcal = Math.round(item.macros?.calories || 0);
    const ok = await this.dialog.confirm({
      title: `Remove ${item.name}?`,
      message: `${kcal.toLocaleString()} kcal will come off ${this.meal?.name || 'this meal'}.`,
      confirmText: 'Remove',
      danger: true,
    });
    if (!ok) return;
    await this.mealService.removeFoodItem(this.date, this.mealId, item.id);
    await this.refresh();
  }

  async saveAsTemplate(): Promise<void> {
    const meal = this.meal;
    if (!meal) return;
    const template: MealTemplate = {
      id: generateId(),
      name: meal.name,
      icon: meal.icon,
      items: meal.items.map((i) => ({ ...i })),
    };
    // Answer the tap at once; only a failure to keep it on the phone swaps the toast for an error.
    const toast = this.toastService.success(`${meal.name} saved as a template`, { icon: 'bookmark-outline' });
    try {
      await this.mealService.saveTemplate(template);
    } catch {
      this.toastService.dismiss(toast);
      this.toastService.error("Couldn't save the template", { action: { label: 'Retry', handler: () => this.saveAsTemplate() } });
    }
  }

  async toggleComplete(): Promise<void> {
    await this.mealService.toggleMealComplete(this.date, this.mealId);
    await this.refresh();
  }

  async rename(): Promise<void> {
    const meal = this.meal;
    if (!meal) return;
    const name = await this.dialog.prompt({ title: 'Rename meal', value: meal.name, placeholder: 'Meal name', maxlength: 40 });
    if (name && name !== meal.name) {
      await this.mealService.renameMeal(this.date, meal.id, name, meal.icon);
      await this.refresh();
    }
  }

  async deleteMeal(): Promise<void> {
    const meal = this.meal;
    if (!meal) return;
    const n = meal.items.length;
    const ok = await this.dialog.confirm({
      title: `Delete ${meal.name}?`,
      message: n
        ? `${n} ${n === 1 ? 'item' : 'items'} · ${Math.round(this.mealMacros.calories).toLocaleString()} kcal will be removed.`
        : 'This empty meal will be removed.',
      danger: true,
    });
    if (!ok) return;
    await this.mealService.removeMeal(this.date, meal.id);
    this.goBack();
  }

  async openMenu(): Promise<void> {
    if (!this.meal) return;
    const n = this.meal.items.length;
    const action = await this.dialog.choose<'rename' | 'template' | 'delete'>({
      title: this.meal.name,
      message: `${n} ${n === 1 ? 'item' : 'items'} · ${Math.round(this.mealMacros.calories).toLocaleString()} kcal`,
      icon: 'ellipsis-horizontal',
      options: [
        { value: 'rename', label: 'Rename', icon: 'create-outline', detail: 'Change the meal name' },
        { value: 'template', label: 'Save as template', icon: 'bookmark-outline', detail: 'Add it again in one tap' },
        { value: 'delete', label: 'Delete meal', icon: 'trash-outline', detail: 'Remove it and its items', danger: true },
      ],
    });
    if (action === 'rename') await this.rename();
    else if (action === 'template') await this.saveAsTemplate();
    else if (action === 'delete') await this.deleteMeal();
  }

  /** Back to where the meal was opened: History, else Today. */
  async goBack(): Promise<void> {
    await this.backNav.back();
  }
}

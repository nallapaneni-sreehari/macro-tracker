import { Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ActionSheetController, AlertController, NavController } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { MealService } from '../services/meal.service';
import { ToastService } from '../services/toast.service';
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
    private navCtrl: NavController,
    private mealService: MealService,
    private alertCtrl: AlertController,
    private actionSheetCtrl: ActionSheetController,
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
    this.router.navigate(['/tabs/add-food', this.date, this.mealId]);
  }

  editItem(item: FoodItem): void {
    this.router.navigate(['/tabs/add-food', this.date, this.mealId, item.id]);
  }

  async removeItem(event: Event, item: FoodItem): Promise<void> {
    event.stopPropagation();
    const alert = await this.alertCtrl.create({
      header: 'Remove item',
      message: `Remove "${item.name}"?`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Remove',
          role: 'destructive',
          handler: async () => {
            await this.mealService.removeFoodItem(this.date, this.mealId, item.id);
            await this.refresh();
          },
        },
      ],
    });
    await alert.present();
  }

  async saveAsTemplate(): Promise<void> {
    if (!this.meal) return;
    const template: MealTemplate = {
      id: generateId(),
      name: this.meal.name,
      icon: this.meal.icon,
      items: [...this.meal.items],
    };
    await this.mealService.saveTemplate(template);
    this.toastService.success(`"${this.meal.name}" saved to your meals`);
  }

  async toggleComplete(): Promise<void> {
    await this.mealService.toggleMealComplete(this.date, this.mealId);
    await this.refresh();
  }

  async rename(): Promise<void> {
    const meal = this.meal;
    if (!meal) return;
    const alert = await this.alertCtrl.create({
      header: 'Rename meal',
      inputs: [{ name: 'name', type: 'text', value: meal.name, placeholder: 'Meal name' }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Save',
          handler: async (data) => {
            const name = (data.name || '').trim();
            if (name && name !== meal.name) {
              await this.mealService.renameMeal(this.date, meal.id, name, meal.icon);
              await this.refresh();
            }
          },
        },
      ],
    });
    await alert.present();
  }

  async deleteMeal(): Promise<void> {
    const meal = this.meal;
    if (!meal) return;
    const alert = await this.alertCtrl.create({
      header: 'Delete meal',
      message: `Remove "${meal.name}" and all its items?`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: async () => {
            await this.mealService.removeMeal(this.date, meal.id);
            this.goBack();
          },
        },
      ],
    });
    await alert.present();
  }

  async openMenu(): Promise<void> {
    if (!this.meal) return;
    const sheet = await this.actionSheetCtrl.create({
      header: this.meal.name,
      buttons: [
        { text: 'Rename', icon: 'create-outline', handler: () => { this.rename(); } },
        { text: 'Save as template', icon: 'bookmark-outline', handler: () => { this.saveAsTemplate(); } },
        { text: 'Delete meal', icon: 'trash-outline', role: 'destructive', handler: () => { this.deleteMeal(); } },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    await sheet.present();
  }

  goBack(): void {
    if (window.history.length > 1) {
      this.navCtrl.back();
    } else {
      this.navCtrl.navigateBack(['/tabs/today']);
    }
  }
}

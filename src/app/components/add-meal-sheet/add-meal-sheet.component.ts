import { Component, Input, OnInit } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { MEAL_ICONS, MealTemplate } from '../../models/nutrition.model';

/** What the sheet returns on dismiss (role "add"). The caller performs the actual add. */
export type AddMealChoice =
  | { kind: 'type'; name: string; icon: string }
  | { kind: 'custom'; name: string; icon: string }
  | { kind: 'template'; template: MealTemplate };

interface MealTypeTile {
  name: string;
  icon: string;
  added: boolean;
}

interface TemplateChip {
  template: MealTemplate;
  calories: number;
}

const CUSTOM_ICON = 'restaurant-outline';

/**
 * Quick-pick bottom sheet for adding a meal: one tap on a tile, template chip,
 * or a typed custom name adds the meal and closes the sheet.
 *
 * Styling uses only standard Ionic theme variables (primary, text, background,
 * medium, success) so it follows whatever theme is active, including future ones.
 */
@Component({
  selector: 'app-add-meal-sheet',
  templateUrl: './add-meal-sheet.component.html',
  styleUrls: ['./add-meal-sheet.component.scss'],
  standalone: false,
})
export class AddMealSheetComponent implements OnInit {
  /** Label of the day the meal is added to, e.g. "today" or "Mon, 15 Dec". */
  @Input() dayLabel = 'today';
  /** Names of meals already logged that day (marked with a check, still addable). */
  @Input() existingMealNames: string[] = [];
  @Input() templates: MealTemplate[] = [];
  /** Milo's ideas for today, if he has any: offered at the top (dismisses with role "milo"). */
  @Input() miloIdeas: { meal: string; count: number } | null = null;

  tiles: MealTypeTile[] = [];
  templateChips: TemplateChip[] = [];
  customName = '';

  constructor(private modalCtrl: ModalController) {}

  ngOnInit(): void {
    const existing = new Set(this.existingMealNames.map((n) => n.trim().toLowerCase()));
    this.tiles = Object.entries(MEAL_ICONS)
      .filter(([name]) => name !== 'Custom')
      .map(([name, icon]) => ({ name, icon, added: existing.has(name.toLowerCase()) }));
    this.templateChips = this.templates.map((template) => ({
      template,
      calories: Math.round(template.items.reduce((sum, i) => sum + (i.macros?.calories || 0), 0)),
    }));
  }

  pickType(tile: MealTypeTile): void {
    this.choose({ kind: 'type', name: tile.name, icon: tile.icon });
  }

  pickTemplate(chip: TemplateChip): void {
    this.choose({ kind: 'template', template: chip.template });
  }

  addCustom(): void {
    const name = this.customName.trim();
    if (!name) return;
    const icon = MEAL_ICONS[name] || MEAL_ICONS[this.titleCase(name)] || CUSTOM_ICON;
    this.choose({ kind: 'custom', name, icon });
  }

  /** Close the sheet; Today then shows Milo's card and scrolls to it. */
  askMilo(): void {
    this.modalCtrl.dismiss(null, 'milo');
  }

  close(): void {
    this.modalCtrl.dismiss(null, 'cancel');
  }

  private choose(choice: AddMealChoice): void {
    this.modalCtrl.dismiss(choice, 'add');
  }

  private titleCase(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  }
}

import { Component } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { WidgetPromptService } from '../../services/widget-prompt.service';
import { WidgetsSheetComponent } from './widgets-sheet.component';

/** P1: Milo's offer on Today, right after something was saved (WidgetPromptService.offer$). */
@Component({
  selector: 'app-widget-offer',
  templateUrl: './widget-offer.component.html',
  styleUrls: ['./widget-offer.component.scss'],
  standalone: false,
})
export class WidgetOfferComponent {
  busy = false;

  constructor(readonly prompt: WidgetPromptService, private modals: ModalController) {}

  notNow(): void {
    this.prompt.notNow();
  }

  async add(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if ((await this.prompt.add('milo')) === 'manual') await WidgetsSheetComponent.open(this.modals, { steps: true, stepsFor: 'milo' });
    } finally {
      this.busy = false;
    }
  }
}

/** P5: the chip by the date on Today ("Milo on home screen", later just his face). */
@Component({
  selector: 'app-widget-chip',
  template: `
    <button
      type="button"
      class="w-chip"
      *ngIf="prompt.chip$ | async as mode"
      [class.face]="mode === 'face'"
      (click)="open()"
      aria-label="Add Milo to your home screen">
      <img src="assets/milo/milo-face.svg" alt="" />
      <span *ngIf="mode === 'full'">Milo on home screen</span>
    </button>
  `,
  styleUrls: ['./widget-chip.component.scss'],
  standalone: false,
})
export class WidgetChipComponent {
  constructor(readonly prompt: WidgetPromptService, private modals: ModalController) {}

  open(): void {
    void WidgetsSheetComponent.open(this.modals);
  }
}

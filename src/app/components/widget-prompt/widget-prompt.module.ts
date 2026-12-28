import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { WidgetPreviewComponent } from './widget-preview.component';
import { WidgetsSheetComponent } from './widgets-sheet.component';
import { WidgetChipComponent, WidgetOfferComponent } from './widget-offer.component';

/** Inviting people to add the home screen widgets: Milo's offer, the header chip, the sheet. */
@NgModule({
  imports: [CommonModule, IonicModule],
  declarations: [WidgetPreviewComponent, WidgetsSheetComponent, WidgetOfferComponent, WidgetChipComponent],
  exports: [WidgetPreviewComponent, WidgetsSheetComponent, WidgetOfferComponent, WidgetChipComponent],
})
export class WidgetPromptModule {}

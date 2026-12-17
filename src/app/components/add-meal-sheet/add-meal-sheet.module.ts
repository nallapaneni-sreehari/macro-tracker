import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { AddMealSheetComponent } from './add-meal-sheet.component';

@NgModule({
  imports: [CommonModule, FormsModule, IonicModule],
  declarations: [AddMealSheetComponent],
  exports: [AddMealSheetComponent],
})
export class AddMealSheetModule {}

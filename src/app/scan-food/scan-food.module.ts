import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { ScanFoodPage } from './scan-food.page';

@NgModule({
  imports: [CommonModule, FormsModule, IonicModule],
  declarations: [ScanFoodPage],
  exports: [ScanFoodPage],
})
export class ScanFoodPageModule {}

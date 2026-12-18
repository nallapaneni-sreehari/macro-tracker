import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { IonicModule } from '@ionic/angular';

import { AddFoodPageRoutingModule } from './add-food-routing.module';

import { AddFoodPage } from './add-food.page';
import { ScanFoodPageModule } from '../scan-food/scan-food.module';

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicModule,
    AddFoodPageRoutingModule,
    ScanFoodPageModule,
  ],
  declarations: [AddFoodPage]
})
export class AddFoodPageModule {}

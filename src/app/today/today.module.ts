import { IonicModule } from '@ionic/angular';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TodayPage } from './today.page';
import { AstraPageModule } from '../astra/astra.module';
import { AddMealSheetModule } from '../components/add-meal-sheet/add-meal-sheet.module';
import { WaterTrackModule } from '../components/water-track/water-track.module';
import { QuickFabModule } from '../components/quick-fab/quick-fab.module';
import { ScanFoodPageModule } from '../scan-food/scan-food.module';

import { TodayPageRoutingModule } from './today-routing.module';

@NgModule({
  imports: [
    IonicModule,
    CommonModule,
    FormsModule,
    TodayPageRoutingModule,
    AstraPageModule,
    AddMealSheetModule,
    WaterTrackModule,
    QuickFabModule,
    ScanFoodPageModule,
  ],
  declarations: [TodayPage]
})
export class TodayPageModule {}

import { IonicModule } from '@ionic/angular';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TodayPage } from './today.page';
import { AstraPageModule } from '../astra/astra.module';
import { AddMealSheetModule } from '../components/add-meal-sheet/add-meal-sheet.module';
import { WaterTrackModule } from '../components/water-track/water-track.module';
import { LogBarModule } from '../components/log-bar/log-bar.module';
import { JournalEditorModule } from '../components/journal-editor/journal-editor.module';
import { ScanFoodPageModule } from '../scan-food/scan-food.module';
import { MiloIdeasModule } from '../components/milo-ideas/milo-ideas.module';
import { WidgetPromptModule } from '../components/widget-prompt/widget-prompt.module';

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
    LogBarModule,
    JournalEditorModule,
    ScanFoodPageModule,
    MiloIdeasModule,
    WidgetPromptModule,
  ],
  declarations: [TodayPage]
})
export class TodayPageModule {}

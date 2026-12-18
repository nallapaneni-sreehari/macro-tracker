import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { WaterTrackComponent } from './water-track.component';

@NgModule({
  imports: [CommonModule, IonicModule],
  declarations: [WaterTrackComponent],
  exports: [WaterTrackComponent],
})
export class WaterTrackModule {}

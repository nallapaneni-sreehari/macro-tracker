import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { QuickFabComponent } from './quick-fab.component';

@NgModule({
  imports: [CommonModule, IonicModule],
  declarations: [QuickFabComponent],
  exports: [QuickFabComponent],
})
export class QuickFabModule {}

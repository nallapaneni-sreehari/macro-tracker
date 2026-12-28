import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { LogBarComponent } from './log-bar.component';

@NgModule({
  imports: [CommonModule, FormsModule, IonicModule],
  declarations: [LogBarComponent],
  exports: [LogBarComponent],
})
export class LogBarModule {}

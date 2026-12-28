import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { MiloIdeasComponent } from './milo-ideas.component';

@NgModule({
  imports: [CommonModule, IonicModule],
  declarations: [MiloIdeasComponent],
  exports: [MiloIdeasComponent],
})
export class MiloIdeasModule {}

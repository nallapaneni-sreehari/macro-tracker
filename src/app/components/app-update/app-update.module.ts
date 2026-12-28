import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonicModule } from '@ionic/angular';
import { AppUpdatePageComponent } from './app-update-page.component';

/** In-app updates: the full-screen What's new page (AppUpdateService opens it). */
@NgModule({
  imports: [CommonModule, IonicModule],
  declarations: [AppUpdatePageComponent],
  exports: [AppUpdatePageComponent],
})
export class AppUpdateModule {}

export { AppUpdatePageComponent };

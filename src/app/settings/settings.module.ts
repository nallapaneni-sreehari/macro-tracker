import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';

import { SettingsPageRoutingModule } from './settings-routing.module';
import { SettingsPage } from './settings.page';
import { LoginPageModule } from '../login/login.module';
import { WidgetPromptModule } from '../components/widget-prompt/widget-prompt.module';

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicModule,
    SettingsPageRoutingModule,
    LoginPageModule,
    WidgetPromptModule,
  ],
  declarations: [SettingsPage],
})
export class SettingsPageModule {}

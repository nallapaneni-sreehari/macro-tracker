import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { JournalEditorComponent } from './journal-editor.component';

@NgModule({
  imports: [CommonModule, FormsModule, IonicModule],
  declarations: [JournalEditorComponent],
  exports: [JournalEditorComponent],
})
export class JournalEditorModule {}

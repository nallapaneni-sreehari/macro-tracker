import { Component, Input, OnInit } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

export type DialogKind = 'confirm' | 'prompt' | 'choose' | 'loading';

export interface DialogChip {
  label: string;
  value: string;
}

export interface DialogChoice<T = unknown> {
  value: T;
  label: string;
  icon?: string;
  detail?: string;
  danger?: boolean;
}

/**
 * The one dialog of the app (design D2 "Bottom sheet"): confirm, text/number
 * input, choose-one and the loader. Opened only through DialogService.
 */
@Component({
  selector: 'app-dialog',
  templateUrl: './dialog.component.html',
  styleUrls: ['./dialog.component.scss'],
  standalone: false,
})
export class DialogComponent implements OnInit {
  @Input() kind: DialogKind = 'confirm';
  @Input() title = '';
  @Input() message?: string;
  @Input() icon = 'help-circle-outline';
  @Input() danger = false;
  @Input() confirmText = 'OK';
  @Input() cancelText = 'Cancel';

  // prompt
  @Input() value: string | number = '';
  @Input() placeholder = '';
  @Input() inputMode: 'text' | 'decimal' | 'numeric' = 'text';
  @Input() suffix?: string;
  @Input() maxlength?: number;
  @Input() chips: DialogChip[] = [];

  // choose
  @Input() options: DialogChoice[] = [];
  @Input() layout: 'tiles' | 'list' = 'list';

  text = '';

  constructor(private modalCtrl: ModalController) {}

  ngOnInit(): void {
    this.text = this.value == null ? '' : String(this.value);
  }

  get canSave(): boolean {
    if (!this.text.trim()) return false;
    if (this.inputMode !== 'text') return !isNaN(parseFloat(this.text.replace(',', '.')));
    return true;
  }

  setChip(chip: DialogChip): void {
    this.text = chip.value;
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  }

  cancel(): void {
    this.modalCtrl.dismiss(null, 'cancel');
  }

  submit(): void {
    if (this.kind === 'prompt') {
      if (!this.canSave) return;
      const v = this.text.trim();
      this.modalCtrl.dismiss(this.inputMode === 'text' ? v : v.replace(',', '.'), 'confirm');
      return;
    }
    this.modalCtrl.dismiss(true, 'confirm');
  }

  pick(option: DialogChoice): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    this.modalCtrl.dismiss(option.value, 'confirm');
  }
}

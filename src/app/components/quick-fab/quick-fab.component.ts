import { Component, EventEmitter, HostListener, Output } from '@angular/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

/**
 * Floating speed dial on Today (design F1): a + button that opens
 * "Scan meal" and "Ask Milo" over a dimmed page.
 */
@Component({
  selector: 'app-quick-fab',
  templateUrl: './quick-fab.component.html',
  styleUrls: ['./quick-fab.component.scss'],
  standalone: false,
})
export class QuickFabComponent {
  @Output() scan = new EventEmitter<void>();
  @Output() milo = new EventEmitter<void>();

  open = false;

  toggle(): void {
    this.open = !this.open;
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  }

  close(): void {
    this.open = false;
  }

  pick(which: 'scan' | 'milo'): void {
    this.open = false;
    (which === 'scan' ? this.scan : this.milo).emit();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.open = false;
  }
}

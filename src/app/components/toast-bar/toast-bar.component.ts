import { ChangeDetectorRef, Component, HostListener, OnInit, OnDestroy } from '@angular/core';
import { Subscription } from 'rxjs';
import { ToastService, ToastItem } from '../../services/toast.service';

/** The app's single toast (T5 · glass + ring timer). Swipe up or down to dismiss. */
@Component({
  selector: 'app-toast-bar',
  templateUrl: './toast-bar.component.html',
  styleUrls: ['./toast-bar.component.scss'],
  standalone: false,
})
export class ToastBarComponent implements OnInit, OnDestroy {
  /** At most one toast: the newest regular one, else the offline one. */
  shown: ToastItem[] = [];
  dragY = 0;
  private startY: number | null = null;
  private sub?: Subscription;

  constructor(private toastService: ToastService, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.sub = this.toastService.toasts$.subscribe((list) => {
      const regular = list.filter((t) => t.variant !== 'offline');
      const top = regular.length ? regular[regular.length - 1] : list.find((t) => t.variant === 'offline');
      if (top && top.id !== this.shown[0]?.id) this.dragY = 0;
      this.shown = top ? [top] : [];
    });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  /**
   * Where the toast sits, checked on every render so it follows what's on screen:
   * - a bottom sheet is open (calendar, settings, add meal): top of the screen, so it never covers the sheet;
   * - a full-screen modal (Scan, Milo, sign-in): near the bottom edge, there's no tab bar;
   * - Today's log bar is open (speaking or typing a meal): top of the screen;
   * - Today's log bar is visible: just above it;
   * - otherwise: just above the tab bar.
   */
  placement(): string {
    if (!this.shown.length) return '';
    if (document.querySelector('ion-modal.show-modal.modal-sheet')) return 'at-top';
    // The note editor keeps its tool bar at the bottom (and the keyboard under it).
    if (document.querySelector('ion-modal.show-modal app-journal-editor')) return 'at-top';
    if (document.querySelector('ion-modal.show-modal')) return 'in-modal';
    const visible = (sel: string) => Array.from(document.querySelectorAll(sel)).some(
      (f) => !f.closest('.ion-page-hidden') && f.getClientRects().length > 0,
    );
    if (visible('app-log-bar .card')) return 'at-top';
    return visible('app-log-bar .dock') ? 'above-fab' : '';
  }

  /** Ionic marks a modal as shown only after its animation, so re-check the placement then. */
  @HostListener('document:ionModalDidPresent')
  @HostListener('document:ionModalDidDismiss')
  @HostListener('document:ionModalWillDismiss')
  onModalChange(): void {
    if (this.shown.length) this.cdr.detectChanges();
  }

  abs(n: number): number {
    return Math.abs(n);
  }

  runAction(t: ToastItem): void {
    t.action?.handler();
    this.toastService.dismiss(t.id);
  }

  onDown(e: PointerEvent): void {
    if ((e.target as HTMLElement).closest('button')) return;
    this.startY = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  onMove(e: PointerEvent): void {
    if (this.startY === null) return;
    this.dragY = e.clientY - this.startY;
  }

  onUp(t: ToastItem): void {
    if (this.startY === null) return;
    this.startY = null;
    if (Math.abs(this.dragY) > 40) this.toastService.dismiss(t.id);
    else this.dragY = 0;
  }

  iconFor(variant: ToastItem['variant']): string {
    const map: Record<string, string> = {
      success: 'checkmark',
      error: 'alert',
      warning: 'warning-outline',
      info: 'information',
      offline: 'cloud-offline-outline',
    };
    return map[variant] ?? 'information';
  }

  trackById(_: number, t: ToastItem): string {
    return t.id;
  }
}

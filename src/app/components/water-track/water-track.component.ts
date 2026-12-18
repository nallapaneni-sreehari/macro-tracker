import { Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

/** Size of one glass, in litres. */
export const GLASS_L = 0.25;

/**
 * Water card for Today: a tube split into one tick per glass (goal ÷ 250 ml).
 * Swipe right to fill, left to empty, or tap a tick. Each glass gives a light
 * haptic tick, and reaching the goal gives a success buzz.
 */
@Component({
  selector: 'app-water-track',
  templateUrl: './water-track.component.html',
  styleUrls: ['./water-track.component.scss'],
  standalone: false,
})
export class WaterTrackComponent {
  @Input() liters = 0;
  @Input() goal = 3;
  @Output() litersChange = new EventEmitter<number>();
  /** Tapping the total asks the parent for an exact amount. */
  @Output() exact = new EventEmitter<void>();

  @ViewChild('tube', { static: true }) tube!: ElementRef<HTMLElement>;
  @ViewChild('pop', { static: true }) pop!: ElementRef<HTMLElement>;

  popText = '';
  private start: { x: number; y: number; id: number } | null = null;
  private dragging = false;

  get glasses(): number {
    return Math.max(1, Math.round(this.goal / GLASS_L));
  }

  /** Whole glasses drunk. */
  get full(): number {
    return Math.floor(this.liters / GLASS_L + 1e-6);
  }

  get ticks(): number[] {
    return Array.from({ length: this.glasses }, (_, k) => k);
  }

  get pct(): number {
    return this.goal > 0 ? Math.min(100, (this.liters / this.goal) * 100) : 0;
  }

  get goalMet(): boolean {
    return this.liters >= this.goal - 1e-6;
  }

  // ── Gestures ──

  onDown(e: PointerEvent): void {
    this.start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    this.dragging = false;
  }

  onMove(e: PointerEvent): void {
    if (!this.start || e.pointerId !== this.start.id) return;
    const dx = Math.abs(e.clientX - this.start.x);
    const dy = Math.abs(e.clientY - this.start.y);
    if (!this.dragging) {
      if (dy > 10 && dy > dx) { this.start = null; return; } // vertical: let the page scroll
      if (dx < 6) return;
      this.dragging = true;
      this.tube.nativeElement.setPointerCapture(e.pointerId);
    }
    this.setCount(this.countAt(e.clientX));
  }

  onUp(e: PointerEvent): void {
    if (this.start && !this.dragging) {
      // Tap: fill up to the tapped glass, or empty it if it is the last full one
      const k = Math.min(this.glasses - 1, Math.floor(this.ratioAt(e.clientX) * this.glasses));
      this.setCount(this.full === k + 1 ? k : k + 1);
    }
    this.start = null;
    this.dragging = false;
  }

  onCancel(): void {
    this.start = null;
    this.dragging = false;
  }

  onKey(e: KeyboardEvent): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    this.setCount(Math.min(this.full, this.glasses) + step);
  }

  private ratioAt(clientX: number): number {
    const r = this.tube.nativeElement.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  }

  /** A glass counts once the finger is about a third of the way into it. */
  private countAt(clientX: number): number {
    return Math.round(this.ratioAt(clientX) * this.glasses + 0.15);
  }

  private setCount(count: number): void {
    const c = Math.max(0, Math.min(this.glasses, count));
    const before = this.liters;
    // Above the goal (e.g. 3.5 L of 3 L) the tube is full: a swipe to the end keeps the extra
    if (c === this.glasses && before >= this.goal) return;
    const next = Math.round(c * GLASS_L * 100) / 100;
    if (Math.abs(next - before) < 1e-6) return;

    const reached = before < this.goal - 1e-6 && next >= this.goal - 1e-6;
    this.liters = next;
    this.litersChange.emit(next);
    this.buzz(reached);
    this.showPop(next > before ? `+${Math.round((next - before) * 1000)} ml` : `−${Math.round((before - next) * 1000)} ml`);
  }

  private buzz(success: boolean): void {
    // On the web Capacitor falls back to navigator.vibrate; errors (no vibrator) are ignored
    const p = success
      ? Haptics.notification({ type: NotificationType.Success })
      : Haptics.impact({ style: ImpactStyle.Light });
    p.catch(() => undefined);
  }

  private showPop(text: string): void {
    this.popText = text;
    const el = this.pop.nativeElement;
    el.classList.remove('go');
    void el.offsetWidth; // restart the animation
    el.classList.add('go');
  }
}

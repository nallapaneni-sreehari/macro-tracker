import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info' | 'offline';

export interface ToastAction {
  label: string;
  handler: () => void;
}

export interface ToastOptions {
  /** Second line under the title, e.g. "3 items · 780 kcal". */
  detail?: string;
  /** Inline action such as Undo or Retry. Tapping it runs the handler and closes the toast. */
  action?: ToastAction;
  /** ms; 0 keeps it until dismissed. Defaults depend on the variant (see defaultDuration). */
  duration?: number;
  /** Ionicon name to use instead of the variant's icon, e.g. 'trash-outline' for a delete. */
  icon?: string;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
  detail?: string;
  icon?: string;
  duration: number; // ms, 0 = persistent
  dismissing: boolean;
  action?: ToastAction;
}

/**
 * One toast design for the whole app (T5 · glass + ring timer).
 * Copy rules: "Object + what happened", sentence case, no "!" and no emoji;
 * errors name what failed and offer Retry where it makes sense.
 * Only one toast shows at a time: a new one replaces the current one. The offline
 * toast is the exception: it waits underneath and comes back when the other one goes.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts$ = new BehaviorSubject<ToastItem[]>([]);
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  success(message: string, opts: ToastOptions = {}): string {
    return this.show('success', message, opts);
  }

  error(message: string, opts: ToastOptions = {}): string {
    return this.show('error', message, opts);
  }

  warning(message: string, opts: ToastOptions = {}): string {
    return this.show('warning', message, opts);
  }

  info(message: string, opts: ToastOptions = {}): string {
    return this.show('info', message, opts);
  }

  offline(message: string, opts: ToastOptions = {}): string {
    return this.show('offline', message, { ...opts, duration: 0 });
  }

  dismiss(id: string): void {
    const list = this.toasts$.value;
    const toast = list.find((t) => t.id === id);
    if (!toast || toast.dismissing) return;
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.toasts$.next(list.map((t) => (t.id === id ? { ...t, dismissing: true } : t)));
    setTimeout(() => this.toasts$.next(this.toasts$.value.filter((t) => t.id !== id)), 260);
  }

  dismissAll(): void {
    this.toasts$.value.forEach((t) => this.dismiss(t.id));
  }

  private defaultDuration(variant: ToastVariant, opts: ToastOptions): number {
    if (variant === 'offline') return 0;
    if (variant === 'error' || opts.action) return 5000;
    if (variant === 'warning') return 4000;
    return 3000;
  }

  private show(variant: ToastVariant, message: string, opts: ToastOptions): string {
    const id = Math.random().toString(36).slice(2);
    const duration = opts.duration ?? this.defaultDuration(variant, opts);
    const toast: ToastItem = { id, variant, message, detail: opts.detail, icon: opts.icon, duration, dismissing: false, action: opts.action };

    // One at a time: a new toast replaces the current one (the offline toast stays underneath).
    const keep = this.toasts$.value.filter((t) => {
      const replace = variant === 'offline' ? t.variant === 'offline' : t.variant !== 'offline';
      if (replace) {
        clearTimeout(this.timers.get(t.id));
        this.timers.delete(t.id);
      }
      return !replace;
    });
    this.toasts$.next([...keep, toast]);
    if (duration > 0) this.timers.set(id, setTimeout(() => this.dismiss(id), duration));
    this.buzz(variant);
    return id;
  }

  private buzz(variant: ToastVariant): void {
    const done = () => {};
    if (variant === 'success') Haptics.impact({ style: ImpactStyle.Light }).catch(done);
    else if (variant === 'error') Haptics.notification({ type: NotificationType.Error }).catch(done);
    else if (variant === 'warning') Haptics.notification({ type: NotificationType.Warning }).catch(done);
  }
}

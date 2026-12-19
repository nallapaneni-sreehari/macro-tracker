import { Injectable } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { Haptics, NotificationType } from '@capacitor/haptics';
import { DialogChip, DialogChoice, DialogComponent } from '../components/dialog/dialog.component';

export interface ConfirmOptions {
  title: string;
  message?: string;
  icon?: string;
  confirmText?: string;
  cancelText?: string;
  /** Red button and icon, warning buzz on open. */
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  message?: string;
  icon?: string;
  value?: string | number;
  placeholder?: string;
  confirmText?: string;
  inputMode?: 'text' | 'decimal' | 'numeric';
  suffix?: string;
  maxlength?: number;
  chips?: DialogChip[];
}

export interface ChooseOptions<T> {
  title: string;
  message?: string;
  icon?: string;
  options: DialogChoice<T>[];
  /** tiles: 2-column grid (meals); list: rows (actions). */
  layout?: 'tiles' | 'list';
}

export interface LoaderHandle {
  dismiss(): Promise<void>;
}

const SHOW_AFTER_MS = 300;
const MIN_VISIBLE_MS = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Drops undefined keys so they don't overwrite the defaults. */
const clean = <T extends object>(o: T): Partial<T> => {
  const out: Record<string, unknown> = {};
  Object.keys(o).forEach((k) => {
    const v = (o as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = v;
  });
  return out as Partial<T>;
};

/**
 * Our own dialogs and loader (design D2 "Bottom sheet") in place of Ionic's
 * alert, action sheet and loading boxes. All are sheet modals, so the phone's
 * Back button, a tap outside and a swipe down all mean Cancel.
 */
@Injectable({ providedIn: 'root' })
export class DialogService {
  constructor(private modalCtrl: ModalController) {}

  /** Resolves true only when the main button is tapped. */
  async confirm(opts: ConfirmOptions): Promise<boolean> {
    if (opts.danger) Haptics.notification({ type: NotificationType.Warning }).catch(() => undefined);
    const { role } = await this.open({
      kind: 'confirm',
      icon: opts.danger ? 'trash-outline' : 'help-circle-outline',
      confirmText: opts.danger ? 'Delete' : 'OK',
      ...clean(opts),
    });
    return role === 'confirm';
  }

  /** Resolves the trimmed text, or null when cancelled. */
  async prompt(opts: PromptOptions): Promise<string | null> {
    const { data, role } = await this.open({ kind: 'prompt', icon: 'create-outline', confirmText: 'Save', ...clean(opts) }, true);
    return role === 'confirm' ? (data as string) : null;
  }

  /** Resolves the chosen option's value, or null when cancelled. */
  async choose<T>(opts: ChooseOptions<T>): Promise<T | null> {
    const { data, role } = await this.open({ kind: 'choose', icon: 'list-outline', layout: 'list', ...clean(opts) });
    return role === 'confirm' ? (data as T) : null;
  }

  /**
   * Blocking loader. Shows only if the work takes longer than 300 ms, then stays
   * at least 500 ms so it never flashes. It can't be dismissed by the user.
   */
  loading(title: string, message?: string, icon = 'hourglass-outline'): LoaderHandle {
    const s = { done: false, released: false, shownAt: 0, modal: null as HTMLIonModalElement | null, ready: null as Promise<void> | null };
    const timer = setTimeout(() => {
      s.ready = (async () => {
        const modal = await this.modalCtrl.create({
          component: DialogComponent,
          componentProps: { kind: 'loading', title, message, icon },
          cssClass: 'dialog-sheet',
          breakpoints: [0, 1],
          initialBreakpoint: 1,
          handle: false,
          backdropDismiss: false,
          canDismiss: async () => s.released,
        });
        if (s.done) return;
        s.modal = modal;
        s.shownAt = Date.now();
        await modal.present();
      })();
    }, SHOW_AFTER_MS);

    return {
      dismiss: async () => {
        if (s.done) return;
        s.done = true;
        clearTimeout(timer);
        if (!s.ready) return;
        await s.ready.catch(() => undefined);
        if (!s.modal) return;
        const left = MIN_VISIBLE_MS - (Date.now() - s.shownAt);
        if (left > 0) await sleep(left);
        s.released = true;
        await s.modal.dismiss().catch(() => undefined);
      },
    };
  }

  /** Runs work with the loader up, always closing it afterwards. */
  async withLoading<T>(title: string, work: () => Promise<T>, message?: string, icon?: string): Promise<T> {
    const loader = this.loading(title, message, icon);
    try {
      return await work();
    } finally {
      await loader.dismiss();
    }
  }

  private async open(props: Record<string, unknown>, focusInput = false): Promise<{ data?: unknown; role?: string }> {
    const modal = await this.modalCtrl.create({
      component: DialogComponent,
      componentProps: props,
      cssClass: 'dialog-sheet',
      breakpoints: [0, 1],
      initialBreakpoint: 1,
      handle: true,
    });
    await modal.present();
    if (focusInput) {
      const input = modal.querySelector('input');
      if (input) {
        input.focus();
        input.select();
      }
    }
    return modal.onWillDismiss();
  }
}

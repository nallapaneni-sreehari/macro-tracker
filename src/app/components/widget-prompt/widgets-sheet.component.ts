import { Component, Input, OnDestroy, OnInit } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { WidgetKind, WidgetStatus } from '../../services/milo-widget.plugin';
import { WidgetPromptService } from '../../services/widget-prompt.service';

/**
 * "Home screen widgets": both widgets with today's numbers and an Add button each; or,
 * where the launcher can't add one from the app, the 3 steps to add it by hand.
 * Opened from the Today chip, Milo's offer card and Settings (WidgetsSheetComponent.open).
 */
@Component({
  selector: 'app-widgets-sheet',
  templateUrl: './widgets-sheet.component.html',
  styleUrls: ['./widgets-sheet.component.scss'],
  standalone: false,
})
export class WidgetsSheetComponent implements OnInit, OnDestroy {
  /** Start on the 3 steps (the launcher said no to adding from the app). */
  @Input() steps = false;
  /** Which widget the steps are about. */
  @Input() stepsFor: WidgetKind = 'milo';

  status: WidgetStatus | null = null;
  busy = false;
  private sub?: Subscription;

  constructor(private modal: ModalController, private prompt: WidgetPromptService) {}

  static async open(modals: ModalController, props: { steps?: boolean; stepsFor?: WidgetKind } = {}): Promise<void> {
    const m = await modals.create({
      component: WidgetsSheetComponent,
      componentProps: props,
      cssClass: 'settings-sheet',
      breakpoints: [0, 1],
      initialBreakpoint: 1,
      handle: true,
    });
    await m.present();
  }

  ngOnInit(): void {
    this.sub = this.prompt.status$.subscribe((s) => (this.status = s));
    void this.prompt.refresh();
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  onScreen(kind: WidgetKind): boolean {
    const s = this.status;
    return !!s && (kind === 'milo' ? s.miloDay : s.logBar) > 0;
  }

  async add(kind: WidgetKind): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const r = await this.prompt.add(kind);
      if (r === 'manual') {
        this.stepsFor = kind;
        this.steps = true;
      } else {
        // Android's dialog takes over; Milo says thanks once it's on the home screen.
        await this.modal.dismiss();
      }
    } finally {
      this.busy = false;
    }
  }

  close(): void {
    void this.modal.dismiss();
  }
}

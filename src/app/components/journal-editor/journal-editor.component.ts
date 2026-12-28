import { AfterViewInit, Component, ElementRef, Input, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { ModalController, Platform } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { JournalService } from '../../services/journal.service';
import { ToastService } from '../../services/toast.service';
import { DialogService } from '../../services/dialog.service';
import { JOURNAL_MAX_TEXT, JOURNAL_TAGS, JournalEntry, JournalTag, MOODS, Mood, moodOf } from '../../models/journal.model';
import { getTodayKey, toDateKey } from '../../models/nutrition.model';

export interface JournalEditorResult {
  saved?: JournalEntry;
  deleted?: JournalEntry;
}

/**
 * Full-screen note editor (Journal design J2): the day on top, room to write,
 * mood and tags as chips, and a bar with the (coming soon) mic. A new note
 * without a mood opens on "How do you feel?" first.
 * Dismisses with role 'saved' or 'deleted' (and the note as data), else 'cancel'.
 */
@Component({
  selector: 'app-journal-editor',
  templateUrl: './journal-editor.component.html',
  styleUrls: ['./journal-editor.component.scss'],
  standalone: false,
})
export class JournalEditorComponent implements OnInit, AfterViewInit, OnDestroy {
  /** The day the note is about. */
  @Input() date = getTodayKey();
  /** The note being edited; none for a new one. */
  @Input() entry?: JournalEntry;
  /** A mood picked before opening (the faces on Today's check-in card). */
  @Input() startMood?: number;
  /** Calories eaten that day, shown under the date. */
  @Input() kcal?: number;
  @ViewChild('ta') ta?: ElementRef<HTMLTextAreaElement>;

  readonly moods = MOODS;
  readonly tags = JOURNAL_TAGS;
  readonly max = JOURNAL_MAX_TEXT;
  text = '';
  mood: number | null = null;
  picked = new Set<string>();
  feelOpen = false;
  saving = false;

  private initial = '';
  private modal?: HTMLIonModalElement;
  private backSub?: Subscription;

  constructor(
    private journal: JournalService,
    private toast: ToastService,
    private dialog: DialogService,
    private modalCtrl: ModalController,
    private platform: Platform,
    private el: ElementRef<HTMLElement>,
  ) {}

  ngOnInit(): void {
    if (this.entry) {
      this.date = this.entry.date;
      this.text = this.entry.text;
      this.mood = this.entry.mood;
      this.picked = new Set(this.entry.tags);
    } else if (this.startMood) {
      this.mood = this.startMood;
    }
    this.initial = this.snapshot();
    // Back closes the mood sheet first (the modal itself listens at 100).
    this.backSub = this.platform.backButton.subscribeWithPriority(101, (next) => {
      if (this.feelOpen) this.feelOpen = false;
      else next();
    });
  }

  ngAfterViewInit(): void {
    // Leaving with unsaved words asks first (Cancel, Back, or a tap outside on wide screens).
    this.modal = this.el.nativeElement.closest('ion-modal') || undefined;
    if (this.modal) this.modal.canDismiss = (_data?: unknown, role?: string) => this.canLeave(role);
    if (!this.entry && !this.mood) setTimeout(() => (this.feelOpen = true), 250);
    else if (!this.entry) setTimeout(() => this.ta?.nativeElement.focus(), 350);
  }

  ngOnDestroy(): void {
    this.backSub?.unsubscribe();
  }

  // ───────────── Labels ─────────────

  get moodInfo(): Mood | undefined {
    return moodOf(this.mood);
  }

  get pickedTags(): JournalTag[] {
    return JOURNAL_TAGS.filter((t) => this.picked.has(t.id));
  }

  get dayName(): string {
    if (this.date === getTodayKey()) return 'Today';
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (this.date === toDateKey(y)) return 'Yesterday';
    return this.dateObj.toLocaleDateString('en-GB', { weekday: 'long' });
  }

  get dateLine(): string {
    const d = this.dateObj;
    const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    const parts = [d.toLocaleDateString('en-GB', opts)];
    const at = this.entry ? new Date(this.entry.createdAt) : new Date();
    parts.push(at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
    if (this.kcal) parts.push(`${Math.round(this.kcal).toLocaleString()} kcal${this.date === getTodayKey() ? ' so far' : ''}`);
    return parts.join(' · ');
  }

  get canSave(): boolean {
    return !!(this.text.trim() || this.mood || this.picked.size);
  }

  get dirty(): boolean {
    return this.snapshot() !== this.initial;
  }

  private get dateObj(): Date {
    const [y, m, d] = this.date.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  private snapshot(): string {
    return JSON.stringify([this.text.trim(), this.mood, [...this.picked].sort()]);
  }

  // ───────────── Mood and tags ─────────────

  openFeel(): void {
    this.feelOpen = true;
    this.buzz();
  }

  closeFeel(): void {
    this.feelOpen = false;
    if (!this.entry && !this.text) setTimeout(() => this.ta?.nativeElement.focus(), 200);
  }

  pickMood(v: number): void {
    this.mood = this.mood === v ? null : v;
    this.buzz();
  }

  toggleTag(id: string): void {
    if (this.picked.has(id)) this.picked.delete(id);
    else this.picked.add(id);
    this.picked = new Set(this.picked);
    this.buzz();
  }

  voice(): void {
    this.toast.info('Voice journaling is coming soon', { detail: 'For now, type your note.', icon: 'mic-outline' });
  }

  // ───────────── Save / delete / leave ─────────────

  async save(): Promise<void> {
    if (!this.canSave || this.saving) return;
    this.saving = true;
    const isNew = !this.entry;
    try {
      const saved = await this.journal.save({
        id: this.entry?.id,
        createdAt: this.entry?.createdAt,
        date: this.date,
        mood: this.mood,
        tags: [...this.picked],
        text: this.text,
      });
      await this.modal?.dismiss({ saved } as JournalEditorResult, 'saved');
      const mood = moodOf(saved.mood);
      this.toast.success(isNew ? 'Note saved' : 'Note updated', {
        detail: [this.dayName, mood?.label].filter(Boolean).join(' · '),
        action: isNew ? { label: 'Undo', handler: () => this.journal.remove(saved) } : undefined,
      });
    } catch {
      this.toast.error("Couldn't save the note", { action: { label: 'Retry', handler: () => this.save() } });
    } finally {
      this.saving = false;
    }
  }

  async remove(): Promise<void> {
    const entry = this.entry;
    if (!entry) return;
    try {
      await this.journal.remove(entry);
      await this.modal?.dismiss({ deleted: entry } as JournalEditorResult, 'deleted');
      this.toast.success('Note deleted', {
        icon: 'trash-outline',
        action: { label: 'Undo', handler: () => this.journal.save(entry) },
      });
    } catch {
      this.toast.error("Couldn't delete the note");
    }
  }

  cancel(): void {
    this.modal?.dismiss(null, 'cancel');
  }

  private async canLeave(role?: string): Promise<boolean> {
    if (role === 'saved' || role === 'deleted' || !this.dirty) return true;
    if (this.feelOpen && role !== 'cancel') {
      this.feelOpen = false;
      return false;
    }
    return this.dialog.confirm({
      title: 'Discard this note?',
      message: "What you've written won't be saved.",
      icon: 'trash-outline',
      confirmText: 'Discard',
      cancelText: 'Keep writing',
      danger: true,
    });
  }

  private buzz(): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  }
}

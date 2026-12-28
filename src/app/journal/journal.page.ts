import { Component, OnDestroy, OnInit } from '@angular/core';
import { ModalController, NavController } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { JournalService } from '../services/journal.service';
import { JournalEditorComponent } from '../components/journal-editor/journal-editor.component';
import { JOURNAL_TAGS, JournalDay, JournalEntry, JournalTag, Mood, moodOf, tagOf } from '../models/journal.model';
import { getTodayKey, toDateKey } from '../models/nutrition.model';

type Filter = { id: string; label: string; test: (e: JournalEntry) => boolean };

const PAGE = 30;

/**
 * Journal (design J2): every note as a diary, newest day first, each day with
 * what was eaten. Filter by mood or tag, search the words, tap a note to edit,
 * "New note" for today.
 */
@Component({
  selector: 'app-journal',
  templateUrl: './journal.page.html',
  styleUrls: ['./journal.page.scss'],
  standalone: false,
})
export class JournalPage implements OnInit, OnDestroy {
  days: JournalDay[] = [];
  more = false;
  loaded = false;
  loadingMore = false;
  failed = false;
  searchOpen = false;
  query = '';
  filterId = 'all';

  private sub?: Subscription;

  constructor(
    private journal: JournalService,
    private modalCtrl: ModalController,
    private navCtrl: NavController,
  ) {}

  ngOnInit(): void {
    // A note saved, changed, deleted or undone anywhere: show the list as it is now.
    this.sub = this.journal.changed$.subscribe(() => this.reload());
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  ionViewWillEnter(): void {
    this.reload();
  }

  async reload(): Promise<void> {
    try {
      const res = await this.journal.list(undefined, Math.max(PAGE, this.days.length));
      this.days = res.days;
      this.more = res.more;
      this.failed = false;
    } catch {
      this.failed = !this.days.length;
    }
    this.loaded = true;
  }

  async loadMore(): Promise<void> {
    if (!this.more || this.loadingMore || !this.days.length) return;
    this.loadingMore = true;
    try {
      const res = await this.journal.list(this.days[this.days.length - 1].date, PAGE);
      this.days = [...this.days, ...res.days.filter((d) => !this.days.some((x) => x.date === d.date))];
      this.more = res.more;
    } finally {
      this.loadingMore = false;
    }
  }

  // ───────────── Filters and search ─────────────

  /** All, good and low days, then the tags used most in the loaded notes. */
  get filters(): Filter[] {
    const counts = new Map<string, number>();
    this.days.forEach((d) => d.entries.forEach((e) => e.tags.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1))));
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => tagOf(id)).filter((t): t is JournalTag => !!t);
    return [
      { id: 'all', label: 'All', test: () => true },
      { id: 'good', label: '🙂 Good days', test: (e) => (e.mood ?? 0) >= 4 },
      { id: 'low', label: '😕 Low days', test: (e) => !!e.mood && e.mood <= 2 },
      ...top.map((t) => ({ id: t.id, label: t.label, test: (e: JournalEntry) => e.tags.includes(t.id) })),
    ];
  }

  get shown(): JournalDay[] {
    const f = this.filters.find((x) => x.id === this.filterId) || this.filters[0];
    const q = this.query.trim().toLowerCase();
    const match = (e: JournalEntry) =>
      f.test(e) &&
      (!q || e.text.toLowerCase().includes(q) || e.tags.some((t) => tagOf(t)?.label.toLowerCase().includes(q)) || moodOf(e.mood)?.label.toLowerCase() === q);
    return this.days
      .map((d) => ({ ...d, entries: d.entries.filter(match).slice().reverse() }))
      .filter((d) => d.entries.length);
  }

  get filtering(): boolean {
    return this.filterId !== 'all' || !!this.query.trim();
  }

  setFilter(id: string): void {
    this.filterId = this.filterId === id ? 'all' : id;
  }

  toggleSearch(): void {
    this.searchOpen = !this.searchOpen;
    if (!this.searchOpen) this.query = '';
    else setTimeout(() => (document.querySelector('.journal-page .search-box input') as HTMLInputElement | null)?.focus(), 80);
  }

  clearFilters(): void {
    this.filterId = 'all';
    this.query = '';
  }

  // ───────────── Labels ─────────────

  mood(e: JournalEntry): Mood | undefined {
    return moodOf(e.mood);
  }

  tagsOf(e: JournalEntry): JournalTag[] {
    return e.tags.map(tagOf).filter((t): t is JournalTag => !!t);
  }

  dayLabel(date: string): string {
    if (date === getTodayKey()) return 'Today';
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (date === toDateKey(y)) return 'Yesterday';
    const [yy, m, d] = date.split('-').map(Number);
    const opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
    if (yy !== new Date().getFullYear()) opts.year = 'numeric';
    return new Date(yy, m - 1, d).toLocaleDateString('en-GB', opts);
  }

  time(e: JournalEntry): string {
    return new Date(e.createdAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  trackDay = (_: number, d: JournalDay) => d.date;
  trackEntry = (_: number, e: JournalEntry) => e.id;

  // ───────────── Actions ─────────────

  async write(entry?: JournalEntry, day?: JournalDay): Promise<void> {
    const date = entry?.date || getTodayKey();
    const kcal = (day || this.days.find((d) => d.date === date))?.food?.calories;
    const modal = await this.modalCtrl.create({ component: JournalEditorComponent, componentProps: { date, entry, kcal } });
    await modal.present();
  }

  /** The food line: open that day on Today. */
  openDay(ev: Event, date: string): void {
    ev.stopPropagation();
    this.navCtrl.navigateBack(['/tabs/today'], { queryParams: { date } });
  }

  goBack(): void {
    this.navCtrl.navigateBack('/tabs/today');
  }
}

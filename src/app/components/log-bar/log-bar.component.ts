import { Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild } from '@angular/core';
import { Platform } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { AiService, SpokenItem } from '../../services/ai.service';
import { SpeechEnd, SpeechService } from '../../services/speech.service';
import { MealService } from '../../services/meal.service';
import { DialogService } from '../../services/dialog.service';
import { ToastService } from '../../services/toast.service';
import { FoodItem, MEAL_ICONS, calculateMealMacros, getTodayKey } from '../../models/nutrition.model';

type Mode = 'idle' | 'listen' | 'type' | 'think' | 'review' | 'empty';
interface Row extends SpokenItem { key: string; mult: number; checked: boolean }
interface Part { text: string; row?: Row }

const DEFAULT_MEALS = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];
const COUNTED = ['piece', 'slice'];
const FRACTIONS: Record<string, string> = { '0.25': '¼', '0.33': '⅓', '0.5': '½', '0.67': '⅔', '0.75': '¾' };
/** Letters, digits and combining marks (Telugu and Hindi vowel signs are marks). */
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
/** Text compared without case, punctuation or extra spaces ("Two idlis," = "two idlis"). */
const norm = (s: string) => (s.toLowerCase().match(WORD) || []).join(' ');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Dictation bar on Today (voice design V5): "What did you eat?" with Milo,
 * camera and mic. Speaking or typing opens a card where the foods turn into
 * highlighted words with their calories; tap one to fix the amount, then Add.
 */
@Component({
  selector: 'app-log-bar',
  templateUrl: './log-bar.component.html',
  styleUrls: ['./log-bar.component.scss'],
  standalone: false,
})
export class LogBarComponent implements OnInit, OnDestroy {
  /** Day the food is logged to (the day Today shows). */
  @Input() date = getTodayKey();
  @Output() scan = new EventEmitter<void>();
  @Output() milo = new EventEmitter<void>();
  @ViewChild('box') box?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('wave') wave?: ElementRef<HTMLElement>;

  mode: Mode = 'idle';
  canSpeak = false;
  /** Done was tapped and the last words are being written down. */
  writing = false;

  text = '';
  partial = '';
  draft = '';
  rows: Row[] = [];
  parts: Part[] = [];
  unplaced: Row[] = [];
  selKey: string | null = null;
  meal = this.mealForNow();
  adding = false;
  seconds = 0;
  msg = { title: '', text: '' };
  readonly bars = Array.from({ length: 26 }, (_, i) => i);
  /** Recent voice levels, newest last (drawn straight onto the wave). */
  private levels: number[] = new Array(26).fill(0);

  private mealPicked = false;
  /** Done was tapped: waiting for the last words. */
  private stopping = false;
  private parsedFor = '';
  private parsing: { text: string; job: Promise<boolean> } | null = null;
  private parseSeq = 0;
  private parseTimer: ReturnType<typeof setTimeout> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private backSub?: Subscription;

  constructor(
    private speech: SpeechService,
    private ai: AiService,
    private mealService: MealService,
    private dialog: DialogService,
    private toast: ToastService,
    private platform: Platform,
  ) {}

  async ngOnInit(): Promise<void> {
    // Back closes the card (and stops listening) before anything else.
    this.backSub = this.platform.backButton.subscribeWithPriority(70, (next) => {
      if (this.open) this.close();
      else next();
    });
    this.canSpeak = await this.speech.available();
  }

  ngOnDestroy(): void {
    this.backSub?.unsubscribe();
    this.close();
  }

  get open(): boolean {
    return this.mode !== 'idle';
  }

  get clock(): string {
    return `${Math.floor(this.seconds / 60)}:${String(this.seconds % 60).padStart(2, '0')}`;
  }

  /** Everything heard so far, settled words and the ones still being recognised. */
  get shown(): string {
    return `${this.text} ${this.partial}`.trim();
  }

  get selected(): Row | undefined {
    return this.rows.find((r) => r.key === this.selKey);
  }

  get primaryLabel(): string {
    return { listen: 'Done', type: 'Next', empty: 'Try again', think: 'Add', review: 'Add', idle: '' }[this.mode];
  }

  get primaryDisabled(): boolean {
    if (this.mode === 'think' || this.adding) return true;
    if (this.mode === 'type') return !this.draft.trim();
    if (this.mode === 'review') return !this.rows.length;
    return false;
  }

  // ───────────── Open / close ─────────────

  startTyping(): void {
    this.speech.cancel();
    this.stopClock();
    this.draft = this.text;
    this.mode = 'type';
    this.buzz();
    setTimeout(() => this.box?.nativeElement.focus(), 120);
  }

  /** Listen; with `more`, what's already there stays and new words are added. */
  async startListening(more = false): Promise<void> {
    if (!this.canSpeak) return this.startTyping();
    if (!(await this.micAllowed())) return;
    if (!more) this.reset();
    this.partial = '';
    this.mode = 'listen';
    this.seconds = 0;
    this.stopClock();
    this.clockTimer = setInterval(() => this.seconds++, 1000);
    this.buzz();
    try {
      this.levels.fill(0);
      await this.speech.start({
        text: (t) => this.onWords(t),
        level: (v) => this.drawLevel(v),
        end: (why) => this.onEnd(why),
      }, more ? this.text : '');
    } catch {
      this.onEnd('error');
    }
  }

  /** Done / stop: show "Writing it down…" at once; the last words follow. */
  async stopListening(): Promise<void> {
    if (this.mode !== 'listen') return;
    this.buzz();
    this.stopping = true;
    this.writing = true;
    this.stopClock();
    this.text = this.shown;
    this.partial = '';
    this.refreshParts();
    this.mode = 'think';
    await this.speech.stop();
  }

  close(): void {
    this.speech.cancel();
    this.stopClock();
    if (this.parseTimer) clearTimeout(this.parseTimer);
    this.mode = 'idle';
    this.reset();
  }

  private reset(): void {
    this.text = this.partial = this.draft = '';
    this.rows = [];
    this.parts = [];
    this.unplaced = [];
    this.selKey = null;
    this.parsedFor = '';
    this.parsing = null;
    this.parseSeq++;
    this.stopping = false;
    this.writing = false;
    this.mealPicked = false;
    this.meal = this.mealForNow();
  }

  /** The first time, say why the mic is needed before Android asks. */
  private async micAllowed(): Promise<boolean> {
    let state = await this.speech.permission().catch(() => 'denied' as const);
    if (state === 'prompt') {
      const ok = await this.dialog.confirm({
        title: 'Use the microphone?',
        message: 'Say what you ate and MacroTracker writes it down and works out the foods. Your recording is sent securely to be turned into text, and isn\'t kept.',
        icon: 'mic-outline',
        confirmText: 'Continue',
        cancelText: 'Not now',
      });
      if (!ok) return false;
      state = (await this.speech.requestPermission().catch(() => false)) ? 'granted' : 'denied';
    }
    if (state === 'denied') {
      this.micOff();
      return false;
    }
    return true;
  }

  private micOff(): void {
    this.toast.info('Microphone is off for MacroTracker', {
      detail: 'Turn it on in Settings › Apps › MacroTracker › Permissions, or type instead.',
    });
    this.startTyping();
  }

  // ───────────── Speech ─────────────

  private onWords(text: string): void {
    const before = norm(this.shown);
    this.text = text;
    this.partial = '';
    this.refreshParts();
    // Work out the foods in the background whenever the speaker pauses, so Done is instant.
    if (this.shown && norm(this.shown) !== before) {
      if (this.parseTimer) clearTimeout(this.parseTimer);
      this.parseTimer = setTimeout(() => { if (this.mode === 'listen') this.parse(this.shown); }, 450);
    }
  }

  private onEnd(why: SpeechEnd): void {
    this.stopClock();
    this.text = this.shown;
    this.partial = '';
    this.writing = false;
    if (this.mode !== 'listen' && !this.stopping) return;
    this.stopping = false;
    if (why === 'denied') return this.micOff();
    if (!this.text.trim()) {
      const [title, text] = {
        error: ["Couldn't start the microphone", 'Try again, or type what you ate.'],
        failed: ["Couldn't write that down", 'Check your connection and try again, or type it.'],
      }[why as 'error' | 'failed'] || ["Didn't catch that", 'Speak a little closer to the phone, or type it.'];
      this.showEmpty(title, text);
      return;
    }
    this.buzz();
    void this.finish(this.text);
  }

  // ───────────── Typing ─────────────

  onEnter(e: Event): void {
    const k = e as KeyboardEvent;
    if (k.shiftKey) return;
    k.preventDefault();
    this.primary();
  }

  /** Fix the words by typing (tap plain text, or the Aa button). */
  editText(): void {
    if (this.mode === 'review' || this.mode === 'empty' || this.mode === 'listen') this.startTyping();
  }

  // ───────────── Parse ─────────────

  private async finish(text: string): Promise<void> {
    this.text = text.trim();
    this.refreshParts();
    if (norm(this.parsedFor) !== norm(this.text)) {
      this.mode = 'think';
      const ok = await this.parse(this.text);
      if (this.mode !== 'think') return; // closed meanwhile
      if (!ok) {
        this.mode = 'review';
        this.toast.error("Couldn't work out the foods", { detail: 'Check your connection', action: { label: 'Retry', handler: () => this.finish(this.text) } });
        return;
      }
    }
    if (!this.rows.length) {
      this.showEmpty('No food in that', `"${this.text.slice(0, 60)}". Try again, or type it.`);
      return;
    }
    this.mode = 'review';
    this.selKey = this.rows.find((r) => r.unsure)?.key ?? null;
  }

  /** Parse `text` (shared if the same text is already being parsed). Resolves false on failure. */
  private parse(text: string): Promise<boolean> {
    if (this.parsing && norm(this.parsing.text) === norm(text)) return this.parsing.job;
    const seq = ++this.parseSeq;
    const job = this.ai.parseSpoken(text).then(
      (res) => {
        if (seq !== this.parseSeq) return true; // a newer parse won
        this.rows = res.items.map((it, i) => ({ ...it, key: `${seq}-${i}`, mult: 1, checked: false }));
        this.parsedFor = text;
        if (res.meal && !this.mealPicked) this.setMeal(res.meal);
        this.refreshParts();
        return true;
      },
      () => false,
    );
    this.parsing = { text, job };
    return job;
  }

  /** Split the text into plain words and food phrases (ignoring case and punctuation). */
  private refreshParts(): void {
    const text = this.shown;
    const taken: { from: number; to: number; row: Row }[] = [];
    const unplaced: Row[] = [];
    for (const row of this.rows) {
      const words = row.phrase.toLowerCase().match(WORD) || [];
      let hit: { from: number; to: number } | null = null;
      if (words.length) {
        const re = new RegExp(words.map(escapeRe).join('[^\\p{L}\\p{N}\\p{M}]+'), 'giu');
        for (let m = re.exec(text); m; m = re.exec(text)) {
          const from = m.index, to = from + m[0].length;
          if (!taken.some((t) => from < t.to && to > t.from)) { hit = { from, to }; break; }
          re.lastIndex = from + 1;
        }
      }
      if (hit) taken.push({ ...hit, row });
      else unplaced.push(row);
    }
    taken.sort((a, b) => a.from - b.from);
    const parts: Part[] = [];
    let pos = 0;
    for (const t of taken) {
      if (t.from > pos) parts.push({ text: text.slice(pos, t.from) });
      parts.push({ text: text.slice(t.from, t.to), row: t.row });
      pos = t.to;
    }
    if (pos < text.length) parts.push({ text: text.slice(pos) });
    this.parts = parts;
    this.unplaced = unplaced;
  }

  private showEmpty(title: string, text: string): void {
    this.msg = { title, text };
    this.mode = 'empty';
  }

  // ───────────── Review ─────────────

  select(row: Row): void {
    if (this.mode !== 'review') return;
    this.selKey = this.selKey === row.key ? null : row.key;
  }

  /** The food's name when the words don't say it (misheard, or Telugu / Hindi): "kobbari chutney" → Coconut chutney. */
  alias(r: Row): string {
    const heard = norm(r.phrase);
    const named = (r.name.toLowerCase().match(WORD) || []).some((w) => w.length >= 3 && heard.includes(w.slice(0, 4)));
    return named ? '' : r.name;
  }

  kcal(r: Row): number {
    return Math.round(r.calories * r.mult);
  }

  amount(r: Row): string {
    const g = Math.round(r.grams * r.mult);
    if (r.portionUnit === 'g' || r.portionUnit === 'ml') return `${g} ${r.portionUnit}`;
    // A picked option is said in its own words ("½ plate"), so the label and the chip agree.
    const said = r.options.find((o) => o.factor === r.mult)?.label || this.qty(r, r.mult);
    return `${said}${g ? ` · ${g} ${r.unit}` : ''}`;
  }

  private qty(r: Row, mult: number): string {
    const c = r.portionCount * mult;
    const unit = c > 1 && !/s$/.test(r.portionUnit) && r.portionUnit !== 'serving' ? `${r.portionUnit}s` : r.portionUnit;
    return `${this.fmt(c)} ${unit}`;
  }

  private fmt(n: number): string {
    const whole = Math.floor(n);
    const frac = FRACTIONS[(Math.round((n - whole) * 100) / 100).toString()];
    if (frac) return whole ? `${whole}${frac}` : frac;
    return `${Math.round(n * 10) / 10}`;
  }

  isCounted(r: Row): boolean {
    return !r.options.length && COUNTED.includes(r.portionUnit);
  }

  count(r: Row): number {
    return Math.max(1, Math.round(r.portionCount * r.mult));
  }

  step(r: Row, by: number): void {
    const next = this.count(r) + by;
    if (next < 1 || next > 50) return;
    r.mult = next / r.portionCount;
    r.checked = true;
    this.buzz();
  }

  /** Amounts to pick from: the AI's options for vague ones, else ½× … 2×. */
  choices(r: Row): { label: string; mult: number }[] {
    if (r.options.length) return r.options.map((o) => ({ label: o.label, mult: o.factor }));
    return [0.5, 1, 1.5, 2].map((m) => ({ label: this.qty(r, m), mult: m }));
  }

  pick(r: Row, mult: number): void {
    r.mult = mult;
    r.checked = true;
    this.buzz();
  }

  remove(r: Row): void {
    this.rows = this.rows.filter((x) => x !== r);
    this.selKey = null;
    this.refreshParts();
    this.buzz();
  }

  total(k: 'calories' | 'protein' | 'carbs' | 'fat'): number {
    return this.rows.reduce((s, r) => s + r[k] * r.mult, 0);
  }

  // ───────────── Meal ─────────────

  private mealForNow(): { id?: string; name: string; icon: string } {
    const h = new Date().getHours();
    const name = h < 11 ? 'Breakfast' : h < 16 ? 'Lunch' : h < 19 ? 'Snack' : 'Dinner';
    return { name, icon: MEAL_ICONS[name] };
  }

  private setMeal(name: string): void {
    this.meal = { name, icon: MEAL_ICONS[name] || 'restaurant-outline' };
  }

  /** Open ready to log a given meal (a reminder was tapped): typing, with the meal already chosen. */
  async openFor(name: string): Promise<void> {
    this.close();
    const day = await this.mealService.peekDay(this.date);
    const existing = day?.meals.find((m) => m.name === name);
    this.meal = { id: existing?.id, name, icon: existing?.icon || MEAL_ICONS[name] || 'restaurant-outline' };
    this.mealPicked = true;
    this.startTyping();
  }

  async chooseMeal(): Promise<void> {
    const day = await this.mealService.peekDay(this.date);
    const names = [...new Set([...DEFAULT_MEALS, ...(day?.meals || []).map((m) => m.name)])];
    const name = await this.dialog.choose<string>({
      title: 'Add to which meal?',
      icon: 'restaurant-outline',
      layout: 'tiles',
      options: names.map((n) => {
        const existing = day?.meals.find((m) => m.name === n);
        const kcal = existing?.items.length ? Math.round(calculateMealMacros(existing).calories) : 0;
        return {
          value: n,
          label: n,
          icon: existing?.icon || MEAL_ICONS[n] || 'restaurant-outline',
          detail: n === this.meal.name ? 'Selected' : kcal ? `${kcal.toLocaleString()} kcal so far` : 'Nothing yet',
        };
      }),
    });
    if (!name) return;
    const existing = day?.meals.find((m) => m.name === name);
    this.meal = { id: existing?.id, name, icon: existing?.icon || MEAL_ICONS[name] || 'restaurant-outline' };
    this.mealPicked = true;
  }

  // ───────────── Actions ─────────────

  primary(): void {
    if (this.mode === 'listen') void this.stopListening();
    else if (this.mode === 'type') { if (this.draft.trim()) void this.finish(this.draft); }
    else if (this.mode === 'empty') void this.startListening();
    else if (this.mode === 'review') void this.add();
  }

  private async add(): Promise<void> {
    if (this.adding || !this.rows.length) return;
    this.adding = true;
    const date = this.date;
    const meal = this.meal;
    const kcal = Math.round(this.total('calories'));
    const foods: FoodItem[] = this.rows.map((r) => ({
      id: '',
      name: r.name,
      servingSize: Math.round(r.grams * r.mult) || Math.round(r.portionCount * r.mult * 10) / 10,
      servingUnit: r.grams ? r.unit : r.portionUnit,
      autoFetched: false,
      macros: {
        calories: Math.round(r.calories * r.mult),
        protein: Math.round(r.protein * r.mult * 10) / 10,
        carbs: Math.round(r.carbs * r.mult * 10) / 10,
        fat: Math.round(r.fat * r.mult * 10) / 10,
        fiber: Math.round(r.fiber * r.mult * 10) / 10,
        sugar: Math.round(r.sugar * r.mult * 10) / 10,
        sodium: Math.round(r.sodium * r.mult),
      },
    }));
    try {
      const added = await this.mealService.addItemsToMeal(date, meal, foods);
      if (date !== getTodayKey()) await this.mealService.loadDay(date);
      Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
      const n = added.itemIds.length;
      this.toast.success(`${n} ${n === 1 ? 'item' : 'items'} added to ${meal.name}`, {
        detail: `${kcal.toLocaleString()} kcal`,
        action: {
          label: 'Undo',
          handler: async () => {
            await this.mealService.undoAddItems(date, added);
            if (date !== getTodayKey()) await this.mealService.loadDay(date);
          },
        },
      });
      this.close();
    } catch {
      this.toast.error("Couldn't add the foods", { action: { label: 'Retry', handler: () => this.add() } });
    } finally {
      this.adding = false;
    }
  }

  /** Scroll the wave: newest level on the right (outside Angular, straight to the DOM). */
  private drawLevel(v: number): void {
    this.levels.push(v);
    this.levels.shift();
    const bars = this.wave?.nativeElement.children;
    if (!bars) return;
    for (let i = 0; i < bars.length; i++) {
      (bars[i] as HTMLElement).style.height = `${Math.round(12 + this.levels[i] * 88)}%`;
    }
  }

  private stopClock(): void {
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.clockTimer = null;
  }

  private buzz(): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  }
}

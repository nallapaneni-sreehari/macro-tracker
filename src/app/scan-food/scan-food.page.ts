import { Component, ElementRef, Input, NgZone, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ModalController } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { environment } from '../../environments/environment';
import { MealService } from '../services/meal.service';
import { ToastService } from '../services/toast.service';
import { DialogService } from '../services/dialog.service';
import { FoodItem, Macros, MEAL_ICONS, calculateMealMacros, getTodayKey } from '../models/nutrition.model';

type Stage = 'camera' | 'scanning' | 'results' | 'error';

/** One food found in the photo. Macros are for the detected portion; `mult` scales it. */
interface ScanItem {
  key: string;
  name: string;
  count: number;
  unit: string;
  grams: number;
  gUnit: 'g' | 'ml';
  macros: Macros;
  confidence: number;
  box: number[] | null;
  mult: number;
  off: boolean;
  manual?: boolean;
}

interface ScanResponse {
  dish: string | null;
  reason: 'dark' | 'blurry' | 'no_food' | null;
  items: {
    name: string; portionCount: number; portionUnit: string; grams: number; unit: 'g' | 'ml';
    macros: Macros; confidence: number; box: number[] | null;
  }[];
}

const MAX_SIDE = 1024;          // photo is resized to this before upload (~150-300 KB JPEG)
const SLOW_AFTER_MS = 20000;
const DEFAULT_MEALS = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];

/** Scan food (design S3 "Radar"): camera → scanning → results → add to a meal. Opened as a modal. */
@Component({
  selector: 'app-scan-food',
  templateUrl: './scan-food.page.html',
  styleUrls: ['./scan-food.page.scss'],
  standalone: false,
})
export class ScanFoodPage implements OnInit, OnDestroy {
  /** Day to log to (YYYY-MM-DD). */
  @Input() date = getTodayKey();
  /** Pre-selected meal (when opened from a meal's Add food page). */
  @Input() mealId?: string;
  @Input() mealName?: string;

  @ViewChild('video') video?: ElementRef<HTMLVideoElement>;
  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;

  stage: Stage = 'camera';

  // Camera
  cameraReady = false;
  cameraError = '';
  torchAvailable = false;
  torchOn = false;
  level: 'ok' | 'tilt' | 'unknown' = 'unknown';
  private stream?: MediaStream;

  // Photo
  photo = '';
  private photoW = 1;
  private photoH = 1;

  // Scanning
  pct = 0;
  scanMsg = 'Uploading photo';
  slow = false;
  revealed = 0;
  private req?: Subscription;
  private timers: any[] = [];
  private scanStart = 0;
  private slowAt = SLOW_AFTER_MS;

  // Results
  dish = '';
  items: ScanItem[] = [];
  meal = { id: undefined as string | undefined, name: 'Lunch', icon: MEAL_ICONS['Lunch'] };
  editKey: string | null = null;
  added: { mealId: string; itemIds: string[]; createdMeal: boolean } | null = null;
  private addedToastId: string | null = null;
  adding = false;

  // Error
  error = { title: '', msg: '', icon: 'eye-off-outline', offline: false };

  private apiUrl = environment.apiUrl;
  private onOrientation = (e: DeviceOrientationEvent) => this.zone.run(() => this.updateLevel(e));

  constructor(
    private http: HttpClient,
    private modalCtrl: ModalController,
    private dialog: DialogService,
    private mealService: MealService,
    private toastService: ToastService,
    private zone: NgZone,
  ) {}

  ngOnInit(): void {
    this.meal = this.mealName
      ? { id: this.mealId, name: this.mealName, icon: MEAL_ICONS[this.mealName] || 'restaurant-outline' }
      : this.mealForNow();
    window.addEventListener('deviceorientation', this.onOrientation);
    setTimeout(() => this.startCamera());
  }

  ngOnDestroy(): void {
    this.stopCamera();
    this.cancelScan();
    window.removeEventListener('deviceorientation', this.onOrientation);
  }

  close(): void {
    this.modalCtrl.dismiss({ added: !!this.added });
  }

  // ───────────── Camera ─────────────

  async startCamera(): Promise<void> {
    this.cameraError = '';
    this.cameraReady = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.cameraError = 'This device can\'t show a live camera here. Take a photo or pick one instead.';
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1920 } },
        audio: false,
      });
      const v = this.video?.nativeElement;
      if (!v || this.stage !== 'camera') { this.stopCamera(); return; }
      v.srcObject = this.stream;
      await v.play().catch(() => undefined);
      this.cameraReady = true;
      const track = this.stream.getVideoTracks()[0];
      const caps: any = track?.getCapabilities?.() || {};
      this.torchAvailable = !!caps.torch;
    } catch (e: any) {
      this.cameraError = e?.name === 'NotAllowedError'
        ? 'Camera access is off. Allow it in your phone settings, or pick a photo instead.'
        : 'Couldn\'t open the camera. Take a photo or pick one instead.';
    }
  }

  stopCamera(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    this.cameraReady = false;
    this.torchOn = false;
  }

  async toggleTorch(): Promise<void> {
    const track: any = this.stream?.getVideoTracks()[0];
    if (!track) return;
    this.torchOn = !this.torchOn;
    try { await track.applyConstraints({ advanced: [{ torch: this.torchOn }] }); } catch { this.torchOn = false; }
  }

  private updateLevel(e: DeviceOrientationEvent): void {
    if (e.beta == null || e.gamma == null) return;
    this.level = Math.abs(e.beta) < 14 && Math.abs(e.gamma) < 14 ? 'ok' : 'tilt';
  }

  /** Shutter: crop the square under the round viewfinder and scan it. */
  shoot(): void {
    const v = this.video?.nativeElement;
    if (!v || !v.videoWidth) return;
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => undefined);
    const side = Math.min(v.videoWidth, v.videoHeight) * 0.86; // the circle covers ~86% of the shorter side
    const sx = (v.videoWidth - side) / 2, sy = (v.videoHeight - side) / 2;
    const out = Math.min(MAX_SIDE, Math.round(side));
    const c = document.createElement('canvas');
    c.width = out; c.height = out;
    c.getContext('2d')!.drawImage(v, sx, sy, side, side, 0, 0, out, out);
    this.usePhoto(c.toDataURL('image/jpeg', 0.82), out, out);
  }

  pickFile(capture: boolean): void {
    const input = this.fileInput?.nativeElement;
    if (!input) return;
    if (capture) input.setAttribute('capture', 'environment'); else input.removeAttribute('capture');
    input.value = '';
    input.click();
  }

  onFile(ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => this.zone.run(() => {
      const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
      const w = Math.round(img.width * k), h = Math.round(img.height * k);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d')!.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      this.usePhoto(c.toDataURL('image/jpeg', 0.82), w, h);
    });
    img.onerror = () => this.zone.run(() => {
      URL.revokeObjectURL(url);
      this.showError('unreadable');
    });
    img.src = url;
  }

  private usePhoto(dataUrl: string, w: number, h: number): void {
    this.photo = dataUrl;
    this.photoW = w;
    this.photoH = h;
    this.stopCamera();
    this.scan();
  }

  retake(): void {
    this.cancelScan();
    this.photo = '';
    this.items = [];
    this.clearAdded();
    this.editKey = null;
    this.stage = 'camera';
    setTimeout(() => this.startCamera());
  }

  // ───────────── Scanning ─────────────

  scan(): void {
    this.cancelScan();
    this.stage = 'scanning';
    this.pct = 0;
    this.revealed = 0;
    this.slow = false;
    this.items = [];
    this.scanStart = Date.now();
    this.slowAt = SLOW_AFTER_MS;
    const tick = setInterval(() => {
      const t = Date.now() - this.scanStart;
      this.pct = Math.round(95 * (1 - Math.exp(-t / 7000))); // eases towards 95% until the reply arrives
      this.scanMsg = t < 1500 ? 'Uploading photo' : t < 5000 ? 'Looking for foods' : t < 9000 ? 'Estimating portions' : 'Calculating macros';
      this.slow = t > this.slowAt;
    }, 200);
    this.timers.push(tick);

    this.req = this.http.post<ScanResponse>(`${this.apiUrl}/ai/scan-food`, { image: this.photo }).subscribe({
      next: (res) => this.onScanned(res),
      error: (err: HttpErrorResponse) => this.showError(
        err.status === 0 ? 'offline' : err.status === 413 ? 'too_large' : err.status === 422 ? 'unreadable' : err.status === 504 ? 'timeout' : 'failed',
      ),
    });
  }

  cancelScan(): void {
    this.req?.unsubscribe();
    this.req = undefined;
    this.timers.forEach((t) => { clearInterval(t); clearTimeout(t); });
    this.timers = [];
  }

  /** "Keep waiting": hide the slow prompt for another 20 s. */
  keepWaiting(): void {
    this.slowAt = Date.now() - this.scanStart + SLOW_AFTER_MS;
    this.slow = false;
  }

  /** Cancel from the scanning screen: back to the camera. */
  stopScanning(): void {
    this.retake();
  }

  private onScanned(res: ScanResponse): void {
    this.cancelScan();
    if (!res?.items?.length) {
      this.showError(res?.reason || 'no_food');
      return;
    }
    this.dish = res.dish || '';
    this.items = res.items.map((i, k) => ({
      key: 'i' + k,
      name: i.name,
      count: i.portionCount || 1,
      unit: i.portionUnit || 'serving',
      grams: i.grams || 100,
      gUnit: i.unit === 'ml' ? 'ml' : 'g',
      macros: i.macros,
      confidence: i.confidence ?? 0.8,
      box: i.box,
      mult: 1,
      off: false,
    }));
    // Show each find on the radar, then open the results
    this.pct = 100;
    this.scanMsg = `Found ${this.items.length} item${this.items.length > 1 ? 's' : ''}`;
    this.items.forEach((_, k) => this.timers.push(setTimeout(() => (this.revealed = k + 1), 160 * (k + 1))));
    this.timers.push(setTimeout(() => {
      this.stage = 'results';
      Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
    }, 160 * this.items.length + 700));
  }

  private showError(kind: string): void {
    this.cancelScan();
    const map: Record<string, [string, string, string]> = {
      dark: ['Too dark to see', 'Try again with more light, shooting straight down at the plate.', 'moon-outline'],
      blurry: ['A bit blurry', 'Hold the phone steady over the plate and try again.', 'eye-off-outline'],
      no_food: ['Nothing on the radar', 'We couldn\'t recognise food in this photo. Make sure the plate fills the circle.', 'eye-off-outline'],
      offline: ['You\'re offline', 'Scanning needs internet. Connect and try again.', 'cloud-offline-outline'],
      timeout: ['That took too long', 'The server is slow right now. Try again in a moment.', 'time-outline'],
      too_large: ['Photo is too large', 'Try a different photo, or take one with the camera.', 'image-outline'],
      unreadable: ['Can\'t open that photo', 'Pick a JPG or PNG photo, or use the camera.', 'image-outline'],
      failed: ['Scan failed', 'Something went wrong on our side. Try again.', 'alert-circle-outline'],
    };
    const [title, msg, icon] = map[kind] || map['failed'];
    this.error = { title, msg, icon, offline: kind === 'offline' || kind === 'timeout' || kind === 'failed' };
    this.stage = 'error';
    Haptics.notification({ type: NotificationType.Warning }).catch(() => undefined);
  }

  /** Spark / chip position for an item, mapped from the full photo to the round (cover-cropped) view. */
  sparkStyle(it: ScanItem): Record<string, string> {
    if (!it.box) return { display: 'none' };
    const [x, y, w, h] = it.box;
    const cx = (x + w / 2) * this.photoW, cy = (y + h / 2) * this.photoH;
    const side = Math.min(this.photoW, this.photoH);
    const ox = (this.photoW - side) / 2, oy = (this.photoH - side) / 2;
    const left = Math.max(4, Math.min(96, ((cx - ox) / side) * 100));
    const top = Math.max(4, Math.min(96, ((cy - oy) / side) * 100));
    return { left: left + '%', top: top + '%' };
  }

  // ───────────── Results ─────────────

  get live(): ScanItem[] {
    return this.items.filter((i) => !i.off);
  }

  val(it: ScanItem, k: keyof Macros): number {
    return (it.macros[k] || 0) * it.mult;
  }

  total(k: keyof Macros): number {
    return this.live.reduce((s, it) => s + this.val(it, k), 0);
  }

  qty(it: ScanItem): string {
    const n = it.count * it.mult;
    const num = this.fmtCount(n);
    const unit = n > 1 && !/s$/.test(it.unit) && ['piece', 'slice', 'cup', 'bowl', 'glass', 'plate'].includes(it.unit) ? it.unit + 's' : it.unit;
    return `${num} ${unit} · ${Math.round(it.grams * it.mult)} ${it.gUnit}`;
  }

  fmtCount(n: number): string {
    const whole = Math.floor(n + 1e-6), half = n - whole > 0.25 && n - whole < 0.75;
    if (half) return whole ? `${whole}½` : '½';
    return String(Math.round(n));
  }

  /** Donut ring around the photo: protein / carbs / fat share of calories. */
  get donut(): { color: string; dash: string; offset: number }[] {
    const p = this.total('protein') * 4, c = this.total('carbs') * 4, f = this.total('fat') * 9;
    const sum = p + c + f || 1, C = 2 * Math.PI * 92;
    let off = 0;
    return [[p, 'var(--macro-protein)'], [c, 'var(--macro-carbs)'], [f, 'var(--macro-fat)']].map(([v, color]) => {
      const len = Math.max(0, ((v as number) / sum) * C - 4);
      const seg = { color: color as string, dash: `${len} ${C}`, offset: -off };
      off += ((v as number) / sum) * C;
      return seg;
    });
  }

  miniBar(it: ScanItem): number[] {
    const p = this.val(it, 'protein') * 4, c = this.val(it, 'carbs') * 4, f = this.val(it, 'fat') * 9, s = p + c + f || 1;
    return [p / s * 100, c / s * 100, f / s * 100];
  }

  toggleItem(it: ScanItem, ev?: Event): void {
    ev?.stopPropagation();
    it.off = !it.off;
    this.clearAdded();
  }

  async chooseMeal(): Promise<void> {
    const day = await this.mealService.peekDay(this.date);
    const names = [...new Set([...DEFAULT_MEALS, ...(day?.meals || []).map((m) => m.name)])];
    const n = this.live.length;
    const name = await this.dialog.choose<string>({
      title: 'Add to which meal?',
      message: `${n} ${n === 1 ? 'item' : 'items'} · ${Math.round(this.total('calories')).toLocaleString()} kcal`,
      icon: 'restaurant-outline',
      layout: 'tiles',
      options: names.map((name) => {
        const existing = day?.meals.find((m) => m.name === name);
        const kcal = existing?.items.length ? Math.round(calculateMealMacros(existing).calories) : 0;
        return {
          value: name,
          label: name,
          icon: existing?.icon || MEAL_ICONS[name] || 'restaurant-outline',
          detail: name === this.meal.name ? 'Selected' : kcal ? `${kcal.toLocaleString()} kcal so far` : 'Nothing yet',
        };
      }),
    });
    if (!name) return;
    const existing = day?.meals.find((m) => m.name === name);
    this.meal = { id: existing?.id, name, icon: existing?.icon || MEAL_ICONS[name] || 'restaurant-outline' };
    this.clearAdded();
  }

  private mealForNow(): { id: undefined; name: string; icon: string } {
    const h = new Date().getHours();
    const name = h < 11 ? 'Breakfast' : h < 16 ? 'Lunch' : h < 19 ? 'Snack' : 'Dinner';
    return { id: undefined, name, icon: MEAL_ICONS[name] };
  }

  async addToMeal(): Promise<void> {
    if (this.adding || !this.live.length) return;
    this.adding = true;
    const foods: FoodItem[] = this.live.map((it) => ({
      id: '',
      name: it.name,
      servingSize: Math.round(it.grams * it.mult),
      servingUnit: it.gUnit,
      autoFetched: false,
      macros: {
        calories: Math.round(this.val(it, 'calories')),
        protein: Math.round(this.val(it, 'protein') * 10) / 10,
        carbs: Math.round(this.val(it, 'carbs') * 10) / 10,
        fat: Math.round(this.val(it, 'fat') * 10) / 10,
        fiber: Math.round(this.val(it, 'fiber') * 10) / 10,
        sugar: Math.round(this.val(it, 'sugar') * 10) / 10,
        sodium: Math.round(this.val(it, 'sodium')),
      },
    }));
    try {
      this.added = await this.mealService.addItemsToMeal(this.date, this.meal, foods);
      this.meal.id = this.added.mealId;
      const n = this.added.itemIds.length;
      this.addedToastId = this.toastService.success(`${n} ${n === 1 ? 'item' : 'items'} added to ${this.meal.name}`, {
        detail: `${Math.round(this.total('calories')).toLocaleString()} kcal`,
        action: { label: 'Undo', handler: () => this.undoAdd() },
      });
    } finally {
      this.adding = false;
    }
  }

  /** Forget the last add (after Undo or an edit), and take its Undo toast away. */
  private clearAdded(): void {
    this.added = null;
    if (this.addedToastId) this.toastService.dismiss(this.addedToastId);
    this.addedToastId = null;
  }

  async undoAdd(): Promise<void> {
    if (!this.added) return;
    const a = this.added;
    this.clearAdded();
    await this.mealService.undoAddItems(this.date, a);
    if (a.createdMeal) this.meal.id = this.mealId;
  }

  // ───────────── Edit sheet ─────────────

  get editing(): ScanItem | undefined {
    return this.items.find((i) => i.key === this.editKey);
  }

  openEdit(it: ScanItem): void {
    if (it.off) { it.off = false; this.clearAdded(); return; }
    this.editKey = it.key;
  }

  addMissed(): void {
    const it: ScanItem = {
      key: 'm' + Date.now(), name: '', count: 1, unit: 'serving', grams: 100, gUnit: 'g',
      macros: { calories: 0, protein: 0, carbs: 0, fat: 0 }, confidence: 1, box: null, mult: 1, off: false, manual: true,
    };
    this.items.push(it);
    this.editKey = it.key;
    this.clearAdded();
  }

  setMult(it: ScanItem, m: number): void {
    it.mult = m;
    this.clearAdded();
  }

  setGrams(it: ScanItem, value: string | number): void {
    const g = parseFloat(String(value));
    if (g > 0) { it.mult = g / it.grams; this.clearAdded(); }
  }

  setManualMacro(it: ScanItem, k: keyof Macros, value: string | number): void {
    const n = parseFloat(String(value));
    it.macros = { ...it.macros, [k]: n >= 0 ? n / it.mult : 0 };
    this.clearAdded();
  }

  closeEdit(): void {
    const it = this.editing;
    if (it && it.manual && !it.name.trim()) this.items = this.items.filter((x) => x !== it);
    else if (it) it.name = it.name.trim();
    this.editKey = null;
  }

  removeEditing(): void {
    const it = this.editing;
    if (!it) return;
    if (it.manual) this.items = this.items.filter((x) => x !== it);
    else it.off = !it.off;
    this.clearAdded();
    this.editKey = null;
  }

  trackKey = (_: number, it: ScanItem) => it.key;
}

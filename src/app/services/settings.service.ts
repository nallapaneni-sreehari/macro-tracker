import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { StorageService } from './storage.service';
import {
  UserProfile,
  AppSettings,
  DEFAULT_PROFILE,
  DEFAULT_SETTINGS,
  ThemeMode,
  ColorMode,
} from '../models/nutrition.model';

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly PROFILE_KEY = 'user_profile';
  private readonly SETTINGS_KEY = 'app_settings';

  profile$ = new BehaviorSubject<UserProfile>(DEFAULT_PROFILE);
  settings$ = new BehaviorSubject<AppSettings>(DEFAULT_SETTINGS);

  private ready: Promise<void>;

  constructor(private storage: StorageService) {
    this.ready = this.init();
  }

  private async init(): Promise<void> {
    const profile = await this.storage.get<UserProfile>(this.PROFILE_KEY);
    this.profile$.next(profile || DEFAULT_PROFILE);

    const settings = await this.storage.get<AppSettings>(this.SETTINGS_KEY);
    this.settings$.next(settings ? { ...DEFAULT_SETTINGS, ...settings } : DEFAULT_SETTINGS);

    this.applyTheme(this.settings$.value.theme, this.settings$.value.colorMode);
  }

  /** The saved settings, once they have been read. */
  async whenLoaded(): Promise<AppSettings> {
    await this.ready.catch(() => undefined);
    return this.settings$.value;
  }

  /** Read profile and settings again (after signing in to an account). */
  reload(): Promise<void> {
    this.ready = this.init();
    return this.ready;
  }

  // ── Profile ──

  async saveProfile(profile: UserProfile): Promise<void> {
    await this.storage.set(this.PROFILE_KEY, profile);
    this.profile$.next({ ...profile });
  }

  // ── Settings ──

  async saveSettings(settings: AppSettings): Promise<void> {
    await this.storage.set(this.SETTINGS_KEY, settings);
    this.settings$.next({ ...settings });
    this.applyTheme(settings.theme, settings.colorMode);
  }

  async updateTheme(theme: ThemeMode): Promise<void> {
    const settings = { ...this.settings$.value, theme };
    await this.saveSettings(settings);
  }

  // ── Theme ──

  private readonly THEME_CLASSES = ['theme-aurora', 'theme-ember', 'theme-midnight', 'theme-coral', 'theme-mint'];

  applyTheme(theme: ThemeMode, mode: ColorMode = 'system'): void {
    const body = document.body;
    // Remove all theme classes
    this.THEME_CLASSES.forEach(cls => body.classList.remove(cls));
    // Apply selected theme
    body.classList.add(`theme-${theme}`);
    // Colour mode: no class = follow the system
    body.classList.remove('mode-light', 'mode-dark');
    if (mode === 'light' || mode === 'dark') body.classList.add(`mode-${mode}`);
    // Persist for instant load on next visit (read by the inline script in index.html)
    localStorage.setItem('macro_tracker_theme', theme);
    localStorage.setItem('macro_tracker_mode', mode);
  }

  // ── Data management ──

  async clearAllData(): Promise<void> {
    await this.storage.clearAllData(); // one request, not one per saved day
    this.profile$.next(DEFAULT_PROFILE);
    this.settings$.next(DEFAULT_SETTINGS);
    this.applyTheme('aurora', 'system');
  }

  async exportData(): Promise<string> {
    const data = await this.storage.exportAll(); // one request, not one per saved day
    return JSON.stringify(data, null, 2);
  }
}

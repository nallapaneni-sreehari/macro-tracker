import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

export interface AppUpdatePlugin {
  /** This app's version, and whether Android lets it install updates right now. */
  info(): Promise<{ versionCode: number; versionName: string; canInstall: boolean }>;
  /**
   * Download (or resume) the APK, then check it: size, SHA-256, same app, newer, same signing key.
   * Rejects with a code (models/app-update.ts UpdateErrorCode); 'cancelled' after cancel().
   */
  download(opts: { url: string; versionCode: number; size: number; sha256: string | null }): Promise<{ bytes: number }>;
  cancel(): Promise<void>;
  /** A checked APK for this version is already on the phone. */
  downloaded(opts: { versionCode: number }): Promise<{ ready: boolean }>;
  canInstall(): Promise<{ allowed: boolean }>;
  /** Android's "Install unknown apps" switch for MacroTracker; resolves when the person is back. */
  allowInstall(): Promise<{ allowed: boolean }>;
  /** Hands the APK to Android's installer ("Do you want to update this app?"). */
  install(opts: { versionCode: number }): Promise<void>;
  /** Deletes old downloads (not newer than this app), except `keep`. */
  cleanup(opts: { keep?: number }): Promise<{ removed: number }>;
  addListener(event: 'progress', fn: (p: { downloaded: number; total: number }) => void): Promise<PluginListenerHandle>;
}

/** In-app updates. Native side: android/app/src/main/java/in/iamsreehari/macrotracker/update. */
export const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');

/** Only the Android app updates itself; the web app is always the latest. */
export const updatesSupported = (): boolean => Capacitor.getPlatform() === 'android';

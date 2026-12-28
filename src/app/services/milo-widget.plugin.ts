import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

/** A widget button the user tapped, which opened the app. */
export interface WidgetAction {
  action: 'today' | 'voice' | 'scan' | 'type' | 'log';
  /** For 'log': the meal Milo was hungry for. */
  meal?: string;
}

export interface MiloWidgetPlugin {
  /** Save the snapshot (models/widget-snapshot.ts, as JSON) and redraw every widget. */
  update(opts: { json: string }): Promise<void>;
  /** Signed out: forget everything; the widgets ask you to sign in. */
  clear(): Promise<void>;
  /** Glasses added with + Glass that haven't reached the server (offline); handed over and forgotten. */
  takePendingWater(): Promise<{ date?: string; glasses: number }>;
  addListener(event: 'action', fn: (a: WidgetAction) => void): Promise<PluginListenerHandle>;
}

/** Home screen widgets. Native side: android/app/src/main/java/in/iamsreehari/macrotracker/widget. */
export const MiloWidget = registerPlugin<MiloWidgetPlugin>('MiloWidget');

/** Whether this build has the widgets (the Android app). */
export const widgetsSupported = (): boolean => Capacitor.getPlatform() === 'android';

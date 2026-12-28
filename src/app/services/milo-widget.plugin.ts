import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

/** A widget button the user tapped, which opened the app. */
export interface WidgetAction {
  action: 'today' | 'voice' | 'scan' | 'type' | 'log';
  /** For 'log': the meal Milo was hungry for. */
  meal?: string;
}

export type WidgetKind = 'milo' | 'logbar';

export interface WidgetStatus {
  pinSupported: boolean;
  miloDay: number;
  logBar: number;
}

export interface MiloWidgetPlugin {
  /** Save the snapshot (models/widget-snapshot.ts, as JSON) and redraw every widget. */
  update(opts: { json: string }): Promise<void>;
  /** Signed out: forget everything; the widgets ask you to sign in. */
  clear(): Promise<void>;
  /** How many of each widget are on the home screen; whether Android can add one from the app. */
  status(): Promise<WidgetStatus>;
  /** Android's "Add to home screen" dialog, with today's numbers. false: the launcher can't (show the steps). */
  requestPin(opts: { kind: WidgetKind }): Promise<{ requested: boolean }>;
  /** Glasses added with + Glass that haven't reached the server (offline); handed over and forgotten. */
  takePendingWater(): Promise<{ date?: string; glasses: number }>;
  addListener(event: 'action', fn: (a: WidgetAction) => void): Promise<PluginListenerHandle>;
  /** A widget was just added from requestPin. */
  addListener(event: 'pinned', fn: () => void): Promise<PluginListenerHandle>;
}

/** Home screen widgets. Native side: android/app/src/main/java/in/iamsreehari/macrotracker/widget. */
export const MiloWidget = registerPlugin<MiloWidgetPlugin>('MiloWidget');

/** Whether this build has the widgets (the Android app). */
export const widgetsSupported = (): boolean => Capacitor.getPlatform() === 'android';

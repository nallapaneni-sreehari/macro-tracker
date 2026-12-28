/**
 * In-app updates (Android): what the server says is the newest app (GET /api/app/latest,
 * read from the latest published GitHub release) and the small rules around offering it.
 * Pure functions, so they can be tested without a phone. The service is
 * services/app-update.service.ts; the page is components/app-update.
 */

export interface AppReleaseFeature {
  title: string;
  text: string;
}

export interface AppRelease {
  versionCode: number;
  versionName: string;
  /** Phones below this must update: the page can't be closed. 0 = none. */
  minVersionCode: number;
  apk: { url: string; size: number; sha256: string | null };
  /** "Meet Milo" */
  title: string;
  /** "Speak your meals, get reminded…" */
  sub: string;
  features: AppReleaseFeature[];
}

export type UpdateStage = 'idle' | 'available' | 'downloading' | 'ready' | 'permission' | 'error';

export type UpdateErrorCode =
  | 'network' | 'http' | 'size' | 'checksum' | 'bad-file' | 'not-newer' | 'signature'
  | 'storage' | 'installer' | 'missing' | 'settings' | 'busy' | 'unknown';

export interface UpdateState {
  stage: UpdateStage;
  release: AppRelease | null;
  downloaded: number;
  total: number;
  /** Bytes per second, smoothed; 0 until known. */
  rate: number;
  error: UpdateErrorCode | null;
}

export const IDLE_UPDATE: UpdateState = { stage: 'idle', release: null, downloaded: 0, total: 0, rate: 0, error: null };

/** "Not now" on a version: asked again after this long (or at once for an even newer one). */
export const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
/** The server is asked at start and on resume, at most this often. */
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export interface UpdateSnooze {
  versionCode: number;
  until: number;
}

/** A release the server sent, checked: null unless it's usable. */
export function readRelease(x: unknown): AppRelease | null {
  const r = x as Partial<AppRelease> | null;
  if (!r || typeof r !== 'object') return null;
  if (!Number.isInteger(r.versionCode) || (r.versionCode as number) <= 0) return null;
  if (!r.apk || typeof r.apk.url !== 'string' || !/^https:\/\//.test(r.apk.url)) return null;
  return {
    versionCode: r.versionCode as number,
    versionName: String(r.versionName || ''),
    minVersionCode: Number.isInteger(r.minVersionCode) ? (r.minVersionCode as number) : 0,
    apk: {
      url: r.apk.url,
      size: Number(r.apk.size) > 0 ? Number(r.apk.size) : 0,
      sha256: typeof r.apk.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(r.apk.sha256) ? r.apk.sha256 : null,
    },
    title: String(r.title || ''),
    sub: String(r.sub || ''),
    features: Array.isArray(r.features)
      ? r.features.filter((f) => f && typeof f.title === 'string').slice(0, 6).map((f) => ({ title: f.title, text: String(f.text || '') }))
      : [],
  };
}

export const isNewer = (release: AppRelease | null, installedCode: number): boolean =>
  !!release && release.versionCode > installedCode;

/** This phone's version is too old to keep working: the update can't be put off. */
export const isRequired = (release: AppRelease | null, installedCode: number): boolean =>
  !!release && isNewer(release, installedCode) && release.minVersionCode > installedCode;

/** Whether to open the page on its own (start or resume). Required updates always open. */
export function shouldOffer(release: AppRelease | null, installedCode: number, snooze: UpdateSnooze | null, now: number): boolean {
  if (!isNewer(release, installedCode)) return false;
  if (isRequired(release, installedCode)) return true;
  if (!snooze) return true;
  if ((release as AppRelease).versionCode > snooze.versionCode) return true;
  return now >= snooze.until;
}

export const snoozeFor = (release: AppRelease, now: number): UpdateSnooze => ({ versionCode: release.versionCode, until: now + SNOOZE_MS });

/** 5794133 → "5.8 MB"; 900000 → "0.9 MB"; 0 → "". */
export function formatSize(bytes: number): string {
  if (!(bytes > 0)) return '';
  const mb = bytes / (1000 * 1000);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Percent, 0 to 100, whole numbers; 0 when the total is unknown. */
export function percent(downloaded: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.max(0, Math.min(100, Math.floor((downloaded / total) * 100)));
}

/** "about 8 s left", "about 2 min left", "" while unknown. */
export function timeLeft(downloaded: number, total: number, rate: number): string {
  if (!(total > 0) || !(rate > 0) || downloaded >= total) return '';
  const s = Math.ceil((total - downloaded) / rate);
  if (s < 60) return `about ${Math.max(1, s)} s left`;
  return `about ${Math.ceil(s / 60)} min left`;
}

/** The new speed estimate from the last one and a new sample (bytes over ms). */
export function nextRate(prev: number, bytes: number, ms: number): number {
  if (!(ms > 0) || bytes < 0) return prev;
  const sample = (bytes / ms) * 1000;
  return prev > 0 ? prev * 0.7 + sample * 0.3 : sample;
}

/** How long the download takes on a typical connection: "about a minute" style, for the hero. */
export function sizeHint(bytes: number): string {
  const size = formatSize(bytes);
  if (!size) return 'about a minute';
  return `${size} · about a minute`;
}

/** What went wrong, in words, and whether trying again can help. */
export function errorText(code: UpdateErrorCode | null): { text: string; retry: boolean } {
  switch (code) {
    case 'network':
    case 'http':
      return { text: 'No connection. The download picks up where it stopped.', retry: true };
    case 'size':
    case 'checksum':
    case 'bad-file':
      return { text: 'The download was damaged, so it was deleted. Try again for a fresh copy.', retry: true };
    case 'signature':
      return { text: "This file isn't signed by MacroTracker, so it can't be installed.", retry: false };
    case 'not-newer':
      return { text: "You're already on this version or newer.", retry: false };
    case 'storage':
      return { text: 'Not enough space on your phone. Free up a little and try again.', retry: true };
    case 'installer':
    case 'missing':
      return { text: "Android's installer didn't open. Try again.", retry: true };
    case 'settings':
      return { text: "Couldn't open the setting. Allow MacroTracker in Settings → Apps → Special access → Install unknown apps.", retry: true };
    default:
      return { text: 'Something went wrong. Try again.', retry: true };
  }
}

const KNOWN: UpdateErrorCode[] = ['network', 'http', 'size', 'checksum', 'bad-file', 'not-newer', 'signature', 'storage', 'installer', 'missing', 'settings', 'busy'];

/** The plugin's rejection → our error code. */
export function errorCode(err: unknown): UpdateErrorCode {
  const code = (err as { code?: string } | null)?.code;
  return KNOWN.includes(code as UpdateErrorCode) ? (code as UpdateErrorCode) : 'unknown';
}

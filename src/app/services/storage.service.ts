import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Storage } from '@ionic/storage-angular';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { DaySummary, summarizeDay } from '../models/nutrition.model';

const USER_EMAIL_KEY = 'macro_tracker_user_email';
const TOKEN_KEY = 'macro_tracker_auth_token';
/** Whose data this device's copy is. Another account signing in never sees it. */
const OWNER_KEY = 'mt_data_owner';
/** Per-account choices kept in localStorage (the rest there belong to the phone). */
const ACCOUNT_LOCAL_KEYS = ['mt_milo_ideas_hidden', 'mt_checkin_hidden'];
const LOG_PREFIX = 'daily_log_';
/** Local copy of every day's totals, so Trends can draw before the server answers. */
const SUMMARIES_KEY = 'day_summaries';

export interface LogQuery {
  /** Inclusive YYYY-MM-DD bounds. */
  from?: string;
  to?: string;
  /** Exclusive upper bound, for paging back in time. */
  before?: string;
  limit?: number;
}

export interface LogPage<T> {
  /** Newest first. */
  days: { date: string; log: T }[];
  more: boolean;
}

@Injectable({ providedIn: 'root' })
export class StorageService {
  private _storage: Storage | null = null;
  private apiUrl = `${environment.apiUrl}/storage`;

  /** Emits false when server is unreachable, true when reachable. */
  serverReachable$ = new BehaviorSubject<boolean>(true);

  constructor(private http: HttpClient, private storage: Storage) {}

  private async initLocal(): Promise<void> {
    if (!this._storage) {
      this._storage = await this.storage.create();
    }
  }

  getUserEmail(): string | null {
    return localStorage.getItem(USER_EMAIL_KEY);
  }

  setUserEmail(email: string): void {
    const normalized = email.trim().toLowerCase();
    localStorage.setItem(USER_EMAIL_KEY, normalized);
    // Also persist to Ionic Storage (survives Android WebView localStorage clears)
    this.initLocal().then(() => this._storage?.set(USER_EMAIL_KEY, normalized));
  }

  /** Call once on app init to restore email from Ionic Storage into localStorage. */
  async restoreEmail(): Promise<void> {
    await this.initLocal();
    const stored = await this._storage?.get(USER_EMAIL_KEY);
    if (stored && !localStorage.getItem(USER_EMAIL_KEY)) {
      localStorage.setItem(USER_EMAIL_KEY, stored);
    }
  }

  /**
   * Deletes this device's copy of the account's data (days, journal, goals,
   * profile, settings, totals). The server keeps everything. Sign-in is left
   * alone. Called at log out and when a different account signs in.
   */
  async wipeLocal(): Promise<number> {
    await this.initLocal();
    const keep = new Set([USER_EMAIL_KEY, TOKEN_KEY, OWNER_KEY]);
    const keys = (await this._storage!.keys()).filter((k) => !keep.has(k));
    await Promise.all(keys.map((k) => this._storage!.remove(k)));
    await this._storage!.remove(OWNER_KEY);
    ACCOUNT_LOCAL_KEYS.forEach((k) => localStorage.removeItem(k));
    return keys.length;
  }

  /**
   * Makes this device's copy belong to `email`. When it belonged to another
   * account (or to nobody known), it's wiped first. Returns true when data
   * was wiped: what's on screen may be that account's, so restart the app.
   */
  async claimFor(email: string): Promise<boolean> {
    await this.initLocal();
    const normalized = email.trim().toLowerCase();
    const owner = await this._storage!.get(OWNER_KEY);
    if (owner === normalized) return false;
    const removed = await this.wipeLocal();
    await this._storage!.set(OWNER_KEY, normalized);
    return removed > 0;
  }

  /**
   * At start-up, for a phone signed in before the owner tag existed: its copy
   * is the signed-in account's, so tag it (no wipe: it may hold unsynced edits).
   */
  async adoptOwner(email: string): Promise<void> {
    await this.initLocal();
    const owner = await this._storage!.get(OWNER_KEY);
    if (!owner) await this._storage!.set(OWNER_KEY, email.trim().toLowerCase());
  }

  async clearAuthSession(): Promise<void> {
    localStorage.removeItem(USER_EMAIL_KEY);
    localStorage.removeItem('macro_tracker_auth_token');
    await this.initLocal();
    await this._storage?.remove(USER_EMAIL_KEY);
    await this._storage?.remove('macro_tracker_auth_token');
  }

  // ── Many days at once (History, Trends) ──

  /** Full day logs in one request, newest first. Offline: the local copy. */
  async getLogs<T>(q: LogQuery): Promise<LogPage<T>> {
    const userId = this.getUserId();
    if (userId) {
      try {
        const res = await firstValueFrom(
          this.http.get<LogPage<T>>(`${environment.apiUrl}/logs`, { params: this.params(q) })
        );
        this.serverReachable$.next(true);
        this.cacheLogs(res.days); // not awaited: the screen shouldn't wait for the local copy
        return res;
      } catch (err: any) {
        if (err?.status === 0) this.serverReachable$.next(false);
        console.warn('[Storage] bulk logs failed, using local:', err);
      }
    }
    return this.getLocalLogs<T>(q);
  }

  /** Day logs from this device only (instant, may be out of date). */
  async getLocalLogs<T>(q: LogQuery): Promise<LogPage<T>> {
    await this.initLocal();
    const dates = (await this._storage!.keys())
      .filter((k) => k.startsWith(LOG_PREFIX))
      .map((k) => k.slice(LOG_PREFIX.length))
      .filter((d) => this.inRange(d, q))
      .sort()
      .reverse();
    const picked = q.limit ? dates.slice(0, q.limit) : dates;
    const logs = await Promise.all(picked.map((d) => this._storage!.get(LOG_PREFIX + d)));
    return {
      days: picked.map((date, i) => ({ date, log: logs[i] as T })).filter((d) => !!d.log),
      more: !!q.limit && dates.length > q.limit,
    };
  }

  /** Totals per day in one small request. Offline: the local copy. */
  async getSummaries(from: string, to: string): Promise<Record<string, DaySummary>> {
    const userId = this.getUserId();
    if (userId) {
      try {
        const res = await firstValueFrom(
          this.http.get<{ days: { date: string; summary: DaySummary }[] }>(`${environment.apiUrl}/logs`, {
            params: { from, to, fields: 'summary' },
          })
        );
        this.serverReachable$.next(true);
        const out: Record<string, DaySummary> = {};
        res.days.forEach((d) => (out[d.date] = d.summary));
        this.cacheSummaries(from, to, out);
        return out;
      } catch (err: any) {
        if (err?.status === 0) this.serverReachable$.next(false);
        console.warn('[Storage] summaries failed, using local:', err);
      }
    }
    return this.getLocalSummaries(from, to);
  }

  /** Totals per day from this device only (instant, may be out of date). */
  async getLocalSummaries(from: string, to: string): Promise<Record<string, DaySummary>> {
    await this.initLocal();
    const all: Record<string, DaySummary> = (await this._storage!.get(SUMMARIES_KEY)) || {};
    const out: Record<string, DaySummary> = {};
    Object.keys(all).forEach((d) => { if (d >= from && d <= to) out[d] = all[d]; });
    return out;
  }

  /** Every value on this device whose key starts with `prefix`, keyed by the rest of the key. */
  async getLocalByPrefix<T>(prefix: string): Promise<Record<string, T>> {
    await this.initLocal();
    const keys = (await this._storage!.keys()).filter((k) => k.startsWith(prefix));
    const values = await Promise.all(keys.map((k) => this._storage!.get(k)));
    const out: Record<string, T> = {};
    keys.forEach((k, i) => { if (values[i] != null) out[k.slice(prefix.length)] = values[i]; });
    return out;
  }

  private params(q: LogQuery): Record<string, string> {
    const p: Record<string, string> = {};
    if (q.from) p['from'] = q.from;
    if (q.to) p['to'] = q.to;
    if (q.before) p['before'] = q.before;
    if (q.limit) p['limit'] = String(q.limit);
    return p;
  }

  private inRange(date: string, q: LogQuery): boolean {
    if (q.from && date < q.from) return false;
    if (q.to && date > q.to) return false;
    if (q.before && date >= q.before) return false;
    return true;
  }

  private async cacheLogs(days: { date: string; log: unknown }[]): Promise<void> {
    try {
      await this.initLocal();
      for (const d of days) await this._storage!.set(LOG_PREFIX + d.date, d.log);
      const totals: Record<string, DaySummary> = {};
      days.forEach((d) => (totals[d.date] = summarizeDay(d.log as any)));
      await this.patchSummaries(totals);
    } catch { /* the local copy is only a cache */ }
  }

  /** Replace the cached totals for [from, to] with the server's answer (days no longer logged drop out). */
  private async cacheSummaries(from: string, to: string, fresh: Record<string, DaySummary>): Promise<void> {
    try {
      await this.initLocal();
      const all: Record<string, DaySummary> = (await this._storage!.get(SUMMARIES_KEY)) || {};
      Object.keys(all).forEach((d) => { if (d >= from && d <= to) delete all[d]; });
      await this._storage!.set(SUMMARIES_KEY, { ...all, ...fresh });
    } catch { /* cache only */ }
  }

  private async patchSummaries(changes: Record<string, DaySummary | null>): Promise<void> {
    await this.initLocal();
    const all: Record<string, DaySummary> = (await this._storage!.get(SUMMARIES_KEY)) || {};
    Object.keys(changes).forEach((d) => {
      const v = changes[d];
      if (v) all[d] = v;
      else delete all[d];
    });
    await this._storage!.set(SUMMARIES_KEY, all);
  }

  private getUserId(): string | null {
    return this.getUserEmail();
  }

  async get<T>(key: string): Promise<T | null> {
    const userId = this.getUserId();
    if (userId) {
      try {
        const res = await firstValueFrom(
          this.http.get<{ value: T | null }>(`${this.apiUrl}/${encodeURIComponent(userId)}/${encodeURIComponent(key)}`)
        );
        this.serverReachable$.next(true);
        if (res.value !== null && res.value !== undefined) {
          // Refresh local cache so offline reads are up to date
          await this.initLocal();
          await this._storage!.set(key, res.value);
          return res.value;
        }
        // DB has no value — fall through to local (handles migration from local-only installs)
      } catch (err: any) {
        if (err?.status === 0) this.serverReachable$.next(false);
        console.warn(`[Storage] DB get failed for "${key}", using local:`, err);
      }
    }
    await this.initLocal();
    return this._storage!.get(key);
  }

  /** Saves on this device only, e.g. a copy of what the server just sent (no write back to the server). */
  async setLocal(key: string, value: any): Promise<void> {
    await this.initLocal();
    await this._storage!.set(key, value);
  }

  async set(key: string, value: any): Promise<void> {
    // Always write to local first so data is never lost if DB is unreachable
    await this.initLocal();
    await this._storage!.set(key, value);
    if (key.startsWith(LOG_PREFIX)) await this.patchSummaries({ [key.slice(LOG_PREFIX.length)]: summarizeDay(value) }).catch(() => undefined);

    // Then push to DB
    const userId = this.getUserId();
    if (userId) {
      try {
        await firstValueFrom(
          this.http.put(`${this.apiUrl}/${encodeURIComponent(userId)}/${encodeURIComponent(key)}`, { value })
        );
        this.serverReachable$.next(true);
      } catch (err: any) {
        if (err?.status === 0) this.serverReachable$.next(false);
        console.warn(`[Storage] DB set failed for "${key}", data saved locally only:`, err);
      }
    }
  }

  async remove(key: string): Promise<void> {
    const userId = this.getUserId();
    if (userId) {
      try {
        await firstValueFrom(
          this.http.delete(`${this.apiUrl}/${encodeURIComponent(userId)}/${encodeURIComponent(key)}`)
        );
      } catch { /* server unreachable: still remove the local copy below */ }
    }
    // Always clear the local cache too, otherwise get() falls back to it and the value reappears.
    await this.initLocal();
    await this._storage!.remove(key);
    if (key.startsWith(LOG_PREFIX)) await this.patchSummaries({ [key.slice(LOG_PREFIX.length)]: null }).catch(() => undefined);
  }

  /**
   * Deletes all of this user's data: one request to the server, then this
   * device's copy. Sign-in (email and token) is kept. Throws when the server
   * can't be reached, so nothing is half-deleted and the data doesn't come back.
   */
  async clearAllData(): Promise<void> {
    const userId = this.getUserId();
    if (userId) {
      try {
        await firstValueFrom(this.http.delete(`${this.apiUrl}/${encodeURIComponent(userId)}`));
        this.serverReachable$.next(true);
      } catch (err: any) {
        if (err?.status === 0) this.serverReachable$.next(false);
        if (err?.status !== 404) throw err;
        // Server without the bulk delete yet: remove its keys in parallel instead.
        const keys = await this.keys();
        await Promise.all(keys.map((k) => firstValueFrom(this.http.delete(`${this.apiUrl}/${encodeURIComponent(userId)}/${encodeURIComponent(k)}`))));
      }
    }
    await this.initLocal();
    const keep = new Set([USER_EMAIL_KEY, TOKEN_KEY, OWNER_KEY]);
    const local = (await this._storage!.keys()).filter((k) => !keep.has(k));
    await Promise.all(local.map((k) => this._storage!.remove(k)));
  }

  /**
   * Every saved value of this user, keyed like the app stores them, in one
   * request (Export). Offline: this device's copy. Sign-in and caches are left out.
   */
  async exportAll(): Promise<Record<string, unknown>> {
    const userId = this.getUserId();
    if (userId) {
      try {
        const res = await firstValueFrom(
          this.http.get<{ keys: string[]; data?: Record<string, unknown> }>(`${this.apiUrl}/${encodeURIComponent(userId)}`, { params: { values: '1' } })
        );
        this.serverReachable$.next(true);
        if (res.data) return res.data;
        // Server without bulk export yet: fetch the listed keys in parallel.
        const values = await Promise.all(res.keys.map((k) => this.get(k)));
        const data: Record<string, unknown> = {};
        res.keys.forEach((k, i) => (data[k] = values[i]));
        return data;
      } catch (err: any) {
        if (err?.status === 0) this.serverReachable$.next(false);
        console.warn('[Storage] export from server failed, using local:', err);
      }
    }
    await this.initLocal();
    const skip = new Set([USER_EMAIL_KEY, TOKEN_KEY, OWNER_KEY, SUMMARIES_KEY]);
    const keys = (await this._storage!.keys()).filter((k) => !skip.has(k)).sort();
    const values = await Promise.all(keys.map((k) => this._storage!.get(k)));
    const data: Record<string, unknown> = {};
    keys.forEach((k, i) => (data[k] = values[i]));
    return data;
  }

  async keys(): Promise<string[]> {
    const userId = this.getUserId();
    if (userId) {
      try {
        const res = await firstValueFrom(
          this.http.get<{ keys: string[] }>(`${this.apiUrl}/${encodeURIComponent(userId)}`)
        );
        return res.keys;
      } catch { /* fall through to local */ }
    }
    await this.initLocal();
    return this._storage!.keys();
  }
}

import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject, firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { StorageService } from './storage.service';
import { JOURNAL_MAX_TEXT, JOURNAL_PREFIX, JournalDay, JournalEntry } from '../models/journal.model';
import { generateId } from '../models/nutrition.model';

/** What save() needs: a new note has no id or times yet. */
export type JournalDraft = Pick<JournalEntry, 'date' | 'mood' | 'tags' | 'text'> & Partial<Pick<JournalEntry, 'id' | 'createdAt'>>;

const byTime = (a: JournalEntry, b: JournalEntry) => a.createdAt.localeCompare(b.createdAt);

/**
 * Notes about the day. Each day's notes are one stored value, journal_YYYY-MM-DD,
 * saved like meals (this device first, then the server), so export and
 * "delete all data" include them. The Journal list comes from /api/journal in
 * one request, with each day's food totals.
 */
@Injectable({ providedIn: 'root' })
export class JournalService {
  /** Emits the date whose notes changed. */
  readonly changed$ = new Subject<string>();
  private days = new Map<string, JournalEntry[]>();

  constructor(private storage: StorageService, private http: HttpClient) {}

  /** Notes already loaded for a day (undefined when not loaded yet). */
  cached(date: string): JournalEntry[] | undefined {
    return this.days.get(date);
  }

  /** A day's notes, oldest first. */
  async day(date: string): Promise<JournalEntry[]> {
    const value = await this.storage.get<JournalEntry[]>(JOURNAL_PREFIX + date);
    const list = (Array.isArray(value) ? value : []).slice().sort(byTime);
    this.days.set(date, list);
    return list;
  }

  async save(draft: JournalDraft): Promise<JournalEntry> {
    const now = new Date().toISOString();
    const entry: JournalEntry = {
      id: draft.id || generateId(),
      date: draft.date,
      mood: draft.mood ?? null,
      tags: [...new Set(draft.tags)],
      text: draft.text.trim().slice(0, JOURNAL_MAX_TEXT),
      createdAt: draft.createdAt || now,
      updatedAt: now,
    };
    const list = (await this.day(entry.date)).filter((e) => e.id !== entry.id);
    list.push(entry);
    await this.write(entry.date, list);
    return entry;
  }

  async remove(entry: JournalEntry): Promise<void> {
    const list = (await this.day(entry.date)).filter((e) => e.id !== entry.id);
    await this.write(entry.date, list);
  }

  /** Days with notes, newest first, `limit` at a time; `before` pages back. Offline: this device's copy. */
  async list(before?: string, limit = 30): Promise<{ days: JournalDay[]; more: boolean }> {
    try {
      const params: Record<string, string> = { limit: String(limit) };
      if (before) params['before'] = before;
      const res = await firstValueFrom(this.http.get<{ days: JournalDay[]; more: boolean }>(`${environment.apiUrl}/journal`, { params }));
      this.storage.serverReachable$.next(true);
      res.days.forEach((d) => {
        d.entries = d.entries.slice().sort(byTime);
        this.days.set(d.date, d.entries);
        this.storage.setLocal(JOURNAL_PREFIX + d.date, d.entries).catch(() => undefined);
      });
      return res;
    } catch (err: any) {
      if (err?.status === 0) this.storage.serverReachable$.next(false);
      return this.listLocal(before, limit);
    }
  }

  private async listLocal(before: string | undefined, limit: number): Promise<{ days: JournalDay[]; more: boolean }> {
    const all = await this.storage.getLocalByPrefix<JournalEntry[]>(JOURNAL_PREFIX);
    const dates = Object.keys(all)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && (!before || d < before) && Array.isArray(all[d]) && all[d].length)
      .sort()
      .reverse();
    const picked = dates.slice(0, limit);
    const sums = picked.length ? await this.storage.getLocalSummaries(picked[picked.length - 1], picked[0]) : {};
    return {
      days: picked.map((date) => {
        const s = sums[date];
        return { date, entries: all[date].slice().sort(byTime), food: s && s.calories ? { calories: Math.round(s.calories), protein: Math.round(s.protein) } : null };
      }),
      more: dates.length > limit,
    };
  }

  private async write(date: string, list: JournalEntry[]): Promise<void> {
    list.sort(byTime);
    this.days.set(date, list);
    if (list.length) await this.storage.set(JOURNAL_PREFIX + date, list);
    else await this.storage.remove(JOURNAL_PREFIX + date);
    this.changed$.next(date);
  }
}

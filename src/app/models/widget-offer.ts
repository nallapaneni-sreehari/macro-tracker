/**
 * When to invite people to add the home screen widgets (designs P1 + P5), as pure rules.
 *
 * Who: signed in, on Android, used on at least MIN_DAYS_USED days, and no widget added yet
 * (checked by WidgetPromptService). Then:
 *  - Milo's offer card (P1) shows on Today right after something is saved: at most
 *    MAX_ASKS days in all, at least GAP_DAYS apart. "Not now" hides it for that day and
 *    uses up that ask; after MAX_ASKS it never comes back (Settings still has it).
 *  - The header chip (P5) reads "Milo on home screen" for CHIP_FULL_DAYS days, then just
 *    Milo's face until CHIP_DAYS, then it's gone.
 * Both disappear for good as soon as a widget is on the home screen.
 */

export interface OfferState {
  /** Days the card has been shown on. */
  asks: number;
  /** The last of those days (YYYY-MM-DD). */
  lastAsk?: string;
  /** A day "Not now" was tapped. */
  noOn?: string;
  /** The first day the chip showed. */
  chipSince?: string;
}

export const MIN_DAYS_USED = 2;
export const MAX_ASKS = 3;
export const GAP_DAYS = 3;
export const CHIP_FULL_DAYS = 3;
export const CHIP_DAYS = 14;

export type ChipMode = 'full' | 'face' | null;

/** Whole days from a to b (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  const t = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((t(b) - t(a)) / 86400000);
}

/** Something was just saved today: show the card? If so, `state` counts the ask. */
export function offerAfterSave(s: OfferState, today: string): { show: boolean; state: OfferState } {
  if (s.noOn === today) return { show: false, state: s };
  if (s.lastAsk === today) return { show: true, state: s }; // already asked today: no new ask
  if (s.asks >= MAX_ASKS) return { show: false, state: s };
  if (s.lastAsk && daysBetween(s.lastAsk, today) < GAP_DAYS) return { show: false, state: s };
  return { show: true, state: { ...s, asks: s.asks + 1, lastAsk: today } };
}

/** The header chip today; `state` records the first day it showed. */
export function chipFor(s: OfferState, today: string): { mode: ChipMode; state: OfferState } {
  const since = s.chipSince || today;
  const state = s.chipSince ? s : { ...s, chipSince: today };
  const d = daysBetween(since, today);
  return { mode: d < CHIP_FULL_DAYS ? 'full' : d < CHIP_DAYS ? 'face' : null, state };
}

/** One note about the day: a mood, some tags and free text (all optional, but not all empty). */
export interface JournalEntry {
  id: string;
  /** The day it's about, YYYY-MM-DD. */
  date: string;
  /** 1 (awful) … 5 (great), or null when only text was written. */
  mood: number | null;
  /** Ids from JOURNAL_TAGS. */
  tags: string[];
  text: string;
  /** ISO times. */
  createdAt: string;
  updatedAt: string;
}

/** A day in the Journal list: its notes and what was eaten that day. */
export interface JournalDay {
  date: string;
  entries: JournalEntry[];
  food: { calories: number; protein: number } | null;
}

export interface Mood {
  value: number;
  emoji: string;
  label: string;
  /** r,g,b for tints. */
  rgb: string;
}

export const MOODS: Mood[] = [
  { value: 1, emoji: '😣', label: 'Awful', rgb: '239,68,68' },
  { value: 2, emoji: '😕', label: 'Low', rgb: '249,115,22' },
  { value: 3, emoji: '😐', label: 'Okay', rgb: '234,179,8' },
  { value: 4, emoji: '🙂', label: 'Good', rgb: '34,197,94' },
  { value: 5, emoji: '😄', label: 'Great', rgb: '16,185,129' },
];

export const moodOf = (v: number | null | undefined): Mood | undefined => MOODS.find((m) => m.value === v);

export interface JournalTag {
  id: string;
  label: string;
  icon: string;
}

export const JOURNAL_TAGS: JournalTag[] = [
  { id: 'energetic', label: 'Energetic', icon: 'flash-outline' },
  { id: 'tired', label: 'Tired', icon: 'battery-dead-outline' },
  { id: 'very-hungry', label: 'Very hungry', icon: 'restaurant-outline' },
  { id: 'craving-sweets', label: 'Craving sweets', icon: 'ice-cream-outline' },
  { id: 'slept-well', label: 'Slept well', icon: 'bed-outline' },
  { id: 'slept-badly', label: 'Slept badly', icon: 'moon-outline' },
  { id: 'workout', label: 'Workout', icon: 'barbell-outline' },
  { id: 'stressed', label: 'Stressed', icon: 'thunderstorm-outline' },
  { id: 'bloated', label: 'Bloated', icon: 'water-outline' },
  { id: 'social-meal', label: 'Ate out / social', icon: 'people-outline' },
];

export const tagOf = (id: string): JournalTag | undefined => JOURNAL_TAGS.find((t) => t.id === id);

export const JOURNAL_PREFIX = 'journal_';
export const JOURNAL_MAX_TEXT = 2000;

import { useSyncExternalStore } from 'react';
import { loadJSON, saveJSON } from '@/lib/storage';

/** Favourites and recently used tools, persisted on the device. */
interface ToolPrefs {
  favourites: string[];
  recent: string[];
}

const KEY = 'tools:prefs';
const RECENT_MAX = 6;

let state: ToolPrefs = normalize(loadJSON<Partial<ToolPrefs>>(KEY, {}));
const listeners = new Set<() => void>();

function normalize(raw: Partial<ToolPrefs>): ToolPrefs {
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return { favourites: list(raw.favourites), recent: list(raw.recent).slice(0, RECENT_MAX) };
}

function commit(next: ToolPrefs): void {
  state = next;
  saveJSON(KEY, next);
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useToolPrefs(): ToolPrefs {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function toggleFavourite(id: string): void {
  const has = state.favourites.includes(id);
  commit({ ...state, favourites: has ? state.favourites.filter((x) => x !== id) : [...state.favourites, id] });
}

export function markRecent(id: string): void {
  if (state.recent[0] === id) return;
  commit({ ...state, recent: [id, ...state.recent.filter((x) => x !== id)].slice(0, RECENT_MAX) });
}

/** Lowercase and strip accents so "conversion" finds "Conversión". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

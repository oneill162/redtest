/**
 * Learner progress (shared by every feature). Persisted on the device.
 *
 *   const done = useProgress((s) => s.isDone('lab', 'vlan-basico'));
 *   useProgress.getState().complete('lab', 'vlan-basico', { score: 1 });
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { zustandStorage } from './storage';

export type ProgressKind = 'lesson' | 'quiz' | 'lab' | 'incident' | 'assembly' | 'practice';

export interface ProgressEntry {
  kind: ProgressKind;
  id: string;
  /** Epoch ms of the first completion. */
  completedAt: number;
  /** Best score, 0..1 (1 when the activity has no score). */
  score: number;
  attempts: number;
  xp: number;
}

export interface LastVisited {
  /** Hash path without "#/", e.g. "labs/vlan-basico". */
  to: string;
  label: string;
  at: number;
}

/** Base XP per activity kind; scaled by score. */
export const XP_BY_KIND: Record<ProgressKind, number> = {
  lesson: 20,
  quiz: 30,
  lab: 80,
  incident: 100,
  assembly: 60,
  practice: 10,
};

export const XP_PER_LEVEL = 300;

interface ProgressState {
  entries: Record<string, ProgressEntry>;
  lastVisited: LastVisited | null;
  /** Days (YYYY-MM-DD, local) with at least one completed activity. */
  activeDays: string[];
  complete: (kind: ProgressKind, id: string, opts?: { score?: number; xp?: number }) => void;
  isDone: (kind: ProgressKind, id: string) => boolean;
  get: (kind: ProgressKind, id: string) => ProgressEntry | undefined;
  countDone: (kind: ProgressKind, ids?: string[]) => number;
  totalXp: () => number;
  level: () => number;
  streakDays: () => number;
  visit: (to: string, label: string) => void;
  exportData: () => string;
  importData: (json: string) => boolean;
  reset: () => void;
}

const keyOf = (kind: ProgressKind, id: string) => `${kind}:${id}`;

function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const useProgress = create<ProgressState>()(
  persist(
    (set, get) => ({
      entries: {},
      lastVisited: null,
      activeDays: [],

      complete: (kind, id, opts) => {
        const key = keyOf(kind, id);
        const score = Math.max(0, Math.min(1, opts?.score ?? 1));
        const earned = Math.round((opts?.xp ?? XP_BY_KIND[kind]) * score);
        const previous = get().entries[key];
        const today = dayKey(new Date());
        set((state) => ({
          entries: {
            ...state.entries,
            [key]: {
              kind,
              id,
              completedAt: previous?.completedAt ?? Date.now(),
              score: Math.max(previous?.score ?? 0, score),
              attempts: (previous?.attempts ?? 0) + 1,
              xp: Math.max(previous?.xp ?? 0, earned),
            },
          },
          activeDays: state.activeDays.includes(today) ? state.activeDays : [...state.activeDays, today],
        }));
      },

      isDone: (kind, id) => keyOf(kind, id) in get().entries,
      get: (kind, id) => get().entries[keyOf(kind, id)],
      countDone: (kind, ids) => {
        const entries = Object.values(get().entries).filter((e) => e.kind === kind);
        return ids ? entries.filter((e) => ids.includes(e.id)).length : entries.length;
      },
      totalXp: () => Object.values(get().entries).reduce((sum, e) => sum + e.xp, 0),
      level: () => Math.floor(get().totalXp() / XP_PER_LEVEL) + 1,

      streakDays: () => {
        const days = new Set(get().activeDays);
        const cursor = new Date();
        if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
        let streak = 0;
        while (days.has(dayKey(cursor))) {
          streak++;
          cursor.setDate(cursor.getDate() - 1);
        }
        return streak;
      },

      visit: (to, label) => set({ lastVisited: { to, label, at: Date.now() } }),

      exportData: () => {
        const { entries, lastVisited, activeDays } = get();
        return JSON.stringify({ format: 'redlab-progress', version: 1, entries, lastVisited, activeDays }, null, 2);
      },
      importData: (json) => {
        try {
          const data = JSON.parse(json);
          if (data?.format !== 'redlab-progress' || typeof data.entries !== 'object') return false;
          set({ entries: data.entries, lastVisited: data.lastVisited ?? null, activeDays: data.activeDays ?? [] });
          return true;
        } catch {
          return false;
        }
      },
      reset: () => set({ entries: {}, lastVisited: null, activeDays: [] }),
    }),
    {
      name: 'progress:v1',
      storage: zustandStorage,
      partialize: (state) => ({ entries: state.entries, lastVisited: state.lastVisited, activeDays: state.activeDays }) as ProgressState,
    },
  ),
);

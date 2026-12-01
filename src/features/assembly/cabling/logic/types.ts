/** Shared types for the cabling logic layer. Everything here is plain JSON. */

export type Severity = 'error' | 'warning' | 'info';

/** A rule finding. `ids` are the items the UI can highlight (see README for id formats). */
export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  ids: string[];
}

export type Difficulty = 1 | 2 | 3;
export type Hints = [string, string, string];

export interface ChecklistItem {
  code: string;
  ok: boolean;
  /** A failing critical item makes the exercise "not passed". */
  critical: boolean;
  label: string;
  /** Spanish explanation, shown mainly when the item fails. */
  detail?: string;
  ids: string[];
}

export interface ValidationResult {
  exerciseId: string;
  /** 0..100 */
  score: number;
  passed: boolean;
  checklist: ChecklistItem[];
  /** Codes of the failing checklist items (the "common mistakes" detected). */
  mistakes: string[];
  /** Explanation of the right answer (Spanish). */
  explanation: string;
}

export interface ExerciseBase {
  id: string;
  title: string;
  brief: string;
  difficulty: Difficulty;
  hints: Hints;
  /** Explanation of the right answer. */
  explanation: string;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function buildResult(
  exerciseId: string,
  items: Array<Omit<ChecklistItem, 'ids' | 'critical'> & { ids?: string[]; critical?: boolean; weight?: number }>,
  explanation: string,
): ValidationResult {
  let total = 0;
  let got = 0;
  const checklist: ChecklistItem[] = items.map((it) => {
    const w = it.weight ?? 1;
    total += w;
    if (it.ok) got += w;
    return {
      code: it.code,
      ok: it.ok,
      critical: it.critical ?? true,
      label: it.label,
      ...(it.detail ? { detail: it.detail } : {}),
      ids: it.ids ?? [],
    };
  });
  const score = total === 0 ? 0 : Math.round((100 * got) / total);
  return {
    exerciseId,
    score,
    passed: checklist.every((c) => c.ok || !c.critical),
    checklist,
    mistakes: checklist.filter((c) => !c.ok).map((c) => c.code),
    explanation,
  };
}

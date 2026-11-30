import { SolutionSteps } from '../shared';
import { parseDecimal, type Step } from './logic';

/** Parses a number typed in a text query value (accepts "1,5" and "1.5"). */
export function num(text: string | undefined): number | null {
  if (text === undefined || text.trim() === '') return null;
  return parseDecimal(text);
}

export function str(v: number | null): string {
  return v === null ? '' : String(v);
}

/** "Cómo se calcula" panel fed by the sys logic `Step[]`. */
export function Steps({ steps, title }: { steps: ReadonlyArray<Step>; title?: string }) {
  return (
    <SolutionSteps
      title={title}
      steps={steps.map((s, i) => ({ id: String(i), title: s.title, text: s.detail, ...(s.formula ? { math: s.formula } : {}), ...(s.result ? { result: s.result } : {}) }))}
    />
  );
}

export function pickOne<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Percent width helper clamped to 0-100. */
export function pct(v: number): string {
  return `${Math.max(0, Math.min(100, v))}%`;
}

import type { ReactNode } from 'react';
import { Field, TextInput } from '@/ui';

/** Text-backed numeric field (keeps what the learner typed, numeric keyboard on phones). */
export function NumField({ label, value, onChange, unit, hint, error, inputMode = 'decimal', placeholder }: {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  unit?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  inputMode?: 'decimal' | 'numeric';
  placeholder?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <TextInput mono inputMode={inputMode} autoComplete="off" value={value} placeholder={placeholder} trailing={unit} invalid={Boolean(error)} onValueChange={onChange} />
    </Field>
  );
}

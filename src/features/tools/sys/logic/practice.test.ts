import { describe, expect, it } from 'vitest';
import { PRACTICE_KINDS, checkAnswer, generateQuestion, generateQuiz } from './practice';
import type { PracticeKind } from './practice';

describe('determinism', () => {
  it('same seed gives the same question for every kind', () => {
    for (const { kind } of PRACTICE_KINDS) {
      expect(generateQuestion(kind, 42)).toEqual(generateQuestion(kind, 42));
      expect(generateQuestion(kind, 'leccion-3')).toEqual(generateQuestion(kind, 'leccion-3'));
    }
  });
  it('different seeds vary', () => {
    const prompts = new Set(Array.from({ length: 30 }, (_, i) => generateQuestion('perm-octal-to-symbolic', i, { difficulty: 2 }).prompt));
    expect(prompts.size).toBeGreaterThan(5);
  });
});

describe('every kind produces a solvable, self-consistent question', () => {
  for (const { kind } of PRACTICE_KINDS) {
    it(kind, () => {
      for (let seed = 1; seed <= 60; seed++) {
        for (const difficulty of [1, 2, 3] as const) {
          const q = generateQuestion(kind as PracticeKind, seed, { difficulty });
          expect(q.prompt.length).toBeGreaterThan(10);
          expect(q.solution.length, `${kind} ${seed}`).toBeGreaterThan(0);
          const answer = q.format === 'choice' ? (q.expectedChoiceId as string) : q.expected;
          const c = checkAnswer(q, answer);
          expect(c.correct, `${kind} seed ${seed} d${difficulty}: ${q.prompt} -> ${q.expected}`).toBe(true);
          if (q.format === 'choice') expect(q.choices?.filter((x) => x.id === q.expectedChoiceId).length).toBe(1);
          if (q.format === 'choice' && kind === 'cron-read') expect(new Set(q.choices?.map((x) => x.label)).size).toBe(q.choices?.length);
        }
      }
    });
  }
});

describe('hand-checked answers', () => {
  it('octal 755 → rwxr-xr-x', () => {
    for (let s = 0; s < 200; s++) {
      const q = generateQuestion('perm-octal-to-symbolic', s, { difficulty: 1 });
      if (q.prompt.includes('modo 755.')) {
        expect(q.expected).toBe('rwxr-xr-x');
        return;
      }
    }
    throw new Error('no 755 generated');
  });
  it('accepts common input variants', () => {
    const q = generateQuestion('perm-octal-to-symbolic', 5, { difficulty: 1 });
    expect(checkAnswer(q, `-${q.expected}`).correct).toBe(true);
    expect(checkAnswer(q, ` ${q.expected.toUpperCase()} `).correct).toBe(true);
    expect(checkAnswer(q, 'rwxrwxrwx').correct).toBe(q.expected === 'rwxrwxrwx');
    const o = generateQuestion('perm-symbolic-to-octal', 5, { difficulty: 1 });
    expect(checkAnswer(o, `0${o.expected}`).correct).toBe(true);
  });
  it('umask 022 gives 644 / 755', () => {
    for (let s = 0; s < 300; s++) {
      const q = generateQuestion('perm-umask', s, { difficulty: 1 });
      if (q.prompt.includes('umask 022')) expect(q.expected).toBe(q.prompt.includes('directorio') ? '755' : '644');
    }
  });
  it('units: 500 GB → 465.66 GiB', () => {
    for (let s = 0; s < 500; s++) {
      const q = generateQuestion('unit-conversion', s, { difficulty: 2 });
      if (q.prompt.startsWith('Convierte 500 GB a GiB')) {
        expect(q.expected).toBe('465.66');
        expect(checkAnswer(q, '465,66').correct).toBe(true);
        expect(checkAnswer(q, '465.7').correct).toBe(true);
        expect(checkAnswer(q, '500').correct).toBe(false);
        return;
      }
    }
    throw new Error('no 500 GB generated');
  });
  it('raid capacity answers match the formula', () => {
    for (let s = 0; s < 200; s++) {
      const q = generateQuestion('raid-capacity', s, { difficulty: 1 });
      const m = q.prompt.match(/RAID (\d+) con (\d+) discos de (\d+) TB/);
      if (!m || q.format !== 'number' || q.unit !== 'TB') continue;
      const [, level, n, size] = m;
      const disks = Number(n);
      const expected = level === '0' ? disks * Number(size) : level === '1' ? Number(size) : (disks - 1) * Number(size);
      expect(q.expectedNumber).toBe(expected);
    }
  });
});

describe('checkAnswer robustness', () => {
  it('handles empty and wrong answers', () => {
    const q = generateQuestion('unit-conversion', 1);
    expect(checkAnswer(q, '').correct).toBe(false);
    expect(checkAnswer(q, 'abc').feedback).toContain('número');
    expect(checkAnswer(q, '999999').correct).toBe(false);
    const c = generateQuestion('cron-read', 1);
    expect(checkAnswer(c, 'w9').correct).toBe(false);
  });
});

describe('generateQuiz', () => {
  it('is deterministic, mixes kinds and respects count', () => {
    const a = generateQuiz({ seed: 'x', count: 14 });
    const b = generateQuiz({ seed: 'x', count: 14 });
    expect(a).toEqual(b);
    expect(a.length).toBe(14);
    expect(new Set(a.map((q) => q.kind)).size).toBe(PRACTICE_KINDS.length);
    expect(generateQuiz({ seed: 1, count: 3, kinds: ['cron-read'] }).every((q) => q.kind === 'cron-read')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { createRng } from './prng';
import { QUESTION_KINDS, checkAnswer, generateQuestion, generateQuiz } from './practice';
import { checkFlashcard, generateLayerQuestions, generatePortFlashcards } from './flashcards';
import { analyzeSubnet } from './subnet';

describe('prng', () => {
  it('is deterministic per seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    expect([a.next(), a.next(), a.int(1, 6)]).toEqual([b.next(), b.next(), b.int(1, 6)]);
    expect(createRng('abc').next()).toBe(createRng('abc').next());
    expect(createRng(1).next()).not.toBe(createRng(2).next());
  });
  it('int stays in range and shuffle keeps items', () => {
    const r = createRng(7);
    for (let i = 0; i < 500; i++) {
      const n = r.int(3, 5);
      expect(n >= 3 && n <= 5).toBe(true);
    }
    expect(r.shuffle([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('generateQuiz', () => {
  it('is reproducible', () => {
    expect(generateQuiz({ seed: 5, count: 8 })).toEqual(generateQuiz({ seed: 5, count: 8 }));
    expect(generateQuiz({ seed: 5, count: 8 })).not.toEqual(generateQuiz({ seed: 6, count: 8 }));
  });
  it('every question accepts its own answer and has steps (all kinds and difficulties)', () => {
    for (const difficulty of ['easy', 'medium', 'hard'] as const) {
      for (const kind of QUESTION_KINDS) {
        for (let seed = 1; seed <= 40; seed++) {
          const q = generateQuestion({ seed: `${kind}-${seed}`, kind, difficulty });
          expect(q.kind).toBe(kind);
          expect(q.steps.length).toBeGreaterThan(0);
          expect(q.prompt.length).toBeGreaterThan(10);
          const c = checkAnswer(q, q.answer);
          expect(c.correct, `${kind} ${q.prompt} -> ${q.answer}`).toBe(true);
        }
      }
    }
  });
  it('covers all kinds in a long quiz', () => {
    const kinds = new Set(generateQuiz({ seed: 1, count: 22 }).map((q) => q.kind));
    expect(kinds.size).toBe(QUESTION_KINDS.length);
  });
  it('network / broadcast answers match an independent analysis', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const q = generateQuestion({ seed, kind: 'network-address', difficulty: 'hard' });
      const m = /de (\S+)\?/.exec(q.prompt)!;
      const a = analyzeSubnet(m[1]);
      expect(a.ok && a.value.network).toBe(q.answer);
      const b = generateQuestion({ seed, kind: 'broadcast-address', difficulty: 'hard' });
      const mb = /de (\S+)\?/.exec(b.prompt)!;
      const ab = analyzeSubnet(mb[1]);
      expect(ab.ok && ab.value.broadcast).toBe(b.answer);
    }
  });
  it('hosts questions never use network/broadcast as the given host (non /31-/32)', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const q = generateQuestion({ seed, kind: 'first-host', difficulty: 'medium' });
      const m = /de (\S+)\?/.exec(q.prompt)!;
      const a = analyzeSubnet(m[1]);
      expect(a.ok && a.value.addressRole).toBe('host');
    }
  });
  it('same-subnet answers are consistent with the prompt', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const q = generateQuestion({ seed, kind: 'same-subnet', difficulty: 'hard' });
      const m = /\(\/(\d+)\), ¿(\S+) y (\S+) están/.exec(q.prompt)!;
      const a = analyzeSubnet(`${m[2]}/${m[1]}`);
      const b = analyzeSubnet(`${m[3]}/${m[1]}`);
      const same = a.ok && b.ok && a.value.network === b.value.network;
      expect(q.answer).toBe(same ? 'Sí' : 'No');
    }
  });
  it('smallest-prefix is hand-checked', () => {
    // 100 hosts -> 102 addresses -> 2^7 = 128 -> /25 ; 30 hosts -> 32 -> /27 ; 31 hosts -> 33 -> 64 -> /26
    const find = (hosts: number) => {
      for (let seed = 1; seed < 5000; seed++) {
        const q = generateQuestion({ seed, kind: 'smallest-prefix', difficulty: 'easy' });
        if (q.prompt.includes(`al menos ${hosts} hosts`)) return q.answer;
      }
      return null;
    };
    expect(find(100)).toBe('/25');
    expect(find(30)).toBe('/27');
    expect(find(250)).toBe('/24');
  });
});

describe('checkAnswer tolerance', () => {
  const ip = generateQuestion({ seed: 3, kind: 'network-address' });
  it('accepts formatting variations for ip answers', () => {
    expect(checkAnswer(ip, `  ${ip.answer}  `).correct).toBe(true);
    expect(checkAnswer(ip, `${ip.answer}/24`).correct).toBe(true);
    expect(checkAnswer(ip, '1.2.3.4').correct).toBe(false);
  });
  it('flags malformed input', () => {
    const c = checkAnswer(ip, 'hola');
    expect(c.correct).toBe(false);
    expect(c.malformed).toBe(true);
    expect(c.feedback.length).toBeGreaterThan(5);
    expect(checkAnswer(ip, '999.1.1.1').malformed).toBe(true);
  });
  it('numbers, prefixes, yes/no, ranges, binary', () => {
    const num = { ...ip, answerType: 'number' as const, answer: '1022' };
    for (const t of ['1022', ' 1 022 ', '1,022', '1.022', '1 022']) expect(checkAnswer(num, t).correct).toBe(true);
    expect(checkAnswer(num, '1023').correct).toBe(false);

    const pre = { ...ip, answerType: 'prefix' as const, answer: '/26' };
    for (const t of ['/26', '26', ' / 26', '255.255.255.192']) expect(checkAnswer(pre, t).correct).toBe(true);
    expect(checkAnswer(pre, '/25').correct).toBe(false);
    expect(checkAnswer(pre, '255.0.255.0').malformed).toBe(true);

    const yn = { ...ip, answerType: 'yes-no' as const, answer: 'Sí' };
    for (const t of ['sí', 'Si', 'SI', 'yes', 's']) expect(checkAnswer(yn, t).correct).toBe(true);
    expect(checkAnswer(yn, 'no').correct).toBe(false);

    const range = { ...ip, answerType: 'ip-range' as const, answer: '10.0.0.1 - 10.0.0.62' };
    for (const t of ['10.0.0.1 - 10.0.0.62', '10.0.0.1-10.0.0.62', '10.0.0.1 a 10.0.0.62', '10.0.0.1  10.0.0.62']) {
      expect(checkAnswer(range, t).correct, t).toBe(true);
    }
    expect(checkAnswer(range, '10.0.0.1 - 10.0.0.63').correct).toBe(false);

    const bin = { ...ip, answerType: 'binary-octet' as const, answer: '00110000' };
    expect(checkAnswer(bin, '110000').correct).toBe(true);
    expect(checkAnswer(bin, '12').malformed).toBe(true);

    const b32 = { ...ip, answerType: 'binary32' as const, answer: '11000000.10101000.00000001.00000001' };
    expect(checkAnswer(b32, '11000000101010000000000100000001').correct).toBe(true);
    expect(checkAnswer(b32, '11000000 10101000 00000001 00000001').correct).toBe(true);
  });
  it('cidr accepts mask instead of prefix', () => {
    const c = { ...ip, answerType: 'cidr' as const, answer: '192.168.1.64/26' };
    expect(checkAnswer(c, '192.168.1.64/26').correct).toBe(true);
    expect(checkAnswer(c, '192.168.1.64 255.255.255.192').correct).toBe(true);
    expect(checkAnswer(c, '192.168.1.64/27').correct).toBe(false);
  });
});

describe('flashcards', () => {
  it('port cards are deterministic, with 4 distinct choices containing the answer', () => {
    const a = generatePortFlashcards({ seed: 9, count: 20 });
    expect(a).toEqual(generatePortFlashcards({ seed: 9, count: 20 }));
    for (const c of a) {
      expect(c.choices.length).toBe(4);
      expect(new Set(c.choices).size).toBe(4);
      expect(c.choices).toContain(c.answer);
      expect(checkFlashcard(c, c.answer).correct).toBe(true);
      expect(checkFlashcard(c, '').correct).toBe(false);
    }
  });
  it('known port facts', () => {
    const cards = generatePortFlashcards({ seed: 1, count: 70, direction: 'port-to-name' });
    const ssh = cards.find((c) => c.prompt.includes('puerto 22/TCP'));
    expect(ssh?.answer).toBe('SSH');
  });
  it('layer questions have the right layer', () => {
    const qs = generateLayerQuestions({ seed: 2, count: 40, mode: 'terms' });
    const router = qs.find((q) => q.prompt.includes('"Router"'));
    if (router) expect(router.answer).toBe('Capa 3 (Network)');
    const frame = qs.find((q) => q.prompt.includes('"Frame"'));
    if (frame) expect(frame.answer).toBe('Capa 2 (Data Link)');
    for (const q of qs) {
      expect(q.choices.length).toBe(4);
      expect(checkFlashcard(q, q.answer).correct).toBe(true);
    }
    const q = generateLayerQuestions({ seed: 1, count: 1, mode: 'terms' })[0];
    const n = /Capa (\d)/.exec(q.answer)![1];
    expect(checkFlashcard(q, `capa ${n}`).correct).toBe(true);
    expect(checkFlashcard(q, `L${n}`).correct).toBe(true);
    expect(generateLayerQuestions({ seed: 4, count: 10, mode: 'faults' }).every((x) => x.prompt.includes('troubleshooting'))).toBe(true);
  });
});

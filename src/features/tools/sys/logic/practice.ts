/**
 * Practice generators with a seedable PRNG: the same seed always produces the same question.
 * Kinds: Linux permissions (octal ↔ symbolic, "who can do what", umask), cron reading, RAID capacity, unit conversion.
 * Every question carries its worked solution; `checkAnswer` validates what the learner typed or picked.
 */
import { describeCron, parseCron } from './cron';
import { formatNumber, parseDecimal } from './format';
import { createRng } from './prng';
import type { Rng } from './prng';
import { calculateRaid } from './raid';
import type { RaidLevel } from './raid';
import { checkAccess, octalToSymbolic, symbolicToOctal, umaskToDefaults, ACTION_LABELS, CLASS_LABELS } from './permissions';
import type { AccessAction, PermissionClass, TargetKind } from './permissions';
import type { Step } from './result';
import { convertStorage } from './units';
import type { StorageUnit } from './units';

export type PracticeKind = 'perm-octal-to-symbolic' | 'perm-symbolic-to-octal' | 'perm-who-can' | 'perm-umask' | 'cron-read' | 'raid-capacity' | 'unit-conversion';

export const PRACTICE_KINDS: ReadonlyArray<{ kind: PracticeKind; label: string; topic: 'permissions' | 'cron' | 'raid' | 'units' }> = [
  { kind: 'perm-octal-to-symbolic', label: 'Permisos: de octal a simbólico', topic: 'permissions' },
  { kind: 'perm-symbolic-to-octal', label: 'Permisos: de simbólico a octal', topic: 'permissions' },
  { kind: 'perm-who-can', label: 'Permisos: ¿quién puede qué?', topic: 'permissions' },
  { kind: 'perm-umask', label: 'Permisos: umask', topic: 'permissions' },
  { kind: 'cron-read', label: 'Cron: leer una expresión', topic: 'cron' },
  { kind: 'raid-capacity', label: 'RAID: capacidad y tolerancia', topic: 'raid' },
  { kind: 'unit-conversion', label: 'Unidades de almacenamiento', topic: 'units' },
];

export type AnswerFormat = 'text' | 'choice' | 'number';

export interface PracticeChoice {
  id: string;
  label: string;
}

export interface PracticeQuestion {
  /** Stable id: `${kind}:${seed}`. */
  id: string;
  kind: PracticeKind;
  seed: number;
  difficulty: 1 | 2 | 3;
  /** Spanish statement. */
  prompt: string;
  format: AnswerFormat;
  /** Only for format 'choice'; already shuffled. */
  choices?: PracticeChoice[];
  /** Placeholder / unit shown next to the input. */
  unit?: string;
  hint: string;
  /** Canonical answer as text ("rwxr-xr-x", "755", "Sí", "16"). For choices, the label of the right one. */
  expected: string;
  /** For choices, the id of the right one. */
  expectedChoiceId?: string;
  /** For numbers. */
  expectedNumber?: number;
  tolerance?: { absolute: number; relative: number };
  solution: Step[];
  explanation: string;
}

export interface PracticeCheck {
  correct: boolean;
  /** Spanish feedback sentence. */
  feedback: string;
  expected: string;
  solution: Step[];
  explanation: string;
}

export interface GenerateOptions {
  difficulty?: 1 | 2 | 3;
}

const COMMON_MODES = ['644', '600', '755', '700', '750', '664', '640', '444', '775', '660'];

function randomMode(rng: Rng, difficulty: 1 | 2 | 3): string {
  if (difficulty === 1) return rng.pick(COMMON_MODES);
  const digit = () => rng.int(0, 7);
  const base = `${digit()}${digit()}${digit()}`;
  if (difficulty === 3 && rng.chance(0.6)) return `${rng.pick([1, 2, 4, 3, 5, 6, 7])}${base}`;
  return base;
}

function fallbackSteps(): Step[] {
  return [];
}

function permOctalToSymbolic(rng: Rng, d: 1 | 2 | 3): Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'> {
  const mode = randomMode(rng, d);
  const r = octalToSymbolic(mode);
  if (!r.ok) throw new Error('unreachable');
  return {
    prompt: `Escribe en forma simbólica (como lo muestra ls -l, sin el tipo de archivo) el modo ${mode}.`,
    format: 'text',
    unit: 'rwxrwxrwx',
    hint: 'Cada dígito octal es r=4, w=2, x=1; conviértelos por clase (user, group, other). Con 4 dígitos, el primero son setuid=4, setgid=2, sticky=1.',
    expected: r.value.to,
    solution: r.value.steps,
    explanation: `${mode} equivale a ${r.value.to}.`,
  };
}

function permSymbolicToOctal(rng: Rng, d: 1 | 2 | 3): Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'> {
  const mode = randomMode(rng, d);
  const sym = octalToSymbolic(mode);
  if (!sym.ok) throw new Error('unreachable');
  const back = symbolicToOctal(sym.value.to);
  if (!back.ok) throw new Error('unreachable');
  return {
    prompt: `¿Qué modo en octal corresponde a ${sym.value.to}?`,
    format: 'text',
    unit: 'octal',
    hint: 'Suma r=4, w=2, x=1 en cada grupo de tres letras. s o t en la posición de x indican bits especiales.',
    expected: back.value.mode.octalShort,
    solution: back.value.steps,
    explanation: `${sym.value.to} equivale a ${back.value.mode.octalShort}.`,
  };
}

function permWhoCan(rng: Rng, d: 1 | 2 | 3): Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'> {
  const mode = randomMode(rng, d === 3 ? 2 : d);
  const kind: TargetKind = rng.chance(0.5) ? 'file' : 'directory';
  const actions: AccessAction[] = kind === 'file' ? ['read', 'write', 'execute'] : ['list', 'enter', 'create', 'delete'];
  const action = rng.pick(actions);
  const who: PermissionClass = rng.pick(['user', 'group', 'other']);
  const check = checkAccess({ mode, kind, as: who, action });
  if (!check.ok) throw new Error('unreachable');
  const target = kind === 'file' ? 'el archivo' : 'el directorio';
  const whoText = CLASS_LABELS[who].label;
  const answer = check.value.allowed ? 'Sí' : 'No';
  return {
    prompt: `${target.charAt(0).toUpperCase() + target.slice(1)} tiene modo ${mode}. ¿Puede ${whoText} ${ACTION_LABELS[action]}?`,
    format: 'choice',
    choices: [
      { id: 'yes', label: 'Sí' },
      { id: 'no', label: 'No' },
    ],
    hint: kind === 'directory' ? 'En un directorio: r permite listar, x permite entrar, y para crear o borrar hacen falta w Y x.' : 'En un archivo: r lee, w modifica, x ejecuta.',
    expected: answer,
    expectedChoiceId: check.value.allowed ? 'yes' : 'no',
    solution: [
      { title: 'Toma el dígito de la clase', detail: `Para ${whoText} se mira el dígito correspondiente de ${mode}: ${check.value.has}.`, result: check.value.has },
      { title: 'Compara con lo que exige la acción', detail: check.value.explanation, formula: check.value.requires, result: answer },
    ],
    explanation: check.value.explanation,
  };
}

function permUmask(rng: Rng, d: 1 | 2 | 3): Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'> {
  const masks = d === 1 ? ['022', '027', '077', '002'] : ['022', '027', '077', '002', '007', '037', '026', '012'];
  const umask = rng.pick(masks);
  const r = umaskToDefaults(umask);
  if (!r.ok) throw new Error('unreachable');
  const forDir = rng.chance(0.5);
  const target = forDir ? r.value.directory : r.value.file;
  return {
    prompt: `Con umask ${umask}, ¿qué modo en octal tendrá un ${forDir ? 'directorio' : 'archivo'} recién creado?`,
    format: 'text',
    unit: 'octal',
    hint: `El umask QUITA bits a la base: ${forDir ? '777' : '666'} para ${forDir ? 'directorios' : 'archivos'} (los archivos nunca nacen con x).`,
    expected: target.octalShort,
    solution: r.value.steps,
    explanation: `Con umask ${umask}: archivos ${r.value.file.octalShort}, directorios ${r.value.directory.octalShort}.`,
  };
}

// ---- cron

function cronExpression(rng: Rng, d: 1 | 2 | 3): string {
  const hour = rng.int(0, 23);
  const minute = rng.pick([0, 5, 15, 30, 45]);
  const templates: Array<() => string> = [
    () => `${minute} ${hour} * * *`,
    () => `*/${rng.pick([5, 10, 15, 20, 30])} * * * *`,
    () => `${minute} ${hour} * * ${rng.int(0, 6)}`,
  ];
  if (d >= 2) {
    templates.push(
      () => `${minute} ${hour} * * 1-5`,
      () => `${minute} ${hour} ${rng.int(1, 28)} * *`,
      () => `0 ${hour},${(hour + 6) % 24} * * *`.replace(/(\d+),(\d+)/, (_m, a: string, b: string) => (Number(a) < Number(b) ? `${a},${b}` : `${b},${a}`)),
    );
  }
  if (d === 3) {
    templates.push(
      () => `${minute} ${hour} 1 ${rng.int(1, 12)} *`,
      () => `0 9-17 * * 1-5`,
      () => `${minute} ${hour} 15 * 5`,
      () => `*/${rng.pick([10, 15])} ${hour} * * *`,
    );
  }
  return rng.pick(templates)();
}

function cronRead(rng: Rng, d: 1 | 2 | 3): Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'> {
  const correctExpr = cronExpression(rng, d);
  const correct = describeCron(correctExpr);
  if (!correct.ok) throw new Error('unreachable');
  const texts = new Set<string>([correct.value.text]);
  const wrong: string[] = [];
  for (let i = 0; i < 40 && wrong.length < 3; i++) {
    const other = describeCron(cronExpression(rng, d));
    if (other.ok && !texts.has(other.value.text)) {
      texts.add(other.value.text);
      wrong.push(other.value.text);
    }
  }
  const choices = rng.shuffle([{ id: 'ok', label: correct.value.text }, ...wrong.map((w, i) => ({ id: `w${i}`, label: w }))]);
  const parsed = parseCron(correctExpr);
  const steps: Step[] = [{ title: 'Separa los 5 campos', detail: 'El orden es: minuto, hora, día del mes, mes, día de la semana.', formula: correctExpr }];
  if (parsed.ok) for (const n of correct.value.fieldNotes) steps.push({ title: `Campo ${n.label}`, detail: `"${n.raw}" significa ${n.meaning}.`, result: n.meaning });
  steps.push({ title: 'Junta todo', detail: 'Combina los campos en una frase.', result: correct.value.text });
  return {
    prompt: `¿Cuándo se ejecuta la tarea cron "${correctExpr}"?`,
    format: 'choice',
    choices,
    hint: 'Lee de izquierda a derecha: minuto, hora, día del mes, mes, día de la semana. "*" es "cualquiera"; "*/n" es "cada n".',
    expected: correct.value.text,
    expectedChoiceId: 'ok',
    solution: steps,
    explanation: `${correctExpr} → ${correct.value.text}.`,
  };
}

// ---- raid

function raidCapacity(rng: Rng, d: 1 | 2 | 3): Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'> {
  const levels: Array<{ level: RaidLevel; counts: number[] }> = [
    { level: '0', counts: [2, 3, 4] },
    { level: '1', counts: [2, 3] },
    { level: '5', counts: [3, 4, 5, 6] },
    { level: '6', counts: [4, 5, 6, 8] },
    { level: '10', counts: [4, 6, 8] },
  ];
  const pool = d === 1 ? levels.slice(0, 3) : levels;
  const pick = rng.pick(pool);
  const disks = rng.pick(pick.counts);
  const size = rng.pick([1, 2, 4, 8, 10, 12]);
  const r = calculateRaid({ level: pick.level, diskSizes: Array.from({ length: disks }, () => size), unit: 'TB' });
  if (!r.ok) throw new Error('unreachable');
  const askTolerance = d >= 2 && rng.chance(0.4);
  const base = `Un arreglo RAID ${pick.level} con ${disks} discos de ${size} TB cada uno`;
  if (askTolerance) {
    return {
      prompt: `${base}: ¿cuántos discos pueden fallar, como mínimo garantizado, sin perder datos?`,
      format: 'number',
      unit: 'discos',
      hint: 'Piensa en el peor caso: la combinación de fallos más desafortunada.',
      expected: String(r.value.faultTolerance.guaranteed),
      expectedNumber: r.value.faultTolerance.guaranteed,
      tolerance: { absolute: 0, relative: 0 },
      solution: [{ title: 'Tolerancia garantizada', detail: r.value.faultTolerance.explanation, result: `${r.value.faultTolerance.guaranteed}` }],
      explanation: r.value.faultTolerance.explanation,
    };
  }
  const usableTb = r.value.usable.bytes / 1e12;
  return {
    prompt: `${base}, sin hot spares. ¿Cuántos TB utilizables quedan? (decimales, como los anuncia el fabricante)`,
    format: 'number',
    unit: 'TB',
    hint: 'Resta lo que se lleva la redundancia: espejo, paridad o nada, según el nivel.',
    expected: formatNumber(usableTb, 2),
    expectedNumber: usableTb,
    tolerance: { absolute: 0.01, relative: 0.005 },
    solution: r.value.steps.length > 0 ? r.value.steps : fallbackSteps(),
    explanation: `RAID ${pick.level} con ${disks} × ${size} TB deja ${formatNumber(usableTb, 2)} TB utilizables (el sistema operativo mostrará unos ${r.value.usable.binary.text}).`,
  };
}

// ---- units

function unitConversion(rng: Rng, d: 1 | 2 | 3): Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'> {
  const pairs: Array<[StorageUnit, StorageUnit]> = d === 1
    ? [['GB', 'MB'], ['TB', 'GB'], ['MiB', 'KiB'], ['GiB', 'MiB']]
    : [['GB', 'GiB'], ['TB', 'TiB'], ['GiB', 'GB'], ['MiB', 'MB'], ['TiB', 'TB'], ['TB', 'GiB'], ['GB', 'MiB']];
  const [from, to] = rng.pick(pairs);
  const value = rng.pick(d === 1 ? [1, 2, 3, 5, 10, 25] : [1, 2, 4, 8, 10, 16, 250, 500]);
  const r = convertStorage(value, from, to, 4);
  if (!r.ok) throw new Error('unreachable');
  const out = Math.round(r.value.output.value * 100) / 100;
  return {
    prompt: `Convierte ${value} ${from} a ${to} (redondea a 2 decimales).`,
    format: 'number',
    unit: to,
    hint: 'kB, MB, GB, TB usan potencias de 1000; KiB, MiB, GiB, TiB usan potencias de 1024. Pasa primero a bytes.',
    expected: formatNumber(out, 2),
    expectedNumber: out,
    tolerance: { absolute: 0.011, relative: 0.002 },
    solution: r.value.steps,
    explanation: `${value} ${from} = ${formatNumber(out, 2)} ${to}.`,
  };
}

// ---- API

const GENERATORS: Record<PracticeKind, (rng: Rng, d: 1 | 2 | 3) => Omit<PracticeQuestion, 'id' | 'kind' | 'seed' | 'difficulty'>> = {
  'perm-octal-to-symbolic': permOctalToSymbolic,
  'perm-symbolic-to-octal': permSymbolicToOctal,
  'perm-who-can': permWhoCan,
  'perm-umask': permUmask,
  'cron-read': cronRead,
  'raid-capacity': raidCapacity,
  'unit-conversion': unitConversion,
};

/** Same kind + seed + difficulty always gives the same question. */
export function generateQuestion(kind: PracticeKind, seed: number | string, options: GenerateOptions = {}): PracticeQuestion {
  const rng = createRng(seed);
  const difficulty = options.difficulty ?? 2;
  const body = GENERATORS[kind](rng, difficulty);
  return { id: `${kind}:${rng.seed}`, kind, seed: rng.seed, difficulty, ...body };
}

export interface QuizOptions extends GenerateOptions {
  count?: number;
  kinds?: readonly PracticeKind[];
  seed: number | string;
}

/** A list of questions (default 10, all kinds mixed) with distinct derived seeds. */
export function generateQuiz(options: QuizOptions): PracticeQuestion[] {
  const kinds = options.kinds && options.kinds.length > 0 ? options.kinds : PRACTICE_KINDS.map((k) => k.kind);
  const count = Math.max(0, Math.min(100, Math.floor(options.count ?? 10)));
  const rng = createRng(options.seed);
  const out: PracticeQuestion[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const kind = kinds[i % kinds.length];
    let q = generateQuestion(kind, rng.int(0, 2 ** 31), options);
    // Avoid showing the exact same statement twice in one quiz.
    for (let tries = 0; tries < 10 && seen.has(q.prompt); tries++) q = generateQuestion(kind, rng.int(0, 2 ** 31), options);
    seen.add(q.prompt);
    out.push(q);
  }
  return out;
}

function normalizeText(q: PracticeQuestion, answer: string): string {
  let t = answer.trim().toLowerCase().replace(/\s+/g, '');
  if (q.kind === 'perm-octal-to-symbolic') {
    // Accept the 10-character form from ls -l ("-rwxr-xr-x") by dropping the type character.
    if (t.length === 10 && /^[-dl]/.test(t)) t = t.slice(1);
    return t;
  }
  if (q.kind === 'perm-symbolic-to-octal' || q.kind === 'perm-umask') {
    t = t.replace(/^0+(?=\d{3,})/, '');
    return t.length === 4 && t.startsWith('0') ? t.slice(1) : t;
  }
  return t;
}

/** Checks a typed answer (text/number) or a chosen choice id. Never throws. */
export function checkAnswer(question: PracticeQuestion, answer: string): PracticeCheck {
  const base = { expected: question.expected, solution: question.solution, explanation: question.explanation };
  if (typeof answer !== 'string' || answer.trim() === '') return { correct: false, feedback: 'Escribe o elige una respuesta primero.', ...base };
  if (question.format === 'choice') {
    const ok = answer === question.expectedChoiceId || answer.trim() === question.expected;
    return { correct: ok, feedback: ok ? '¡Correcto!' : `No es esa. La respuesta correcta es: ${question.expected}.`, ...base };
  }
  if (question.format === 'number') {
    const n = parseDecimal(answer);
    if (n === null || question.expectedNumber === undefined) return { correct: false, feedback: 'Escribe un número, por ejemplo 3.64.', ...base };
    const tol = question.tolerance ?? { absolute: 0, relative: 0 };
    const diff = Math.abs(n - question.expectedNumber);
    const ok = diff <= Math.max(tol.absolute, Math.abs(question.expectedNumber) * tol.relative);
    return { correct: ok, feedback: ok ? '¡Correcto!' : `Casi: la respuesta es ${question.expected}${question.unit ? ' ' + question.unit : ''}. Revisa los pasos.`, ...base };
  }
  const ok = normalizeText(question, answer) === normalizeText(question, question.expected);
  return { correct: ok, feedback: ok ? '¡Correcto!' : `No coincide. La respuesta correcta es ${question.expected}.`, ...base };
}

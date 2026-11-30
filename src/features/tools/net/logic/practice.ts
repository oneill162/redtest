/**
 * Subnetting practice generators. Deterministic for a given seed.
 * `generateQuestion` / `generateQuiz` build questions with the correct answer and worked solution;
 * `checkAnswer` validates what the learner typed, tolerating formatting differences.
 */

import { formatIpv4, parseIpv4, prefixToMask } from '../../../../lib/ipv4';
import { analyzeSubnet } from './subnet';
import { prefixForHosts } from './vlsm';
import { formatInteger } from './format';
import { createRng } from './prng';
import type { Rng } from './prng';
import type { SolutionStep } from './result';
import { blockSize, networkOf, toBits32 } from './ipv4-core';

export type QuestionKind =
  | 'network-address'
  | 'broadcast-address'
  | 'first-host'
  | 'last-host'
  | 'host-range'
  | 'host-count'
  | 'subnet-of-host'
  | 'same-subnet'
  | 'smallest-prefix'
  | 'convert-mask'
  | 'binary-convert';

export const QUESTION_KINDS: readonly QuestionKind[] = [
  'network-address',
  'broadcast-address',
  'first-host',
  'last-host',
  'host-range',
  'host-count',
  'subnet-of-host',
  'same-subnet',
  'smallest-prefix',
  'convert-mask',
  'binary-convert',
];

export const QUESTION_KIND_LABELS: Record<QuestionKind, string> = {
  'network-address': 'Network address',
  'broadcast-address': 'Broadcast address',
  'first-host': 'Primer host usable',
  'last-host': 'Último host usable',
  'host-range': 'Rango de hosts',
  'host-count': 'Cantidad de hosts',
  'subnet-of-host': '¿A qué subnet pertenece?',
  'same-subnet': '¿Misma subnet?',
  'smallest-prefix': 'Prefix mínimo para N hosts',
  'convert-mask': 'Convertir mask / prefix / wildcard',
  'binary-convert': 'Conversión binaria',
};

export type Difficulty = 'easy' | 'medium' | 'hard';

/** How the answer is validated. */
export type AnswerType =
  | 'ip'
  | 'cidr'
  | 'ip-range'
  | 'number'
  | 'prefix'
  | 'mask'
  | 'wildcard'
  | 'yes-no'
  | 'binary-octet'
  | 'binary32';

export interface PracticeQuestion {
  id: string;
  kind: QuestionKind;
  difficulty: Difficulty;
  /** Spanish question text. */
  prompt: string;
  answerType: AnswerType;
  /** Placeholder / format hint for the input (Spanish). */
  inputHint: string;
  /** Canonical correct answer, ready to display. */
  answer: string;
  /** Short Spanish hint that does not reveal the answer. */
  hint: string;
  /** Worked solution. */
  steps: SolutionStep[];
  /** Spanish one-sentence explanation of the key idea. */
  explanation: string;
}

export interface AnswerCheck {
  correct: boolean;
  /** The user's answer in canonical form, or null when it could not be understood. */
  normalized: string | null;
  expected: string;
  /** Spanish feedback. */
  feedback: string;
  /** True when the input was not understood at all (UI may ask to retype instead of counting a miss). */
  malformed: boolean;
}

export interface QuestionOptions {
  difficulty?: Difficulty;
}

interface Net {
  address: number;
  prefix: number;
}

function randomBase(rng: Rng, difficulty: Difficulty): number {
  if (difficulty === 'easy') return ((192 << 24) | (168 << 16) | (rng.int(0, 255) << 8)) >>> 0;
  const family = rng.int(0, 3);
  let a: number;
  let b: number;
  if (family === 0 || difficulty === 'medium') {
    const f = rng.int(0, 2);
    if (f === 0) [a, b] = [10, rng.int(0, 255)];
    else if (f === 1) [a, b] = [172, rng.int(16, 31)];
    else [a, b] = [192, 168];
  } else if (family === 1) [a, b] = [10, rng.int(0, 255)];
  else if (family === 2) [a, b] = [172, rng.int(16, 31)];
  else [a, b] = [rng.pick([11, 45, 64, 100, 130, 150, 185, 200, 203]), rng.int(0, 255)];
  return ((a << 24) | (b << 16) | (rng.int(0, 255) << 8)) >>> 0;
}

function randomPrefix(rng: Rng, difficulty: Difficulty): number {
  if (difficulty === 'easy') return rng.pick([24, 25, 26, 27, 28, 29, 30, 16, 8]);
  if (difficulty === 'medium') return rng.int(17, 30);
  return rng.int(9, 30);
}

/** A host address (never the network/broadcast address) inside a random network. */
function randomNet(rng: Rng, difficulty: Difficulty): Net {
  const prefix = randomPrefix(rng, difficulty);
  const base = randomBase(rng, difficulty);
  const size = blockSize(prefix);
  const block = networkOf(((base | rng.int(0, 255)) >>> 0), prefix);
  const offset = size > 2 ? rng.int(1, size - 2) : 0;
  return { address: (block + offset) >>> 0, prefix };
}

function netText(n: Net): string {
  return `${formatIpv4(n.address)}/${n.prefix}`;
}

function analysisOf(n: Net) {
  const r = analyzeSubnet(netText(n));
  if (!r.ok) throw new Error(`internal: ${r.error.message}`);
  return r.value;
}

/** Keeps the magic-number steps from the subnet analysis and prefixes a lead step. */
function withSteps(lead: SolutionStep, analysisSteps: SolutionStep[]): SolutionStep[] {
  return [lead, ...analysisSteps];
}

function binaryOctet(n: number): string {
  return n.toString(2).padStart(8, '0');
}

function make(
  rng: Rng,
  kind: QuestionKind,
  difficulty: Difficulty,
  id: string,
): PracticeQuestion {
  const base = { id, kind, difficulty };
  switch (kind) {
    case 'network-address':
    case 'broadcast-address':
    case 'first-host':
    case 'last-host':
    case 'host-range':
    case 'host-count': {
      const net = randomNet(rng, difficulty);
      const a = analysisOf(net);
      const text = netText(net);
      const lead = (title: string, body: string): SolutionStep => ({ id: 'goal', title, text: body });
      if (kind === 'network-address') {
        return {
          ...base,
          prompt: `¿Cuál es la network address de ${text}?`,
          answerType: 'ip',
          inputHint: 'Ej. 192.168.1.0',
          answer: a.network,
          hint: 'Pon en 0 todos los bits de host (AND entre la dirección y la mask).',
          steps: withSteps(lead('Qué se pide', `La network address es la primera dirección del bloque: todos los bits de host en 0.`), a.steps),
          explanation: `${text} pertenece a ${a.cidr}; su network address es ${a.network}.`,
        };
      }
      if (kind === 'broadcast-address') {
        return {
          ...base,
          prompt: `¿Cuál es la broadcast address de ${text}?`,
          answerType: 'ip',
          inputHint: 'Ej. 192.168.1.255',
          answer: a.broadcast ?? a.lastAddress,
          hint: 'Pon en 1 todos los bits de host: es la última dirección del bloque.',
          steps: withSteps(lead('Qué se pide', 'La broadcast address es la última dirección del bloque: todos los bits de host en 1.'), a.steps),
          explanation: `El bloque ${a.cidr} termina en ${a.broadcast ?? a.lastAddress}.`,
        };
      }
      if (kind === 'first-host') {
        return {
          ...base,
          prompt: `¿Cuál es el primer host usable de la red de ${text}?`,
          answerType: 'ip',
          inputHint: 'Ej. 192.168.1.1',
          answer: a.firstHost,
          hint: 'Es la network address + 1.',
          steps: withSteps(lead('Qué se pide', 'El primer host usable es la network address + 1.'), a.steps),
          explanation: `Network ${a.network} + 1 = ${a.firstHost}.`,
        };
      }
      if (kind === 'last-host') {
        return {
          ...base,
          prompt: `¿Cuál es el último host usable de la red de ${text}?`,
          answerType: 'ip',
          inputHint: 'Ej. 192.168.1.254',
          answer: a.lastHost,
          hint: 'Es la broadcast address − 1.',
          steps: withSteps(lead('Qué se pide', 'El último host usable es la broadcast address − 1.'), a.steps),
          explanation: `Broadcast ${a.broadcast} − 1 = ${a.lastHost}.`,
        };
      }
      if (kind === 'host-range') {
        return {
          ...base,
          prompt: `¿Cuál es el rango de hosts usables de la red de ${text}? (primero y último)`,
          answerType: 'ip-range',
          inputHint: 'Ej. 192.168.1.1 - 192.168.1.254',
          answer: `${a.firstHost} - ${a.lastHost}`,
          hint: 'Primero = network + 1; último = broadcast − 1.',
          steps: withSteps(lead('Qué se pide', 'El rango usable va de network + 1 a broadcast − 1.'), a.steps),
          explanation: `Rango usable de ${a.cidr}: ${a.firstHost} a ${a.lastHost}.`,
        };
      }
      return {
        ...base,
        prompt: `¿Cuántos hosts usables tiene una red /${net.prefix}?`,
        answerType: 'number',
        inputHint: 'Ej. 254',
        answer: String(a.usableHosts),
        hint: 'Bits de host = 32 − prefix; hosts = 2^bits − 2.',
        steps: [
          { id: 'host-bits', title: 'Bits de host', text: `Con un /${net.prefix} quedan 32 − ${net.prefix} = ${32 - net.prefix} bits para hosts.`, math: `32 − ${net.prefix} = ${32 - net.prefix}`, result: String(32 - net.prefix) },
          { id: 'formula', title: 'Hosts usables', text: 'Se restan 2 direcciones: la network address y la broadcast address.', math: a.hostFormula, result: formatInteger(a.usableHosts) },
        ],
        explanation: `/${net.prefix} deja ${32 - net.prefix} bits de host: ${a.hostFormula}.`,
      };
    }
    case 'subnet-of-host': {
      const net = randomNet(rng, difficulty);
      const a = analysisOf(net);
      return {
        ...base,
        prompt: `El host ${formatIpv4(net.address)} usa la mask ${prefixToMask(net.prefix)}. ¿A qué subnet pertenece? (network address con su prefix)`,
        answerType: 'cidr',
        inputHint: 'Ej. 192.168.1.64/26',
        answer: a.cidr,
        hint: 'Calcula la network address y añade el prefix de la mask.',
        steps: withSteps({ id: 'goal', title: 'Qué se pide', text: `Primero convierte la mask a prefix (${prefixToMask(net.prefix)} = /${net.prefix}) y luego calcula la network address.` }, a.steps),
        explanation: `${formatIpv4(net.address)} está en la subnet ${a.cidr}.`,
      };
    }
    case 'same-subnet': {
      const net = randomNet(rng, difficulty);
      const a = analysisOf(net);
      const size = blockSize(net.prefix);
      const same = rng.chance(0.5);
      let second: number;
      if (same && size > 2) {
        second = (networkOf(net.address, net.prefix) + rng.int(1, size - 2)) >>> 0;
        if (second === net.address) second = (second + 1 <= networkOf(net.address, net.prefix) + size - 2 ? second + 1 : second - 1) >>> 0;
      } else {
        // a neighbour in the adjacent block (the classic trap): shift by about one block
        const sign = networkOf(net.address, net.prefix) + size < 2 ** 32 - size ? 1 : -1;
        second = (networkOf(net.address, net.prefix) + sign * size + rng.int(1, Math.max(1, size - 2))) >>> 0;
      }
      const net2: Net = { address: second, prefix: net.prefix };
      const b = analysisOf(net2);
      const isSame = a.network === b.network;
      return {
        ...base,
        prompt: `Con la mask ${prefixToMask(net.prefix)} (/${net.prefix}), ¿${formatIpv4(net.address)} y ${formatIpv4(second)} están en la misma subnet?`,
        answerType: 'yes-no',
        inputHint: 'Sí o No',
        answer: isSame ? 'Sí' : 'No',
        hint: 'Calcula la network address de cada host y compáralas.',
        steps: [
          { id: 'net-a', title: 'Network del primer host', text: `${formatIpv4(net.address)} AND ${prefixToMask(net.prefix)} = ${a.network}.`, result: a.cidr },
          { id: 'net-b', title: 'Network del segundo host', text: `${formatIpv4(second)} AND ${prefixToMask(net.prefix)} = ${b.network}.`, result: b.cidr },
          { id: 'compare', title: 'Comparación', text: isSame ? 'Las dos network addresses son iguales: los hosts están en la misma subnet y se comunican sin router.' : 'Las network addresses son distintas: están en subnets diferentes y necesitan un router (gateway) para comunicarse.', result: isSame ? 'Sí' : 'No' },
        ],
        explanation: isSame ? `Ambos pertenecen a ${a.cidr}.` : `Uno está en ${a.cidr} y el otro en ${b.cidr}.`,
      };
    }
    case 'smallest-prefix': {
      const hosts =
        difficulty === 'easy'
          ? rng.pick([2, 6, 14, 30, 62, 100, 120, 250])
          : difficulty === 'medium'
            ? rng.int(10, 1000)
            : rng.int(100, 60000);
      const prefix = prefixForHosts(hosts);
      const bits = 32 - prefix;
      return {
        ...base,
        prompt: `¿Cuál es el prefix más largo (subnet más pequeña) que permite al menos ${formatInteger(hosts)} hosts?`,
        answerType: 'prefix',
        inputHint: 'Ej. /26',
        answer: `/${prefix}`,
        hint: 'Busca la menor potencia de 2 que supere hosts + 2.',
        steps: [
          { id: 'add', title: 'Suma network y broadcast', text: `Cada subnet gasta 2 direcciones: ${formatInteger(hosts)} + 2 = ${formatInteger(hosts + 2)}.`, result: formatInteger(hosts + 2) },
          { id: 'power', title: 'Potencia de 2', text: `La menor potencia de 2 que alcanza ${formatInteger(hosts + 2)} es 2^${bits} = ${formatInteger(2 ** bits)}; se necesitan ${bits} bits de host.`, math: `2^${bits} − 2 = ${formatInteger(2 ** bits - 2)} ≥ ${formatInteger(hosts)}`, result: `${bits} bits` },
          { id: 'prefix', title: 'Prefix', text: `Prefix = 32 − ${bits} = ${prefix}.`, math: `32 − ${bits} = ${prefix}`, result: `/${prefix}` },
        ],
        explanation: `Con /${prefix} hay ${formatInteger(2 ** bits - 2)} hosts usables (suficiente); con /${prefix + 1} serían ${formatInteger(2 ** (bits - 1) - 2)} (insuficiente).`,
      };
    }
    case 'convert-mask': {
      const prefix = difficulty === 'easy' ? rng.pick([8, 16, 24, 25, 26, 27, 28, 29, 30]) : rng.int(difficulty === 'medium' ? 17 : 9, 30);
      const mask = prefixToMask(prefix);
      const wildcard = formatIpv4(blockSize(prefix) - 1);
      const variant = rng.int(0, 4);
      const lead = (text: string): SolutionStep => ({ id: 'idea', title: 'Idea', text });
      const bin = toBits32(parseIpv4(mask)!).replace(/(.{8})(?=.)/g, '$1.');
      const common: Pick<PracticeQuestion, 'steps'> = {
        steps: [
          lead('La mask tiene tantos bits en 1 como el prefix; la wildcard es su inverso (255 − cada octeto).'),
          { id: 'binary', title: 'Mask en binario', text: `/${prefix} son ${prefix} unos seguidos de ${32 - prefix} ceros.`, result: bin },
          { id: 'table', title: 'Equivalencias', text: `Prefix /${prefix} = mask ${mask} = wildcard ${wildcard}.`, result: `/${prefix} · ${mask} · ${wildcard}` },
        ],
      };
      if (variant === 0)
        return { ...base, ...common, prompt: `Convierte /${prefix} a mask en notación decimal.`, answerType: 'mask', inputHint: 'Ej. 255.255.255.0', answer: mask, hint: `Escribe ${prefix} unos y agrupa de 8 en 8.`, explanation: `/${prefix} = ${mask}.` };
      if (variant === 1)
        return { ...base, ...common, prompt: `¿Qué prefix corresponde a la mask ${mask}?`, answerType: 'prefix', inputHint: 'Ej. /24', answer: `/${prefix}`, hint: 'Cuenta los bits en 1 de la mask.', explanation: `${mask} tiene ${prefix} bits en 1: /${prefix}.` };
      if (variant === 2)
        return { ...base, ...common, prompt: `¿Cuál es la wildcard mask de /${prefix}?`, answerType: 'wildcard', inputHint: 'Ej. 0.0.0.255', answer: wildcard, hint: 'Wildcard = 255.255.255.255 − mask.', explanation: `La wildcard de /${prefix} es ${wildcard}.` };
      if (variant === 3)
        return { ...base, ...common, prompt: `¿Cuál es la wildcard de la mask ${mask}?`, answerType: 'wildcard', inputHint: 'Ej. 0.0.0.255', answer: wildcard, hint: 'Resta cada octeto de 255.', explanation: `255.255.255.255 − ${mask} = ${wildcard}.` };
      return { ...base, ...common, prompt: `Una ACL usa la wildcard ${wildcard}. ¿Qué prefix tiene la red equivalente?`, answerType: 'prefix', inputHint: 'Ej. /24', answer: `/${prefix}`, hint: 'Cuenta los bits en 0 de la wildcard y réstalos de 32.', explanation: `La wildcard ${wildcard} deja ${32 - prefix} bits libres: /${prefix}.` };
    }
    case 'binary-convert': {
      const variant = rng.int(0, 2);
      const max = difficulty === 'easy' ? 63 : 255;
      const n = rng.int(difficulty === 'easy' ? 1 : 16, max);
      const bits = binaryOctet(n);
      const weights = [128, 64, 32, 16, 8, 4, 2, 1];
      const active = weights.filter((_, i) => bits[i] === '1');
      const sumStep: SolutionStep = { id: 'weights', title: 'Pesos de cada bit', text: 'Cada posición vale 128, 64, 32, 16, 8, 4, 2, 1. Se suman los pesos de los bits en 1.', math: `${active.join(' + ')} = ${n}`, result: String(n) };
      if (variant === 0)
        return { ...base, prompt: `Convierte ${n} a binario (8 bits).`, answerType: 'binary-octet', inputHint: 'Ej. 11000000', answer: bits, hint: 'Resta los pesos 128, 64, 32... mientras quepan.', steps: [sumStep, { id: 'result', title: 'Resultado', text: `${n} en binario es ${bits}.`, result: bits }], explanation: `${n} = ${bits}.` };
      if (variant === 1)
        return { ...base, prompt: `Convierte ${bits} a decimal.`, answerType: 'number', inputHint: 'Ej. 192', answer: String(n), hint: 'Suma los pesos de los bits en 1.', steps: [sumStep], explanation: `${bits} = ${n}.` };
      const addr = (rng.int(1, 223) << 24 | rng.int(0, 255) << 16 | rng.int(0, 255) << 8 | rng.int(0, 255)) >>> 0;
      const text = formatIpv4(addr);
      const full = toBits32(addr);
      return {
        ...base,
        prompt: `Escribe ${text} en binario.`,
        answerType: 'binary32',
        inputHint: 'Ej. 11000000.10101000.00000001.00000001',
        answer: full.replace(/(.{8})(?=.)/g, '$1.'),
        hint: 'Convierte cada octeto a 8 bits.',
        steps: text.split('.').map((o, i) => ({ id: `octet-${i + 1}`, title: `Octeto ${i + 1}`, text: `${o} = ${binaryOctet(Number(o))}`, result: binaryOctet(Number(o)) })),
        explanation: `${text} = ${full.replace(/(.{8})(?=.)/g, '$1.')}.`,
      };
    }
  }
}

export interface GenerateOptions {
  seed?: number | string;
  kind?: QuestionKind;
  difficulty?: Difficulty;
  id?: string;
}

/** One question. `kind` defaults to a random one. */
export function generateQuestion(options: GenerateOptions = {}): PracticeQuestion {
  const rng = createRng(options.seed ?? 1);
  return generateWith(rng, options, options.id ?? `q-${options.seed ?? 1}`);
}

function generateWith(rng: Rng, options: GenerateOptions, id: string): PracticeQuestion {
  const difficulty = options.difficulty ?? 'medium';
  const kind = options.kind ?? rng.pick(QUESTION_KINDS);
  return make(rng, kind, difficulty, id);
}

export interface QuizOptions {
  seed?: number | string;
  count?: number;
  /** Restrict to these kinds (default all). */
  kinds?: readonly QuestionKind[];
  difficulty?: Difficulty;
}

/** A list of questions (default 10). Kinds rotate so the quiz is varied. */
export function generateQuiz(options: QuizOptions = {}): PracticeQuestion[] {
  const count = Math.max(1, Math.min(100, Math.trunc(options.count ?? 10)));
  const kinds = options.kinds && options.kinds.length > 0 ? options.kinds : QUESTION_KINDS;
  const seed = options.seed ?? 1;
  const rng = createRng(seed);
  const order = rng.shuffle(kinds);
  const out: PracticeQuestion[] = [];
  for (let i = 0; i < count; i++) {
    const kind = order[i % order.length];
    out.push(make(rng, kind, options.difficulty ?? 'medium', `quiz-${seed}-${i + 1}`));
  }
  return out;
}

// ---------------------------------------------------------------- answer checking

/** Strips spaces, non-breaking spaces, zero-width characters and trailing dots. */
function squash(text: string): string {
  return text.trim().replace(/[\s ​]+/g, ' ');
}

function canonicalIp(text: string): string | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return parts.join('.');
}

function parsePrefixLike(text: string): number | null {
  const t = text.trim().replace(/\s+/g, '');
  const m = /^\/?(\d{1,2})$/.exec(t);
  if (m) {
    const p = Number(m[1]);
    return p >= 0 && p <= 32 ? p : null;
  }
  const ip = canonicalIp(t);
  if (ip) {
    const v = parseIpv4(ip);
    if (v === null) return null;
    const inv = ~v >>> 0;
    if ((inv & (inv + 1)) !== 0) return null;
    return 32 - Math.log2(inv + 1);
  }
  return null;
}

function parseCount(text: string): number | null {
  let t = squash(text).replace(/ /g, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
  else if (/^\d{1,3}(_\d{3})+$/.test(t)) t = t.replace(/_/g, '');
  return /^\d+$/.test(t) ? Number(t) : null;
}

function parseYesNo(text: string): 'Sí' | 'No' | null {
  const t = squash(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  if (['si', 's', 'yes', 'y', 'true', 'verdadero', 'v', '1'].includes(t)) return 'Sí';
  if (['no', 'n', 'false', 'falso', 'f', '0'].includes(t)) return 'No';
  return null;
}

function normalizeAnswer(type: AnswerType, text: string): string | null {
  switch (type) {
    case 'ip':
      // Accept "192.168.1.0/24" (address with prefix) too.
      return canonicalIp(squash(text).replace(/\/\d{1,2}$/, ''));
    case 'cidr': {
      const t = squash(text).replace(/\s+/g, ' ');
      const m = /^(\S+?)\s*(?:\/|\s)\s*(\S+)$/.exec(t);
      if (!m) return null;
      const ip = canonicalIp(m[1]);
      const p = parsePrefixLike(m[2]);
      return ip && p !== null ? `${ip}/${p}` : null;
    }
    case 'ip-range': {
      const parts = squash(text).split(/\s*(?:-|–|—|\ba\b|\bto\b|,|;|\s)\s*/i).filter(Boolean);
      if (parts.length !== 2) return null;
      const a = canonicalIp(parts[0]);
      const b = canonicalIp(parts[1]);
      return a && b ? `${a} - ${b}` : null;
    }
    case 'number': {
      const n = parseCount(text);
      return n === null ? null : String(n);
    }
    case 'prefix': {
      const p = parsePrefixLike(text);
      return p === null ? null : `/${p}`;
    }
    case 'mask':
    case 'wildcard': {
      return canonicalIp(squash(text));
    }
    case 'yes-no':
      return parseYesNo(text);
    case 'binary-octet': {
      const t = squash(text).replace(/ /g, '');
      if (!/^[01]{1,8}$/.test(t)) return null;
      return t.padStart(8, '0');
    }
    case 'binary32': {
      const t = squash(text).replace(/[ .]/g, '');
      if (!/^[01]{32}$/.test(t)) return null;
      return t.replace(/(.{8})(?=.)/g, '$1.');
    }
  }
}

const MALFORMED_HINT: Record<AnswerType, string> = {
  ip: 'Escribe una dirección IPv4 con 4 números entre 0 y 255 separados por puntos.',
  cidr: 'Escribe la network address y el prefix, por ejemplo 192.168.1.64/26.',
  'ip-range': 'Escribe dos direcciones IPv4 separadas por un guion.',
  number: 'Escribe solo un número entero.',
  prefix: 'Escribe el prefix como /24 o 24 (también vale la mask decimal).',
  mask: 'Escribe la mask en decimal con puntos, por ejemplo 255.255.255.0.',
  wildcard: 'Escribe la wildcard en decimal con puntos, por ejemplo 0.0.0.255.',
  'yes-no': 'Responde Sí o No.',
  'binary-octet': 'Escribe hasta 8 dígitos formados solo por 0 y 1.',
  binary32: 'Escribe 32 bits (0 y 1), con o sin puntos entre octetos.',
};

/**
 * Checks what the learner typed. Tolerant of spaces, a missing "/" in prefixes, "/prefix" suffixes on
 * addresses, thousands separators, Sí/si/yes, missing leading zeros in binary octets and different range separators.
 */
export function checkAnswer(question: PracticeQuestion, input: string): AnswerCheck {
  const normalized = normalizeAnswer(question.answerType, input);
  const expected = normalizeAnswer(question.answerType, question.answer) ?? question.answer;
  if (normalized === null) {
    return { correct: false, normalized: null, expected: question.answer, feedback: MALFORMED_HINT[question.answerType], malformed: true };
  }
  const correct = normalized === expected;
  return {
    correct,
    normalized,
    expected: question.answer,
    feedback: correct ? '¡Correcto!' : `No es correcto. La respuesta era ${question.answer}. ${question.explanation}`,
    malformed: false,
  };
}

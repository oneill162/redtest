/**
 * Twisted-pair termination: conductors, T568A/T568B, wire map, classification, tester and certifier simulation.
 * Pins are numbered 1..8 as seen on the RJ45 plug (clip down, contacts up, pin 1 on the left).
 * Finding ids: `A:<pin>` / `B:<pin>` for a plug contact, `A` / `B` for a whole plug end.
 */
import type { Finding } from './types';

export type ConductorId = 'wo' | 'o' | 'wg' | 'g' | 'wbl' | 'bl' | 'wbr' | 'br';
export const CONDUCTOR_IDS: readonly ConductorId[] = ['wo', 'o', 'wg', 'g', 'wbl', 'bl', 'wbr', 'br'];

export interface Conductor {
  id: ConductorId;
  /** TIA pair number: 1 blue, 2 orange, 3 green, 4 brown. */
  pair: 1 | 2 | 3 | 4;
  pairName: string;
  /** Spanish colour name. */
  colour: string;
  /** Short text code so nothing relies on colour alone (B = blanco, N = naranja, V = verde, A = azul, M = marrón). */
  code: string;
  striped: boolean;
  /** Twisted partner. */
  partner: ConductorId;
}

export const CONDUCTORS: Record<ConductorId, Conductor> = {
  wo: { id: 'wo', pair: 2, pairName: 'naranja', colour: 'blanco/naranja', code: 'B/N', striped: true, partner: 'o' },
  o: { id: 'o', pair: 2, pairName: 'naranja', colour: 'naranja', code: 'N', striped: false, partner: 'wo' },
  wg: { id: 'wg', pair: 3, pairName: 'verde', colour: 'blanco/verde', code: 'B/V', striped: true, partner: 'g' },
  g: { id: 'g', pair: 3, pairName: 'verde', colour: 'verde', code: 'V', striped: false, partner: 'wg' },
  wbl: { id: 'wbl', pair: 1, pairName: 'azul', colour: 'blanco/azul', code: 'B/A', striped: true, partner: 'bl' },
  bl: { id: 'bl', pair: 1, pairName: 'azul', colour: 'azul', code: 'A', striped: false, partner: 'wbl' },
  wbr: { id: 'wbr', pair: 4, pairName: 'marrón', colour: 'blanco/marrón', code: 'B/M', striped: true, partner: 'br' },
  br: { id: 'br', pair: 4, pairName: 'marrón', colour: 'marrón', code: 'M', striped: false, partner: 'wbr' },
};

/** Conductor order by pin 1..8. */
export const T568A: readonly ConductorId[] = ['wg', 'g', 'wo', 'bl', 'wbl', 'o', 'wbr', 'br'];
export const T568B: readonly ConductorId[] = ['wo', 'o', 'wg', 'bl', 'wbl', 'g', 'wbr', 'br'];
/** Far end of a full gigabit crossover when the near end is T568B (T568A with pairs C and D swapped). */
export const GIGABIT_CROSSOVER_END: readonly ConductorId[] = ['wg', 'g', 'wo', 'wbr', 'br', 'o', 'bl', 'wbl'];

/** Pin pairs used by Ethernet (1000BASE-T names them A, B, C, D). */
export const PIN_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 2],
  [3, 6],
  [4, 5],
  [7, 8],
];

export type Standard = 'T568A' | 'T568B';

export function isValidOrder(order: readonly ConductorId[]): boolean {
  return order.length === 8 && CONDUCTOR_IDS.every((c) => order.includes(c));
}

export function detectStandard(order: readonly ConductorId[]): Standard | null {
  if (order.every((c, i) => c === T568B[i])) return 'T568B';
  if (order.every((c, i) => c === T568A[i])) return 'T568A';
  return null;
}

/** Pins whose pin pair (1-2, 3-6, 4-5, 7-8) is not formed by two twisted partners. Empty = pairs intact. */
export function splitPins(order: readonly ConductorId[]): number[] {
  const bad: number[] = [];
  for (const [a, b] of PIN_PAIRS) {
    if (CONDUCTORS[order[a - 1]].partner !== order[b - 1]) bad.push(a, b);
  }
  return bad;
}

export interface CableEnd {
  /** Conductor at each pin, index 0 = pin 1. */
  order: ConductorId[];
  /** Pins whose conductor is not fully seated against the contact (crimp quality). */
  notSeated?: number[];
  /** Jacket does not reach under the strain relief of the plug. */
  jacketNotInRelief?: boolean;
  /** More than ~13 mm (0.5 in) of untwisted pair at the termination. */
  excessUntwist?: boolean;
}

export interface CableSpec {
  endA: CableEnd;
  endB: CableEnd;
  /** Conductors broken inside the cable. */
  broken?: ConductorId[];
  /** Conductors electrically touching each other. */
  shorts?: Array<[ConductorId, ConductorId]>;
  lengthM?: number;
  /** Distance from end A to the break, used by the certifier's TDR-like open location. */
  breakAtM?: number;
}

export function makeCable(
  a: readonly ConductorId[],
  b: readonly ConductorId[],
  extra: Partial<Omit<CableSpec, 'endA' | 'endB'>> & { endA?: Partial<CableEnd>; endB?: Partial<CableEnd> } = {},
): CableSpec {
  const { endA, endB, ...rest } = extra;
  return { endA: { order: [...a], ...endA }, endB: { order: [...b], ...endB }, ...rest };
}

export type WireClass =
  | 'straight-t568b'
  | 'straight-t568a'
  | 'straight-custom'
  | 'crossover-fast'
  | 'crossover-gigabit'
  | 'rollover'
  | 'open'
  | 'short'
  | 'split-pair'
  | 'reversed-pair'
  | 'crossed-pair'
  | 'miswire'
  | 'invalid';

export interface ClassInfo {
  title: string;
  /** Can carry Ethernet between two NICs/ports. */
  usable: boolean;
  explanation: string;
}

export const CLASS_INFO: Record<WireClass, ClassInfo> = {
  'straight-t568b': {
    title: 'Straight-through T568B (B-B)',
    usable: true,
    explanation:
      'Los dos extremos siguen T568B, así que el pin n llega al pin n. Es el cable normal para conectar un equipo a un switch o a un patch panel. T568B es la variante más usada en parches; lo importante es que toda la instalación use la misma.',
  },
  'straight-t568a': {
    title: 'Straight-through T568A (A-A)',
    usable: true,
    explanation:
      'Los dos extremos siguen T568A, así que el pin n llega al pin n. Eléctricamente es equivalente a B-B: solo cambia qué par (naranja o verde) va en los pines 1-2 y 3-6. Funciona igual, pero conviene no mezclar A y B dentro de una misma instalación.',
  },
  'straight-custom': {
    title: 'Straight-through con orden no estándar',
    usable: true,
    explanation:
      'Los pares están bien formados y el pin n llega al pin n, pero el orden de colores no es T568A ni T568B. Funciona, aunque dificulta el mantenimiento y puede romper la regla de usar un único estándar en toda la instalación.',
  },
  'crossover-fast': {
    title: 'Crossover 10/100 (half crossover, T568A en un extremo y T568B en el otro)',
    usable: true,
    explanation:
      'Cruza solo los pares 1-2 y 3-6 (TX con RX). Une dos equipos iguales (PC-PC, switch-switch sin auto-MDIX) a 10/100 Mb/s. No cruza los pares 4-5 y 7-8, por lo que gigabit no funciona bien con él. Hoy casi no se necesita porque auto-MDIX corrige el cruce solo.',
  },
  'crossover-gigabit': {
    title: 'Crossover gigabit (full crossover, 4 pares)',
    usable: true,
    explanation:
      'Además de 1-2 con 3-6, cruza 4-5 con 7-8 (pin 4 a 7, pin 5 a 8), porque 1000BASE-T usa los cuatro pares en ambos sentidos. Rara vez hace falta: auto-MDIX, obligatorio en 1000BASE-T, cruza solo cuando es necesario.',
  },
  rollover: {
    title: 'Rollover / console',
    usable: false,
    explanation:
      'El pin n llega al pin 9-n (1-8, 2-7, 3-6, 4-5…). Sirve para el puerto de consola de routers y switches, no para Ethernet: los pares quedan rotos para datos. Hoy muchos equipos usan USB o RJ45 con adaptador.',
  },
  open: {
    title: 'Open (circuito abierto)',
    usable: false,
    explanation:
      'Al menos un conductor no tiene continuidad de un extremo al otro: un hilo roto o un contacto mal asentado. Sin los pines 1, 2, 3 y 6 no hay enlace; si fallan solo 4-5 y/o 7-8, el enlace sube a 100 Mb/s pero no a gigabit.',
  },
  short: {
    title: 'Short (cortocircuito)',
    usable: false,
    explanation:
      'Dos o más conductores se tocan eléctricamente (hilos pinchados, cuchilla mal cortada, plug aplastado). El tester enciende varios LED remotos a la vez. El enlace no sube.',
  },
  'split-pair': {
    title: 'Split pair (par dividido)',
    usable: false,
    explanation:
      'Cada pin llega a su pin (la continuidad pasa), pero uno de los pares eléctricos 1-2, 3-6, 4-5 o 7-8 usa hilos de pares trenzados distintos. Se pierde el trenzado que cancela el crosstalk: el cable puede "enlazar" a 10/100 y falla o da errores a gigabit. Un tester básico NO lo detecta; un certifier sí (NEXT).',
  },
  'reversed-pair': {
    title: 'Reversed pair (par invertido)',
    usable: false,
    explanation:
      'Los dos hilos de un mismo par están intercambiados en un extremo (1 con 2, 3 con 6, 4 con 5 o 7 con 8). Se invierte la polaridad del par. Algunos PHY lo toleran, pero no es un cable correcto y el certifier lo marca en el wire map.',
  },
  'crossed-pair': {
    title: 'Crossed pair (pares cruzados)',
    usable: false,
    explanation:
      'Un par completo llega a la posición de otro par sin ser un crossover reconocido (por ejemplo 4-5 con 7-8 pero sin cruzar 1-2 con 3-6). El enlace no se establece o queda limitado.',
  },
  miswire: {
    title: 'Miswire (hilos cruzados entre pares)',
    usable: false,
    explanation:
      'Hilos individuales terminaron en posiciones de otro par (por ejemplo dos colores intercambiados). Rompe el trenzado de los pares y no equivale a ninguna conexión estándar.',
  },
  invalid: {
    title: 'Orden de conductores inválido',
    usable: false,
    explanation: 'Cada extremo debe tener exactamente los 8 conductores, sin repetir ninguno.',
  },
};

export interface WireMap {
  /** `to[i]` = far-end pins reached from near-end pin i+1 (empty = open, more than one = short). */
  to: number[][];
}

export interface CableAnalysis {
  valid: boolean;
  standardA: Standard | null;
  standardB: Standard | null;
  map: WireMap;
  kind: WireClass;
  info: ClassInfo;
  /** All faults found (the first one in `kind` order of severity is the primary class). */
  findings: Finding[];
  /** Expected Ethernet link speed in Mb/s: 0 no link, 100, 1000 (null = unpredictable). */
  speedMbps: number | null;
  speedNote: string;
}

const pinOf = (order: readonly ConductorId[], c: ConductorId) => order.indexOf(c) + 1;

/** Electrical wire map seen from end A to end B (assumes valid orders). */
export function computeWireMap(cable: CableSpec): WireMap {
  const { endA, endB } = cable;
  const dead = new Set<ConductorId>(cable.broken ?? []);
  for (const p of endA.notSeated ?? []) dead.add(endA.order[p - 1]);
  for (const p of endB.notSeated ?? []) dead.add(endB.order[p - 1]);
  // union of shorted groups
  const group = new Map<ConductorId, Set<ConductorId>>();
  for (const c of CONDUCTOR_IDS) group.set(c, new Set([c]));
  for (const [x, y] of cable.shorts ?? []) {
    const merged = new Set([...group.get(x)!, ...group.get(y)!]);
    for (const m of merged) group.set(m, merged);
  }
  const to = endA.order.map((c) => {
    if (dead.has(c)) return [];
    const pins = [...group.get(c)!].filter((m) => !dead.has(m)).map((m) => pinOf(endB.order, m));
    return pins.sort((a, b) => a - b);
  });
  return { to };
}

const IDENTITY = [1, 2, 3, 4, 5, 6, 7, 8];
const CROSS_FAST = [3, 6, 1, 4, 5, 2, 7, 8];
const CROSS_GIG = [3, 6, 1, 7, 8, 2, 4, 5];
const ROLLOVER = [8, 7, 6, 5, 4, 3, 2, 1];
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function pairIndexOf(pin: number): number {
  return PIN_PAIRS.findIndex(([a, b]) => a === pin || b === pin);
}

export function analyzeCable(cable: CableSpec): CableAnalysis {
  const a = cable.endA;
  const b = cable.endB;
  const findings: Finding[] = [];
  const emptyMap: WireMap = { to: IDENTITY.map(() => []) };
  if (!isValidOrder(a.order) || !isValidOrder(b.order)) {
    return {
      valid: false,
      standardA: null,
      standardB: null,
      map: emptyMap,
      kind: 'invalid',
      info: CLASS_INFO.invalid,
      findings: [
        {
          code: 'invalid-order',
          severity: 'error',
          message: CLASS_INFO.invalid.explanation,
          ids: [...(isValidOrder(a.order) ? [] : ['A']), ...(isValidOrder(b.order) ? [] : ['B'])],
        },
      ],
      speedMbps: 0,
      speedNote: 'Sin los 8 conductores no hay cable que evaluar.',
    };
  }
  const map = computeWireMap(cable);
  const standardA = detectStandard(a.order);
  const standardB = detectStandard(b.order);
  const openPins = map.to.flatMap((t, i) => (t.length === 0 ? [i + 1] : []));
  const shortPins = map.to.flatMap((t, i) => (t.length > 1 ? [i + 1] : []));

  let kind: WireClass = 'miswire';
  const perm = map.to.every((t) => t.length === 1) ? map.to.map((t) => t[0]) : null;
  const splitA = splitPins(a.order);
  const splitB = splitPins(b.order);

  if (openPins.length > 0) {
    kind = 'open';
    findings.push({
      code: 'open',
      severity: 'error',
      message: `Sin continuidad en los pines ${openPins.join(', ')} del extremo A.`,
      ids: openPins.map((p) => `A:${p}`),
    });
  }
  if (shortPins.length > 0) {
    kind = openPins.length > 0 ? 'open' : 'short';
    findings.push({
      code: 'short',
      severity: 'error',
      message: `Cortocircuito entre los pines ${shortPins.join(', ')}.`,
      ids: shortPins.map((p) => `A:${p}`),
    });
  }
  if (openPins.length === 0 && shortPins.length === 0 && perm) {
    if (same(perm, ROLLOVER)) kind = 'rollover';
    else if (same(perm, IDENTITY) || same(perm, CROSS_FAST) || same(perm, CROSS_GIG)) {
      if (splitA.length > 0 || splitB.length > 0) {
        kind = 'split-pair';
        const ids = [...new Set([...splitA.map((p) => `A:${p}`), ...splitB.map((p) => `B:${p}`)])];
        findings.push({
          code: 'split-pair',
          severity: 'error',
          message: 'La continuidad pasa, pero algún par eléctrico (1-2, 3-6, 4-5, 7-8) mezcla hilos de pares trenzados distintos.',
          ids,
        });
      } else if (same(perm, IDENTITY)) {
        kind = standardA === 'T568B' && standardB === 'T568B' ? 'straight-t568b' : standardA === 'T568A' && standardB === 'T568A' ? 'straight-t568a' : 'straight-custom';
        if (kind === 'straight-custom')
          findings.push({ code: 'nonstandard-order', severity: 'warning', message: 'Orden de colores distinto de T568A/T568B.', ids: ['A', 'B'] });
      } else kind = same(perm, CROSS_FAST) ? 'crossover-fast' : 'crossover-gigabit';
    } else {
      const swappedInside: number[] = [];
      let pairLevel = true;
      let pairIdentity = true;
      PIN_PAIRS.forEach(([p, q], i) => {
        const tp = perm[p - 1];
        const tq = perm[q - 1];
        const pi = pairIndexOf(tp);
        if (pi !== pairIndexOf(tq) || tp === tq) pairLevel = false;
        else {
          if (pi !== i) pairIdentity = false;
          else if (tp === q) swappedInside.push(p, q);
        }
      });
      if (pairLevel && pairIdentity && swappedInside.length > 0) {
        kind = 'reversed-pair';
        findings.push({
          code: 'reversed-pair',
          severity: 'error',
          message: `Par invertido en los pines ${swappedInside.join('-')}.`,
          ids: swappedInside.map((p) => `A:${p}`),
        });
      } else if (pairLevel) {
        kind = 'crossed-pair';
        const ids = perm.flatMap((t, i) => (t !== i + 1 ? [`A:${i + 1}`] : []));
        findings.push({ code: 'crossed-pair', severity: 'error', message: 'Un par completo llega a otra posición sin ser un crossover reconocido.', ids });
      } else {
        kind = 'miswire';
        const ids = perm.flatMap((t, i) => (t !== i + 1 ? [`A:${i + 1}`] : []));
        findings.push({ code: 'miswire', severity: 'error', message: `Hilos fuera de su par: los pines ${ids.map((i) => i.slice(2)).join(', ')} no llegan donde deben.`, ids });
      }
    }
  }

  if (kind === 'rollover')
    findings.push({ code: 'rollover', severity: 'info', message: 'Cable rollover: solo apto para consola, no para Ethernet.', ids: ['A', 'B'] });
  if (kind === 'crossover-fast' || kind === 'crossover-gigabit')
    findings.push({ code: 'crossover', severity: 'info', message: 'Cable crossover: cruza TX y RX; con auto-MDIX casi nunca es necesario.', ids: ['A', 'B'] });

  // crimp quality
  for (const [label, end] of [['A', a], ['B', b]] as const) {
    if (end.notSeated?.length)
      findings.push({
        code: 'not-seated',
        severity: 'error',
        message: `Conductor sin asentar del todo en el extremo ${label}: el contacto no muerde el cobre y el pin falla o es intermitente.`,
        ids: end.notSeated.map((p) => `${label}:${p}`),
      });
    if (end.jacketNotInRelief)
      findings.push({
        code: 'jacket-not-in-relief',
        severity: 'warning',
        message: `La chaqueta no entra bajo el strain relief del plug ${label}: pasa todas las pruebas, pero se soltará con tirones o movimiento.`,
        ids: [label],
      });
    if (end.excessUntwist)
      findings.push({
        code: 'excess-untwist',
        severity: 'warning',
        message: `Más de ~13 mm de par destrenzado en el plug ${label}: sube el crosstalk (NEXT) y la pérdida de retorno; con Cat 6 o superior importa aún más.`,
        ids: [label],
      });
  }
  if (cable.lengthM !== undefined && cable.lengthM > 100)
    findings.push({ code: 'too-long', severity: 'error', message: `Longitud ${cable.lengthM} m: supera los 100 m del canal.`, ids: ['A', 'B'] });

  // expected speed
  let speedMbps: number | null;
  let speedNote: string;
  switch (kind) {
    case 'straight-t568a':
    case 'straight-t568b':
    case 'straight-custom':
    case 'crossover-gigabit':
      speedMbps = 1000;
      speedNote = 'Enlace gigabit o superior si la categoría y la longitud lo permiten.';
      break;
    case 'crossover-fast':
      speedMbps = 100;
      speedNote = 'Solo 10/100: los pares 4-5 y 7-8 no se cruzan.';
      break;
    case 'open': {
      const abHalfOk = shortPins.length === 0 && [1, 2, 3, 6].every((p) => map.to[p - 1].length === 1) && [1, 2, 3, 6].every((p) => map.to[p - 1][0] === p);
      speedMbps = abHalfOk ? 100 : 0;
      speedNote = abHalfOk ? 'Faltan pares 4-5 y/o 7-8: el enlace sube a 100 Mb/s pero no a gigabit.' : 'Falta algún par 1-2 o 3-6: no hay enlace.';
      break;
    }
    case 'split-pair':
      speedMbps = 100;
      speedNote = 'Puede enlazar a 10/100 en tramos cortos, pero a gigabit hay errores o no negocia.';
      break;
    case 'reversed-pair':
    case 'crossed-pair':
    case 'miswire':
      speedMbps = kind === 'reversed-pair' ? null : 0;
      speedNote = kind === 'reversed-pair' ? 'Depende del PHY: algunos corrigen la polaridad. Aun así es un cable defectuoso.' : 'Sin enlace fiable.';
      break;
    default:
      speedMbps = 0;
      speedNote = 'Sin enlace Ethernet.';
  }

  return { valid: true, standardA, standardB, map, kind, info: CLASS_INFO[kind], findings, speedMbps, speedNote };
}

// ---------------------------------------------------------------- Tester

export interface TesterStep {
  /** Pin driven on the main unit (1..8). */
  step: number;
  main: number[];
  /** LEDs lit on the remote unit during this step. */
  remote: number[];
  note: string;
}

export interface TesterRun {
  steps: TesterStep[];
  /** What a basic tester concludes from the LEDs alone. */
  verdict: 'straight-ok' | 'sequence-differs' | 'fault';
  summary: string;
  /** What this instrument cannot see. */
  limitations: string[];
}

export function runBasicTester(cable: CableSpec): TesterRun {
  const an = analyzeCable(cable);
  const steps: TesterStep[] = an.map.to.map((t, i) => {
    const step = i + 1;
    let note: string;
    if (t.length === 0) note = `Remoto sin LED: circuito abierto en el pin ${step}.`;
    else if (t.length > 1) note = `Se encienden varios LED remotos (${t.join(', ')}): cortocircuito.`;
    else if (t[0] === step) note = 'LED correcto.';
    else note = `Se enciende el LED ${t[0]} en lugar del ${step}: hilo en otra posición.`;
    return { step, main: [step], remote: t, note };
  });
  const allFine = steps.every((s) => s.remote.length === 1 && s.remote[0] === s.step);
  const fault = steps.some((s) => s.remote.length !== 1);
  const verdict = allFine ? 'straight-ok' : fault ? 'fault' : 'sequence-differs';
  const summary = allFine
    ? 'Los 8 LED remotos siguen el orden 1-2-3-4-5-6-7-8: continuidad correcta pin a pin.'
    : fault
      ? 'Faltan LED o se encienden varios: hay un open o un short.'
      : `Los LED remotos salen en orden ${steps.map((s) => s.remote[0]).join('-')}: los pines no llegan a su par; puede ser un crossover/rollover intencional o un error.`;
  return {
    steps,
    verdict,
    summary,
    limitations: [
      'Solo mide continuidad pin a pin: no detecta split pair.',
      'No mide longitud, crosstalk (NEXT), pérdida de retorno ni atenuación.',
      'No ve defectos mecánicos como una chaqueta fuera del strain relief ni un destrenzado excesivo.',
    ],
  };
}

// ---------------------------------------------------------------- Certifier

export type CertParamId = 'wiremap' | 'length' | 'insertion-loss' | 'next' | 'return-loss';

export interface CertParam {
  id: CertParamId;
  label: string;
  status: 'pass' | 'fail';
  detail: string;
}

export interface CertifierRun {
  pass: boolean;
  params: CertParam[];
  failing: CertParamId[];
  /** The mechanical issues no instrument measures. */
  notDetectable: string[];
}

export interface CertifierOptions {
  /** `channel` = 100 m limit, `permanent-link` = 90 m limit. */
  mode?: 'channel' | 'permanent-link';
  /** What the wire map must be. Default straight. */
  expected?: 'straight' | 'crossover' | 'any';
}

export function runCertifier(cable: CableSpec, opts: CertifierOptions = {}): CertifierRun {
  const mode = opts.mode ?? 'channel';
  const expected = opts.expected ?? 'straight';
  const an = analyzeCable(cable);
  const params: CertParam[] = [];
  const k = an.kind;
  const bad = ['open', 'short', 'reversed-pair', 'crossed-pair', 'miswire', 'split-pair', 'invalid'].includes(k);
  const wrongType =
    (expected === 'straight' && (k === 'crossover-fast' || k === 'crossover-gigabit' || k === 'rollover')) ||
    (expected === 'crossover' && (k.startsWith('straight') || k === 'rollover'));
  let wmDetail = 'Wire map correcto.';
  if (k === 'open') {
    const notSeat = [...(cable.endA.notSeated ?? []).map((p) => `A:${p}`), ...(cable.endB.notSeated ?? []).map((p) => `B:${p}`)];
    wmDetail = `Open en pines ${an.findings.find((f) => f.code === 'open')?.ids.map((i) => i.slice(2)).join(', ')}.`;
    if (cable.breakAtM !== undefined) wmDetail += ` TDR: corte a ${cable.breakAtM} m del extremo A.`;
    else if (notSeat.length) wmDetail += ` TDR: el open está a menos de 0,5 m de un extremo, en el plug (${notSeat.join(', ')}).`;
  } else if (bad) wmDetail = `${an.info.title}.`;
  else if (wrongType) wmDetail = `Wire map ${an.info.title}: no es el cableado straight esperado.`;
  params.push({ id: 'wiremap', label: 'Wire map', status: bad || wrongType ? 'fail' : 'pass', detail: wmDetail });

  const len = cable.lengthM;
  const limit = mode === 'channel' ? 100 : 90;
  if (len !== undefined) {
    params.push({
      id: 'length',
      label: 'Longitud',
      status: len > limit ? 'fail' : 'pass',
      detail: len > limit ? `${len} m supera el límite de ${limit} m (${mode}).` : `${len} m dentro del límite de ${limit} m.`,
    });
    params.push({
      id: 'insertion-loss',
      label: 'Insertion loss',
      status: len > limit ? 'fail' : 'pass',
      detail: len > limit ? 'La atenuación a la frecuencia máxima supera el límite de la categoría por exceso de longitud.' : 'Dentro del límite.',
    });
  }
  const untwist = !!(cable.endA.excessUntwist || cable.endB.excessUntwist);
  const nextFail = k === 'split-pair' || untwist;
  params.push({
    id: 'next',
    label: 'NEXT (near-end crosstalk)',
    status: nextFail ? 'fail' : 'pass',
    detail: k === 'split-pair' ? 'NEXT falla: el par dividido no se cancela por trenzado.' : untwist ? 'NEXT falla cerca del plug: demasiado par destrenzado.' : 'Dentro del límite.',
  });
  params.push({
    id: 'return-loss',
    label: 'Return loss',
    status: untwist ? 'fail' : 'pass',
    detail: untwist ? 'La discontinuidad de impedancia en el plug empeora la pérdida de retorno.' : 'Dentro del límite.',
  });

  const failing = params.filter((p) => p.status === 'fail').map((p) => p.id);
  const notDetectable: string[] = [];
  if (cable.endA.jacketNotInRelief || cable.endB.jacketNotInRelief) notDetectable.push('jacket-not-in-relief');
  return { pass: failing.length === 0, params, failing, notDetectable };
}

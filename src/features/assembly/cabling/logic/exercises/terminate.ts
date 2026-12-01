/** Terminate exercises: the learner orders the 8 conductors at both ends of a cable. */
import { buildResult, type ExerciseBase, type ValidationResult } from '../types';
import {
  CLASS_INFO, GIGABIT_CROSSOVER_END, T568A, T568B, analyzeCable, isValidOrder, makeCable,
  type ConductorId, type WireClass,
} from '../wiring';

export interface EndPrep {
  /** All conductors pushed fully to the end of the plug before crimping. */
  seated: boolean;
  /** Jacket enters the plug so the crimp's strain relief grips it. */
  jacketInRelief: boolean;
  /** Untwist limited to ~13 mm. */
  untwistOk: boolean;
}

export interface TerminateAnswer {
  endA: ConductorId[];
  endB: ConductorId[];
  prepA?: EndPrep;
  prepB?: EndPrep;
}

export interface TerminateExercise extends ExerciseBase {
  kind: 'terminate';
  target: WireClass;
  /** Typical wrong results and why. */
  commonMistakes: Array<{ code: string; text: string }>;
}

const MISTAKES_COMMON = [
  { code: 'wrong-class', text: 'El wire map resultante no es el pedido: revisa en qué pin queda cada color en cada extremo.' },
  { code: 'split-pair', text: 'Seguir el orden 1-2-3-4-5-6-7-8 por colores (azul, naranja, verde, marrón) separa los pares 3-6: parece funcionar, pero falla a gigabit por crosstalk.' },
];

export const TERMINATE_EXERCISES: TerminateExercise[] = [
  {
    id: 'terminate-straight-b', kind: 'terminate', target: 'straight-t568b', difficulty: 1,
    title: 'Patch cord straight T568B',
    brief: 'Arma un patch cord para conectar un PC a un switch. Usa T568B en los dos extremos.',
    hints: [
      'Un cable de PC a switch es straight-through: los dos extremos llevan el mismo orden.',
      'T568B de izquierda a derecha, con el clip hacia abajo: B/N, N, B/V, A, B/A, V, B/M, M.',
      'Los pines 3 y 6 llevan el par verde (B/V y V) separados por el par azul en 4-5: es normal, así van los pares.',
    ],
    explanation: 'Straight T568B: pin 1 B/N, 2 N, 3 B/V, 4 A, 5 B/A, 6 V, 7 B/M, 8 M en ambos extremos. El pin n llega al pin n. Los pares eléctricos 1-2, 3-6, 4-5 y 7-8 conservan sus hilos trenzados.',
    commonMistakes: [
      ...MISTAKES_COMMON,
      { code: 'mixed-standards', text: 'T568A en un extremo y T568B en el otro produce un crossover, no un patch cord straight.' },
      { code: 'wrong-standard', text: 'T568A en ambos extremos también funciona, pero esta instalación usa T568B: no mezcles estándares.' },
    ],
  },
  {
    id: 'terminate-straight-a', kind: 'terminate', target: 'straight-t568a', difficulty: 1,
    title: 'Patch cord straight T568A',
    brief: 'La instalación del cliente está cableada en T568A. Haz un patch cord straight a juego.',
    hints: [
      'T568A cambia de lugar los pares verde y naranja respecto a T568B.',
      'En T568A el pin 1 es B/V y el pin 2 es V; el naranja va en 3 y 6.',
      'Orden T568A: B/V, V, B/N, A, B/A, N, B/M, M en los dos extremos.',
    ],
    explanation: 'Straight T568A: pin 1 B/V, 2 V, 3 B/N, 4 A, 5 B/A, 6 N, 7 B/M, 8 M en ambos extremos. Es eléctricamente equivalente a B-B; lo único malo es mezclar A y B dentro del mismo cableado.',
    commonMistakes: [...MISTAKES_COMMON, { code: 'mixed-standards', text: 'A en un extremo y B en el otro es un crossover.' }, { code: 'wrong-standard', text: 'T568B en ambos extremos funciona, pero no coincide con el estándar de este cliente.' }],
  },
  {
    id: 'terminate-crossover-fast', kind: 'terminate', target: 'crossover-fast', difficulty: 2,
    title: 'Crossover 10/100',
    brief: 'Une dos switches antiguos sin auto-MDIX a 100 Mb/s con un cable crossover (half crossover).',
    hints: [
      'Un crossover cruza transmisión con recepción: pines 1-2 con 3-6.',
      'Se logra con T568A en un extremo y T568B en el otro.',
      'Los pares 4-5 y 7-8 quedan rectos: por eso solo sirve hasta 100 Mb/s.',
    ],
    explanation: 'T568A en un extremo y T568B en el otro cruza 1↔3 y 2↔6. Sirve para 10/100 entre equipos iguales sin auto-MDIX. Para gigabit hace falta el crossover completo de 4 pares; con auto-MDIX ya casi no se necesita ninguno.',
    commonMistakes: [
      { code: 'wrong-class', text: 'Si el wire map sale straight es que usaste el mismo estándar en ambos extremos.' },
      { code: 'split-pair', text: 'Revisa que cada par siga junto en pines 1-2, 3-6, 4-5 y 7-8.' },
    ],
  },
  {
    id: 'terminate-crossover-gigabit', kind: 'terminate', target: 'crossover-gigabit', difficulty: 3,
    title: 'Crossover gigabit (4 pares)',
    brief: 'Necesitas un crossover que soporte 1000BASE-T entre dos equipos sin auto-MDIX. Cruza los cuatro pares.',
    hints: [
      'Gigabit usa los cuatro pares en ambos sentidos, así que también hay que cruzar 4-5 con 7-8.',
      'Parte de T568A en un extremo y cambia además los pares azul y marrón de lugar en ese extremo.',
      'Extremo A: T568B. Extremo B: B/V, V, B/N, B/M, M, N, A, B/A.',
    ],
    explanation: 'Extremo A T568B y extremo B: B/V, V, B/N, B/M, M, N, A, B/A. Resultado: 1↔3, 2↔6, 4↔7, 5↔8. Cada par se mantiene intacto, solo cambia de posición.',
    commonMistakes: [
      { code: 'wrong-class', text: 'Si solo cruzaste 1-2 con 3-6 obtuviste un crossover 10/100: gigabit negociará a 100 o fallará.' },
      { code: 'split-pair', text: 'Al mover los pares azul y marrón, muévelos completos: cada par debe quedar en pines vecinos del esquema 4-5 y 7-8.' },
    ],
  },
  {
    id: 'terminate-rollover', kind: 'terminate', target: 'rollover', difficulty: 2,
    title: 'Cable rollover (consola)',
    brief: 'Arma un cable rollover para el puerto de consola de un router: un extremo es el espejo del otro.',
    hints: [
      'En un rollover el pin 1 llega al pin 8, el 2 al 7 y así sucesivamente.',
      'Un extremo con un orden cualquiera (por ejemplo T568B) y el otro con el orden inverso.',
      'Extremo B = el orden del extremo A leído al revés.',
    ],
    explanation: 'El extremo B es el extremo A invertido (pin n ↔ pin 9-n). No sirve para Ethernet: se usa solo con consola. Los pares no se respetan a propósito.',
    commonMistakes: [
      { code: 'wrong-class', text: 'Un crossover de red no es un rollover: solo cruza algunos pares, no invierte los 8 pines.' },
    ],
  },
];

const GOOD: EndPrep = { seated: true, jacketInRelief: true, untwistOk: true };

export function expectedOrders(target: WireClass): { a: readonly ConductorId[]; b: readonly ConductorId[] } {
  switch (target) {
    case 'straight-t568b': return { a: T568B, b: T568B };
    case 'straight-t568a': return { a: T568A, b: T568A };
    case 'crossover-fast': return { a: T568A, b: T568B };
    case 'crossover-gigabit': return { a: T568B, b: GIGABIT_CROSSOVER_END };
    default: return { a: T568B, b: [...T568B].reverse() };
  }
}

export function validateTerminate(ex: TerminateExercise, ans: TerminateAnswer): ValidationResult {
  const validOrders = isValidOrder(ans.endA) && isValidOrder(ans.endB);
  const prepA = ans.prepA ?? GOOD;
  const prepB = ans.prepB ?? GOOD;
  const cable = makeCable(ans.endA, ans.endB, {
    endA: { jacketNotInRelief: !prepA.jacketInRelief, excessUntwist: !prepA.untwistOk, notSeated: prepA.seated ? [] : [1] },
    endB: { jacketNotInRelief: !prepB.jacketInRelief, excessUntwist: !prepB.untwistOk, notSeated: prepB.seated ? [] : [1] },
  });
  const an = analyzeCable(cable);
  // Classification of the order only, ignoring crimp prep faults.
  const order = analyzeCable(makeCable(ans.endA, ans.endB));
  const classOk = validOrders && order.kind === ex.target;
  const mixed = validOrders && ex.target.startsWith('straight') && (order.kind === 'crossover-fast' || order.kind === 'crossover-gigabit');
  const wrongStd = validOrders && ex.target.startsWith('straight') && order.kind.startsWith('straight') && order.kind !== ex.target;
  const split = validOrders && order.kind === 'split-pair';
  const items = [
    { code: 'valid-orders', ok: validOrders, label: 'Cada extremo tiene los 8 conductores, sin repetir', detail: 'Cada color debe aparecer exactamente una vez en cada extremo.', ids: ['A', 'B'] },
    {
      code: 'wire-map', ok: classOk, label: `El wire map es ${CLASS_INFO[ex.target].title}`,
      detail: validOrders ? `Tu cable resulta: ${order.info.title}. ${order.info.explanation}` : undefined, ids: ['A', 'B'],
    },
    ...(mixed ? [{ code: 'mixed-standards', ok: false, label: 'Los dos extremos usan el mismo estándar', detail: ex.commonMistakes.find((m) => m.code === 'mixed-standards')?.text, ids: ['A', 'B'] }] : []),
    ...(wrongStd ? [{ code: 'wrong-standard', ok: false, label: 'Usa el estándar pedido', detail: ex.commonMistakes.find((m) => m.code === 'wrong-standard')?.text, ids: ['A', 'B'] }] : []),
    ...(split ? [{ code: 'split-pair', ok: false, label: 'Los pares 1-2, 3-6, 4-5 y 7-8 están formados por hilos trenzados entre sí', detail: MISTAKES_COMMON[1].text, ids: ['A', 'B'] }] : []),
    { code: 'seated', ok: prepA.seated && prepB.seated, label: 'Conductores asentados hasta el fondo del plug', detail: 'Un hilo corto no hace contacto: el pin falla o es intermitente.', ids: ['A', 'B'].filter((_, i) => !(i === 0 ? prepA : prepB).seated) },
    { code: 'strain-relief', ok: prepA.jacketInRelief && prepB.jacketInRelief, label: 'La chaqueta entra bajo el strain relief', detail: 'Si la chaqueta queda fuera, los hilos soportan los tirones y el cable falla con el tiempo.', ids: ['A', 'B'].filter((_, i) => !(i === 0 ? prepA : prepB).jacketInRelief) },
    { code: 'untwist', ok: prepA.untwistOk && prepB.untwistOk, label: 'Destrenzado máximo ~13 mm', detail: 'Más par destrenzado = más crosstalk (NEXT) y peor return loss.', ids: ['A', 'B'].filter((_, i) => !(i === 0 ? prepA : prepB).untwistOk) },
  ];
  void an;
  return buildResult(ex.id, items, ex.explanation);
}

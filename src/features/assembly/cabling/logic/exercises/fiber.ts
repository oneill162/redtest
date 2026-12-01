/** Fiber loss budget exercises: the learner computes total loss, margin and verdict. */
import { computeFiberBudget, type FiberBudgetInput, type FiberVerdict } from '../fiber';
import { buildResult, round2, type ExerciseBase, type ValidationResult } from '../types';

export interface FiberExercise extends ExerciseBase {
  kind: 'fiber';
  input: FiberBudgetInput;
}

export interface FiberAnswer {
  totalLossDb: number;
  marginDb: number;
  verdict: FiberVerdict;
}

const h = (a: string, b: string, c: string): [string, string, string] => [a, b, c];

export const FIBER_EXERCISES: FiberExercise[] = [
  {
    id: 'fiber-sx-om3', kind: 'fiber', difficulty: 1, title: '1000BASE-SX sobre OM3, 300 m',
    brief: 'Enlace de 300 m en OM3 a 850 nm con un patch panel en cada extremo (dos pares de conectores en el trayecto). Transceiver 1000BASE-SX, presupuesto 7,5 dB. Usa los valores máximos de la norma.',
    input: { fiber: 'om3', wavelengthNm: 850, lengthM: 300, connectorPairs: 2, allowance: 'standard', transceiver: '1000base-sx' },
    hints: h('Pérdida total = fibra + conectores + empalmes.', 'OM3 a 850 nm: 3,0 dB/km; cada par de conectores: 0,75 dB.', '0,3 km × 3,0 = 0,9 dB; 2 × 0,75 = 1,5 dB; total 2,4 dB; margen 7,5 − 2,4 = 5,1 dB.'),
    explanation: 'Fibra 0,9 dB + conectores 1,5 dB = 2,4 dB. Presupuesto 7,5 dB, margen 5,1 dB: pasa con holgura.',
  },
  {
    id: 'fiber-sr-om4-typical', kind: 'fiber', difficulty: 2, title: '10GBASE-SR sobre OM4, 300 m (estimación típica)',
    brief: 'Mismo enlace pero a 10 Gb/s con 10GBASE-SR (presupuesto 2,6 dB) sobre OM4. Usa pérdidas típicas (0,3 dB por par de conectores) y dos pares de conectores. Atención: con presupuestos tan pequeños el margen mínimo recomendado es 1 dB.',
    input: { fiber: 'om4', wavelengthNm: 850, lengthM: 300, connectorPairs: 2, allowance: 'typical', transceiver: '10gbase-sr' },
    hints: h('Con pérdidas típicas cada par de conectores es 0,3 dB.', 'Fibra: 0,3 km × 3,0 dB/km = 0,9 dB.', 'Total 0,9 + 0,6 = 1,5 dB; margen 2,6 − 1,5 = 1,1 dB.'),
    explanation: 'Fibra 0,9 + conectores 0,6 = 1,5 dB. Margen 1,1 dB: cumple el mínimo de 1 dB para presupuestos pequeños, pero no sobra nada; cada conector extra cuenta.',
  },
  {
    id: 'fiber-sr-four-connectors', kind: 'fiber', difficulty: 2, title: '10GBASE-SR con dos patch panels',
    brief: 'Enlace OM3 de 300 m a 10GBASE-SR (presupuesto 2,6 dB). Esta vez pasa por dos patch panels intermedios: 4 pares de conectores. Valores máximos de la norma.',
    input: { fiber: 'om3', wavelengthNm: 850, lengthM: 300, connectorPairs: 4, allowance: 'standard', transceiver: '10gbase-sr' },
    hints: h('Cada patch panel suma un par de conectores.', '4 × 0,75 = 3,0 dB solo en conectores.', 'Total 3,9 dB frente a 2,6 dB: falla. Quita conectores o usa single-mode.'),
    explanation: 'Fibra 0,9 + conectores 3,0 = 3,9 dB contra 2,6 dB de presupuesto: margen −1,3 dB, el enlace falla. En multimode de alta velocidad cada conector importa; la solución es reducir conectores o cambiar a LR sobre single-mode.',
  },
  {
    id: 'fiber-lr-os2-splices', kind: 'fiber', difficulty: 2, title: '10GBASE-LR a 10 km con empalmes',
    brief: 'Enlace OS2 de 10 km a 1310 nm, 10GBASE-LR (presupuesto 6,2 dB). Dos pares de conectores y 2 empalmes por fusión. Valores máximos de la norma.',
    input: { fiber: 'os2', wavelengthNm: 1310, lengthM: 10000, connectorPairs: 2, fusionSplices: 2, allowance: 'standard', transceiver: '10gbase-lr' },
    hints: h('OS2 a 1310 nm: 0,4 dB/km.', 'Fibra 4,0 dB; conectores 1,5 dB; empalmes 2 × 0,3 = 0,6 dB.', 'Total 6,1 dB: margen 0,1 dB, muy justo (se recomienda 3 dB).'),
    explanation: 'Fibra 4,0 + conectores 1,5 + empalmes 0,6 = 6,1 dB contra 6,2 dB: margen 0,1 dB. Técnicamente pasa, pero es marginal: sin 3 dB de margen una limpieza de conector o una reparación lo rompe. En la práctica los valores típicos suelen dar más holgura, pero se diseña con los máximos.',
  },
  {
    id: 'fiber-er-long', kind: 'fiber', difficulty: 3, title: '10GBASE-ER a 30 km',
    brief: 'Enlace OS2 de 30 km a 1550 nm con 10GBASE-ER (presupuesto 11,1 dB). 2 pares de conectores y 2 empalmes por fusión. Valores máximos de la norma.',
    input: { fiber: 'os2', wavelengthNm: 1550, lengthM: 30000, connectorPairs: 2, fusionSplices: 2, allowance: 'standard', transceiver: '10gbase-er' },
    hints: h('A 1550 nm OS2 también es 0,4 dB/km.', 'Fibra: 30 × 0,4 = 12 dB. Ya supera el presupuesto.', 'Total 14,1 dB contra 11,1 dB: falla; hace falta un transceiver de mayor alcance (ZR) o regeneración.'),
    explanation: 'Solo la fibra pierde 12 dB: 14,1 dB en total contra 11,1 dB. Falla por 3 dB. A 30 km con ER (40 km nominal) funcionaría con fibra mejor que la máxima de la norma, pero no se diseña así.',
  },
  {
    id: 'fiber-er-short', kind: 'fiber', difficulty: 3, title: '10GBASE-ER en un enlace corto',
    brief: 'Alguien instaló módulos 10GBASE-ER (presupuesto 11,1 dB; el receptor se satura si la pérdida es menor que 5 dB) en un enlace OS2 de 5 km a 1550 nm con 2 pares de conectores. Valores típicos (0,3 dB por par).',
    input: { fiber: 'os2', wavelengthNm: 1550, lengthM: 5000, connectorPairs: 2, allowance: 'typical', transceiver: '10gbase-er' },
    hints: h('Calcula la pérdida total primero.', 'Fibra 2,0 dB + conectores 0,6 dB = 2,6 dB.', 'Es menos de 5 dB: el receptor recibe demasiada luz y necesita un atenuador.'),
    explanation: 'Total 2,6 dB, por debajo de los 5 dB mínimos del ER: el receptor se satura (overload). Instala un atenuador óptico de ~3 dB o usa módulos LR, que son más baratos y adecuados para 5 km.',
  },
  {
    id: 'fiber-om1-reach', kind: 'fiber', difficulty: 3, title: '1000BASE-SX sobre OM1, 300 m',
    brief: 'Se reutiliza fibra OM1 (62,5 µm) de 300 m con 1000BASE-SX (presupuesto 7,5 dB). Un par de conectores en cada extremo (2 pares). Valores máximos de la norma. ¿Pasa?',
    input: { fiber: 'om1', wavelengthNm: 850, lengthM: 300, connectorPairs: 2, allowance: 'standard', transceiver: '1000base-sx' },
    hints: h('Primero la pérdida: OM1 a 850 nm es 3,5 dB/km.', 'Fibra 1,05 dB + conectores 1,5 dB = 2,55 dB; margen 4,95 dB.', 'Pero el alcance de 1000BASE-SX en OM1 es 275 m: no es un problema de pérdida sino de ancho de banda modal.'),
    explanation: 'La pérdida (2,55 dB) deja 4,95 dB de margen, pero 1000BASE-SX sobre OM1 está limitado a 275 m por dispersión modal. A 300 m el enlace es inválido aunque haya luz suficiente: el veredicto es fail.',
  },
];

export function validateFiber(ex: FiberExercise, ans: FiberAnswer): ValidationResult {
  const r = computeFiberBudget(ex.input);
  const tol = 0.05;
  const totalOk = Math.abs(ans.totalLossDb - r.totalLossDb) <= tol;
  const marginOk = r.marginDb !== null && Math.abs(ans.marginDb - r.marginDb) <= tol;
  const verdictOk = ans.verdict === r.verdict;
  const nearly = (x: number) => Math.abs(ans.totalLossDb - x) <= tol;
  const noConn = round2(r.fiberLossDb + r.spliceLossDb);
  const noSplice = round2(r.fiberLossDb + r.connectorLossDb);
  const noFiber = round2(r.connectorLossDb + r.spliceLossDb);
  let hint: string | undefined;
  if (!totalOk) {
    if (nearly(noConn)) hint = 'Olvidaste los conectores: cada par de conectores acoplados suma pérdida.';
    else if (nearly(noSplice) && r.spliceLossDb > 0) hint = 'Olvidaste los empalmes.';
    else if (nearly(noFiber)) hint = 'Olvidaste la atenuación de la fibra (dB/km × km).';
    else hint = `Revisa cada término: fibra ${r.fiberLossDb} dB, conectores ${r.connectorLossDb} dB, empalmes ${r.spliceLossDb} dB.`;
  }
  const reachFail = r.findings.some((f) => f.code === 'reach');
  const items = [
    { code: totalOk ? 'total-loss' : nearly(noConn) ? 'forgot-connectors' : nearly(noSplice) && r.spliceLossDb > 0 ? 'forgot-splices' : nearly(noFiber) ? 'forgot-fiber' : 'total-loss', ok: totalOk, label: 'Pérdida total (fibra + conectores + empalmes)', detail: hint, ids: ['fiber', 'connectors', 'splices'] },
    { code: 'margin', ok: marginOk, label: 'Margen = presupuesto del transceiver − pérdida total', detail: `Presupuesto ${r.powerBudgetDb} dB − ${r.totalLossDb} dB = ${r.marginDb} dB.`, ids: ['transceiver'] },
    { code: reachFail && !verdictOk ? 'ignored-reach' : 'verdict', ok: verdictOk, label: 'Veredicto del enlace', detail: reachFail ? 'Además del presupuesto de pérdida existe un límite de alcance por tipo de fibra: revisa la distancia máxima.' : `Margen recomendado ${r.marginTargetDb} dB.`, ids: ['transceiver'] },
  ];
  return buildResult(ex.id, items, ex.explanation);
}

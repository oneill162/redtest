/** PoE budget exercises: predict allocation and which ports get no power. */
import { computePoeBudget, type PoePortSpec, type PoeSwitchSpec } from '../poe';
import { poeClass } from '../reference';
import { buildResult, round2, type ExerciseBase, type ValidationResult } from '../types';

export interface PoeExercise extends ExerciseBase {
  kind: 'poe';
  switch: PoeSwitchSpec;
}

export interface PoeAnswer {
  allocatedW: number;
  deniedPortIds: string[];
}

const h = (a: string, b: string, c: string): [string, string, string] => [a, b, c];
const ports = (spec: Array<[string, number | null, ('critical' | 'high' | 'low')?]>): PoePortSpec[] =>
  spec.map(([id, pdClass, priority]) => ({ id, pdClass, ...(priority ? { priority } : {}) }));
const range = (prefix: string, from: number, to: number, cls: number | null): Array<[string, number | null]> =>
  Array.from({ length: to - from + 1 }, (_, i) => [`${prefix}${from + i}`, cls]);

export const POE_EXERCISES: PoeExercise[] = [
  {
    id: 'poe-phones-24', kind: 'poe', difficulty: 1, title: '24 teléfonos IP en un switch de 370 W',
    brief: 'Un switch de 24 puertos tiene un presupuesto PoE de 370 W y 24 teléfonos clase 3. ¿Cuánta potencia se reserva y qué puertos quedan sin energía?',
    switch: { totalBudgetW: 370, portMaxType: 2, ports: ports(range('P', 1, 24, 3)) },
    hints: h('El switch reserva por CLASE, no por consumo real.', 'Clase 3 = 15,4 W en el PSE.', '24 × 15,4 = 369,6 W ≤ 370 W: todos encienden.'),
    explanation: 'Cada clase 3 reserva 15,4 W (PSE), aunque el teléfono reciba 12,95 W y consuma menos. 24 × 15,4 = 369,6 W: cabe justo en 370 W y no se niega ningún puerto.',
  },
  {
    id: 'poe-mixed-240', kind: 'poe', difficulty: 2, title: 'Phones y sensores en 240 W',
    brief: 'Switch con 240 W: 12 teléfonos clase 3 (P1-P12), 8 sensores clase 2 (P13-P20) y 4 puertos vacíos. Misma prioridad; el switch atiende en orden de puerto. ¿Qué se reserva y qué se niega?',
    switch: { totalBudgetW: 240, portMaxType: 2, ports: ports([...range('P', 1, 12, 3), ...range('P', 13, 20, 2), ...range('P', 21, 24, null)]) },
    hints: h('Suma por clase: clase 3 = 15,4 W y clase 2 = 7 W.', '12 × 15,4 = 184,8 W y 8 × 7 = 56 W: 240,8 W.', 'Faltan 0,8 W: se niega el último puerto atendido (P20).'),
    explanation: 'La demanda es 184,8 + 56 = 240,8 W; el presupuesto es 240 W. Se reservan 233,8 W (hasta P19) y P20 queda sin energía porque no caben sus 7 W. El orden lo decide la prioridad y, si es igual, el número de puerto.',
  },
  {
    id: 'poe-priority-125', kind: 'poe', difficulty: 2, title: 'Prioridades con 125 W',
    brief: 'Switch de 8 puertos, 125 W, hasta Type 3. P1 y P2: teléfonos clase 3 (prioridad low). P3 y P4: AP clase 4 (high). P5: cámara PTZ clase 6 (critical). ¿Qué se reserva y qué queda sin energía?',
    switch: { totalBudgetW: 125, portMaxType: 3, ports: ports([['P1', 3, 'low'], ['P2', 3, 'low'], ['P3', 4, 'high'], ['P4', 4, 'high'], ['P5', 6, 'critical'], ['P6', null], ['P7', null], ['P8', null]]) },
    hints: h('Se atiende primero critical, luego high, luego low.', 'P5 (60 W) + P3 (30 W) + P4 (30 W) = 120 W.', 'Quedan 5 W: ningún teléfono (15,4 W) cabe.'),
    explanation: 'Orden: P5 (60 W), P3 (30 W), P4 (30 W) = 120 W. Quedan 5 W y los teléfonos P1 y P2 necesitan 15,4 W cada uno: se niegan. La prioridad protege lo crítico cuando el presupuesto se agota.',
  },
  {
    id: 'poe-port-limit', kind: 'poe', difficulty: 3, title: 'Un puerto que no da la potencia pedida',
    brief: 'Switch 802.3at (Type 2, máx. 30 W por puerto) con 200 W. P1, P2: clase 4; P3: cámara clase 5 (45 W); P4: clase 0; P5: clase 1; P6: clase 2; P7: clase 3; P8: vacío. ¿Qué se reserva y qué queda sin energía?',
    switch: { totalBudgetW: 200, portMaxType: 2, ports: ports([['P1', 4], ['P2', 4], ['P3', 5], ['P4', 0], ['P5', 1], ['P6', 2], ['P7', 3], ['P8', null]]) },
    hints: h('Revisa si cada puerto puede entregar la clase del equipo.', 'La clase 5 es 802.3bt (45 W): el puerto Type 2 no la entrega.', 'Suma el resto: 30 + 30 + 15,4 + 4 + 7 + 15,4 = 101,8 W. Atención: clase 0 reserva 15,4 W.'),
    explanation: 'P3 pide clase 5 (45 W, 802.3bt) y los puertos son 802.3at (30 W): se niega por tipo de puerto, no por presupuesto. El resto suma 101,8 W (la clase 0 reserva 15,4 W aunque el equipo consuma menos).',
  },
  {
    id: 'poe-bt-1000', kind: 'poe', difficulty: 3, title: 'Switch 802.3bt con 1000 W',
    brief: 'Switch bt (Type 3, hasta 60 W) con 1000 W. P1-P12: equipos clase 6 (60 W). P13-P24: AP clase 4 (30 W). Misma prioridad. ¿Qué se reserva y qué puertos quedan sin energía?',
    switch: { totalBudgetW: 1000, portMaxType: 3, ports: ports([...range('P', 1, 12, 6), ...range('P', 13, 24, 4)]) },
    hints: h('Primero los 12 puertos clase 6.', '12 × 60 = 720 W; quedan 280 W.', '280 / 30 = 9 AP (270 W): P22, P23 y P24 no caben.'),
    explanation: 'Los 12 clase 6 reservan 720 W; quedan 280 W: 9 AP × 30 W = 270 W. Se reservan 990 W en total y se niegan P22, P23 y P24. Dimensionar el presupuesto de PoE a la suma de CLASES evita sorpresas.',
  },
];

export function validatePoe(ex: PoeExercise, ans: PoeAnswer): ValidationResult {
  const r = computePoeBudget(ex.switch);
  const allocOk = Math.abs(ans.allocatedW - r.allocatedW) <= 0.05;
  const want = [...r.deniedPortIds].sort();
  const got = [...ans.deniedPortIds].sort();
  const deniedOk = want.length === got.length && want.every((p, i) => p === got[i]);
  const pdSum = round2(ex.switch.ports.reduce((s, p) => s + (p.pdClass === null ? 0 : poeClass(p.pdClass).pdW), 0));
  const usedPd = Math.abs(ans.allocatedW - pdSum) <= 0.05 && !allocOk;
  const items = [
    {
      code: allocOk ? 'allocated' : usedPd ? 'used-pd-power' : 'allocated',
      ok: allocOk, label: 'Potencia reservada del presupuesto (W)',
      detail: usedPd ? 'Usaste la potencia que recibe el equipo (PD). El presupuesto se reserva con la potencia de la clase en el PSE.' : `Se reservan ${r.allocatedW} W.`, ids: [] as string[],
    },
    { code: 'denied-ports', ok: deniedOk, label: 'Puertos sin energía', detail: `Quedan sin energía: ${r.deniedPortIds.length ? r.deniedPortIds.join(', ') : 'ninguno'}.`, ids: r.deniedPortIds },
  ];
  return buildResult(ex.id, items, ex.explanation);
}

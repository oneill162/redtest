/** Choose-the-medium exercises. The learner picks cable, connector, transceiver and jacket. */
import { evaluateChoice, type MediaChoice, type MediaScenario } from '../media';
import { buildResult, type ExerciseBase, type ValidationResult } from '../types';

export interface MediaExercise extends ExerciseBase {
  kind: 'media';
  scenario: MediaScenario;
  /** Reference solution (verified to evaluate as 'correct'). */
  solution: MediaChoice;
  /** Typical wrong choices with the reason they fail. */
  mistakes: Array<{ choice: MediaChoice; why: string }>;
}

const env = (o: Partial<MediaScenario['environment']> = {}): MediaScenario['environment'] => ({ emi: false, outdoor: false, betweenBuildings: false, plenum: false, ...o });
const c = (medium: MediaChoice['medium'], connector: MediaChoice['connector'], transceiver: string, jacket: MediaChoice['jacket'] = 'riser'): MediaChoice => ({ medium, connector, transceiver, jacket });
const h = (a: string, b: string, d: string): [string, string, string] => [a, b, d];

export const MEDIA_EXERCISES: MediaExercise[] = [
  {
    id: 'media-desk-1g', kind: 'media', difficulty: 1, title: 'Escritorio a 60 m',
    brief: 'Una oficina nueva necesita gigabit en un escritorio a 60 m del cuarto de telecom. Los equipos tienen puertos RJ45 gigabit. Presupuesto ajustado.',
    scenario: { distanceM: 60, requiredSpeed: '1G', environment: env(), ports: 'rj45-1g', budgetUnits: 120 },
    solution: c('cat6-utp', 'rj45', '1000base-t'),
    hints: h('Hay puertos RJ45 y la distancia cabe en 90 m.', 'No necesitas fibra ni un cable de categoría alta.', 'Cat 5e o Cat 6 U/UTP con 1000BASE-T bastan; Cat 6 deja margen para el futuro.'),
    explanation: 'Gigabit por cobre llega a 100 m en Cat 5e y superiores. Cat 6 U/UTP cuesta poco más que Cat 5e y deja margen; Cat 6A o fibra serían un gasto sin beneficio aquí.',
    mistakes: [
      { choice: c('om3', 'lc', '1000base-sx'), why: 'Los equipos tienen RJ45: no aceptan un transceiver de fibra y faltaría un convertidor.' },
      { choice: c('cat6a-sftp', 'rj45', '1000base-t'), why: 'Funciona, pero Cat 6A apantallado cuesta mucho más sin necesidad.' },
    ],
  },
  {
    id: 'media-long-1g', kind: 'media', difficulty: 2, title: 'Oficina a 120 m',
    brief: 'Una oficina queda a 120 m del cuarto de telecom por el recorrido real del conduit. Se necesita 1 Gb/s. El switch tiene puertos SFP.',
    scenario: { distanceM: 120, requiredSpeed: '1G', environment: env(), ports: 'sfp', budgetUnits: 500 },
    solution: c('om3', 'lc', '1000base-sx'),
    hints: h('Mide el recorrido real, no la línea recta.', 'El cobre llega a 100 m en el canal.', 'Fibra multimode con 1000BASE-SX o single-mode con LX.'),
    explanation: 'Más de 100 m excede el canal de cobre. Con 120 m, multimode OM3 y 1000BASE-SX (550 m) es lo más económico; single-mode con LX también sirve pero los módulos cuestan el doble.',
    mistakes: [
      { choice: c('cat6a-utp', 'rj45', '1000base-t'), why: 'El cobre no pasa de 100 m de canal; además el switch tiene puertos SFP.' },
      { choice: c('om1', 'lc', '1000base-sx'), why: 'OM1 es heredada y no se recomienda en una instalación nueva.' },
    ],
  },
  {
    id: 'media-ap-poe', kind: 'media', difficulty: 1, title: 'Access point con PoE',
    brief: 'Un access point está a 70 m y se alimenta por PoE desde el switch (puertos RJ45 gigabit). No hay requisitos especiales de entorno.',
    scenario: { distanceM: 70, requiredSpeed: '1G', environment: env(), ports: 'rj45-1g', budgetUnits: 150, poe: true },
    solution: c('cat6-utp', 'rj45', '1000base-t'),
    hints: h('¿Qué medio puede llevar energía?', 'PoE solo existe sobre par trenzado.', 'Cat 5e o Cat 6 con RJ45.'),
    explanation: 'PoE usa los pares de cobre; la fibra no lleva energía. Cat 6 U/UTP a 70 m con 1000BASE-T entrega datos y potencia.',
    mistakes: [{ choice: c('om3', 'lc', '1000base-sx'), why: 'La fibra no lleva PoE: el AP quedaría sin energía y el puerto es RJ45.' }],
  },
  {
    id: 'media-campus-300', kind: 'media', difficulty: 2, title: 'Enlace entre edificios, 300 m',
    brief: 'Dos edificios del mismo campus están a 300 m. Se necesita 1 Gb/s con puertos SFP. El cable va enterrado en ducto.',
    scenario: { distanceM: 300, requiredSpeed: '1G', environment: env({ betweenBuildings: true, outdoor: true }), ports: 'sfp', budgetUnits: 1200 },
    solution: c('os2', 'lc', '1000base-lx', 'outdoor'),
    hints: h('Entre edificios hay diferencias de tierra y rayos.', 'Usa fibra con chaqueta outdoor.', 'Compara el costo de OM3 con SX frente a OS2 con LX a esa distancia.'),
    explanation: 'Entre edificios se usa fibra (dieléctrica) con chaqueta outdoor. A 300 m el single-mode OS2 sale más barato por metro y el LX alcanza 10 km; multimode también funcionaría pero cuesta más.',
    mistakes: [
      { choice: c('cat6a-sftp', 'rj45', '1000base-t', 'outdoor'), why: 'Cobre entre edificios: diferencias de tierra y sobretensiones; además pasa de 100 m.' },
      { choice: c('os2', 'lc', '1000base-lx', 'riser'), why: 'Chaqueta riser a la intemperie: se degrada con UV y humedad.' },
    ],
  },
  {
    id: 'media-emi-shop', kind: 'media', difficulty: 2, title: 'Taller con motores y soldadura',
    brief: 'Una estación de trabajo en un taller industrial está a 40 m. Hay motores y soldadoras cerca. Puertos RJ45 gigabit, sin espacio para media converters.',
    scenario: { distanceM: 40, requiredSpeed: '1G', environment: env({ emi: true }), ports: 'rj45-1g', budgetUnits: 300 },
    solution: c('cat6a-sftp', 'rj45', '1000base-t'),
    hints: h('El ruido electromagnético afecta al cobre sin apantallar.', 'Los puertos son RJ45.', 'Cobre apantallado S/FTP, aterrizado en ambos extremos.'),
    explanation: 'Con puertos RJ45 la opción es cobre apantallado (S/FTP) y bien aterrizado. Con puertos SFP, la fibra sería ideal por ser inmune al ruido.',
    mistakes: [
      { choice: c('cat6-utp', 'rj45', '1000base-t'), why: 'U/UTP sin pantalla recoge interferencia de los motores.' },
      { choice: c('cat8-sftp', 'rj45', '1000base-t'), why: 'Cat 8 funciona, pero cuesta mucho más y no mejora un enlace gigabit.' },
    ],
  },
  {
    id: 'media-tor-dac', kind: 'media', difficulty: 1, title: 'Servidor a switch en el mismo rack',
    brief: 'Un servidor se conecta al switch top-of-rack a 2 m, a 10 Gb/s. Ambos tienen puertos SFP+.',
    scenario: { distanceM: 2, requiredSpeed: '10G', environment: env(), ports: 'sfp-plus', budgetUnits: 150 },
    solution: c('dac', 'integral', '10g-dac'),
    hints: h('La distancia es muy corta.', 'Hay una opción sin módulos separados.', 'Un DAC pasivo SFP+ es el más barato y de menor latencia.'),
    explanation: 'Para menos de ~5 m dentro del rack, el DAC pasivo no necesita transceivers ni fibra, consume casi nada y es el más económico.',
    mistakes: [{ choice: c('om4', 'lc', '10gbase-sr'), why: 'Funciona, pero pagas dos transceivers y fibra para 2 m.' }],
  },
  {
    id: 'media-row-aoc', kind: 'media', difficulty: 2, title: 'Entre filas de racks, 15 m',
    brief: 'Dos racks en filas distintas, a 15 m, a 10 Gb/s con SFP+. El cable va por una bandeja abierta, sin patch panel intermedio.',
    scenario: { distanceM: 15, requiredSpeed: '10G', environment: env(), ports: 'sfp-plus', budgetUnits: 250 },
    solution: c('aoc', 'integral', '10g-aoc'),
    hints: h('15 m es mucho para un DAC.', 'No hay patch panel ni conduit.', 'Un AOC une los dos racks sin separar módulos.'),
    explanation: 'Un DAC pasivo no llega (5 m). Un AOC cubre hasta ~100 m con módulos integrados y es más barato que fibra + dos transceivers cuando no hay cableado estructurado.',
    mistakes: [{ choice: c('dac', 'integral', '10g-dac'), why: 'El DAC pasivo llega a unos 5 m; aquí hay 15 m.' }],
  },
  {
    id: 'media-structured-sr', kind: 'media', difficulty: 2, title: 'Backbone estructurado, 40 m a 10G',
    brief: 'Un enlace de 40 m entre dos salas pasa por conduit y patch panels. Se necesita 10 Gb/s con puertos SFP+.',
    scenario: { distanceM: 40, requiredSpeed: '10G', environment: env(), ports: 'sfp-plus', budgetUnits: 400, structured: true },
    solution: c('om3', 'lc', '10gbase-sr'),
    hints: h('Hay conduit y patch panel: no puedes usar un cable pre-terminado.', 'A 40 m el multimode alcanza de sobra.', 'OM3 con 10GBASE-SR y conectores LC.'),
    explanation: 'En cableado estructurado se usa cable con conectores de campo. A 40 m, OM3 con SR (300 m) es suficiente y más barato que single-mode con LR.',
    mistakes: [
      { choice: c('aoc', 'integral', '10g-aoc'), why: 'Un AOC no pasa por patch panels ni se jala por conduit.' },
      { choice: c('os2', 'lc', '10gbase-lr'), why: 'Funciona, pero LR es mucho más caro y innecesario a 40 m.' },
    ],
  },
  {
    id: 'media-workstation-10g', kind: 'media', difficulty: 2, title: '10G a un puesto de edición, 70 m',
    brief: 'Una estación de edición de video necesita 10 Gb/s por RJ45 a 70 m del switch.',
    scenario: { distanceM: 70, requiredSpeed: '10G', environment: env(), ports: 'rj45-10g', budgetUnits: 400 },
    solution: c('cat6a-utp', 'rj45', '10gbase-t'),
    hints: h('¿Cuánto alcanza 10GBASE-T en cada categoría?', 'Cat 6 llega a 55 m.', 'Necesitas Cat 6A o superior.'),
    explanation: '10GBASE-T llega a 100 m en Cat 6A y solo hasta 55 m en Cat 6. A 70 m hace falta Cat 6A; U/UTP basta si no hay ruido.',
    mistakes: [{ choice: c('cat6-utp', 'rj45', '10gbase-t'), why: 'Cat 6 no garantiza 10G más allá de 55 m.' }, { choice: c('cat5e-utp', 'rj45', '10gbase-t'), why: 'Cat 5e no soporta 10GBASE-T.' }],
  },
  {
    id: 'media-plenum-ap', kind: 'media', difficulty: 2, title: 'AP en el cielo falso (plenum)',
    brief: 'Un access point con PoE a 80 m va por un cielo falso que mueve aire (plenum). Puertos RJ45 gigabit.',
    scenario: { distanceM: 80, requiredSpeed: '1G', environment: env({ plenum: true }), ports: 'rj45-1g', budgetUnits: 300, poe: true },
    solution: c('cat6-utp', 'rj45', '1000base-t', 'plenum'),
    hints: h('El plenum tiene regla de seguridad contra incendios.', 'Cambia la chaqueta, no el cable.', 'Chaqueta plenum (CMP).'),
    explanation: 'En espacios plenum el cable debe tener chaqueta plenum (baja propagación de llama y humo). Es un requisito de código, no una preferencia.',
    mistakes: [{ choice: c('cat6-utp', 'rj45', '1000base-t', 'riser'), why: 'Chaqueta riser en plenum: incumple la norma contra incendios.' }],
  },
  {
    id: 'media-camera-outdoor', kind: 'media', difficulty: 2, title: 'Cámara en poste exterior',
    brief: 'Una cámara IP con PoE, en un poste del mismo edificio, a 80 m. Puertos RJ45 gigabit.',
    scenario: { distanceM: 80, requiredSpeed: '1G', environment: env({ outdoor: true }), ports: 'rj45-1g', budgetUnits: 300, poe: true },
    solution: c('cat6-utp', 'rj45', '1000base-t', 'outdoor'),
    hints: h('Hay PoE: debe ser cobre.', 'Está a la intemperie pero en el mismo edificio.', 'Cat 5e/6 con chaqueta outdoor.'),
    explanation: 'PoE exige cobre, y a la intemperie la chaqueta debe ser outdoor (UV, humedad). Considera además un protector contra sobretensiones en el poste.',
    mistakes: [{ choice: c('cat6-utp', 'rj45', '1000base-t', 'riser'), why: 'Chaqueta riser a la intemperie se agrieta con el sol y la humedad.' }],
  },
  {
    id: 'media-campus-10g-800', kind: 'media', difficulty: 3, title: 'Backbone de 800 m a 10G',
    brief: 'Dos edificios a 800 m, 10 Gb/s, puertos SFP+, tendido enterrado.',
    scenario: { distanceM: 800, requiredSpeed: '10G', environment: env({ betweenBuildings: true, outdoor: true }), ports: 'sfp-plus', budgetUnits: 3000 },
    solution: c('os2', 'lc', '10gbase-lr', 'outdoor'),
    hints: h('¿Hasta dónde llega multimode a 10G?', 'OM4 con SR llega a 400 m.', 'Single-mode OS2 con 10GBASE-LR.'),
    explanation: 'A 800 m se supera cualquier multimode a 10G (OM4: 400 m). Single-mode OS2 con LR llega a 10 km y el cable outdoor es cuasi estándar entre edificios.',
    mistakes: [{ choice: c('om4', 'lc', '10gbase-sr', 'outdoor'), why: 'SR sobre OM4 llega a 400 m, no a 800 m.' }, { choice: c('os1', 'lc', '10gbase-lr', 'outdoor'), why: 'OS1 es de interior: no existe con chaqueta outdoor; usa OS2.' }],
  },
  {
    id: 'media-spine-40g', kind: 'media', difficulty: 3, title: 'Leaf-spine a 40G, 80 m',
    brief: 'Un enlace de 80 m entre switches leaf y spine a 40 Gb/s con puertos QSFP+. Pasa por patch panels.',
    scenario: { distanceM: 80, requiredSpeed: '40G', environment: env(), ports: 'qsfp-plus', budgetUnits: 1000, structured: true },
    solution: c('om3', 'mpo', '40gbase-sr4'),
    hints: h('40G SR4 usa varias fibras en paralelo.', 'Necesitas un conector multifibra.', 'MPO sobre OM3 u OM4 con 40GBASE-SR4 (OM3 llega a 100 m).'),
    explanation: '40GBASE-SR4 usa 8 fibras con un conector MPO-12 y llega a 100 m en OM3 y 150 m en OM4. LR4 serviría pero cuesta mucho más.',
    mistakes: [{ choice: c('om3', 'lc', '40gbase-sr4'), why: 'SR4 usa conector MPO, no LC.' }, { choice: c('os2', 'lc', '40gbase-lr4'), why: 'Excede el presupuesto: LR4 es mucho más caro.' }],
  },
  {
    id: 'media-spine-100g', kind: 'media', difficulty: 3, title: 'Enlace a 100G, 150 m',
    brief: 'Dos salas a 150 m deben unirse a 100 Gb/s con QSFP28 por cableado estructurado.',
    scenario: { distanceM: 150, requiredSpeed: '100G', environment: env(), ports: 'qsfp28', budgetUnits: 3000, structured: true },
    solution: c('os2', 'lc', '100gbase-lr4'),
    hints: h('¿Cuánto llega SR4 en OM4?', 'OM4 con 100G SR4: 100 m.', 'Pasa a single-mode con LR4.'),
    explanation: '100GBASE-SR4 llega a 100 m en OM4 (70 m en OM3): 150 m no cabe. Single-mode OS2 con 100GBASE-LR4 (10 km) es la opción.',
    mistakes: [{ choice: c('om4', 'mpo', '100gbase-sr4'), why: 'SR4 en OM4 llega a 100 m, no a 150.' }],
  },
];

export interface MediaAnswer { choice: MediaChoice }

export function validateMedia(ex: MediaExercise, ans: MediaAnswer): ValidationResult {
  const ev = evaluateChoice(ans.choice, ex.scenario);
  const errors = ev.findings.filter((f) => f.severity === 'error');
  const items = [
    ...errors.map((f) => ({ code: f.code, ok: false, label: f.message, detail: f.message, ids: f.ids })),
    { code: 'valid-combination', ok: errors.length === 0, label: 'La combinación cable + conector + transceiver funciona en este escenario', ids: [] as string[] },
    { code: 'cost-effective', ok: ev.verdict === 'correct', label: 'Es una opción razonable en costo', critical: false, detail: ev.findings.filter((f) => f.severity === 'warning').map((f) => f.message).join(' ') || undefined, ids: ['medium'] },
  ];
  const res = buildResult(ex.id, items, ex.explanation);
  if (errors.length > 0) res.score = Math.min(res.score, 40);
  return res;
}

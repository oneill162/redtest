/** Diagnose exercises: read tester/certifier output and name the fault. */
import { buildResult, type ExerciseBase, type ValidationResult } from '../types';
import { T568A, T568B, makeCable, type CableSpec, type ConductorId } from '../wiring';

export type DiagnosisId =
  | 'open' | 'short' | 'reversed-pair' | 'crossed-pair' | 'split-pair' | 'miswire'
  | 'not-seated' | 'excess-untwist' | 'too-long' | 'wrong-cable-type' | 'strain-relief' | 'two-pairs';

export interface Diagnosis {
  id: DiagnosisId;
  label: string;
  /** What the instruments show if this is the problem. */
  signature: string;
  cause: string;
  fix: string;
}

export const DIAGNOSES: Record<DiagnosisId, Diagnosis> = {
  open: { id: 'open', label: 'Hilo roto (open) dentro del cable', signature: 'Un LED remoto no enciende; el certifier ubica el corte a mitad del tramo.', cause: 'Tirón, aplastamiento o clavo: el conductor se rompió lejos de los conectores.', fix: 'Reemplaza o repara el tramo; no se arregla re-crimpando.' },
  short: { id: 'short', label: 'Cortocircuito (short) entre hilos', signature: 'Se encienden dos o más LED remotos a la vez.', cause: 'Hilos que se tocan sin aislamiento: cuchilla, plug aplastado o pinchazo.', fix: 'Corta y re-termina; si está a mitad del cable, reemplázalo.' },
  'reversed-pair': { id: 'reversed-pair', label: 'Par invertido (reversed pair)', signature: 'Los LED de dos pines vecinos del mismo par salen cambiados (por ejemplo 2-1 en lugar de 1-2).', cause: 'Los dos hilos del par se intercambiaron en un extremo.', fix: 'Re-termina el extremo con el orden correcto.' },
  'crossed-pair': { id: 'crossed-pair', label: 'Pares cruzados (crossed pair)', signature: 'Dos pares enteros salen cambiados de lugar en el remoto, por ejemplo 7-8 antes que 4-5.', cause: 'Un par completo se llevó a la posición de otro par.', fix: 'Re-termina un extremo con el orden estándar.' },
  'split-pair': { id: 'split-pair', label: 'Par dividido (split pair)', signature: 'El tester básico pasa 1-2-3-4-5-6-7-8, pero el certifier falla wire map y NEXT.', cause: 'Se cableó "en orden de colores" y los pines 3-6 o 4-5 quedaron con hilos de pares distintos.', fix: 'Re-termina con T568A o T568B respetando los pares.' },
  miswire: { id: 'miswire', label: 'Dos hilos intercambiados entre pares (miswire)', signature: 'Dos LED vecinos aparecen cambiados que no son un par (por ejemplo 2 y 3).', cause: 'Dos hilos de pares distintos se transpusieron en el extremo.', fix: 'Re-termina el extremo con el orden estándar.' },
  'not-seated': { id: 'not-seated', label: 'Conductor sin asentar en el plug (crimp defectuoso)', signature: 'Un LED remoto no enciende y el certifier ubica el open a menos de 0,5 m del plug.', cause: 'El hilo no llegó hasta el final o quedó corto: el contacto no lo muerde.', fix: 'Corta el plug y crimpa uno nuevo, empujando los hilos hasta el fondo.' },
  'excess-untwist': { id: 'excess-untwist', label: 'Demasiado par destrenzado en un plug', signature: 'Tester básico pasa; el certifier falla NEXT y return loss con el defecto cerca del plug.', cause: 'Se destrenzó más de ~13 mm para facilitar el armado.', fix: 'Re-termina destrenzando solo lo imprescindible.' },
  'too-long': { id: 'too-long', label: 'Canal demasiado largo', signature: 'Tester básico pasa; el certifier falla longitud e insertion loss.', cause: 'El canal supera los 100 m (90 m de permanent link + cords).', fix: 'Acorta el recorrido, mueve el patch panel o usa fibra/un switch intermedio.' },
  'wrong-cable-type': { id: 'wrong-cable-type', label: 'Cable crossover donde debía ir straight', signature: 'Los LED remotos salen 3-6-1-4-5-2-7-8: continuidad perfecta pero cruzada.', cause: 'Se usó un cable crossover (o con un extremo A y otro B) entre un equipo y un switch.', fix: 'Cambia por un straight-through o re-termina un extremo.' },
  'strain-relief': { id: 'strain-relief', label: 'Chaqueta fuera del strain relief del plug', signature: 'Todo pasa (tester y certifier) pero el enlace se corta al mover el cable.', cause: 'La chaqueta no entra bajo el strain relief: el esfuerzo lo toman los hilos.', fix: 'Re-crimpa con la chaqueta dentro del plug o cambia el plug.' },
  'two-pairs': { id: 'two-pairs', label: 'Solo dos pares conectados (falta 4-5 y 7-8)', signature: 'Faltan los LED 4, 5, 7 y 8; el enlace sube a 100 Mb/s pero no a 1 Gb/s.', cause: 'Se usó cable de 2 pares o se crimpó solo con 1-2 y 3-6.', fix: 'Reemplaza por cable de 4 pares y termina los 8 hilos.' },
};

export interface DiagnoseExercise extends ExerciseBase {
  kind: 'diagnose';
  /** Context given to the learner. The UI shows runBasicTester(cable) and runCertifier(cable). */
  cable: CableSpec;
  /** Instruments available. */
  instruments: Array<'tester' | 'certifier'>;
  options: DiagnosisId[];
  answer: DiagnosisId;
}


const mk = (d: Omit<DiagnoseExercise, 'kind'>): DiagnoseExercise => ({ kind: 'diagnose', ...d });
const hints = (a: string, b: string, c: string): [string, string, string] => [a, b, c];
const swap = (o: readonly ConductorId[], i: number, j: number): ConductorId[] => { const r = [...o]; [r[i], r[j]] = [r[j], r[i]]; return r; };

export const DIAGNOSE_EXERCISES: DiagnoseExercise[] = [
  mk({
    id: 'diag-open', title: 'El LED 8 no enciende', difficulty: 1, instruments: ['tester', 'certifier'],
    brief: 'Un cable de 60 m instalado en un conduit. El tester básico no enciende el LED 8 y el certifier lo marca como open.',
    cable: makeCable(T568B, T568B, { broken: ['br'], lengthM: 60, breakAtM: 38 }),
    options: ['open', 'short', 'not-seated', 'reversed-pair'], answer: 'open',
    hints: hints('Fíjate dónde ubica el certifier el corte.', 'Si el open está a 38 m, no está en el plug.', 'Un corte a mitad de tramo no se arregla re-crimpando: hay que reemplazar el cable.'),
    explanation: 'El certifier ubica el open a 38 m del extremo A, lejos de ambos plugs: el conductor marrón se rompió dentro del cable. Un crimp mal asentado aparecería a menos de 0,5 m de un plug.',
  }),
  mk({
    id: 'diag-short', title: 'Dos LED encendidos a la vez', difficulty: 1, instruments: ['tester'],
    brief: 'Al probar el paso 1 del tester básico se encienden los LED 1 y 2 del remoto.',
    cable: makeCable(T568B, T568B, { shorts: [['wo', 'o']], lengthM: 3 }),
    options: ['short', 'open', 'reversed-pair', 'split-pair'], answer: 'short',
    hints: hints('Cuenta cuántos LED remotos se encienden en el paso 1.', 'Dos LED a la vez significan que dos hilos se tocan.', 'Los pines 1 y 2 están en cortocircuito: re-termina el plug.'),
    explanation: 'Con la señal en el pin 1 se encienden remotos 1 y 2: los conductores B/N y N hacen contacto. Un open apagaría LED; un reversed pair los cambiaría de orden sin encender dos.',
  }),
  mk({
    id: 'diag-reversed', title: 'El remoto sale 2-1-3-4…', difficulty: 2, instruments: ['tester'],
    brief: 'Los LED remotos se encienden en el orden 2, 1, 3, 4, 5, 6, 7, 8.',
    cable: makeCable(T568B, swap(T568B, 0, 1), { lengthM: 2 }),
    options: ['reversed-pair', 'miswire', 'crossed-pair', 'short'], answer: 'reversed-pair',
    hints: hints('Mira qué pines salen intercambiados.', 'El 1 y el 2 son el mismo par: B/N y N.', 'Intercambiar los dos hilos de un mismo par es un par invertido.'),
    explanation: 'Los pines 1 y 2 forman un par (naranja). Intercambiados dentro del par = reversed pair. Si se hubieran intercambiado dos pines de pares distintos (2 y 3) sería un miswire.',
  }),
  mk({
    id: 'diag-crossed-pair', title: 'Los pares 4-5 y 7-8 cambiaron de lugar', difficulty: 3, instruments: ['tester'],
    brief: 'Remoto: 1-2-3-7-8-6-4-5.',
    cable: makeCable(T568B, [T568B[0], T568B[1], T568B[2], T568B[6], T568B[7], T568B[5], T568B[3], T568B[4]], { lengthM: 5 }),
    options: ['crossed-pair', 'reversed-pair', 'miswire', 'wrong-cable-type'], answer: 'crossed-pair',
    hints: hints('Observa qué grupos de pines se mueven.', 'Los pines 4-5 llegan a 7-8 y viceversa, completos.', 'Un par entero en otra posición, sin cruzar 1-2 con 3-6, no es un crossover reconocido.'),
    explanation: 'Los pares 4-5 y 7-8 se intercambian enteros mientras 1-2 y 3-6 quedan rectos. No es un crossover de red (que cruzaría también 1-2 con 3-6) ni un par invertido: es un crossed pair.',
  }),
  mk({
    id: 'diag-split', title: 'Pasa el tester pero el enlace va lento', difficulty: 3, instruments: ['tester', 'certifier'],
    brief: 'Un cable de 30 m "en orden de colores" pasa el tester básico (1-2-3-4-5-6-7-8), pero el enlace gigabit tiene errores y negocia a 100 Mb/s.',
    cable: makeCable(['wo', 'o', 'wg', 'g', 'wbl', 'bl', 'wbr', 'br'], ['wo', 'o', 'wg', 'g', 'wbl', 'bl', 'wbr', 'br'], { lengthM: 30 }),
    options: ['split-pair', 'excess-untwist', 'two-pairs', 'strain-relief'], answer: 'split-pair',
    hints: hints('El tester básico solo mide continuidad. ¿Qué mediría un certifier?', 'Compara qué hilos quedan en los pines 3 y 6.', 'En 3-6 hay B/V y A: pares trenzados distintos. Es un split pair.'),
    explanation: 'Con colores en orden 1-8, los pines 3-6 llevan B/V y A (de pares distintos) y 4-5 llevan V y B/A. Hay continuidad, pero se rompe el trenzado de los pares eléctricos: el certifier falla wire map y NEXT. El tester básico no lo puede ver.',
  }),
  mk({
    id: 'diag-miswire', title: 'Solo los LED 2 y 3 salen cambiados', difficulty: 2, instruments: ['tester'],
    brief: 'Remoto: 1-3-2-4-5-6-7-8.',
    cable: makeCable(T568B, swap(T568B, 1, 2), { lengthM: 10 }),
    options: ['miswire', 'reversed-pair', 'crossed-pair', 'wrong-cable-type'], answer: 'miswire',
    hints: hints('¿Los pines 2 y 3 pertenecen al mismo par?', 'El par naranja es 1-2 y el verde 3-6.', 'Dos hilos de pares distintos intercambiados = miswire.'),
    explanation: 'Los pines 2 (naranja) y 3 (blanco/verde) son de pares distintos: se transpusieron dos hilos individuales. No es reversed pair (que sería dentro de un mismo par) ni crossed pair (que mueve pares completos).',
  }),
  mk({
    id: 'diag-not-seated', title: 'LED 6 apagado, y el open está pegado al plug', difficulty: 2, instruments: ['tester', 'certifier'],
    brief: 'Cable de 15 m recién crimpado. Falta el LED 6 y el certifier ubica el open a 0,3 m del extremo remoto.',
    cable: makeCable(T568B, T568B, { endB: { notSeated: [6] }, lengthM: 15 }),
    options: ['not-seated', 'open', 'short', 'excess-untwist'], answer: 'not-seated',
    hints: hints('Compara con el caso del hilo roto: ¿dónde está el open?', 'Pegado al plug significa que el defecto es del crimp.', 'El conductor verde no llegó al contacto: re-crimpa el plug.'),
    explanation: 'Un open a 0,3 m del plug es un conductor que no quedó asentado en el contacto. A diferencia de un hilo roto a mitad del tramo, se arregla cortando y crimpando un plug nuevo.',
  }),
  mk({
    id: 'diag-untwist', title: 'Todo pasa, pero el NEXT falla cerca del plug', difficulty: 3, instruments: ['tester', 'certifier'],
    brief: 'Permanent link de 45 m. El tester básico pasa; el certifier da FAIL en NEXT y return loss con el defecto cerca del extremo B.',
    cable: makeCable(T568B, T568B, { endB: { excessUntwist: true }, lengthM: 45 }),
    options: ['excess-untwist', 'split-pair', 'too-long', 'strain-relief'], answer: 'excess-untwist',
    hints: hints('El wire map está bien: no es un problema de continuidad.', 'NEXT cerca del plug apunta a la terminación.', 'Se destrenzó demasiado el par al armar el jack: queda crosstalk y desadaptación de impedancia.'),
    explanation: 'Wire map y longitud están bien, pero NEXT y return loss fallan cerca del plug B: se destrenzó más de ~13 mm. Un split pair también falla NEXT, pero además fallaría el wire map del certifier.',
  }),
  mk({
    id: 'diag-length', title: 'Pasa el tester, falla el certifier', difficulty: 2, instruments: ['tester', 'certifier'],
    brief: 'Cable de 112 m desde el patch panel hasta una oficina lejana. Tester básico: todo bien.',
    cable: makeCable(T568B, T568B, { lengthM: 112 }),
    options: ['too-long', 'split-pair', 'two-pairs', 'excess-untwist'], answer: 'too-long',
    hints: hints('Mira qué parámetros del certifier fallan.', 'Longitud e insertion loss, no wire map.', 'El canal máximo es 100 m (90 m de permanent link + 10 m de cords).'),
    explanation: 'Wire map, NEXT y return loss pasan; fallan longitud e insertion loss. 112 m supera el canal de 100 m. Solución: acortar la ruta, mover el panel o usar fibra.',
  }),
  mk({
    id: 'diag-wrong-type', title: 'Continuidad perfecta, pero sin enlace', difficulty: 2, instruments: ['tester'],
    brief: 'Un cable conecta un PC con un switch con auto-MDIX apagado. El remoto enciende 3-6-1-4-5-2-7-8.',
    cable: makeCable(T568B, T568A, { lengthM: 2 }),
    options: ['wrong-cable-type', 'miswire', 'crossed-pair', 'reversed-pair'], answer: 'wrong-cable-type',
    hints: hints('El orden 3-6-1-4-5-2-7-8 no es un error aleatorio.', 'Es el patrón de un crossover 10/100.', 'Un PC a un switch necesita straight-through; este cable es crossover.'),
    explanation: 'La secuencia 3-6-1-4-5-2-7-8 es un crossover (T568A en un extremo y T568B en el otro). Está bien hecho, pero es el cable equivocado para PC-switch. Con auto-MDIX el enlace habría subido igual.',
  }),
  mk({
    id: 'diag-two-pairs', title: 'Enlaza, pero solo a 100 Mb/s', difficulty: 2, instruments: ['tester'],
    brief: 'El enlace sube a 100 Mb/s pero nunca a 1 Gb/s. El tester muestra los LED 1, 2, 3 y 6 correctos y 4, 5, 7, 8 apagados.',
    cable: makeCable(T568B, T568B, { broken: ['bl', 'wbl', 'wbr', 'br'], lengthM: 20 }),
    options: ['two-pairs', 'short', 'split-pair', 'reversed-pair'], answer: 'two-pairs',
    hints: hints('¿Qué pines siguen funcionando?', '1-2 y 3-6 bastan para 10/100; gigabit usa los 4 pares.', 'Faltan los pares azul y marrón: cable de dos pares o crimp parcial.'),
    explanation: 'Los pares 1-2 y 3-6 dan 10/100 Mb/s. Gigabit usa los cuatro pares a la vez, así que sin 4-5 y 7-8 se queda en 100 Mb/s. Es típico de cables de teléfono o crimps incompletos.',
  }),
  mk({
    id: 'diag-strain-relief', title: 'Se corta cuando muevo el cable', difficulty: 2, instruments: ['tester', 'certifier'],
    brief: 'El enlace se cae intermitentemente al mover el patch cord, pero tester y certifier lo dan por bueno.',
    cable: makeCable(T568B, T568B, { endA: { jacketNotInRelief: true }, lengthM: 2 }),
    options: ['strain-relief', 'excess-untwist', 'open', 'short'], answer: 'strain-relief',
    hints: hints('Los instrumentos dicen que todo está bien.', 'Mira físicamente cómo entra la chaqueta al plug.', 'La chaqueta debe quedar bajo el strain relief del plug.'),
    explanation: 'Si la chaqueta no entra bajo el strain relief, los hilos soportan los tirones y se aflojan: pasa las pruebas eléctricas pero es un defecto latente. Ningún tester lo mide: se detecta mirando el plug.',
  }),
];

export interface DiagnoseAnswer { diagnosis: DiagnosisId }

export function optionExplanation(ex: DiagnoseExercise, id: DiagnosisId): string {
  const d = DIAGNOSES[id];
  if (id === ex.answer) return `Correcto: ${d.label}. ${ex.explanation} Arreglo: ${d.fix}`;
  return `No es "${d.label}": si lo fuera verías ${d.signature.charAt(0).toLowerCase()}${d.signature.slice(1)}`;
}

export function validateDiagnose(ex: DiagnoseExercise, ans: DiagnoseAnswer): ValidationResult {
  const ok = ans.diagnosis === ex.answer;
  return buildResult(
    ex.id,
    [{ code: ok ? 'diagnosis' : `wrong-${ans.diagnosis}`, ok, label: `El diagnóstico es: ${DIAGNOSES[ex.answer].label}`, detail: optionExplanation(ex, ans.diagnosis), ids: [] }],
    ex.explanation,
  );
}

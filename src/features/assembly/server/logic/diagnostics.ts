import { analyze } from './analysis';
import { play } from './actions';
import { assemble } from './blueprint';
import type { Blueprint } from './blueprint';
import { cloneBuild } from './build';
import { simulatePost, symptomsOf } from './post';
import type { Symptoms } from './post';
import { injectDriveFailure } from './raid';
import { REFERENCE_BLUEPRINTS } from './procedures';
import { hasFinding, validateBuild } from './validate';
import type { Action, BuildState, FindingCode, PlatformId, SlotId } from './types';

/**
 * Hardware diagnostics: pre-built machines with one or two real-world faults. The learner sees the user report and
 * the symptoms (`diagnosticSymptoms`, derived from the same simulation as POST), investigates, and fixes the machine
 * with ordinary actions. `isResolved` is a predicate on the build, so any valid fix works, not just the reference one.
 */

export interface Diagnostic {
  id: string;
  title: string;
  difficulty: 1 | 2 | 3 | 4;
  platformId: PlatformId;
  /** What the user says, in their words. */
  report: string;
  /** Skills practised (for the debrief). */
  skills: string[];
  /** Three increasingly explicit hints. */
  hints: [string, string, string];
  /** Debrief shown after solving: what was wrong and why it produced those symptoms. */
  explanation: string;
  /** Finding codes that identify the faults (the UI must not show them before the learner solves it). */
  faultCodes: FindingCode[];
  create: () => BuildState;
  isResolved: (build: BuildState) => boolean;
  /** One valid sequence of actions that resolves the machine, applied to `create()`. */
  solution: () => Action[];
}

const okOutcome = (b: BuildState): boolean => ['booted-clean', 'booted-warnings'].includes(simulatePost(b).outcome);
const free = (b: BuildState, ...codes: FindingCode[]): boolean => {
  const f = validateBuild(b);
  return codes.every((c) => !hasFinding(f, c));
};

/** Shut down, unplug and open: the safe start of any internal work. */
const shutdown = (psus: SlotId[]): Action[] => [
  { type: 'press-power' },
  ...psus.map((slot): Action => ({ type: 'disconnect-power', slot })),
  { type: 'set-esd-strap', on: true },
  { type: 'open-cover' },
];
const startUp = (psus: SlotId[]): Action[] => [{ type: 'close-cover' }, ...psus.map((slot): Action => ({ type: 'connect-power', slot })), { type: 'press-power' }];

/** Machine after a maintenance visit: strap off, cover closed, running. */
function afterVisit(build: BuildState, psus: SlotId[], inside: Action[]): BuildState {
  return play(build, [...shutdown(psus), ...inside, ...startUp(psus), { type: 'set-esd-strap', on: false }]);
}

function unseat(build: BuildState, slot: SlotId): BuildState {
  const next = cloneBuild(build);
  const item = next.slots[slot];
  if (item) item.seated = false;
  return next;
}

function damaged(build: BuildState, slot: SlotId, cause: 'esd' | 'wear'): BuildState {
  const next = injectDriveFailure(build, slot, cause);
  return next;
}

const running = (bp: Blueprint): BuildState => play(assemble(bp), [{ type: 'set-esd-strap', on: false }]);

const TOWER = REFERENCE_BLUEPRINTS['tower-entry'];
const U1 = REFERENCE_BLUEPRINTS['rack-1u'];

function towerPsu(): SlotId[] {
  return ['psu:1'];
}

export const DIAGNOSTICS: readonly Diagnostic[] = [
  {
    id: 'sin-energia', title: 'No enciende tras el mantenimiento', difficulty: 1, platformId: 'tower-entry',
    report: 'El servidor no enciende tras el mantenimiento. Lo limpiaron ayer, lo movieron un poco y hoy no da señales de vida: ni luces ni ventiladores.',
    skills: ['Descartar lo simple primero', 'Cadena de energía: cable → PSU → placa'],
    hints: ['Antes de abrir nada: ¿llega energía al servidor? Mira los LEDs y el estado de la fuente.', 'Una PSU instalada y sana sin entrada AC se ve igual que un servidor muerto.', 'Falta conectar el cable de poder a la PSU.'],
    explanation: 'El cable de poder quedó desconectado durante la limpieza. Sin AC no hay ni standby power: ni BMC, ni LEDs. Se descarta siempre primero lo más barato: cable, regleta, breaker.',
    faultCodes: ['POWER_CORD_DISCONNECTED'],
    create: () => play(assemble(TOWER), [{ type: 'press-power' }, { type: 'disconnect-power', slot: 'psu:1' }]),
    isResolved: (b) => okOutcome(b) && b.workplace.powerOn,
    solution: () => [{ type: 'connect-power', slot: 'psu:1' }, { type: 'press-power' }],
  },
  {
    id: 'dimm-suelto', title: 'Pitidos y pantalla negra tras agregar memoria', difficulty: 1, platformId: 'tower-entry',
    report: 'Al agregar un módulo de memoria el servidor enciende, hace pitidos y no muestra imagen en el monitor.',
    skills: ['Interpretar beep codes', 'Reasentar componentes', 'Procedimiento seguro de apagado'],
    hints: ['Los pitidos de un tower indican la etapa del POST que falló. Tradúcelos.', 'El patrón apunta a la memoria: no hay ningún DIMM utilizable.', 'Apaga, desconecta, abre y reasienta el DIMM A1 hasta que haga clic.'],
    explanation: 'El DIMM no estaba completamente insertado: sin contacto en todos los pines el controlador de memoria no lo detecta, y sin memoria el POST no avanza (no hay video). Reasentarlo con los clips trabados lo resuelve.',
    faultCodes: ['PART_UNSEATED', 'MEM_NONE'],
    create: () => {
      const bp: Blueprint = { ...TOWER, dimms: [{ part: 'dimm-ddr4-udimm-ecc-16', cpu: 1, count: 1 }] };
      return unseat(running(bp), 'dimm:A1');
    },
    isResolved: (b) => okOutcome(b) && free(b, 'PART_UNSEATED', 'MEM_NONE'),
    solution: () => [...shutdown(towerPsu()), { type: 'reseat', slot: 'dimm:A1' }, ...startUp(towerPsu())],
  },
  {
    id: 'sas-en-sata', title: 'El disco nuevo no aparece', difficulty: 2, platformId: 'tower-entry',
    report: 'Instalamos un disco de 8 TB para guardar más archivos y el sistema no lo ve, aunque gira y está caliente.',
    skills: ['Interfaces SAS vs SATA', 'Compatibilidad de controller'],
    hints: ['Revisa el inventario de drives que detecta el POST contra los que están instalados.', 'Mira la interfaz del disco nuevo y la del controller al que está conectado.', 'El disco es SAS y el puerto de la placa es SATA. Cambia el disco por uno SATA (o añade un HBA/RAID con SAS).'],
    explanation: 'Un puerto SATA no inicializa un drive SAS (lo contrario sí funciona). El disco recibe energía y gira, pero nunca negocia un enlace de datos. Para SAS se necesita un controller SAS (HBA/RAID) o comprar el drive SATA.',
    faultCodes: ['DRIVE_SAS_ON_SATA'],
    create: () => afterVisit(running(TOWER), towerPsu(), [{ type: 'install', slot: 'bay:2', part: 'hdd-lff-sas-8tb' }]),
    isResolved: (b) => okOutcome(b) && free(b, 'DRIVE_SAS_ON_SATA') && analyze(b).drives.length >= 2 && analyze(b).drives.every((d) => d.detected),
    solution: () => [...shutdown(towerPsu()), { type: 'remove', slot: 'bay:2' }, { type: 'install', slot: 'bay:2', part: 'hdd-lff-sata-8tb' }, ...startUp(towerPsu())],
  },
  {
    id: 'esd-dimm-danado', title: 'Reporta 16 GB aunque tiene 32 GB instalados', difficulty: 3, platformId: 'tower-entry',
    report: 'Instalamos 2 módulos de 16 GB pero el sistema solo reporta 16 GB. Los armó un practicante la semana pasada, sin mucho cuidado.',
    skills: ['Comparar instalado vs detectado', 'Daño latente por ESD', 'Reemplazo seguro de componentes'],
    hints: ['Compara la memoria instalada con la que firmó el POST. ¿Qué módulo falta?', 'Un módulo que no se detecta aunque esté bien asentado suele estar dañado.', 'Reemplaza el DIMM A2 por uno nuevo, esta vez con pulsera y sin energía.'],
    explanation: 'Tocar un módulo sin pulsera antiestática puede dañarlo con una descarga que ni se siente. El módulo sigue "funcionando" a veces, pero queda muerto o intermitente. Reasentarlo no sirve: hay que reemplazarlo.',
    faultCodes: ['PART_DAMAGED'],
    create: () => damaged(running(TOWER), 'dimm:A2', 'esd'),
    isResolved: (b) => okOutcome(b) && free(b, 'PART_DAMAGED') && analyze(b).memory.usableGb >= 32,
    solution: () => [...shutdown(towerPsu()), { type: 'remove', slot: 'dimm:A2' }, { type: 'install', slot: 'dimm:A2', part: 'dimm-ddr4-udimm-ecc-16' }, ...startUp(towerPsu())],
  },
  {
    id: 'fuente-redundante', title: 'Alarma ámbar y el servidor sigue funcionando', difficulty: 2, platformId: 'rack-1u',
    report: 'El LED frontal está parpadeando en ámbar desde la madrugada. El servidor funciona normal, pero el monitoreo avisa de un problema de energía.',
    skills: ['Leer LEDs del frente y de la PSU', 'Redundancia N+1', 'Hot-swap de PSU'],
    hints: ['Revisa los LEDs de cada fuente en la parte trasera y el log del BMC.', 'Una de las dos PSUs reporta falla: el servidor se alimenta de la otra y perdió la redundancia.', 'Las PSUs son hot-plug: reemplaza la dañada sin apagar y conecta su cable.'],
    explanation: 'Con dos PSUs redundantes el servidor sobrevive a la falla de una; la alarma ámbar avisa que quedó vulnerable. Como son hot-plug se cambia sin apagar, y después se verifica que ambas estén activas.',
    faultCodes: ['PART_DAMAGED', 'PSU_NO_REDUNDANCY'],
    create: () => damaged(running(U1), 'psu:2', 'wear'),
    isResolved: (b) => okOutcome(b) && analyze(b).psus.filter((p) => p.working).length >= 2 && free(b, 'PART_DAMAGED', 'PSU_NO_REDUNDANCY'),
    solution: () => [{ type: 'remove', slot: 'psu:2' }, { type: 'install', slot: 'psu:2', part: 'psu-hp-550-plat' }, { type: 'connect-power', slot: 'psu:2' }],
  },
  {
    id: 'udimm-en-rdimm', title: 'Sin video después de ampliar la memoria', difficulty: 2, platformId: 'rack-1u',
    report: 'Ampliamos la memoria de 64 a 192 GB comprando módulos más baratos. Ahora enciende, los ventiladores suben, pero no hay video ni acceso a consola.',
    skills: ['Tipos de DIMM (RDIMM vs UDIMM)', 'Leer el log del BMC sin video'],
    hints: ['Sin video, el BMC es tu consola. Lee su log de eventos.', 'El log habla de la inicialización de memoria. Compara los módulos nuevos con los viejos.', 'Los módulos nuevos son UDIMM y la placa solo soporta RDIMM. Reemplaza los 4 por RDIMM (A5–A8).'],
    explanation: 'Un UDIMM DDR5 encaja físicamente en el slot, pero esta plataforma solo entrena RDIMM (con registro). El controlador de memoria falla al inicializar y el POST se detiene antes de iniciar el video.',
    faultCodes: ['MEM_TYPE_UNSUPPORTED'],
    create: () =>
      afterVisit(running(U1), ['psu:1', 'psu:2'], ['A5', 'A6', 'A7', 'A8'].map((l): Action => ({ type: 'install', slot: `dimm:${l}`, part: 'dimm-ddr5-udimm-ecc-32' }))),
    isResolved: (b) => okOutcome(b) && free(b, 'MEM_TYPE_UNSUPPORTED', 'MEM_MIXED_TYPES') && analyze(b).memory.usableGb >= 128,
    solution: () => [
      ...shutdown(['psu:1', 'psu:2']),
      ...['A5', 'A6', 'A7', 'A8'].flatMap((l): Action[] => [{ type: 'remove', slot: `dimm:${l}` }, { type: 'install', slot: `dimm:${l}`, part: 'dimm-ddr5-rdimm-16' }]),
      ...startUp(['psu:1', 'psu:2']),
    ],
  },
  {
    id: 'heatsink-flojo', title: 'Se apaga solo a los pocos segundos', difficulty: 2, platformId: 'rack-1u',
    report: 'Después del mantenimiento el servidor arranca, y a los pocos segundos se apaga solo. Ya lo intentamos tres veces.',
    skills: ['Protección térmica (thermal trip)', 'Montaje de heatsink y pasta térmica'],
    hints: ['¿Qué componente genera más calor y podría estar sin contacto con su disipador?', 'El log del BMC menciona un thermal trip de la CPU 1. Revisa el heatsink.', 'El heatsink quedó mal asentado: retíralo (la pasta queda usada), aplica pasta nueva y móntalo de nuevo.'],
    explanation: 'Con el heatsink sin sujetar, la CPU no transfiere calor y alcanza su temperatura crítica en segundos: el hardware apaga el sistema (thermal trip). Al retirar un heatsink la pasta se descarta: se limpia y se aplica nueva.',
    faultCodes: ['PART_UNSEATED'],
    create: () => unseat(running(U1), 'heatsink:1'),
    isResolved: (b) => okOutcome(b) && free(b, 'PART_UNSEATED', 'HEATSINK_MISSING', 'THERMAL_PASTE_MISSING'),
    solution: () => [
      ...shutdown(['psu:1', 'psu:2']),
      { type: 'remove', slot: 'heatsink:1' },
      { type: 'install', slot: 'paste:1', part: 'thermal-paste' },
      { type: 'install', slot: 'heatsink:1', part: 'hs-4677-1u' },
      ...startUp(['psu:1', 'psu:2']),
    ],
  },
  {
    id: 'nic-sin-cpu', title: 'La tarjeta de red de 10 GbE no aparece', difficulty: 2, platformId: 'rack-1u',
    report: 'Instalamos una tarjeta de red de 10 GbE para el tráfico de backup y el sistema operativo no la detecta, aunque la luz del puerto no enciende.',
    skills: ['Topología de slots PCIe por CPU', 'Leer el manual de la placa'],
    hints: ['Compara el inventario del POST con lo instalado: ¿qué tarjeta falta?', 'Mira de qué CPU depende el slot donde la instalaste y qué CPUs hay instaladas.', 'El slot 3 depende de la CPU 2, que no está. Mueve la tarjeta a un slot del CPU 1 (slot 1 o 2).'],
    explanation: 'Los lanes PCIe salen de las CPUs: los slots cableados a un socket vacío no funcionan. Con una sola CPU solo se pueden usar los slots del CPU 1 (y el slot OCP).',
    faultCodes: ['CARD_NO_CPU'],
    create: () => running({ ...U1, cards: [{ slot: 'pcie:3', part: 'nic-10g-2p-sfp' }] }),
    isResolved: (b) => okOutcome(b) && free(b, 'CARD_NO_CPU') && analyze(b).cards.some((c) => c.part.category === 'nic' && c.detected),
    solution: () => {
      const uid = (assemble({ ...U1, cards: [{ slot: 'pcie:3', part: 'nic-10g-2p-sfp' }] }).slots['pcie:3'] as { uid: string }).uid;
      return [...shutdown(['psu:1', 'psu:2']), { type: 'remove', slot: 'pcie:3' }, { type: 'install-from-bench', slot: 'pcie:2', uid }, ...startUp(['psu:1', 'psu:2'])];
    },
  },
  {
    id: 'raid5-disco-muerto', title: 'Un disco del RAID 5 murió', difficulty: 3, platformId: 'rack-2u',
    report: 'Nos llegó una alerta del controller: un disco del array principal falló. Los usuarios no notan nada todavía. No tenemos tiempo para apagar el servidor.',
    skills: ['Estados de un array (optimal, degraded, rebuilding)', 'Hot-swap de drives', 'Rebuild'],
    hints: ['Identifica cuál bay tiene el LED ámbar y qué estado reporta el virtual disk.', 'El array está degraded: un segundo fallo significaría perder datos. Hay que reemplazar el drive muerto cuanto antes.', 'Retira el drive del bay 3 (hot-swap), instala uno nuevo igual en el mismo caddy, inicia el rebuild y espera a que termine.'],
    explanation: 'RAID 5 tolera un solo drive caído. Mientras está degraded, cualquier otro fallo (o un error de lectura durante el rebuild) pierde el array. Se reemplaza en caliente, se reconstruye sobre el drive nuevo y recién entonces vuelve la redundancia.',
    faultCodes: ['RAID_VD_DEGRADED', 'PART_DAMAGED'],
    create: () =>
      injectDriveFailure(
        running({
          platform: 'rack-2u', cpus: ['cpu-3647-10c'], heatsink: 'hs-3647-2u', dimms: [{ part: 'dimm-ddr4-rdimm-32', cpu: 1, count: 6 }],
          cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }],
          drives: [1, 2, 3, 4].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })),
          cable: 'pcie:2', psus: ['psu-hp-550-plat', 'psu-hp-550-plat'],
          raid: [{ controller: 'pcie:2', level: 5, bays: [1, 2, 3, 4], name: 'Principal' }], os: { vd: 0 },
        }),
        'bay:3',
      ),
    isResolved: (b) => {
      const vd = analyze(b).vds[0];
      return !!vd && vd.state === 'optimal' && !Object.values(b.slots).some((i) => i.damaged);
    },
    solution: () => [
      { type: 'set-esd-strap', on: true },
      { type: 'remove', slot: 'bay:3' },
      { type: 'install', slot: 'bay:3', part: 'hdd-lff-sata-2tb' },
      { type: 'raid-rebuild', vd: 'vd0', drive: 'bay:3' },
      { type: 'raid-finish-rebuild', vd: 'vd0' },
    ],
  },
  {
    id: 'controller-reemplazado', title: 'No encuentra el sistema operativo tras cambiar el RAID controller', difficulty: 4, platformId: 'rack-2u',
    report: 'Cambiamos la tarjeta RAID por una nueva porque la vieja daba errores. Los discos están intactos pero ahora el servidor dice "no bootable device".',
    skills: ['Foreign configuration', 'Metadata de RAID', 'Diagnóstico de arranque'],
    hints: ['Los discos se ven en el inventario, pero ¿en qué estado está el virtual disk?', 'La configuración del array fue escrita por el controller anterior: el nuevo la ve como ajena (foreign).', 'En la utilidad del controller importa la foreign configuration. No borres el array: perderías los datos.'],
    explanation: 'El array guarda su metadata en los discos, pero un controller nuevo no adopta configuraciones de otros hasta que se le ordena importarlas. Mientras está foreign no presenta el volumen, y sin él el firmware no encuentra dónde arrancar. Borrar o crear de nuevo habría destruido los datos.',
    faultCodes: ['RAID_VD_FOREIGN', 'OS_VOLUME_MISSING'],
    create: () => {
      const base = running({
        platform: 'rack-2u', cpus: ['cpu-3647-10c'], heatsink: 'hs-3647-2u', dimms: [{ part: 'dimm-ddr4-rdimm-32', cpu: 1, count: 6 }],
        cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }],
        drives: [1, 2].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })),
        cable: 'pcie:2', psus: ['psu-hp-550-plat', 'psu-hp-550-plat'],
        raid: [{ controller: 'pcie:2', level: 1, bays: [1, 2], name: 'Sistema' }], os: { vd: 0 },
      });
      return afterVisit(base, ['psu:1', 'psu:2'], [{ type: 'remove', slot: 'pcie:2' }, { type: 'install', slot: 'pcie:2', part: 'raid-pro-8i' }]);
    },
    isResolved: (b) => okOutcome(b) && free(b, 'RAID_VD_FOREIGN', 'OS_VOLUME_MISSING') && analyze(b).bootDevice !== null,
    solution: () => [{ type: 'raid-import-foreign', controller: 'pcie:2' }],
  },
];

export function getDiagnostic(id: string): Diagnostic | null {
  return DIAGNOSTICS.find((d) => d.id === id) ?? null;
}

/** What the learner may observe from outside (no finding codes). */
export function diagnosticSymptoms(build: BuildState): Symptoms {
  return symptomsOf(build);
}

/** Hint `level` (0, 1 or 2) of a diagnostic. */
export function diagnosticHint(diagnostic: Diagnostic, level: 0 | 1 | 2): string {
  return diagnostic.hints[level];
}

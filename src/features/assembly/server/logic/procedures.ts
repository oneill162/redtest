import { analyze } from './analysis';
import type { Analysis } from './analysis';
import { blueprintActions } from './blueprint';
import type { Blueprint } from './blueprint';
import { findPart } from './catalog/parts';
import { getPlatform } from './catalog/platforms';
import { simulatePost } from './post';
import type { Action, BuildState, PlatformId, SlotId } from './types';

/**
 * Guided procedures: the correct, safe order to assemble a server from a bare chassis. `done(build)` is a predicate
 * over the build state (not over the history), so the UI can advance automatically and also notice a step the
 * learner undid. The learner is not forced to follow the order: `procedureProgress` points at the first pending step.
 */

export interface ProcedureStep {
  id: string;
  title: string;
  /** What to do, in the imperative, addressed to the learner. */
  instruction: string;
  /** The reason behind the step. */
  why: string;
  /** The typical mistake and its consequence. */
  commonMistake: string;
  /** Slots the UI should highlight while the step is current. */
  slots: SlotId[];
  /** Optional steps do not block completion of the procedure. */
  optional: boolean;
  done: (build: BuildState) => boolean;
}

export interface Procedure {
  id: string;
  platformId: PlatformId;
  title: string;
  summary: string;
  steps: ProcedureStep[];
}

export interface ProcedureProgress {
  steps: { id: string; done: boolean; optional: boolean }[];
  /** Index of the first pending required step (or optional if none), null when everything is done. */
  currentIndex: number | null;
  /** True when every required step is done. */
  completed: boolean;
  /** Share of required steps done, 0..1. */
  progress: number;
}

/** The blueprint that completes each platform's procedure (also used by the tests). */
export const REFERENCE_BLUEPRINTS: Record<PlatformId, Blueprint> = {
  'tower-entry': {
    platform: 'tower-entry',
    cpus: ['cpu-1200-4c'],
    heatsink: 'hs-1200-std',
    dimms: [{ part: 'dimm-ddr4-udimm-ecc-16', cpu: 1, count: 2 }],
    drives: [{ bay: 1, part: 'hdd-lff-sata-4tb' }],
    psus: ['psu-fixed-300-bronze'],
    os: { drive: 'bay:1' },
  },
  'rack-1u': {
    platform: 'rack-1u',
    cpus: ['cpu-4677-12c'],
    heatsink: 'hs-4677-1u',
    dimms: [{ part: 'dimm-ddr5-rdimm-16', cpu: 1, count: 4 }],
    drives: [{ bay: 1, part: 'ssd-sff-sata-480gb' }],
    psus: ['psu-hp-550-plat', 'psu-hp-550-plat'],
    os: { drive: 'bay:1' },
  },
  'rack-2u': {
    platform: 'rack-2u',
    cpus: ['cpu-3647-10c'],
    heatsink: 'hs-3647-2u',
    dimms: [{ part: 'dimm-ddr4-rdimm-32', cpu: 1, count: 6 }],
    drives: [{ bay: 1, part: 'hdd-lff-sata-2tb' }],
    psus: ['psu-hp-550-plat', 'psu-hp-550-plat'],
    os: { drive: 'bay:1' },
  },
};

export function referenceActions(platformId: PlatformId): Action[] {
  return blueprintActions(REFERENCE_BLUEPRINTS[platformId]);
}

const memo = new WeakMap<BuildState, Analysis>();
function an(build: BuildState): Analysis {
  let a = memo.get(build);
  if (!a) {
    a = analyze(build);
    memo.set(build, a);
  }
  return a;
}

function buildProcedure(platformId: PlatformId): Procedure {
  const platform = getPlatform(platformId);
  const hot = platform.storage.bays.hotSwap;
  const twoPsu = platform.psu.bays === 2;
  const steps: ProcedureStep[] = [];
  const step = (s: Omit<ProcedureStep, 'optional'> & { optional?: boolean }): void => void steps.push({ optional: false, ...s });

  step({
    id: 'workplace', title: 'Prepara el área de trabajo y la seguridad',
    instruction: 'Ponte la pulsera antiestática (ESD) y conéctala al chassis. Confirma que ningún cable de poder esté conectado.',
    why: 'Las descargas electrostáticas que no sientes (menos de 3 000 V) ya pueden dañar CPUs y memoria; y la placa tiene standby power mientras el cable esté enchufado.',
    commonMistake: 'Trabajar con el cable conectado "porque está apagado": el BMC sigue vivo y los rieles de standby energizados. Insertar un DIMM así puede dañarlo.',
    slots: [], done: (b) => b.workplace.esdStrap && b.workplace.cords.length === 0 && !b.workplace.powerOn,
  });
  step({
    id: 'cover', title: 'Abre la tapa del chassis',
    instruction: 'Abre la tapa (cover) para acceder a la placa.', why: 'CPU, memoria y tarjetas están dentro; sin abrir la tapa no se pueden tocar.',
    commonMistake: 'Forzar la tapa sin liberar el latch: se dobla el chassis.', slots: [], done: (b) => b.workplace.coverOpen || b.slots['cpu:1'] !== undefined && b.workplace.coverOpen,
  });
  step({
    id: 'cpu', title: 'Instala la CPU 1',
    instruction: `Instala una CPU ${platform.cpu.socket} compatible en el socket CPU 1, alineando el triángulo marcado.`,
    why: 'CPU 1 es el procesador de arranque. El socket LGA tiene los pines en la placa: nunca se fuerza ni se toca la zona de contactos.',
    commonMistake: 'Elegir una CPU de otro socket o de otra familia: aunque encaje en el socket, la placa puede no reconocerla.',
    slots: ['cpu:1'], done: (b) => an(b).cpus.find((c) => c.index === 1)?.working === true,
  });
  step({
    id: 'paste', title: 'Aplica la pasta térmica',
    instruction: 'Coloca una porción de pasta térmica (del tamaño de un grano de arroz o guisante) sobre la tapa metálica de la CPU.',
    why: 'La pasta elimina el aire microscópico entre CPU y heatsink; el aire aísla el calor.', commonMistake: 'Poner demasiada pasta o ninguna: ninguna causa sobrecalentamiento; en exceso se derrama sobre el socket.',
    slots: ['paste:1'], done: (b) => !!b.slots['paste:1'],
  });
  step({
    id: 'heatsink', title: 'Monta el heatsink',
    instruction: 'Monta un heatsink del socket correcto, con rating ≥ TDP de la CPU y altura compatible con el chassis; aprieta los tornillos en cruz.',
    why: 'Disipa el calor de la CPU con el flujo de aire del chassis.', commonMistake: 'Un heatsink con rating menor al TDP: hace thermal throttling con carga. Uno demasiado alto no deja cerrar la tapa.',
    slots: ['heatsink:1'], done: (b) => {
      const hs = b.slots['heatsink:1'];
      const cpu = an(b).cpus.find((c) => c.index === 1)?.part;
      const hsPart = hs ? findPart(hs.partId) : null;
      return !!hs && hs.seated && !!b.slots['paste:1'] && hsPart?.category === 'heatsink' && !!cpu && hsPart.ratedTdpW >= cpu.tdpW;
    },
  });
  step({
    id: 'memory', title: 'Instala la memoria en el orden correcto',
    instruction: `Instala al menos 2 DIMMs iguales empezando por A1 y siguiendo el orden impreso. ${platform.memory.populationNote}`,
    why: 'Cada slot A1, A2… es un channel distinto: llenar en orden y con módulos iguales maximiza el ancho de banda (interleaving).',
    commonMistake: 'Mezclar tipos (RDIMM con UDIMM), usar DDR equivocada o dejar channels desiguales.',
    slots: ['dimm:A1', 'dimm:A2'], done: (b) => {
      const m = an(b).memory;
      const p = m.perCpu.find((x) => x.cpu === 1);
      return !!p && !m.fatal && m.dimms.filter((d) => d.detected && d.cpu === 1).length >= 2 && p.orderOk && p.channelsEqual && p.countRecommended;
    },
  });
  step({
    id: 'fans', title: 'Instala todos los ventiladores',
    instruction: `Instala los ${platform.fans.positions} fans (${platform.fans.type}) en sus posiciones.`, why: 'Sin el mínimo de fans el firmware apaga el servidor para protegerlo; con todos hay redundancia térmica.',
    commonMistake: 'Dejar posiciones vacías: aunque llegues al mínimo, pierdes redundancia y el aire se recircula.',
    slots: Array.from({ length: platform.fans.positions }, (_, i) => `fan:${i + 1}`), done: (b) => an(b).workingFans >= platform.fans.positions,
  });
  if (platform.shroudPartId) {
    step({
      id: 'shroud', title: 'Coloca el air shroud', instruction: 'Instala el deflector de aire sobre CPU y DIMMs.', why: 'Obliga al aire de los fans a pasar por los heatsinks y la memoria.',
      commonMistake: 'Omitirlo: parte del aire pasa de largo y la CPU y los DIMMs se calientan.', slots: ['shroud:1'], done: (b) => !!b.slots['shroud:1'],
    });
  }
  step({
    id: 'storage', title: hot ? 'Instala el drive de arranque con su caddy y tapa los bays vacíos' : 'Instala el drive de arranque',
    instruction: hot ? 'Monta un drive en su caddy, insértalo en el bay y cubre cada bay vacío con un blank (filler).' : 'Instala un drive en el bay 1 y confirma que el cable de datos va a los puertos SATA de la placa.',
    why: hot ? 'El caddy alinea el drive con el backplane; los blanks mantienen el flujo de aire correcto.' : 'En este tower cada drive tiene su propio cable de datos.',
    commonMistake: hot ? 'Insertar el drive sin caddy o dejar bays abiertos.' : 'Poner un drive SAS en un puerto SATA onboard: no lo detecta.',
    slots: ['bay:1'], done: (b) => {
      const a = an(b);
      const emptyHot = hot && a.slots.some((s) => s.kind === 'bay' && !b.slots[s.id]);
      return a.drives.some((d) => d.detected) && !emptyHot;
    },
  });
  step({
    id: 'psu', title: twoPsu ? 'Instala las dos fuentes (PSU) hot-plug' : 'Instala la fuente (PSU)',
    instruction: twoPsu ? 'Instala dos PSUs idénticas y con capacidad suficiente: cada una sola debe poder sostener todo el servidor.' : 'Instala una PSU con al menos 20 % de margen sobre el consumo pico.',
    why: twoPsu ? 'Con dos PSUs idénticas el servidor sobrevive a la falla de una (N+1) o de un circuito eléctrico.' : 'Una PSU justa trabaja caliente y falla antes; el margen también absorbe picos.',
    commonMistake: twoPsu ? 'Una sola PSU, o dos distintas: se pierde la redundancia.' : 'Comprar la PSU por el precio sin calcular el pico.',
    slots: platform.psu.bays === 2 ? ['psu:1', 'psu:2'] : ['psu:1'], done: (b) => {
      const a = an(b);
      return a.psus.filter((p) => p.part.watts > 0 && p.status !== 'damaged' && p.status !== 'unseated').length >= platform.psu.bays && a.power.psu.margin !== null && a.power.psu.margin >= 0.2;
    },
  });
  step({
    id: 'close', title: 'Cierra la tapa', instruction: 'Cierra el cover.', why: 'Encauza el aire y protege; con la tapa abierta el servidor se sobrecalienta.',
    commonMistake: 'Cerrar sin revisar: una tarjeta o heatsink alto puede impedirlo, y queda alguna herramienta dentro.', slots: [], done: (b) => !b.workplace.coverOpen && Object.keys(b.slots).length > 0,
  });
  step({
    id: 'cords', title: 'Conecta los cables de poder', instruction: twoPsu ? 'Conecta un cable a cada PSU (idealmente a PDUs distintos).' : 'Conecta el cable de poder.', why: 'Ahora que está cerrado y sin piezas por tocar es seguro energizar.',
    commonMistake: 'Olvidar el segundo cable: el servidor funciona, pero sin redundancia real.', slots: platform.psu.bays === 2 ? ['psu:1', 'psu:2'] : ['psu:1'],
    done: (b) => {
      const psus = an(b).psus;
      return psus.length >= platform.psu.bays && psus.every((p) => b.workplace.cords.includes(p.slot));
    },
  });
  step({
    id: 'power', title: 'Enciende y verifica el POST', instruction: 'Presiona el botón de encendido y revisa la secuencia de POST y el inventario detectado.', why: 'El POST confirma que CPU, memoria, fans y almacenamiento fueron detectados.',
    commonMistake: 'Ignorar avisos amarillos del log: suelen ser el primer síntoma de un problema real.', slots: [],
    done: (b) => b.workplace.powerOn && ['booted-clean', 'booted-warnings'].includes(simulatePost(b).outcome),
  });
  step({
    id: 'os', title: 'Instala el sistema operativo en el drive de arranque', instruction: 'Elige el drive detectado como destino de instalación.', why: 'Un servidor sin OS no presta ningún servicio.',
    commonMistake: 'Instalar el OS en un drive sin redundancia sin dejar backup.', slots: ['bay:1'], optional: true, done: (b) => b.os !== null,
  });

  return {
    id: `assemble-${platformId}`,
    platformId,
    title: `Ensambla el ${platform.name} desde cero`,
    summary: `Ruta segura paso a paso para armar un servidor funcional sobre el chassis ${platform.name}.`,
    steps,
  };
}

const PROCEDURES: Record<PlatformId, Procedure> = {
  'tower-entry': buildProcedure('tower-entry'),
  'rack-1u': buildProcedure('rack-1u'),
  'rack-2u': buildProcedure('rack-2u'),
};

export function getProcedure(platformId: PlatformId): Procedure {
  return PROCEDURES[platformId];
}

export function listProcedures(): Procedure[] {
  return Object.values(PROCEDURES);
}

export function procedureProgress(procedure: Procedure, build: BuildState): ProcedureProgress {
  const steps = procedure.steps.map((s) => ({ id: s.id, done: s.done(build), optional: s.optional }));
  const firstRequired = steps.findIndex((s) => !s.done && !s.optional);
  const firstAny = steps.findIndex((s) => !s.done);
  const required = steps.filter((s) => !s.optional);
  return {
    steps,
    currentIndex: firstRequired >= 0 ? firstRequired : firstAny >= 0 ? firstAny : null,
    completed: firstRequired < 0,
    progress: required.length ? required.filter((s) => s.done).length / required.length : 1,
  };
}

import { analyze } from './analysis';
import type { Analysis, DriveFact } from './analysis';
import { estimateRebuildHours } from './raidMath';
import { slotLabel } from './slots';
import { PSU_MIN_MARGIN } from './power';
import { findPart } from './catalog/parts';
import type { BuildState, Finding, FindingCode, Part, PartId, PostEffect, PostStage, Severity, SlotId } from './types';

/**
 * `validateBuild` turns the analysis into findings. Every finding has a stable code, a severity, the slots to
 * highlight, and the effect it has at power-on (which `simulatePost` reproduces: symptoms and findings agree).
 */

export const STAGE_ORDER: readonly PostStage[] = ['power', 'cpu', 'memory', 'cooling', 'pci', 'storage', 'budget', 'boot'];
export const EFFECT_RANK: Record<PostEffect, number> = { none: 0, degraded: 1, halt: 2, 'no-post': 3, 'no-power': 4 };
const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const HEIGHT_RANK: Record<string, number> = { '1U': 1, '2U': 2, tower: 3 };

/** Findings about the workplace (not the machine): firmware cannot notice them. */
export const WORKPLACE_CODES: readonly FindingCode[] = ['COVER_OPEN', 'STANDBY_POWER_COVER_OPEN', 'ESD_STRAP_OFF'];

type Draft = Omit<Finding, 'slots' | 'parts' | 'effect' | 'stage' | 'firmware'> & Partial<Pick<Finding, 'slots' | 'parts' | 'effect' | 'stage' | 'firmware'>>;

function make(stage: PostStage, d: Draft): Finding {
  return { slots: [], parts: [], effect: 'none', firmware: null, stage, ...d };
}

const uniq = <T,>(xs: T[]): T[] => [...new Set(xs)];

export function validateBuild(build: BuildState, analysis: Analysis = analyze(build)): Finding[] {
  const a = analysis;
  const pid = build.platformId;
  const L = (s: SlotId): string => slotLabel(pid, s);
  const Ls = (ss: SlotId[]): string => ss.map(L).join(', ');
  const out: Finding[] = [];
  const add = (f: Finding): void => void out.push(f);
  const partsOf = (ss: SlotId[]): PartId[] => uniq(ss.map((s) => build.slots[s]?.partId).filter((x): x is PartId => !!x));

  const cpu1 = a.cpus.find((c) => c.index === 1);
  const cpu2 = a.cpus.find((c) => c.index === 2);
  const workingCpus = a.cpus.filter((c) => c.working);
  const workingPsus = a.psus.filter((p) => p.working);

  // ---- CPU ------------------------------------------------------------------------------------
  if (cpu1 && cpu1.status === 'absent') {
    add(make('cpu', {
      code: 'CPU1_MISSING', severity: 'error', title: 'Falta la CPU 1',
      detail: 'El socket CPU 1 está vacío.',
      why: 'CPU 1 es el procesador de arranque (boot processor): sin él la placa no ejecuta el firmware.',
      fix: 'Instala una CPU compatible en el socket CPU 1.', slots: ['cpu:1'], effect: 'no-post',
      firmware: 'BMC: Processor 1 absent. System cannot start.',
    }));
  }
  if (cpu2?.item && cpu1?.status === 'absent') {
    add(make('cpu', {
      code: 'CPU2_WITHOUT_CPU1', severity: 'error', title: 'CPU 2 instalada sin CPU 1',
      detail: 'Hay una CPU en el socket 2 pero el socket 1 está vacío.',
      why: 'La placa arranca siempre desde CPU 1; una CPU sola en el socket 2 no inicia nada.',
      fix: 'Instala la CPU en el socket 1 (y deja la del socket 2 solo si es idéntica).', slots: ['cpu:1', 'cpu:2'], parts: partsOf(['cpu:2']), effect: 'no-post',
      firmware: 'BMC: CPU2 populated without CPU1.',
    }));
  }
  for (const c of a.cpus) {
    if (!c.item || !c.part) continue;
    const base = { slots: [c.slot], parts: [c.part.id] };
    if (c.status === 'socket-mismatch') {
      add(make('cpu', { ...base, code: 'CPU_SOCKET_MISMATCH', severity: 'error', title: 'CPU de otro socket',
        detail: `${c.part.name} es ${c.part.socket} y la placa usa ${a.platform.cpu.socket}.`,
        why: 'Cada socket LGA tiene su propia cantidad y disposición de contactos: no son intercambiables.',
        fix: `Usa una CPU ${a.platform.cpu.socket}.`, effect: c.index === 1 ? 'no-post' : 'degraded', firmware: `BMC: Processor ${c.index} unsupported.` }));
    } else if (c.status === 'unsupported-family') {
      add(make('cpu', { ...base, code: 'CPU_UNSUPPORTED_FAMILY', severity: 'error', title: 'CPU no soportada por esta placa',
        detail: `${c.part.name} usa el mismo socket pero es de la familia "${c.part.family}"; la placa solo soporta ${a.platform.cpu.families.join(', ')}.`,
        why: 'El mismo socket no garantiza compatibilidad: el chipset, el VRM y el firmware deben soportar la generación de la CPU.',
        fix: 'Revisa la lista de CPUs soportadas del fabricante de la placa.', effect: c.index === 1 ? 'no-post' : 'degraded', firmware: `BMC: Processor ${c.index} not supported by this firmware.` }));
    }
  }
  if (cpu1?.item && cpu2?.item && cpu1.part && cpu2.part && cpu1.part.id !== cpu2.part.id) {
    add(make('cpu', {
      code: 'CPU_MIXED_MODELS', severity: 'error', title: 'CPUs de modelos distintos',
      detail: `${cpu1.part.name} y ${cpu2.part.name} no son idénticas.`,
      why: 'En un servidor de dos sockets ambas CPUs deben ser del mismo modelo y stepping: comparten memoria coherente y frecuencias.',
      fix: 'Instala dos CPUs idénticas.', slots: ['cpu:1', 'cpu:2'], parts: [cpu1.part.id, cpu2.part.id], effect: 'halt',
      firmware: 'Error: Processor mismatch detected. System halted.',
    }));
  }

  // ---- Cooling --------------------------------------------------------------------------------
  const maxH = HEIGHT_RANK[a.platform.chassis.maxHeatsinkHeight] ?? 3;
  for (const c of a.cpus) {
    if (!c.item || !c.part) continue;
    const hs = build.slots[`heatsink:${c.index}`];
    const hsPart = hs ? findPart(hs.partId) : null;
    if (!hs || hsPart?.category !== 'heatsink') {
      add(make('cooling', { code: 'HEATSINK_MISSING', severity: 'error', title: `CPU ${c.index} sin heatsink`,
        detail: `La CPU ${c.index} (${c.part.tdpW} W de TDP) no tiene heatsink.`,
        why: 'Una CPU sin disipador se calienta en segundos y se apaga por protección térmica (thermal trip).',
        fix: `Aplica pasta térmica y monta un heatsink para ${c.part.socket} con rating ≥ ${c.part.tdpW} W.`, slots: [`heatsink:${c.index}`, c.slot], effect: 'halt',
        firmware: `Error: CPU${c.index} thermal trip. System shut down to protect the processor.` }));
      continue;
    }
    if (hsPart.ratedTdpW < c.part.tdpW) {
      add(make('cooling', { code: 'HEATSINK_UNDERRATED', severity: 'warning', title: `Heatsink de CPU ${c.index} subdimensionado`,
        detail: `El heatsink disipa hasta ${hsPart.ratedTdpW} W y la CPU tiene ${c.part.tdpW} W de TDP.`,
        why: 'Con carga sostenida la CPU supera el rating del disipador: baja su frecuencia (throttling) o se apaga por temperatura.',
        fix: `Cambia a un heatsink con rating ≥ ${c.part.tdpW} W.`, slots: [`heatsink:${c.index}`], parts: [hsPart.id, c.part.id], effect: 'degraded',
        firmware: `Warning: CPU${c.index} temperature above threshold, throttling.` }));
    }
    if ((HEIGHT_RANK[hsPart.height] ?? 0) > maxH) {
      add(make('cooling', { code: 'HEATSINK_TOO_TALL', severity: 'error', title: `Heatsink de CPU ${c.index} demasiado alto`,
        detail: `Es un heatsink ${hsPart.height} y este chassis admite hasta ${a.platform.chassis.maxHeatsinkHeight}.`,
        why: 'Un heatsink más alto que el chassis impide cerrar la tapa; sin tapa el aire no pasa por donde debe.',
        fix: 'Usa un heatsink de la clase de altura del chassis.', slots: [`heatsink:${c.index}`], parts: [hsPart.id] }));
    }
    if (!build.slots[`paste:${c.index}`]) {
      add(make('cooling', { code: 'THERMAL_PASTE_MISSING', severity: 'error', title: `Falta pasta térmica en CPU ${c.index}`,
        detail: 'El heatsink está sobre la CPU sin pasta térmica.',
        why: 'La pasta rellena las irregularidades microscópicas entre la CPU y el disipador; con aire de por medio la transferencia de calor cae mucho y la CPU hace thermal throttling.',
        fix: 'Retira el heatsink, limpia, aplica pasta nueva y vuelve a montarlo.', slots: [`paste:${c.index}`, `heatsink:${c.index}`], effect: 'degraded',
        firmware: `Warning: CPU${c.index} temperature critical under load, throttling.` }));
    }
  }
  if (a.workingFans < a.requiredFans) {
    const missing = a.slots.filter((s) => s.kind === 'fan' && !a.fans.find((f) => f.slot === s.id && f.working)).map((s) => s.id);
    add(make('cooling', { code: 'FANS_BELOW_MINIMUM', severity: 'error', title: 'Faltan ventiladores',
      detail: `Funcionan ${a.workingFans} de los ${a.requiredFans} fans mínimos para esta configuración (${a.platform.fans.positions} posiciones).`,
      why: 'El firmware exige un mínimo de fans por CPU instalada; con menos flujo de aire el sistema se apaga para protegerse.',
      fix: 'Instala o reasienta ventiladores hasta llegar al mínimo (idealmente todas las posiciones).', slots: missing, effect: 'halt',
      firmware: 'Error: Fan redundancy lost / insufficient cooling. System halted.' }));
  }
  if (a.platform.shroudPartId && !build.slots['shroud:1']) {
    add(make('cooling', { code: 'SHROUD_MISSING', severity: 'warning', title: 'Falta el air shroud',
      detail: 'El chassis tiene un deflector de aire y no está instalado.',
      why: 'El shroud obliga al aire de los fans a pasar por los heatsinks y los DIMMs; sin él parte del aire se va por los costados y las piezas se calientan.',
      fix: 'Instala el air shroud antes de cerrar la tapa.', slots: ['shroud:1'], parts: [a.platform.shroudPartId] }));
  }

  // ---- Memory ---------------------------------------------------------------------------------
  const mem = a.memory;
  const detected = mem.dimms.filter((d) => d.detected);
  if (mem.fatal === 'unsupported-type') {
    const bad = mem.dimms.filter((d) => d.status === 'unsupported-type');
    add(make('memory', { code: 'MEM_TYPE_UNSUPPORTED', severity: 'error', title: 'Tipo de memoria no soportado',
      detail: `${Ls(bad.map((d) => d.slot))}: ${bad.map((d) => d.part.name).join(', ')}. La placa acepta ${a.platform.memory.generation} ${a.platform.memory.kinds.join('/')}.`,
      why: 'Aunque el módulo entre en el slot, el controlador de memoria solo sabe entrenar los tipos que soporta (por ejemplo RDIMM, con registro; un UDIMM no lo tiene).',
      fix: `Usa ${a.platform.memory.generation} ${a.platform.memory.kinds.join(' o ')}.`, slots: bad.map((d) => d.slot), parts: uniq(bad.map((d) => d.part.id)), effect: 'no-post',
      firmware: 'Error: Memory initialization failed - unsupported DIMM type. System halted before video.' }));
  }
  if (mem.fatal === 'mixed-types') {
    const ok = mem.dimms.filter((d) => d.status === 'ok');
    add(make('memory', { code: 'MEM_MIXED_TYPES', severity: 'error', title: 'Tipos de DIMM mezclados',
      detail: `Hay ${uniq(ok.map((d) => d.part.kind)).join(' y ')} en el mismo servidor.`,
      why: 'RDIMM, LRDIMM y UDIMM usan buffers distintos y no pueden convivir en un mismo controlador de memoria.',
      fix: 'Deja un solo tipo de DIMM en todo el servidor.', slots: ok.map((d) => d.slot), parts: uniq(ok.map((d) => d.part.id)), effect: 'no-post',
      firmware: 'Error: Mixed DIMM types detected. Memory initialization failed.' }));
  }
  const noCpuDimms = mem.dimms.filter((d) => d.status === 'no-cpu');
  if (noCpuDimms.length > 0) {
    add(make('memory', { code: 'MEM_NO_CPU', severity: 'warning', title: 'DIMMs que pertenecen a una CPU ausente',
      detail: `${Ls(noCpuDimms.map((d) => d.slot))} están cableados al CPU ${noCpuDimms[0]?.cpu}, que no está funcionando.`,
      why: 'El controlador de memoria vive dentro de la CPU: los slots DIMM de un socket vacío no funcionan.',
      fix: 'Instala la CPU de ese socket o mueve los DIMMs a los slots de la CPU presente.', slots: noCpuDimms.map((d) => d.slot), parts: uniq(noCpuDimms.map((d) => d.part.id)), effect: 'degraded', firmware: `Warning: ${noCpuDimms.length} DIMM(s) disabled - owning processor not present.` }));
  }
  const tooBig = mem.dimms.filter((d) => d.status === 'too-large');
  if (tooBig.length > 0) {
    add(make('memory', { code: 'MEM_DIMM_TOO_LARGE', severity: 'error', title: 'DIMM más grande de lo que soporta la placa',
      detail: `${Ls(tooBig.map((d) => d.slot))}: ${tooBig.map((d) => `${d.part.sizeGb} GB`).join(', ')} (máximo ${a.platform.memory.maxDimmGb} GB por módulo).`,
      why: 'El firmware solo sabe direccionar módulos hasta cierta densidad; uno mayor se ignora.',
      fix: `Usa módulos de hasta ${a.platform.memory.maxDimmGb} GB.`, slots: tooBig.map((d) => d.slot), parts: uniq(tooBig.map((d) => d.part.id)), effect: 'degraded', firmware: 'Warning: DIMM capacity exceeds platform maximum, module disabled.' }));
  }
  if (detected.length === 0 && !mem.fatal && workingCpus.length > 0) {
    add(make('memory', { code: 'MEM_NONE', severity: 'error', title: 'No hay memoria utilizable',
      detail: mem.dimms.length === 0 ? 'No hay ningún DIMM instalado.' : 'Hay DIMMs instalados pero ninguno es utilizable (sueltos, dañados o sin CPU).',
      why: 'El POST necesita memoria para ejecutarse: sin RAM no hay video ni arranque.',
      fix: 'Instala (o reasienta) al menos un DIMM en el primer slot del CPU 1.', slots: mem.dimms.length ? mem.dimms.map((d) => d.slot) : ['dimm:A1'], effect: 'no-post',
      firmware: 'Error: No usable memory detected. System halted.' }));
  }
  const withMem = a.cpus.filter((c) => c.working && mem.perCpu.find((p) => p.cpu === c.index)?.count);
  for (const c of workingCpus) {
    const pc = mem.perCpu.find((p) => p.cpu === c.index);
    if (pc && pc.count === 0 && withMem.length > 0) {
      add(make('memory', { code: 'MEM_CPU_NO_DIMMS', severity: 'warning', title: `CPU ${c.index} sin memoria propia`,
        detail: `La CPU ${c.index} no tiene DIMMs en sus channels.`,
        why: 'Una CPU sin memoria local accede a toda la RAM por el enlace entre sockets (NUMA remoto): es más lenta y desperdicia canales.',
        fix: `Pon DIMMs en los slots del CPU ${c.index}, iguales a los del otro CPU.`, slots: a.slots.filter((s) => s.kind === 'dimm' && s.cpu === c.index).map((s) => s.id).slice(0, 2), effect: 'none' }));
    }
  }
  for (const pc of mem.perCpu) {
    if (pc.count === 0) continue;
    const slots = mem.dimms.filter((d) => d.cpu === pc.cpu).map((d) => d.slot);
    if (!pc.orderOk) {
      add(make('memory', { code: 'MEM_ORDER', severity: 'warning', title: `Orden de población incorrecto (CPU ${pc.cpu})`,
        detail: `Ocupados: ${Ls(slots)}. El orden debe ser consecutivo desde el slot 1 (${a.platform.memory.populationNote.split('.')[0]}).`,
        why: 'El orden de población reparte los módulos entre channels; saltarse slots deja channels vacíos, baja el ancho de banda y en algunas placas ni siquiera arranca.',
        fix: 'Llena los slots en el orden impreso en la placa (A1, A2, A3…).', slots }));
    }
    if (!pc.channelsEqual || !pc.countRecommended) {
      add(make('memory', { code: 'MEM_UNBALANCED', severity: 'warning', title: `Memoria desbalanceada (CPU ${pc.cpu})`,
        detail: !pc.countRecommended ? `${pc.count} DIMMs por CPU no es una cantidad balanceada (válidas: ${a.platform.memory.recommendedDimmsPerCpu.join(', ')}).` : 'Los channels en uso tienen distinta capacidad.',
        why: 'El controlador reparte (interleave) los accesos entre channels iguales; con channels desiguales una parte de la memoria queda en modo más lento.',
        fix: 'Instala DIMMs idénticos en channels simétricos, en las cantidades recomendadas.', slots, parts: uniq(mem.dimms.filter((d) => d.cpu === pc.cpu).map((d) => d.part.id)) }));
    }
  }
  if (mem.perCpu.length === 2 && mem.perCpu.every((p) => p.count > 0) && (mem.perCpu[0]?.capacityGb !== mem.perCpu[1]?.capacityGb || mem.perCpu[0]?.count !== mem.perCpu[1]?.count)) {
    add(make('memory', { code: 'MEM_CPU_ASYMMETRIC', severity: 'warning', title: 'Memoria distinta en cada CPU',
      detail: `CPU 1 tiene ${mem.perCpu[0]?.capacityGb} GB y CPU 2 tiene ${mem.perCpu[1]?.capacityGb} GB.`,
      why: 'Con memoria asimétrica los nodos NUMA quedan desiguales: las VMs o procesos del nodo pequeño se quedan sin RAM local.',
      fix: 'Instala la misma cantidad y tipo de DIMMs en ambos CPUs.', slots: mem.dimms.map((d) => d.slot) }));
  }
  if (detected.some((d) => !d.part.ecc)) {
    const nonEcc = detected.filter((d) => !d.part.ecc);
    add(make('memory', { code: 'MEM_NON_ECC', severity: 'warning', title: 'Memoria sin ECC en un servidor',
      detail: `${Ls(nonEcc.map((d) => d.slot))} no tienen ECC.`,
      why: 'ECC detecta y corrige errores de un bit en RAM; en un servidor que corre meses sin reiniciar es la diferencia entre un aviso y una corrupción silenciosa.',
      fix: 'Usa DIMMs con ECC.', slots: nonEcc.map((d) => d.slot), parts: uniq(nonEcc.map((d) => d.part.id)) }));
  }
  if (mem.speedMhz !== null && mem.ratedMaxMhz !== null && mem.speedMhz < mem.ratedMaxMhz) {
    const why = mem.speedLimiters.includes('slowest-dimm') ? 'el DIMM más lento manda' : mem.speedLimiters.includes('cpu') ? 'la CPU limita su controlador de memoria' : mem.speedLimiters.includes('2dpc') ? 'con dos DIMMs por channel baja la velocidad' : 'límite de la plataforma';
    add(make('memory', { code: 'MEM_SPEED_DOWNCLOCK', severity: mem.speedLimiters.includes('slowest-dimm') || mem.speedLimiters.includes('cpu') ? 'warning' : 'info', title: 'La memoria corre más lenta que su rating',
      detail: `Los módulos son de hasta ${mem.ratedMaxMhz} MT/s y trabajan a ${mem.speedMhz} MT/s (${why}).`,
      why: 'Todos los channels de un CPU corren a la misma velocidad: el mínimo entre el DIMM más lento, el máximo de la CPU y el máximo de la placa según DIMMs por channel.',
      fix: 'Si necesitas el rendimiento, iguala las velocidades y revisa el límite de CPU y de la placa; si no, ignóralo.', slots: detected.map((d) => d.slot) }));
  }

  // ---- PCIe cards -----------------------------------------------------------------------------
  for (const c of a.cards) {
    const base = { slots: [c.slot], parts: [c.part.id] };
    if (c.status === 'no-cpu') {
      add(make('pci', { ...base, code: 'CARD_NO_CPU', severity: 'error', title: `${c.info.label} sin CPU`,
        detail: `${c.part.name} está en un slot cableado al CPU ${c.info.cpu}, que no está instalada.`,
        why: 'Los lanes PCIe salen de la CPU: los slots de un socket vacío están muertos.',
        fix: `Instala la CPU ${c.info.cpu} o mueve la tarjeta a un slot del CPU 1.`, effect: 'degraded', firmware: `Warning: PCIe slot ${c.info.index} not available - owning processor absent.` }));
    } else if (c.status === 'too-tall') {
      add(make('pci', { ...base, code: 'CARD_TOO_TALL', severity: 'error', title: 'Tarjeta full-height en slot low-profile',
        detail: `${c.part.name} es full-height y ${c.info.label} es low-profile.`,
        why: 'El riser de un servidor 1U solo deja altura para tarjetas low-profile; una full-height no deja cerrar la tapa.',
        fix: 'Usa la versión low-profile de la tarjeta o un slot full-height.', effect: 'degraded' }));
    }
    if (c.status !== 'no-cpu' && c.info.pcie && c.part.card.height === 'low-profile' && c.info.pcie.height === 'full-height') {
      add(make('pci', { ...base, code: 'CARD_BRACKET', severity: 'info', title: 'Cambia el bracket de la tarjeta',
        detail: `${c.part.name} es low-profile y ${c.info.label} es full-height.`,
        why: 'El bracket (la chapa trasera) debe coincidir con la altura de la ranura del chassis o queda un hueco por donde se escapa el aire.',
        fix: 'Cambia al bracket full-height incluido con la tarjeta.' }));
    }
    const wired = c.info.pcie ?? (a.platform.ocp ? { lanes: a.platform.ocp.lanes, gen: a.platform.ocp.gen } : null);
    if (wired && (c.status === 'ok' || c.status === 'too-tall')) {
      if (wired.lanes < c.part.card.lanes) {
        add(make('pci', { ...base, code: 'CARD_LINK_REDUCED', severity: 'warning', title: `${c.info.label}: enlace reducido`,
          detail: `La tarjeta es x${c.part.card.lanes} pero el slot solo tiene ${wired.lanes} lanes cableados: negocia x${wired.lanes}.`,
          why: 'Un slot puede ser mecánicamente x8 y estar cableado a x4; la tarjeta funciona pero con la mitad del ancho de banda.',
          fix: 'Usa un slot cableado con los mismos lanes que la tarjeta.' }));
      } else if (wired.gen < c.part.card.gen) {
        add(make('pci', { ...base, code: 'CARD_LINK_REDUCED', severity: 'info', title: `${c.info.label}: generación PCIe menor`,
          detail: `La tarjeta es PCIe gen ${c.part.card.gen} y el slot es gen ${wired.gen}.`,
          why: 'Cada generación PCIe duplica el ancho de banda por lane: la tarjeta baja a la del slot. Casi siempre alcanza.',
          fix: 'Comprueba que el ancho de banda restante cubre los puertos de la tarjeta.' }));
      }
    }
    if (c.part.category === 'storage-controller' && c.status === 'ok' && build.storageCable !== c.slot) {
      add(make('storage', { ...base, code: 'CONTROLLER_UNUSED', severity: 'warning', title: 'Controller sin cable a los bays',
        detail: `${c.part.name} está instalado pero el backplane no está cableado a él.`,
        why: 'Una tarjeta controladora solo gestiona los drives que le llegan por cable (SAS/SATA); sin cable es una pieza cara sin función.',
        fix: 'Conecta el cable de datos de los bays a esta tarjeta.' }));
    }
  }

  // ---- Storage --------------------------------------------------------------------------------
  const byStatus = (st: DriveFact['status']): DriveFact[] => a.drives.filter((d) => d.status === st);
  const noPath = a.drives.filter((d) => d.status === 'no-cable' || d.status === 'no-controller');
  if (noPath.length > 0) {
    add(make('storage', { code: 'STORAGE_CABLE_MISSING', severity: 'error', title: 'Los bays no tienen cable de datos',
      detail: a.backplane.problem === 'no-cable' ? 'El cable del backplane está desconectado.' : 'El cable del backplane va a un controller que no está instalado o no funciona.',
      why: 'Los drives necesitan un camino de datos hasta un controller; sin cable el firmware no los ve aunque estén alimentados.',
      fix: 'Conecta el cable del backplane al controller onboard o a la tarjeta.', slots: noPath.map((d) => d.slot), parts: uniq(noPath.map((d) => d.part.id)), effect: 'degraded', firmware: 'Warning: No storage controller attached to backplane.' }));
  }
  const sas = byStatus('sas-on-sata');
  if (sas.length > 0) {
    add(make('storage', { code: 'DRIVE_SAS_ON_SATA', severity: 'error', title: 'Drive SAS en un controller que no lo soporta',
      detail: `${Ls(sas.map((d) => d.slot))}: ${sas.map((d) => d.part.name).join(', ')}.`,
      why: 'Un puerto SATA solo habla SATA: el conector SAS tiene una pestaña distinta que sí entra en SAS pero no al revés, y un puerto SATA no inicializa un drive SAS.',
      fix: 'Instala un HBA/RAID con soporte SAS, o usa drives SATA.', slots: sas.map((d) => d.slot), parts: uniq(sas.map((d) => d.part.id)), effect: 'degraded', firmware: 'Warning: Drive not recognized - unsupported interface.' }));
  }
  const nv = byStatus('nvme-no-bay');
  if (nv.length > 0) {
    add(make('storage', { code: 'DRIVE_NVME_NO_BAY', severity: 'error', title: 'NVMe en un bay sin soporte NVMe',
      detail: `${Ls(nv.map((d) => d.slot))}: el bay solo tiene SATA/SAS cableado.`,
      why: 'Un drive U.2 NVMe necesita lanes PCIe hasta el bay; el conector encaja en un bay SAS pero esos pines no llevan PCIe.',
      fix: 'Usa un bay marcado NVMe o un drive SATA/SAS.', slots: nv.map((d) => d.slot), parts: uniq(nv.map((d) => d.part.id)), effect: 'degraded', firmware: 'Warning: Drive in bay not detected.' }));
  }
  const m2 = byStatus('m2-interface');
  if (m2.length > 0) {
    add(make('storage', { code: 'M2_INTERFACE_UNSUPPORTED', severity: 'error', title: 'M.2 con interfaz no soportada',
      detail: `${Ls(m2.map((d) => d.slot))}: la interfaz del drive no la soporta ese slot M.2.`,
      why: 'Un slot M.2 puede ser solo NVMe, solo SATA o ambos; la muesca no basta para saberlo.',
      fix: 'Revisa qué interfaces soporta el slot M.2.', slots: m2.map((d) => d.slot), parts: uniq(m2.map((d) => d.part.id)), effect: 'degraded', firmware: 'Warning: M.2 device not detected.' }));
  }
  const nc = byStatus('no-caddy');
  if (nc.length > 0) {
    add(make('storage', { code: 'DRIVE_NO_CADDY', severity: 'error', title: 'Drive en bay hot-swap sin caddy',
      detail: `${Ls(nc.map((d) => d.slot))} no tiene caddy.`,
      why: 'El caddy alinea el drive con los conectores del backplane, lo sujeta y lleva la luz de estado; sin él no hace contacto.',
      fix: 'Instala un caddy del tamaño del bay y monta el drive en él.', slots: nc.map((d) => d.slot), parts: uniq(nc.map((d) => d.part.id)), effect: 'degraded', firmware: 'Warning: Drive not detected in bay.' }));
  }
  const np = byStatus('no-port');
  if (np.length > 0) {
    add(make('storage', { code: 'DRIVE_NO_PORT', severity: 'error', title: 'No hay puerto para ese bay',
      detail: `${Ls(np.map((d) => d.slot))}: el controller no tiene puertos suficientes y el backplane no tiene expander.`,
      why: 'Cada drive necesita un puerto del controller (o un SAS expander que multiplique puertos). Un controller de 4 puertos solo atiende 4 bays.',
      fix: 'Usa un controller con más puertos o mueve el drive a un bay con puerto.', slots: np.map((d) => d.slot), parts: uniq(np.map((d) => d.part.id)), effect: 'degraded', firmware: 'Warning: Drive not detected - no controller port.' }));
  }
  if (a.platform.storage.bays.hotSwap) {
    const empty = a.slots.filter((s) => s.kind === 'bay' && !build.slots[s.id]).map((s) => s.id);
    if (empty.length > 0) {
      add(make('storage', { code: 'BAY_NO_BLANK', severity: 'warning', title: 'Bays vacíos sin filler',
        detail: `${empty.length} bay(s) vacíos sin blank: ${Ls(empty.slice(0, 4))}${empty.length > 4 ? '…' : ''}.`,
        why: 'Un hueco en el frente deja que el aire frío entre por ahí en lugar de pasar sobre los componentes (cortocircuito de aire) y deja entrar polvo.',
        fix: 'Pon un blank (filler) en cada bay sin drive.', slots: empty }));
    }
  }
  const unconf = a.drives.filter((d) => d.detected && d.role === 'unconfigured');
  if (unconf.length > 0) {
    add(make('storage', { code: 'DRIVES_UNCONFIGURED', severity: 'warning', title: 'Drives sin configurar en un RAID controller',
      detail: `${Ls(unconf.map((d) => d.slot))} están "unconfigured good".`,
      why: 'Un RAID controller no entrega a la OS los drives que no pertenecen a un virtual disk: hay que crear el array (o usar modo HBA/JBOD).',
      fix: 'Crea un virtual disk con esos drives o márcalos como hot spare.', slots: unconf.map((d) => d.slot), parts: uniq(unconf.map((d) => d.part.id)) }));
  }

  if (a.bootCandidates.length === 0 && build.os === null) {
    add(make('boot', { code: 'NO_BOOT_DEVICE', severity: 'error', title: 'No hay dispositivo de arranque',
      detail: 'El firmware no ve ningún drive, virtual disk ni boot card desde el cual arrancar.',
      why: 'Sin un volumen booteable el POST termina en "no boot device": puede ser un drive no detectado, un array sin crear o un cable faltante.',
      fix: 'Instala un drive de arranque (o crea el virtual disk) en un camino que el firmware vea.', effect: 'halt', firmware: 'Error: No bootable device found. Press any key to reboot.' }));
  } else if (build.os !== null && !a.bootDevice) {
    add(make('boot', { code: 'OS_VOLUME_MISSING', severity: 'error', title: 'No se encuentra el volumen del sistema operativo',
      detail: 'El sistema operativo estaba instalado en un volumen que el firmware ya no ve (array foreign, drive caído o controller distinto).',
      why: 'El boot loader vive en un volumen concreto; si el controller que lo administraba cambió o el array no está disponible, el firmware no lo encuentra.',
      fix: 'Recupera el volumen: importa la foreign configuration, repara el array o reconecta el controller.', effect: 'halt', firmware: 'Error: No bootable device found. Operating system not found.' }));
  }

  // ---- RAID -----------------------------------------------------------------------------------
  const driveByUid = new Map(a.drives.map((d) => [d.item.uid, d]));
  for (const s of a.vds) {
    const present = s.memberSlots.filter((m): m is SlotId => m !== null);
    const base = { slots: present };
    const name = `${s.vd.name} (RAID ${s.vd.level})`;
    if (!s.layout.ok) {
      add(make('storage', { ...base, code: 'RAID_INVALID_LAYOUT', severity: 'error', title: `${name}: layout inválido`, detail: s.layout.error ?? '', why: 'Cada nivel RAID exige un número mínimo (y a veces par) de drives.', fix: 'Elimina el array y créalo de nuevo con los drives correctos.', effect: 'degraded' }));
      continue;
    }
    const st: Record<string, [FindingCode, Severity, string, string]> = {
      degraded: ['RAID_VD_DEGRADED', 'warning', 'degradado', 'Opera con datos, pero sin (o con menos) redundancia: otro fallo puede perder todo.'],
      rebuilding: ['RAID_VD_REBUILDING', 'info', 'reconstruyéndose', 'El array vuelve a calcular los datos del drive nuevo; hasta que termine sigue vulnerable y más lento.'],
      failed: ['RAID_VD_FAILED', 'error', 'FALLIDO', 'Fallaron más drives de los que el nivel tolera: los datos del array se perdieron.'],
      foreign: ['RAID_VD_FOREIGN', 'error', 'foreign (pertenece a otro controller)', 'El metadata del array dice que lo creó otro controller; el controller actual no lo usa hasta que importes la configuración.'],
      offline: ['RAID_VD_OFFLINE', 'error', 'offline', 'El controller que ve los drives no está en modo RAID, o los drives no son alcanzables: el array no se presenta.'],
    };
    const entry = st[s.state];
    if (entry) {
      const [code, severity, word, why] = entry;
      const fixes: Record<string, string> = {
        RAID_VD_DEGRADED: 'Reemplaza el drive caído y lanza el rebuild.', RAID_VD_REBUILDING: 'Espera a que termine el rebuild antes de dar el servidor por sano.',
        RAID_VD_FAILED: 'Recrea el array y restaura desde backup.', RAID_VD_FOREIGN: 'Usa "import foreign configuration" en el controller.', RAID_VD_OFFLINE: 'Pon el controller en modo RAID y revisa los drives.',
      };
      add(make('storage', { ...base, code, severity, title: `${name} ${word}`, detail: `${s.vd.name} está ${word}.`, why, fix: fixes[code] ?? '', effect: 'degraded',
        firmware: code === 'RAID_VD_FOREIGN' ? 'Foreign configuration(s) found on adapter. Press F to import, C to clear.' : code === 'RAID_VD_DEGRADED' ? `Virtual Drive ${s.vd.name} is degraded.` : code === 'RAID_VD_FAILED' ? `Virtual Drive ${s.vd.name} is offline (failed).` : code === 'RAID_VD_REBUILDING' ? `Virtual Drive ${s.vd.name} rebuild in progress.` : `Virtual Drive ${s.vd.name} is not available.` }));
    }
    if (s.layout.wastedGb > 0) {
      add(make('storage', { ...base, code: 'RAID_MIXED_SIZES', severity: 'warning', title: `${name}: drives de distinto tamaño`,
        detail: `Se desperdician ${s.layout.wastedGb} GB porque cada miembro aporta solo lo que el más pequeño.`,
        why: 'Un array trata a todos los miembros como del tamaño del menor.', fix: 'Usa drives idénticos.', parts: [] }));
    }
    const members = s.vd.members.map((m) => driveByUid.get(m.uid)).filter((d): d is DriveFact => !!d);
    if (new Set(members.map((d) => d.part.media)).size > 1 || new Set(members.map((d) => d.part.interface)).size > 1) {
      add(make('storage', { ...base, code: 'RAID_MIXED_MEDIA', severity: 'warning', title: `${name}: mezcla tipos de drive`,
        detail: 'Hay HDD y SSD, o interfaces distintas, en el mismo array.',
        why: 'El array rinde como su miembro más lento y los tiempos de rebuild y los modos de falla son distintos.', fix: 'Usa el mismo tipo de drive en cada array.', slots: present }));
    }
    const ctrl = a.controllers.find((c) => c.id === s.controller);
    if ((s.vd.level === 5 || s.vd.level === 6) && ctrl?.part && ctrl.part.cacheProtection === 'none') {
      add(make('storage', { ...base, code: 'RAID_NO_CACHE_PROTECTION', severity: 'warning', title: `${name} sin cache protegida`,
        detail: `${ctrl.part.name} tiene ${ctrl.part.cacheMb ? `${ctrl.part.cacheMb} MB de cache sin protección contra pérdida de energía` : 'sin cache'}.`,
        why: 'La paridad escribe muchos bloques pequeños: sin cache write-back protegida (batería o flash) cada escritura es lenta, y con cache sin protección un corte de luz puede corromper el array.',
        fix: 'Usa un controller con cache flash-backed para RAID 5/6.', slots: present }));
    }
    if (s.vd.level === 5 && members.some((d) => d.part.media === 'HDD' && d.part.capacityGb >= 4000)) {
      const big = Math.max(...members.map((d) => d.part.capacityGb));
      add(make('storage', { ...base, code: 'RAID5_LARGE_DRIVES', severity: 'warning', title: `${name} con drives grandes`,
        detail: `El rebuild de un HDD de ${big} GB tarda ~${estimateRebuildHours(big, 'HDD')} h (regla práctica) y durante ese tiempo no hay redundancia.`,
        why: 'Con HDDs grandes la probabilidad de un error de lectura (URE) o de un segundo fallo durante el rebuild deja de ser despreciable.',
        fix: 'Para HDDs de 4 TB o más usa RAID 6 o RAID 10.', slots: present }));
    }
  }
  for (const h of build.raid.hotSpares) {
    const d = driveByUid.get(h.uid);
    if (!d) continue;
    const need = Math.max(0, ...build.raid.vds.filter((v) => v.controllerUid === h.controllerUid).flatMap((v) => v.members.map((m) => m.capacityGb)));
    if (d.part.capacityGb < need) {
      add(make('storage', { code: 'RAID_HOT_SPARE_TOO_SMALL', severity: 'warning', title: 'Hot spare demasiado pequeño',
        detail: `${L(d.slot)} (${d.part.capacityGb} GB) es menor que los miembros del array (${need} GB).`,
        why: 'Un reemplazo nunca puede ser más pequeño que el miembro al que sustituye: el array no cabría en él.', fix: 'Usa un hot spare igual o mayor que el miembro más grande.', slots: [d.slot], parts: [d.part.id] }));
    }
  }

  // ---- Power ----------------------------------------------------------------------------------
  const pw = a.power;
  const installedPsus = a.psus;
  if (installedPsus.length === 0) {
    add(make('power', { code: 'PSU_MISSING', severity: 'error', title: 'No hay fuente de poder', detail: 'No hay ninguna PSU instalada.',
      why: 'Sin PSU la placa no recibe energía ni siquiera para el BMC.', fix: 'Instala una PSU compatible con el chassis.', slots: a.slots.filter((s) => s.kind === 'psu').map((s) => s.id), effect: 'no-power', firmware: null }));
  }
  for (const p of installedPsus) {
    const base = { slots: [p.slot], parts: [p.part.id] };
    if (p.status === 'no-cord') {
      add(make('power', { ...base, code: 'POWER_CORD_DISCONNECTED', severity: workingPsus.length === 0 ? 'error' : 'warning', title: `${L(p.slot)} sin cable de poder`,
        detail: `La PSU está instalada pero sin cable de corriente.`,
        why: workingPsus.length === 0 ? 'Sin cable no llega energía: ni standby ni encendido.' : 'Una PSU sin cable no aporta redundancia: si cae la otra, el servidor se apaga.',
        fix: 'Conecta un cable de poder (idealmente a circuitos/PDUs distintos).', effect: workingPsus.length === 0 ? 'no-power' : 'none', firmware: workingPsus.length === 0 ? null : `BMC: Power Supply ${p.slot.split(':')[1]} - AC lost.` }));
    }
  }
  if (a.platform.psu.bays === 2 && installedPsus.length > 0) {
    const healthy = installedPsus.filter((p) => p.status === 'ok' || p.status === 'no-cord');
    if (healthy.length < 2) {
      add(make('power', { code: 'PSU_NO_REDUNDANCY', severity: 'warning', title: 'Sin redundancia de fuentes',
        detail: 'El chassis tiene dos bahías de PSU y solo una fuente sana.',
        why: 'Dos PSUs hot-plug permiten seguir funcionando si una falla o si pierdes un circuito eléctrico.',
        fix: 'Instala una segunda PSU idéntica y conecta cada una a una fuente de energía distinta.', slots: a.slots.filter((s) => s.kind === 'psu').map((s) => s.id), effect: 'none', firmware: 'BMC: Power Supply redundancy lost.' }));
    }
    const watt = uniq(installedPsus.map((p) => `${p.part.watts}-${p.part.efficiency}`));
    if (installedPsus.length === 2 && watt.length > 1) {
      add(make('power', { code: 'PSU_MISMATCH', severity: 'warning', title: 'PSUs distintas en el par redundante',
        detail: `${installedPsus.map((p) => p.part.name).join(' y ')}.`,
        why: 'Un par redundante debe ser idéntico: con potencias distintas la capacidad útil es la de la menor y el balance de carga no es parejo.',
        fix: 'Usa dos PSUs del mismo modelo.', slots: installedPsus.map((p) => p.slot), parts: uniq(installedPsus.map((p) => p.part.id)) }));
    }
  }
  for (const p of installedPsus) {
    if (p.part.watts > a.platform.psu.maxWatts) {
      add(make('power', { code: 'PSU_EXCEEDS_PLATFORM', severity: 'warning', title: 'PSU mayor que el límite de la plataforma',
        detail: `${p.part.name} es de ${p.part.watts} W y la plataforma admite hasta ${a.platform.psu.maxWatts} W.`,
        why: 'La plataforma limita la potencia por sus conectores y su backplane; la capacidad extra no se aprovecha y cuesta más.', fix: `Usa una PSU de hasta ${a.platform.psu.maxWatts} W.`, slots: [p.slot], parts: [p.part.id] }));
    }
  }
  if (a.platform.psu.form === 'hot-plug') {
    const open = a.slots.filter((s) => s.kind === 'psu' && !build.slots[s.id]).map((s) => s.id);
    if (open.length > 0 && installedPsus.length > 0) {
      add(make('power', { code: 'PSU_BAY_NO_BLANK', severity: 'warning', title: 'Bahía de PSU abierta',
        detail: `${Ls(open)} está vacía y sin filler.`,
        why: 'Una bahía abierta deja escapar el aire de los fans por la parte trasera (el aire no recorre el chassis) y expone contactos con tensión.',
        fix: 'Instala una segunda PSU o un filler de PSU.', slots: open }));
    }
  }
  if (pw.psu.installed > 0 && pw.psu.sizingW > 0) {
    if (pw.peakW > pw.psu.sizingW) {
      add(make('budget', { code: 'PSU_UNDERSIZED', severity: 'error', title: 'PSU por debajo del consumo máximo',
        detail: `Consumo pico estimado: ${Math.round(pw.peakW)} W; capacidad ${pw.psu.installed > 1 ? 'redundante ' : ''}de las fuentes: ${pw.psu.sizingW} W.`,
        why: 'Si el pico supera lo que las fuentes entregan, el servidor se apaga o se limita (power capping) cuando más se usa.',
        fix: `Usa PSUs de al menos ${pw.recommendedPsuW} W.`, slots: installedPsus.map((p) => p.slot), effect: pw.typicalW > pw.psu.sizingW ? 'halt' : 'degraded',
        firmware: pw.typicalW > pw.psu.sizingW ? 'Error: Power budget exceeded. System halted.' : 'Warning: Power capping enabled - PSU capacity below peak demand.' }));
    } else if ((pw.psu.margin ?? 1) < PSU_MIN_MARGIN) {
      add(make('budget', { code: 'PSU_LOW_MARGIN', severity: 'warning', title: 'Poco margen de potencia',
        detail: `Pico ${Math.round(pw.peakW)} W sobre ${pw.psu.sizingW} W: margen de ${Math.round((pw.psu.margin ?? 0) * 100)} % (mínimo recomendado 20 %).`,
        why: 'Regla práctica: la PSU no debería pasar del 80 % en el pico; con margen mayor trabaja más fría, más eficiente y tolera picos y envejecimiento.',
        fix: `Sube a una PSU de ${pw.recommendedPsuW} W o más.`, slots: installedPsus.map((p) => p.slot) }));
    }
    if (installedPsus.length === 2 && workingPsus.length >= 2 && pw.psu.redundancy === 'insufficient') {
      add(make('budget', { code: 'PSU_REDUNDANCY_INSUFFICIENT', severity: 'warning', title: 'La redundancia no alcanza',
        detail: `Si una PSU falla, la otra (${pw.psu.redundantW} W) no sostiene el pico de ${Math.round(pw.peakW)} W.`,
        why: 'Redundancia N+1 significa que UNA fuente debe poder sola con toda la carga; de lo contrario la segunda solo duplica el costo.',
        fix: 'Usa PSUs que individualmente cubran el pico.', slots: installedPsus.map((p) => p.slot), firmware: 'BMC: Power Supply redundancy insufficient for configured load.' }));
    }
  }

  // ---- Unseated / damaged parts ---------------------------------------------------------------
  for (const slot of a.slots) {
    const item = build.slots[slot.id];
    if (!item) continue;
    const part = findPart(item.partId) as Part | null;
    if (!part || part.category === 'thermal-paste' || part.category === 'blank') continue;
    if (item.seated && !item.damaged) continue;
    const isPsu = part.category === 'psu';
    let effect: PostEffect = 'degraded';
    let stage: PostStage = 'pci';
    switch (part.category) {
      case 'cpu': effect = slot.index === 1 ? 'no-post' : 'degraded'; stage = 'cpu'; break;
      case 'dimm': stage = 'memory'; break;
      case 'heatsink': effect = 'halt'; stage = 'cooling'; break;
      case 'psu': effect = workingPsus.length === 0 ? 'no-power' : 'none'; stage = 'power'; break;
      case 'drive': case 'caddy': stage = 'storage'; break;
      case 'fan': case 'shroud': effect = 'none'; stage = 'cooling'; break;
      default: break;
    }
    if (!item.seated) {
      add(make(stage, { code: 'PART_UNSEATED', severity: 'error', title: `${L(slot.id)}: pieza mal asentada`,
        detail: `${part.name} está en ${slot.label} pero no hizo contacto completo.`,
        why: 'Los conectores de un servidor necesitan insertarse a fondo y trabar los latches; un módulo a medias aparece y desaparece o directamente no se detecta.',
        fix: 'Apaga, desconecta, abre la tapa y reasienta la pieza hasta oír el clic.', slots: [slot.id], parts: [part.id], effect,
        firmware: isPsu ? 'BMC: Power Supply presence lost.' : `Warning: ${slot.label} device not detected (poor contact).` }));
    }
    if (item.damaged) {
      add(make(stage, { code: 'PART_DAMAGED', severity: 'error', title: `${L(slot.id)}: pieza dañada`,
        detail: `${part.name} en ${slot.label} está dañada${item.damageCause === 'esd' ? ' (probablemente por una descarga electrostática)' : item.damageCause === 'live-power' ? ' (manipulada con tensión)' : ''}.`,
        why: 'Una pieza dañada puede dar fallas intermitentes o morir del todo; el daño por ESD no se ve ni se siente.',
        fix: 'Reemplaza la pieza por una nueva, trabajando con pulsera antiestática y sin energía.', slots: [slot.id], parts: [part.id], effect,
        firmware: isPsu ? 'BMC: Power Supply failure detected.' : `Error: ${slot.label} failure detected.` }));
    }
  }

  // ---- Workplace ------------------------------------------------------------------------------
  const wp = build.workplace;
  const standby = workingPsus.length > 0 || a.psus.some((p) => p.item.seated && !p.item.damaged && wp.cords.includes(p.slot));
  if (wp.coverOpen && wp.powerOn) {
    add(make('cooling', { code: 'COVER_OPEN_RUNNING', severity: 'warning', title: 'Tapa abierta con el servidor encendido',
      detail: 'El servidor funciona sin tapa.', why: 'La tapa cierra el túnel de aire: sin ella el aire no recorre CPUs y DIMMs, los fans se aceleran y hay riesgo mecánico y eléctrico.',
      fix: 'Cierra la tapa; si debes abrirla, apaga primero.', firmware: 'BMC: Chassis intrusion detected.' }));
  } else if (wp.coverOpen && standby) {
    add(make('power', { code: 'STANDBY_POWER_COVER_OPEN', severity: 'warning', title: 'Tapa abierta con cable de poder conectado',
      detail: 'Aunque está apagado, la placa tiene standby power.', why: 'El BMC y los rieles de standby siguen energizados: insertar o quitar piezas así puede dañarlas o dañar la placa.', fix: 'Desconecta todos los cables de poder antes de tocar componentes internos.' }));
  } else if (wp.coverOpen) {
    add(make('power', { code: 'COVER_OPEN', severity: 'info', title: 'Tapa abierta', detail: 'El chassis está abierto.', why: 'Es normal mientras trabajas; recuerda cerrarla antes de dejar el servidor en operación.', fix: 'Cierra la tapa al terminar.' }));
  }
  if (wp.coverOpen && !wp.esdStrap) {
    add(make('power', { code: 'ESD_STRAP_OFF', severity: 'warning', title: 'Trabajas sin pulsera antiestática',
      detail: 'Tienes el chassis abierto sin la pulsera ESD conectada.', why: 'Una persona puede acumular miles de voltios que no siente y que sí destruyen circuitos integrados.', fix: 'Ponte la pulsera y conéctala a una parte metálica del chassis.' }));
  }

  return out.sort(
    (x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] || STAGE_ORDER.indexOf(x.stage) - STAGE_ORDER.indexOf(y.stage) || x.code.localeCompare(y.code),
  );
}

export const hasFinding = (findings: readonly Finding[], code: FindingCode): boolean => findings.some((f) => f.code === code);
export const findingsOf = (findings: readonly Finding[], ...codes: FindingCode[]): Finding[] => findings.filter((f) => codes.includes(f.code));
export const errorsOf = (findings: readonly Finding[]): Finding[] => findings.filter((f) => f.severity === 'error');

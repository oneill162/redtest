import { analyze } from './analysis';
import type { Analysis } from './analysis';
import { play } from './actions';
import { assemble, blueprintActions } from './blueprint';
import type { Blueprint } from './blueprint';
import { buildCost, createBuild, newPartsCost } from './build';
import { formatCapacity } from './raidMath';
import { simulatePost } from './post';
import { validateBuild } from './validate';
import type { Action, BuildState, Finding, FindingCode, PlatformId, PostResult } from './types';

/**
 * Work orders: realistic requests with a brief, constraints, a budget and a validator that returns a checklist
 * (met / unmet + explanation) and a score. Every order ships its own reference `solution` (a list of actions
 * applied to `start()`), which the tests replay to prove that the order can be passed.
 */

export interface WorkOrderContext {
  build: BuildState;
  analysis: Analysis;
  findings: Finding[];
  post: PostResult;
  cost: number;
  budget: number;
}

export interface Requirement {
  id: string;
  label: string;
  /** The reason the client asks for it (shown with the result, met or not). */
  why: string;
  required: boolean;
  weight: number;
  check: (ctx: WorkOrderContext) => { met: boolean; detail: string };
}

export interface WorkOrder {
  id: string;
  title: string;
  /** 1 (first build) … 5 (several constraints interact). */
  difficulty: 1 | 2 | 3 | 4 | 5;
  client: string;
  /** What the client asks for, in their words. */
  brief: string;
  /** Hard facts the learner must respect (shown as a list). */
  constraints: string[];
  platformId: PlatformId;
  /** Budget in créditos. `new-parts`: only parts added to the starting machine count (upgrades). */
  budget: number;
  budgetBasis: 'total' | 'new-parts';
  /** Starting machine: a bare chassis, or an existing server for upgrades. */
  start: () => BuildState;
  requirements: Requirement[];
  /** Actions that, applied to `start()`, pass the order. */
  solution: () => Action[];
  tips: string[];
}

export interface RequirementResult {
  id: string;
  label: string;
  why: string;
  required: boolean;
  weight: number;
  met: boolean;
  detail: string;
}

export interface WorkOrderReport {
  orderId: string;
  items: RequirementResult[];
  /** 0..100, weighted share of met requirements. */
  score: number;
  /** Every required item met. */
  passed: boolean;
  cost: number;
  budget: number;
  outcome: PostResult['outcome'];
}

// ---------------------------------------------------------------------------------------------
// Requirement builders
// ---------------------------------------------------------------------------------------------

const req = (id: string, label: string, why: string, check: Requirement['check'], opts: { required?: boolean; weight?: number } = {}): Requirement => ({
  id, label, why, check, required: opts.required ?? true, weight: opts.weight ?? 2,
});

const fmt = formatCapacity;

const GENERIC: Requirement[] = [
  req('delivered', 'Servidor entregado: tapa cerrada y encendido', 'Un servidor se entrega funcionando y cerrado; con la tapa abierta se recalienta.', (c) => ({
    met: !c.build.workplace.coverOpen && c.build.workplace.powerOn,
    detail: c.build.workplace.coverOpen ? 'La tapa sigue abierta.' : c.build.workplace.powerOn ? 'Cerrado y encendido.' : 'El servidor está apagado.',
  })),
  req('post', 'Pasa el POST sin detenerse', 'Si no llega a arrancar, nada más importa.', (c) => ({
    met: c.post.outcome === 'booted-clean' || c.post.outcome === 'booted-warnings',
    detail: c.post.diagnosis ? `Resultado: ${c.post.outcome}. Causa: ${c.post.diagnosis.title}.` : `Resultado: ${c.post.outcome}.`,
  })),
  req('no-errors', 'Sin errores de configuración', 'Un error de validación es algo que no funciona o no es soportado.', (c) => {
    const errs = c.findings.filter((f) => f.severity === 'error');
    return { met: errs.length === 0, detail: errs.length ? errs.map((f) => f.title).join('; ') : 'Sin errores.' };
  }),
  req('budget', 'Dentro del presupuesto', 'El cliente tiene un tope; una buena configuración lo respeta.', (c) => ({
    met: c.cost <= c.budget, detail: `Costo ${c.cost} de ${c.budget} créditos.`,
  })),
  req('no-damage', 'Sin piezas dañadas', 'Una pieza dañada es plata perdida y una falla futura.', (c) => ({
    met: c.build.stats.damagedParts === 0 && !Object.values(c.build.slots).some((i) => i.damaged),
    detail: c.build.stats.damagedParts === 0 ? 'Ninguna pieza se dañó.' : `${c.build.stats.damagedParts} pieza(s) dañada(s) por manipulación insegura.`,
  })),
  req('safety', 'Trabajaste con seguridad (ESD y sin energía)', 'La pulsera y el cable desconectado son el hábito que evita daños latentes.', (c) => ({
    met: c.build.stats.esdViolations === 0 && c.build.stats.liveWorkViolations === 0,
    detail: `${c.build.stats.esdViolations} manipulación(es) sin pulsera, ${c.build.stats.liveWorkViolations} con energía presente.`,
  }), { required: false, weight: 1 }),
];

const bootCandidate = (c: WorkOrderContext) => c.analysis.bootDevice;

const ecc = (minGb: number): Requirement =>
  req('memory-ecc', `Al menos ${minGb} GB de memoria ECC`, 'ECC corrige errores de un bit: en un servidor que corre meses es lo normal, no un lujo.', (c) => ({
    met: c.analysis.memory.usableGb >= minGb && c.analysis.memory.ecc,
    detail: `${c.analysis.memory.usableGb} GB utilizables, ECC ${c.analysis.memory.ecc ? 'activo' : 'inactivo'}.`,
  }));

const memoryBalanced = (): Requirement =>
  req('memory-balanced', 'Memoria balanceada entre channels', 'Channels desiguales o mal poblados bajan el ancho de banda de memoria.', (c) => {
    const bad = c.findings.filter((f) => ['MEM_UNBALANCED', 'MEM_ORDER', 'MEM_CPU_ASYMMETRIC', 'MEM_CPU_NO_DIMMS', 'MEM_MIXED_TYPES'].includes(f.code));
    return { met: bad.length === 0, detail: bad.length ? bad.map((f) => f.title).join('; ') : 'Población ordenada y simétrica.' };
  });

const redundantPsu = (): Requirement =>
  req('psu-redundant', 'Fuentes redundantes que sostienen el pico', 'Con N+1, una PSU sola debe poder con toda la carga; así sobrevives a una falla.', (c) => {
    const p = c.analysis.power.psu;
    const working = c.analysis.psus.filter((x) => x.working).length;
    return { met: working >= 2 && p.redundancy === 'redundant', detail: `${working} PSU activas; pico ${Math.round(c.analysis.power.peakW)} W vs ${p.redundantW} W con una sola.` };
  });

const mirroredBoot = (): Requirement =>
  req('boot-mirrored', 'Sistema operativo en un volumen con redundancia', 'Si el único drive de arranque muere, el servidor queda caído hasta reinstalar.', (c) => {
    const b = bootCandidate(c);
    return { met: !!b && c.build.os !== null && b.faultTolerance >= 1, detail: b ? `Arranca de ${b.label} (tolera ${b.faultTolerance} falla/s).` : 'No hay un volumen de arranque con el OS instalado.' };
  });

const vdRequirement = (id: string, label: string, why: string, levels: number[], minUsableGb: number): Requirement =>
  req(id, label, why, (c) => {
    const vds = c.analysis.vds;
    const ok = vds.find((v) => levels.includes(v.vd.level) && v.state === 'optimal' && v.layout.usableGb >= minUsableGb);
    return {
      met: !!ok,
      detail: ok ? `${ok.vd.name}: RAID ${ok.vd.level}, ${fmt(ok.layout.usableGb)} útiles.` : vds.length ? `Arrays: ${vds.map((v) => `RAID ${v.vd.level} ${fmt(v.layout.usableGb)} (${v.state})`).join(', ')}.` : 'No hay ningún virtual disk creado.',
    };
  });

const osOnVd = (): Requirement =>
  req('os-on-vd', 'Sistema operativo instalado sobre el array', 'El OS debe quedar protegido por la misma redundancia que los datos.', (c) => ({
    met: c.build.os?.kind === 'vd' && bootCandidate(c) !== null, detail: c.build.os ? 'OS instalado.' : 'Todavía no hay sistema operativo instalado.',
  }));

const osInstalled = (): Requirement =>
  req('os', 'Sistema operativo instalado y arrancable', 'Sin OS el servidor no presta ningún servicio.', (c) => ({ met: c.build.os !== null && bootCandidate(c) !== null, detail: c.build.os && bootCandidate(c) ? 'OS instalado.' : 'Falta instalar el OS en un dispositivo de arranque.' }));

const noFinding = (id: string, label: string, why: string, codes: FindingCode[], required = true): Requirement =>
  req(id, label, why, (c) => {
    const hit = c.findings.filter((f) => codes.includes(f.code));
    return { met: hit.length === 0, detail: hit.length ? hit.map((f) => f.title).join('; ') : 'Correcto.' };
  }, { required });

const coresAtLeast = (n: number): Requirement =>
  req('cores', `Al menos ${n} cores físicos`, 'La carga que describe el cliente necesita ese cómputo.', (c) => {
    const cores = c.analysis.cpus.filter((x) => x.working && x.part).reduce((acc, x) => acc + (x.part?.cores ?? 0), 0);
    return { met: cores >= n, detail: `${cores} cores funcionando.` };
  });

const nicSpeed = (gbe: number, ports: number): Requirement =>
  req('nic', `Al menos ${ports} puerto(s) de ${gbe} GbE (además de los onboard)`, 'El tráfico de la aplicación necesita más ancho de banda que los puertos de 1 GbE de la placa.', (c) => {
    const nics = c.post.inventory.nics.filter((n) => n.slot !== 'onboard' && n.speedGbe >= gbe);
    const n = nics.reduce((acc, x) => acc + x.ports, 0);
    return { met: n >= ports, detail: `${n} puerto(s) de ${gbe} GbE o más detectados.` };
  });

// ---------------------------------------------------------------------------------------------
// Work orders
// ---------------------------------------------------------------------------------------------

const BP: Record<string, Blueprint> = {
  fileServer: {
    platform: 'tower-entry', cpus: ['cpu-1200-4c'], heatsink: 'hs-1200-std',
    dimms: [{ part: 'dimm-ddr4-udimm-ecc-16', cpu: 1, count: 2 }],
    cards: [{ slot: 'pcie:1', part: 'raid-entry-4i' }],
    drives: [{ bay: 1, part: 'hdd-lff-sata-4tb' }, { bay: 2, part: 'hdd-lff-sata-4tb' }],
    cable: 'pcie:1', psus: ['psu-fixed-300-bronze'],
    raid: [{ controller: 'pcie:1', level: 1, bays: [1, 2], name: 'Datos' }], os: { vd: 0 },
  },
  netBasic: {
    platform: 'tower-entry', cpus: ['cpu-1200-4c'], heatsink: 'hs-1200-std',
    dimms: [{ part: 'dimm-ddr4-udimm-ecc-8', cpu: 1, count: 2 }],
    m2: [{ slot: 'm2:1', part: 'ssd-m2-nvme-480gb' }], psus: ['psu-fixed-300-bronze'], os: { drive: 'm2:1' },
  },
  virtHost: {
    platform: 'rack-1u', cpus: ['cpu-4677-12c', 'cpu-4677-12c'], heatsink: 'hs-4677-1u',
    dimms: [{ part: 'dimm-ddr5-rdimm-32', cpu: 1, count: 4 }, { part: 'dimm-ddr5-rdimm-32', cpu: 2, count: 4 }],
    cards: [{ slot: 'pcie:1', part: 'boot-m2-mirror' }, { slot: 'ocp:1', part: 'ocp-10g-2p-sfp' }],
    psus: ['psu-hp-800-plat', 'psu-hp-800-plat'], os: 'boot-card',
  },
  database: {
    platform: 'rack-1u', cpus: ['cpu-4677-24c'], heatsink: 'hs-4677-1u',
    dimms: [{ part: 'dimm-ddr5-rdimm-16', cpu: 1, count: 8 }],
    cards: [{ slot: 'pcie:1', part: 'boot-m2-mirror' }],
    drives: [{ bay: 5, part: 'ssd-u2-nvme-1600gb' }, { bay: 6, part: 'ssd-u2-nvme-1600gb' }],
    psus: ['psu-hp-800-plat', 'psu-hp-800-plat'], os: 'boot-card',
  },
  backup: {
    platform: 'rack-2u', cpus: ['cpu-3647-10c'], heatsink: 'hs-3647-2u',
    dimms: [{ part: 'dimm-ddr4-rdimm-16', cpu: 1, count: 6 }],
    cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }, { slot: 'pcie:3', part: 'boot-m2-mirror' }],
    drives: Array.from({ length: 9 }, (_, i) => ({ bay: i + 1, part: 'hdd-lff-sas-8tb' })),
    cable: 'pcie:2', psus: ['psu-hp-550-plat', 'psu-hp-550-plat'],
    raid: [{ controller: 'pcie:2', level: 6, bays: [1, 2, 3, 4, 5, 6, 7, 8], spares: [9], name: 'Backups' }], os: 'boot-card',
  },
  memBase: {
    platform: 'rack-2u', cpus: ['cpu-3647-10c'], heatsink: 'hs-3647-2u',
    dimms: [{ part: 'dimm-ddr4-rdimm-32', cpu: 1, count: 6 }],
    drives: [{ bay: 1, part: 'ssd-sff-sata-480gb' }], psus: ['psu-hp-550-plat', 'psu-hp-550-plat'], os: { drive: 'bay:1' },
  },
  branchDc: {
    platform: 'rack-1u', cpus: ['cpu-4677-12c'], heatsink: 'hs-4677-1u',
    dimms: [{ part: 'dimm-ddr5-rdimm-16', cpu: 1, count: 4 }],
    cards: [{ slot: 'pcie:1', part: 'raid-entry-4i' }],
    drives: [{ bay: 1, part: 'ssd-sff-sata-480gb' }, { bay: 2, part: 'ssd-sff-sata-480gb' }],
    cable: 'pcie:1', psus: ['psu-hp-550-plat', 'psu-hp-550-plat'],
    raid: [{ controller: 'pcie:1', level: 1, bays: [1, 2], name: 'Sistema' }], os: { vd: 0 },
  },
  ha: {
    platform: 'rack-2u', cpus: ['cpu-3647-16c', 'cpu-3647-16c'], heatsink: 'hs-3647-2u',
    dimms: [{ part: 'dimm-ddr4-rdimm-32', cpu: 1, count: 6 }, { part: 'dimm-ddr4-rdimm-32', cpu: 2, count: 6 }],
    cards: [{ slot: 'pcie:1', part: 'nic-25g-2p-sfp28' }, { slot: 'pcie:4', part: 'nic-25g-2p-sfp28' }, { slot: 'pcie:3', part: 'boot-m2-mirror' }],
    psus: ['psu-hp-800-plat', 'psu-hp-800-plat'], os: 'boot-card',
  },
};

/** Upgrade scenario: a running 2U with 192 GB, to be taken to 384 GB without breaking channel balance. */
const memoryUpgradeBase = (): BuildState => assemble(BP.memBase as Blueprint);

const memoryUpgradeSolution = (): Action[] => [
  { type: 'press-power' },
  { type: 'disconnect-power', slot: 'psu:1' },
  { type: 'disconnect-power', slot: 'psu:2' },
  { type: 'set-esd-strap', on: true },
  { type: 'open-cover' },
  ...['A7', 'A8', 'A9', 'A10', 'A11', 'A12'].map((l): Action => ({ type: 'install', slot: `dimm:${l}`, part: 'dimm-ddr4-rdimm-32' })),
  { type: 'close-cover' },
  { type: 'connect-power', slot: 'psu:1' },
  { type: 'connect-power', slot: 'psu:2' },
  { type: 'press-power' },
];

export const WORK_ORDERS: readonly WorkOrder[] = [
  {
    id: 'servidor-red-minimo', title: 'Servidor mínimo para DHCP, DNS y impresión', difficulty: 1,
    client: 'Papelería con 6 equipos',
    brief: 'Necesitamos un servidor pequeño que dé DHCP, DNS interno y comparta una impresora. Que sea confiable pero barato; no guardamos datos importantes allí.',
    constraints: ['Presupuesto máximo: 1 000 créditos (chasis incluido).', 'Memoria ECC de al menos 8 GB.', 'Arranque desde un SSD.'],
    platformId: 'tower-entry', budget: 1000, budgetBasis: 'total',
    start: () => createBuild('tower-entry'),
    requirements: [
      ecc(8),
      req('boot-ssd', 'Arranca desde un SSD', 'Un SSD arranca y responde mucho más rápido que un HDD y no tiene piezas móviles.', (c) => {
        const b = bootCandidate(c);
        const d = c.analysis.drives.find((x) => x.detected && b?.ref.kind === 'drive' && x.item.uid === b.ref.uid);
        return { met: d?.part.media === 'SSD', detail: d ? `Arranca de ${d.part.name}.` : 'No hay un drive SSD de arranque.' };
      }),
      osInstalled(),
      req('psu-margin', 'PSU con al menos 20 % de margen', 'Margen de potencia: la fuente trabaja fría y absorbe picos.', (c) => ({ met: (c.analysis.power.psu.margin ?? 0) >= 0.2, detail: `Margen ${Math.round((c.analysis.power.psu.margin ?? 0) * 100)} %.` })),
    ],
    solution: () => blueprintActions(BP.netBasic as Blueprint),
    tips: ['El tower trae 2 NICs de 1 GbE: no necesitas tarjeta de red.', 'El slot M.2 del tower acepta NVMe y SATA.', 'Un solo CPU de 4 cores sobra para estos servicios.'],
  },
  {
    id: 'oficina-archivos', title: 'File server de oficina con almacenamiento tolerante a fallas', difficulty: 2,
    client: 'Estudio contable de 12 personas',
    brief: 'Guardamos los expedientes de los clientes en un solo servidor. Si un disco se daña no podemos perder nada ni parar un día. El presupuesto es ajustado.',
    constraints: ['Presupuesto máximo: 1 500 créditos.', 'Al menos 3,5 TB útiles con tolerancia a la falla de un drive.', 'Memoria ECC de al menos 16 GB.', 'Sistema operativo dentro del array.'],
    platformId: 'tower-entry', budget: 1500, budgetBasis: 'total', start: () => createBuild('tower-entry'),
    requirements: [
      ecc(16),
      vdRequirement('raid', 'Array RAID con redundancia y ≥ 3,5 TB útiles', 'RAID 1/5/6/10 tolera la falla de un drive; RAID 0 no.', [1, 5, 6, 10], 3500),
      osOnVd(),
      noFinding('raid-clean', 'Array sin advertencias de tamaño o tipo', 'Mezclar tamaños o tipos desperdicia capacidad o rendimiento.', ['RAID_MIXED_SIZES', 'RAID_MIXED_MEDIA', 'RAID5_LARGE_DRIVES'], false),
    ],
    solution: () => blueprintActions(BP.fileServer as Blueprint),
    tips: ['La placa del tower no tiene RAID por hardware: necesitas una tarjeta controller y cablear los bays a ella.', 'RAID 1 con dos drives de 4 TB deja 4 TB útiles.', 'El RAID creado se hace con el servidor encendido (utilidad del controller).'],
  },
  {
    id: 'sucursal-dc', title: 'Domain controller de sucursal con SSDs en espejo', difficulty: 3,
    client: 'Cadena de farmacias (sucursal nueva)',
    brief: 'Cada sucursal necesita su propio servidor de autenticación y archivos locales. Debe seguir funcionando aunque falle una fuente o un disco.',
    constraints: ['Presupuesto máximo: 4 000 créditos.', 'SSDs SATA en RAID 1 con el sistema operativo.', 'Fuentes redundantes.', 'Al menos 32 GB de memoria ECC.'],
    platformId: 'rack-1u', budget: 4000, budgetBasis: 'total', start: () => createBuild('rack-1u'),
    requirements: [
      ecc(32),
      vdRequirement('raid1', 'RAID 1 optimal', 'El espejo mantiene el servidor vivo si un SSD falla.', [1], 400),
      osOnVd(),
      redundantPsu(),
      req('ssd-only', 'Todos los drives del array son SSD', 'El cliente pidió SSD por velocidad de arranque y silencio.', (c) => {
        const v = c.analysis.vds[0];
        const members = v ? c.analysis.drives.filter((d) => v.vd.members.some((m) => m.uid === d.item.uid)) : [];
        return { met: members.length > 0 && members.every((d) => d.part.media === 'SSD'), detail: members.map((d) => d.part.name).join(', ') || 'Sin array.' };
      }),
    ],
    solution: () => blueprintActions(BP.branchDc as Blueprint),
    tips: ['El 1U ya trae dos bahías de PSU: ocúpalas con fuentes idénticas.', 'Los bays vacíos van tapados con blanks.', 'En 1U las tarjetas deben ser low-profile.'],
  },
  {
    id: 'memoria-sin-romper-balance', title: 'Ampliar la memoria sin romper el balance de channels', difficulty: 3,
    client: 'Área de TI de una clínica',
    brief: 'Tenemos un servidor en producción con 192 GB. Nos pidieron llegar a 384 GB en una ventana de mantenimiento. Compra solo lo necesario y no dañes nada.',
    constraints: ['Presupuesto máximo (solo piezas nuevas): 900 créditos.', '384 GB totales.', 'Mismo tipo de DIMM, orden de población correcto.', 'Dejar el servidor encendido al terminar.'],
    platformId: 'rack-2u', budget: 900, budgetBasis: 'new-parts', start: memoryUpgradeBase,
    requirements: [
      req('memory-384', '384 GB de memoria utilizable', 'Es el objetivo de la ampliación.', (c) => ({ met: c.analysis.memory.usableGb >= 384, detail: `${c.analysis.memory.usableGb} GB utilizables.` })),
      memoryBalanced(),
      noFinding('same-kind', 'Un solo tipo de módulo (sin mezclar RDIMM y LRDIMM)', 'RDIMM y LRDIMM no se pueden mezclar.', ['MEM_MIXED_TYPES', 'MEM_TYPE_UNSUPPORTED']),
      req('uniform', 'Todos los módulos iguales', 'Módulos de distinta capacidad dejan channels desiguales.', (c) => {
        const sizes = new Set(c.analysis.memory.dimms.map((d) => d.part.id));
        return { met: sizes.size === 1, detail: `${sizes.size} modelo(s) de DIMM distintos.` };
      }, { required: false }),
    ],
    solution: memoryUpgradeSolution,
    tips: ['Cada CPU de este servidor tiene 6 channels con 2 slots cada uno: A1–A6 son el primer slot de cada channel.', 'Apaga, desconecta los dos cables y usa la pulsera antes de abrir.', 'Con 2 DIMMs por channel la velocidad baja a 2666 MT/s: es normal.'],
  },
  {
    id: 'backup-raid6', title: 'Repositorio de backups con RAID 6 y hot spare', difficulty: 3,
    client: 'Universidad (área de infraestructura)',
    brief: 'Necesitamos 40 TB o más para guardar copias de seguridad. Preferimos perder capacidad antes que datos: que aguante dos discos caídos y se repare solo.',
    constraints: ['Presupuesto máximo: 6 500 créditos.', 'Al menos 40 TB útiles.', 'RAID 6 con un hot spare.', 'El sistema operativo en un volumen aparte (no en el array de datos).'],
    platformId: 'rack-2u', budget: 6500, budgetBasis: 'total', start: () => createBuild('rack-2u'),
    requirements: [
      vdRequirement('raid6', 'Array RAID 6 optimal con ≥ 40 TB útiles', 'Con HDDs grandes el rebuild dura muchas horas: la doble paridad cubre un segundo fallo durante ese tiempo.', [6], 40000),
      req('hot-spare', 'Hay un hot spare asignado', 'El hot spare inicia el rebuild automáticamente sin esperar a que alguien lo note.', (c) => ({ met: c.analysis.drives.some((d) => d.role === 'hot-spare'), detail: c.analysis.drives.some((d) => d.role === 'hot-spare') ? 'Hot spare asignado.' : 'Ningún drive está como hot spare.' })),
      req('os-separate', 'OS fuera del array de datos', 'Separar el OS evita que una reinstalación toque los backups.', (c) => ({ met: c.build.os !== null && c.build.os.kind !== 'vd' && bootCandidate(c) !== null, detail: c.build.os ? `OS en ${c.build.os.kind}.` : 'Sin OS instalado.' })),
      noFinding('cache', 'Controller con cache protegida', 'RAID 6 escribe doble paridad: sin cache protegida las escrituras son lentas o inseguras.', ['RAID_NO_CACHE_PROTECTION', 'RAID_HOT_SPARE_TOO_SMALL']),
    ],
    solution: () => blueprintActions(BP.backup as Blueprint),
    tips: ['Necesitas un controller RAID con puertos para 8 drives y cache flash-backed.', 'El 2U tiene SAS expander: puedes tener más bays que puertos.', 'Un hot spare debe ser igual o mayor que los miembros.'],
  },
  {
    id: 'host-virtualizacion', title: 'Host de virtualización con fuentes redundantes y 10 GbE', difficulty: 4,
    client: 'Empresa de logística (centro de datos propio)',
    brief: 'Vamos a correr unas 20 máquinas virtuales en este servidor. Necesita mucho cómputo, memoria, red de 10 GbE para el tráfico de VMs y no puede caerse por una sola fuente.',
    constraints: ['Presupuesto máximo: 6 500 créditos.', 'Al menos 24 cores y 256 GB de ECC en las dos CPUs.', 'Al menos 2 puertos de 10 GbE adicionales.', 'Fuentes redundantes N+1.', 'Sistema operativo en un boot mirror.'],
    platformId: 'rack-1u', budget: 6500, budgetBasis: 'total', start: () => createBuild('rack-1u'),
    requirements: [
      coresAtLeast(24), ecc(256), memoryBalanced(), nicSpeed(10, 2), redundantPsu(), mirroredBoot(),
      noFinding('cards', 'Tarjetas en slots que funcionan', 'Un slot cuya CPU no está instalada no funciona.', ['CARD_NO_CPU', 'CARD_TOO_TALL'], true),
    ],
    solution: () => blueprintActions(BP.virtHost as Blueprint),
    tips: ['Cada CPU tiene su propia memoria: reparte los DIMMs por igual entre los dos.', 'El slot OCP 3.0 evita ocupar un PCIe.', 'Dos PSUs de 800 W: cada una sola sostiene el pico.'],
  },
  {
    id: 'base-datos-nvme', title: 'Servidor de base de datos con almacenamiento NVMe', difficulty: 4,
    client: 'Fintech (base transaccional)',
    brief: 'La base de datos hace muchísimas escrituras pequeñas: necesitamos NVMe. El motor usa mucha memoria, así que queremos todos los channels poblados. El sistema debe poder arrancar aunque falle un disco.',
    constraints: ['Presupuesto máximo: 6 500 créditos.', 'Al menos 2 drives NVMe U.2 detectados.', '128 GB de ECC con todos los channels de memoria poblados.', 'Fuentes redundantes.', 'Boot con redundancia.'],
    platformId: 'rack-1u', budget: 6500, budgetBasis: 'total', start: () => createBuild('rack-1u'),
    requirements: [
      req('nvme', 'Al menos 2 drives NVMe detectados', 'NVMe habla PCIe directo a la CPU: latencias muy bajas para una base de datos.', (c) => {
        const n = c.analysis.drives.filter((d) => d.detected && d.part.interface === 'NVMe' && d.part.form === 'U.2').length;
        return { met: n >= 2, detail: `${n} drive(s) NVMe U.2 detectados.` };
      }),
      ecc(128),
      req('channels', 'Los 8 channels de la CPU poblados', 'Cada channel adicional suma ancho de banda de memoria: con 8 DIMMs se usa todo el controller.', (c) => {
        const p = c.analysis.memory.perCpu.find((x) => x.cpu === 1);
        return { met: p?.channelsUsed === c.analysis.platform.memory.channelsPerCpu && !!p?.channelsEqual, detail: `${p?.channelsUsed ?? 0} de ${c.analysis.platform.memory.channelsPerCpu} channels, ${p?.channelsEqual ? 'iguales' : 'desiguales'}.` };
      }),
      redundantPsu(), mirroredBoot(),
      noFinding('nvme-bays', 'NVMe en bays con soporte NVMe', 'Solo los bays marcados NVMe llevan lanes PCIe.', ['DRIVE_NVME_NO_BAY', 'DRIVE_NO_CADDY']),
    ],
    solution: () => blueprintActions(BP.database as Blueprint),
    tips: ['En este 1U los bays 5 a 8 aceptan NVMe.', 'Un hot-swap necesita su caddy.', 'Para el boot mirrored sin gastar bays, usa la boot card M.2.'],
  },
  {
    id: 'app-alta-disponibilidad', title: 'Servidor de aplicaciones de alta disponibilidad con 25 GbE', difficulty: 5,
    client: 'Banco regional (servicio de pagos)',
    brief: 'El servicio de pagos no admite caídas. Dos CPUs, memoria simétrica, dos tarjetas de red de 25 GbE para que el servidor siga conectado si se pierde una de ellas o un CPU, fuentes redundantes y boot mirrored.',
    constraints: ['Presupuesto máximo: 8 500 créditos.', 'Dos CPUs idénticas y memoria simétrica (≥ 256 GB).', 'Dos tarjetas de 25 GbE, cada una en un slot de un CPU distinto.', 'Fuentes redundantes N+1.', 'Boot mirrored.'],
    platformId: 'rack-2u', budget: 8500, budgetBasis: 'total', start: () => createBuild('rack-2u'),
    requirements: [
      coresAtLeast(32), ecc(256), memoryBalanced(), nicSpeed(25, 4), redundantPsu(), mirroredBoot(),
      req('nic-domains', 'Las tarjetas de red cuelgan de CPUs distintos', 'Si cada NIC depende de un CPU distinto, perder uno no deja al servidor sin red.', (c) => {
        const cpus = new Set(c.analysis.cards.filter((x) => x.detected && x.part.category === 'nic' && x.part.speedGbe >= 25).map((x) => x.info.cpu));
        return { met: cpus.size >= 2, detail: `Las NICs de 25 GbE dependen de ${cpus.size} CPU(s) distinto(s).` };
      }),
    ],
    solution: () => blueprintActions(BP.ha as Blueprint),
    tips: ['En el 2U los slots 1–3 dependen del CPU 1 y los 4–6 del CPU 2.', 'La memoria de cada CPU debe ser idéntica.', 'Los slots 3 y 6 son low-profile.'],
  },
];

export function getWorkOrder(id: string): WorkOrder | null {
  return WORK_ORDERS.find((o) => o.id === id) ?? null;
}

/** Cost counted against the budget of an order. */
export function orderCost(order: WorkOrder, build: BuildState): number {
  return order.budgetBasis === 'new-parts' ? newPartsCost(build, order.start()) : buildCost(build);
}

/** Checklist + score of a build against an order. */
export function validateWorkOrder(order: WorkOrder, build: BuildState): WorkOrderReport {
  const analysis = analyze(build);
  const findings = validateBuild(build, analysis);
  const post = simulatePost(build, analysis, findings);
  const ctx: WorkOrderContext = { build, analysis, findings, post, cost: orderCost(order, build), budget: order.budget };
  const items: RequirementResult[] = [...order.requirements, ...GENERIC].map((r) => {
    const res = r.check(ctx);
    return { id: r.id, label: r.label, why: r.why, required: r.required, weight: r.weight, met: res.met, detail: res.detail };
  });
  const total = items.reduce((a, i) => a + i.weight, 0);
  const got = items.reduce((a, i) => a + (i.met ? i.weight : 0), 0);
  return {
    orderId: order.id,
    items,
    score: total ? Math.round((got / total) * 100) : 0,
    passed: items.every((i) => !i.required || i.met),
    cost: ctx.cost,
    budget: order.budget,
    outcome: post.outcome,
  };
}

/** Builds the reference solution of an order (start + solution actions). */
export function solveWorkOrder(order: WorkOrder): BuildState {
  return play(order.start(), order.solution());
}


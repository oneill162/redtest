/**
 * Work orders: graded exercises. Each one has a brief, an inventory, constraints and a validator that returns a
 * checklist (with the reason of every point) and a score. Everything is judged by the same rules as `validateRack`.
 */
import { getItem } from './catalog';
import { RackBuilder } from './builder';
import { isUMounted, resolvePlacements } from './geometry';
import type { Resolved } from './geometry';
import { computeStats } from './stats';
import { validateRack } from './validate';
import type {
  Finding,
  FindingCode,
  InventoryLine,
  PoeDemand,
  RackState,
  RackStats,
  Site,
  WorkOrderCheckResult,
  WorkOrderResult,
  WorkOrderSummary,
} from './types';

// ---- Machinery -----------------------------------------------------------------------------------------------------

export interface CheckContext {
  state: RackState;
  site: Site;
  findings: Finding[];
  stats: RackStats;
  resolved: Resolved[];
  order: WorkOrder;
  /** Mounted units of a catalog item. */
  of(itemId: string): Resolved[];
  /** Findings with any of these codes. */
  withCodes(...codes: FindingCode[]): Finding[];
}

export interface CheckOutcome {
  passed: boolean;
  detail: string;
  placementIds?: string[];
  units?: number[];
}

export interface CheckDef {
  id: string;
  title: string;
  critical: boolean;
  weight: number;
  explain: string;
  run(ctx: CheckContext): CheckOutcome;
}

export interface WorkOrder extends Omit<WorkOrderSummary, 'checklist'> {
  /** Codes of warnings the order accepts (e.g. redundancy on a single-feed branch office). */
  ignoreCodes: FindingCode[];
  /** Rack the learner starts from (empty or already built). A fresh copy per call. */
  initialState(): RackState;
  checks: CheckDef[];
}

const uniq = <T>(list: T[]): T[] => [...new Set(list)];

function noCode(id: string, title: string, codes: FindingCode[], weight: number, explain: string, critical = false): CheckDef {
  return {
    id,
    title,
    critical,
    weight,
    explain,
    run: (c) => {
      const bad = c.withCodes(...codes);
      if (bad.length === 0) return { passed: true, detail: 'Sin problemas.' };
      return {
        passed: false,
        detail: bad.map((f) => f.detail).join(' '),
        placementIds: uniq(bad.flatMap((f) => f.placementIds)),
        units: uniq(bad.flatMap((f) => f.units)),
      };
    },
  };
}

function requires(counts: Record<string, number>, weight: number, explain: string): CheckDef {
  return {
    id: 'required',
    title: 'Montaste el equipo pedido',
    critical: true,
    weight,
    explain,
    run: (c) => {
      const missing = Object.entries(counts)
        .map(([id, n]) => ({ id, n, have: c.of(id).length }))
        .filter((x) => x.have < x.n);
      if (missing.length === 0) return { passed: true, detail: 'Todo el equipo pedido está montado.' };
      return {
        passed: false,
        detail: `Falta: ${missing.map((m) => `${m.n - m.have} × ${getItem(m.id)?.shortName ?? m.id}`).join(', ')}.`,
      };
    },
  };
}

const inventoryCheck: CheckDef = {
  id: 'inventory',
  title: 'Usaste solo el inventario disponible',
  critical: true,
  weight: 5,
  explain: 'En una obra real trabajas con lo que hay en bodega. Pasarte del inventario significa comprar o improvisar.',
  run: (c) => {
    const initial = new Map<string, number>();
    for (const p of c.order.initialState().placements) initial.set(p.itemId, (initial.get(p.itemId) ?? 0) + 1);
    const over: string[] = [];
    const counts = new Map<string, number>();
    for (const p of c.state.placements) counts.set(p.itemId, (counts.get(p.itemId) ?? 0) + 1);
    for (const [itemId, count] of counts) {
      const added = Math.max(0, count - (initial.get(itemId) ?? 0));
      const allowed = c.order.inventory.find((l) => l.itemId === itemId)?.max ?? 0;
      if (added > allowed) over.push(`${added - allowed} × ${getItem(itemId)?.shortName ?? itemId} de más`);
    }
    return over.length === 0 ? { passed: true, detail: 'Todo viene del inventario.' } : { passed: false, detail: `Te pasaste: ${over.join(', ')}.` };
  },
};

const noErrors: CheckDef = {
  id: 'no-errors',
  title: 'Sin errores de montaje, energía o peso',
  critical: true,
  weight: 10,
  explain: 'Un error es algo que en la vida real impide operar o es peligroso: sobrecarga, equipo apagado, peso excedido, solapes.',
  run: (c) => {
    const bad = c.findings.filter((f) => f.severity === 'error');
    if (bad.length === 0) return { passed: true, detail: 'No hay errores.' };
    return { passed: false, detail: bad.map((f) => `${f.title}: ${f.detail}`).join(' '), placementIds: uniq(bad.flatMap((f) => f.placementIds)), units: uniq(bad.flatMap((f) => f.units)) };
  },
};

const noWarnings: CheckDef = {
  id: 'no-warnings',
  title: 'Sin advertencias de buenas prácticas',
  critical: false,
  weight: 10,
  explain: 'Una advertencia no apaga nada hoy, pero es la causa de la falla de mañana: margen de corriente, aire, orden, redundancia.',
  run: (c) => {
    const bad = c.findings.filter((f) => f.severity === 'warn' && !c.order.ignoreCodes.includes(f.code));
    if (bad.length === 0) return { passed: true, detail: 'No hay advertencias.' };
    return { passed: false, detail: bad.map((f) => `${f.title}: ${f.detail}`).join(' '), placementIds: uniq(bad.flatMap((f) => f.placementIds)), units: uniq(bad.flatMap((f) => f.units)) };
  },
};

const checklistCheck: CheckDef = {
  id: 'checklist',
  title: 'Puesta a tierra y etiquetas confirmadas',
  critical: false,
  weight: 5,
  explain: 'Son tareas físicas que el simulador no ve. Una instalación sin tierra o sin etiquetas no se entrega.',
  run: (c) => {
    const ok = c.state.checklist.grounded && c.state.checklist.labeled;
    return ok ? { passed: true, detail: 'Confirmadas.' } : { passed: false, detail: 'Falta marcar la puesta a tierra o las etiquetas.' };
  },
};

const blankingCheck = (weight: number): CheckDef =>
  noCode('blanking', 'Huecos tapados con blanking panels', ['open-u-gaps'], weight, 'Cada U abierta recircula aire caliente hacia la entrada de los equipos.');

const growthCheck = (neededU: number, weight: number): CheckDef => ({
  id: 'growth',
  title: `Reservaste al menos ${neededU}U para crecer`,
  critical: false,
  weight,
  explain: 'Los racks crecen: reserva alrededor del 20 % de las U (regla práctica), tapadas con blanking panels.',
  run: (c) => ({
    passed: c.stats.growthU >= neededU,
    detail: `Hay ${c.stats.growthU}U libres o tapadas; el mínimo es ${neededU}U.`,
  }),
});

const poweredCheck = (weight: number): CheckDef =>
  noCode('powered', 'Todo el equipo tiene energía', ['device-unpowered', 'unit-unfed', 'not-enough-outlets'], weight, 'Un equipo sin cable de poder, o con un PDU o UPS sin alimentación, está apagado.', true);

const upsBottomCheck = (weight: number): CheckDef =>
  noCode('ups-bottom', 'UPS y baterías abajo', ['ups-not-at-bottom', 'battery-not-adjacent', 'battery-unlinked'], weight, 'Lo más pesado va en las primeras U y los battery packs pegados a su UPS.');

function runtimeCheck(minutes: number, weight: number, critical: boolean): CheckDef {
  return {
    id: 'runtime',
    title: `Autonomía de al menos ${minutes} min`,
    critical,
    weight,
    explain: `Con ${minutes} minutos hay tiempo para apagar los servidores de forma ordenada. La autonomía cae más que proporcionalmente con la carga.`,
    run: (c) => {
      const loaded = c.stats.upses.filter((u) => u.runtimeMin !== null || u.peakRatio > 1);
      if (loaded.length === 0) return { passed: false, detail: 'Ningún UPS tiene carga: el equipo no cuelga de un UPS.' };
      const short = loaded.filter((u) => u.runtimeMin === null || u.runtimeMin < minutes);
      if (short.length === 0) {
        return { passed: true, detail: `Autonomía estimada: ${loaded.map((u) => Math.round(u.runtimeMin ?? 0)).join(' / ')} min.` };
      }
      return {
        passed: false,
        detail: `Autonomía estimada: ${loaded.map((u) => Math.round(u.runtimeMin ?? 0)).join(' / ')} min; se piden ${minutes}.`,
        placementIds: short.map((u) => u.placementId),
      };
    },
  };
}

function build(
  base: Omit<WorkOrder, 'checks' | 'passScore' | 'poeDemand' | 'ignoreCodes'> & { passScore?: number; poeDemand?: PoeDemand[]; ignoreCodes?: FindingCode[] },
  checks: CheckDef[],
): WorkOrder {
  return { passScore: 70, poeDemand: [], ignoreCodes: [], ...base, checks: [inventoryCheck, ...checks] };
}

const REDUNDANCY: FindingCode[] = ['redundancy-same-pdu', 'redundancy-same-ups', 'redundancy-same-feed'];
const inv = (...lines: [string, number][]): InventoryLine[] => lines.map(([itemId, max]) => ({ itemId, max }));

// ---- 1. Branch office ----------------------------------------------------------------------------------------------

const BRANCH: WorkOrder = build(
  {
    id: 'sucursal-12u',
    title: 'Sucursal: rack de pared de 12U',
    level: 1,
    minutes: 15,
    brief:
      'Una sucursal necesita su cuarto técnico: router, firewall, un switch de 24 puertos con su patch panel y el ONT del ISP, todo con respaldo de UPS en un rack de pared de 12U.',
    objectives: [
      'Montar router, firewall, switch de 24 puertos, patch panel con su cable manager y el ONT (sobre un shelf).',
      'Alimentar todo desde el UPS y dejarlo montado en las primeras U.',
      'Tapar los huecos y reservar al menos 3U para crecer.',
      'Confirmar puesta a tierra y etiquetas.',
    ],
    constraints: [
      'Rack de pared: 500 mm de fondo útil y solo 60 kg de carga.',
      'Una sola línea de 120 V y 15 A (feed A).',
      'No hay espacio para un PDU: usa los outlets del UPS.',
    ],
    hints: [
      'Si un equipo es muy profundo, el simulador te dirá que no cabe: busca otro.',
      'El ONT no tiene orejas de rack: necesita un shelf justo debajo.',
      'Cuenta las U: UPS 2, router 1, firewall 1, switch 1, manager 1, panel 1, shelf 1, ONT 1.',
    ],
    rackId: 'rack-12u-wall',
    site: { voltage: 120, feeds: [{ id: 'A', breakerAmps: 15 }] },
    inventory: inv(
      ['router-1u', 1], ['fw-1u', 1], ['sw-24', 1], ['pp-24', 1], ['cm-1u', 2], ['ups-1500-120', 1], ['pdu-1u-120-15a', 1],
      ['modem-isp', 1], ['shelf-cantilever', 1], ['fan-tray-1u', 1], ['srv-1u', 1], ['blank-1u', 8], ['blank-2u', 3],
    ),
    ignoreCodes: [...REDUNDANCY],
    initialState: () => new RackBuilder('rack-12u-wall').state,
  },
  [
    requires({ 'router-1u': 1, 'fw-1u': 1, 'sw-24': 1, 'pp-24': 1, 'cm-1u': 1, 'ups-1500-120': 1, 'modem-isp': 1, 'shelf-cantilever': 1 }, 15, 'Es lo que pidió el cliente: sin alguno de estos equipos la sucursal no queda funcional.'),
    poweredCheck(15),
    upsBottomCheck(10),
    noCode('shelf', 'El ONT descansa sobre su shelf', ['shelf-missing', 'shelf-overload'], 5, 'Un equipo sin orejas de rack necesita un shelf; si no, queda flotando o cae.'),
    noCode('manager', 'Patch panel con cable manager', ['patch-panel-no-manager', 'patch-panel-far'], 10, 'Sin manager los patch cords cuelgan y se enredan; el panel debe estar cerca del switch.'),
    blankingCheck(10),
    growthCheck(3, 5),
    runtimeCheck(10, 5, false),
    checklistCheck,
    noErrors,
    noWarnings,
  ],
);

// ---- 2. Small server room, 42U with A/B power -----------------------------------------------------------------------

const SERVER_ROOM: WorkOrder = build(
  {
    id: 'sala-42u-ab',
    title: 'Sala de servidores 42U con energía A/B',
    level: 2,
    minutes: 30,
    brief:
      'Una pyme monta su sala de servidores: tres servidores 2U, dos 1U, un storage, dos switches, un firewall y una consola KVM. La sala tiene dos circuitos independientes (A y B) y debe sobrevivir a la caída de uno.',
    objectives: [
      'Montar todo el equipo, lo pesado abajo y la consola KVM a una altura cómoda.',
      'Montar dos PDU verticales: uno en el feed A y otro en el feed B.',
      'Conectar cada PSU de un equipo con doble PSU a un PDU distinto.',
      'Comprobar que un solo feed puede llevar toda la carga.',
      'Tapar huecos, reservar 9U o más y confirmar tierra y etiquetas.',
    ],
    constraints: [
      'Sala a 230 V con dos feeds de 32 A (A y B).',
      'Los PDU de 16 A son más baratos: calcula si alcanzan después de una falla.',
      'El core switch de la bodega no se usa en este proyecto.',
    ],
    hints: [
      'Con un feed caído, todo pasa por un solo PDU: suma los amperios del pico.',
      'La KVM cómoda queda entre unos 80 y 130 cm del piso (U17 a U27).',
      'Los switches de una sola PSU se reparten: uno al PDU A y otro al B.',
    ],
    rackId: 'rack-42u',
    site: { voltage: 230, feeds: [{ id: 'A', breakerAmps: 32 }, { id: 'B', breakerAmps: 32 }] },
    inventory: inv(
      ['srv-2u', 3], ['srv-1u', 2], ['stor-2u-12', 1], ['sw-48', 2], ['fw-1u', 1], ['kvm-1u', 1], ['sw-core', 1],
      ['pdu-0u-full-32a', 2], ['pdu-0u-half-16a', 2], ['cm-1u', 3], ['blank-1u', 20], ['blank-2u', 20],
    ),
    initialState: () => new RackBuilder('rack-42u').state,
  },
  [
    requires({ 'srv-2u': 3, 'srv-1u': 2, 'stor-2u-12': 1, 'sw-48': 2, 'fw-1u': 1, 'kvm-1u': 1 }, 10, 'Es el equipo que pidió el cliente.'),
    poweredCheck(10),
    noCode('dual-feed', 'Cada equipo con doble PSU va a dos PDU y dos feeds', REDUNDANCY, 15, 'Si las dos PSU dependen del mismo PDU o feed, la redundancia es solo aparente y un corte apaga el equipo.'),
    noCode('failover', 'Un feed solo aguanta toda la carga', ['failover-overload', 'failover-over-80', 'pdu-overload', 'pdu-over-80', 'feed-overload', 'feed-over-80'], 15, 'En A/B cada ruta debe llevar la carga completa sin pasar del 80 % de su capacidad.', true),
    noCode('weight', 'Lo pesado abajo', ['heavy-high', 'top-heavy', 'over-weight'], 10, 'Los equipos de 20 kg o más van en la mitad inferior para no volcar el rack y poder instalarlos con seguridad.'),
    noCode('kvm', 'KVM a altura ergonómica', ['kvm-height'], 5, 'Se usa de pie: teclado entre 80 y 130 cm.'),
    noCode('airflow', 'Un solo sentido de aire', ['mixed-airflow', 'airflow-reversed'], 5, 'Todos los equipos deben tomar aire frío por el frente.'),
    blankingCheck(5),
    growthCheck(9, 5),
    checklistCheck,
    noErrors,
    noWarnings,
  ],
);

// ---- 3. Communications rack ------------------------------------------------------------------------------------------

const COMMS: WorkOrder = build(
  {
    id: 'comunicaciones-24u',
    title: 'Rack de comunicaciones con patch panels y fibra',
    level: 2,
    minutes: 25,
    brief:
      'Un edificio de oficinas necesita su cuarto de telecomunicaciones: 96 puertos de cobre en dos patch panels de 48, dos switches de 48 puertos, un router, la entrada de fibra del backbone y respaldo de UPS.',
    objectives: [
      'Montar 2 patch panels de 48 puertos, 2 switches de 48 puertos, el router y el fiber enclosure.',
      'Dar a cada patch panel de cobre un cable manager pegado y mantenerlo cerca de su switch.',
      'Poner la fibra arriba, lejos del tráfico de patch cords de cobre.',
      'UPS abajo, todo alimentado y huecos tapados con al menos 5U de reserva.',
    ],
    constraints: [
      'Rack de 24U, 850 mm útiles y línea de 120 V / 20 A (feed A).',
      'Un panel de 24 puertos sobra: el pedido es de 96 puertos.',
    ],
    hints: [
      'Un orden típico de abajo a arriba: UPS, router, panel, manager, switch, manager, panel, manager, switch, fibra.',
      'Un patch panel a más de 4U de su switch obliga a cruzar el rack con los patch cords.',
    ],
    rackId: 'rack-24u',
    site: { voltage: 120, feeds: [{ id: 'A', breakerAmps: 20 }] },
    inventory: inv(
      ['pp-48', 2], ['pp-24', 1], ['fiber-1u', 1], ['sw-48', 2], ['router-1u', 1], ['cm-1u', 4], ['cm-2u', 2], ['brush-1u', 2],
      ['ups-1500-120', 1], ['pdu-1u-120-15a', 1], ['blank-1u', 20], ['blank-2u', 10],
    ),
    ignoreCodes: [...REDUNDANCY],
    initialState: () => new RackBuilder('rack-24u').state,
  },
  [
    requires({ 'pp-48': 2, 'sw-48': 2, 'router-1u': 1, 'fiber-1u': 1, 'ups-1500-120': 1 }, 15, 'Dos paneles de 48 dan los 96 puertos pedidos y el fiber enclosure recibe el backbone.'),
    poweredCheck(10),
    noCode('manager', 'Cada patch panel con su cable manager', ['patch-panel-no-manager'], 20, 'Con 48 patch cords por panel, el manager no es opcional.'),
    noCode('near', 'Patch panels cerca de sus switches', ['patch-panel-far'], 15, 'Los patch cords son cortos: panel y switch deben estar casi juntos.'),
    {
      id: 'fiber-top',
      title: 'La fibra queda arriba de los paneles de cobre',
      critical: false,
      weight: 10,
      explain: 'La fibra es frágil (radio de curvatura) y su bandeja sale al backbone por la parte alta; no debe cruzar el tráfico de patch cords.',
      run: (c) => {
        const fiber = c.of('fiber-1u').filter(isUMounted);
        const copper = [...c.of('pp-48'), ...c.of('pp-24')].filter(isUMounted);
        if (fiber.length === 0 || copper.length === 0) return { passed: false, detail: 'Faltan el fiber enclosure o los patch panels.' };
        const low = fiber.filter((f) => copper.some((p) => f.bottomU < p.bottomU));
        return low.length === 0
          ? { passed: true, detail: 'La fibra está por encima de los paneles de cobre.' }
          : { passed: false, detail: 'El fiber enclosure está por debajo de un patch panel de cobre.', placementIds: low.map((f) => f.placement.id) };
      },
    },
    upsBottomCheck(5),
    blankingCheck(5),
    growthCheck(5, 5),
    checklistCheck,
    noErrors,
    noWarnings,
  ],
);

// ---- 4. PoE switches in an existing rack -------------------------------------------------------------------------------

const POE_DEMAND: PoeDemand[] = [
  { pdTypeId: 'ip-phone', count: 20 },
  { pdTypeId: 'camera', count: 10 },
  { pdTypeId: 'ap-wifi', count: 8 },
  { pdTypeId: 'ap-wifi-bt', count: 4 },
];

function existingPoeRack(): RackState {
  const b = new RackBuilder('rack-24u');
  const ups = b.place('ups-1500-120', 1);
  const pdu = b.place('pdu-1u-120-15a', 3);
  const router = b.place('router-1u', 4);
  const fw = b.place('fw-1u', 5);
  const sw = b.place('sw-48', 6);
  b.feed(ups, 'A').plug(pdu, 0, ups);
  b.plugAll(router, [pdu]).plugAll(fw, [pdu]).plugAll(sw, [pdu]);
  return b.tick('grounded', 'labeled').state;
}

const POE: WorkOrder = build(
  {
    id: 'poe-existente',
    title: 'Agregar PoE a un rack que ya funciona',
    level: 3,
    minutes: 30,
    brief:
      'La oficina instala 20 teléfonos IP, 10 cámaras, 8 access points Wi-Fi y 4 access points de alto consumo (PoE++). Hay que sumar los switches PoE al rack existente sin pasarte del presupuesto de energía.',
    objectives: [
      'Elegir switches que soporten la clase de cada dispositivo y planear los puertos (PoE plan).',
      'No pasar del PoE budget de ningún switch ni de sus puertos.',
      'Revisar si el UPS y el PDU actuales aguantan: el PoE se paga con vatios extra.',
      'Que los switches PoE sigan respaldados por UPS con al menos 10 minutos.',
    ],
    constraints: [
      'Línea de 120 V y 30 A en el feed A (soporta el UPS de 3000 VA con plug L5-30P).',
      'Rack de 24U ya con UPS de 1500 VA, PDU de 15 A, router, firewall y un switch.',
      'Cada switch PoE+ (802.3at) llega a clase 4; los de clase 6 necesitan 802.3bt.',
    ],
    hints: [
      'Suma: cada dispositivo reserva su potencia de clase en el switch (teléfono 7 W, cámara 15,4 W, AP 30 W, AP++ 60 W).',
      'El switch consume además lo que entrega por PoE dividido entre su eficiencia (~90 %).',
      'Con todo conectado, el UPS de 1500 VA y el PDU de 15 A se quedan cortos: cámbialos por los que tienes en bodega.',
    ],
    rackId: 'rack-24u',
    site: { voltage: 120, feeds: [{ id: 'A', breakerAmps: 30 }] },
    inventory: inv(
      ['sw-48-poe', 2], ['sw-24-poe', 1], ['sw-24-poe-bt', 2], ['ups-3000-120', 1], ['pdu-1u-120-20a-m', 1], ['bp-3000', 1],
      ['blank-1u', 20], ['blank-2u', 10],
    ),
    poeDemand: POE_DEMAND,
    ignoreCodes: [...REDUNDANCY, 'single-corded'],
    initialState: existingPoeRack,
  },
  [
    {
      id: 'poe-plan',
      title: 'Todos los dispositivos PoE tienen puerto y presupuesto',
      critical: true,
      weight: 20,
      explain: 'Cada dispositivo PoE necesita un puerto con su clase soportada y vatios reservados en el budget del switch.',
      run: (c) => {
        const planned = new Map<string, number>();
        for (const p of c.state.placements) for (const l of p.poe ?? []) planned.set(l.pdTypeId, (planned.get(l.pdTypeId) ?? 0) + l.count);
        const missing = c.order.poeDemand.filter((d) => (planned.get(d.pdTypeId) ?? 0) < d.count);
        return missing.length === 0
          ? { passed: true, detail: 'El plan cubre los 42 dispositivos.' }
          : { passed: false, detail: `Falta planear: ${missing.map((m) => `${m.count - (planned.get(m.pdTypeId) ?? 0)} × ${m.pdTypeId}`).join(', ')}.` };
      },
    },
    noCode('poe-limits', 'Ningún switch pasa de su budget, puertos o clase', ['poe-over-budget', 'poe-ports-exceeded', 'poe-class-unsupported'], 20, 'Un switch reparte un presupuesto fijo de vatios: pasarse deja puertos sin energía.', true),
    poweredCheck(10),
    noCode('capacity', 'UPS, PDU y feed aguantan la carga', ['ups-overload', 'ups-over-80', 'pdu-overload', 'pdu-over-80', 'feed-overload', 'feed-over-80'], 15, 'El PoE suma cientos de vatios al rack. Si el UPS o el PDU se pasan, la primera falla de red apaga todo.', true),
    {
      id: 'poe-on-ups',
      title: 'Los switches PoE tienen respaldo de UPS',
      critical: false,
      weight: 10,
      explain: 'Si el switch PoE queda fuera del UPS, en un corte se apagan teléfonos, cámaras y access points.',
      run: (c) => {
        const poe = c.resolved.filter((r) => r.item.poe);
        if (poe.length === 0) return { passed: false, detail: 'No hay switches PoE.' };
        const bad = poe.filter((r) => !isBehindUps(c, r.placement.id));
        return bad.length === 0
          ? { passed: true, detail: 'Todos los switches PoE cuelgan de un UPS.' }
          : { passed: false, detail: 'Hay un switch PoE sin respaldo de UPS.', placementIds: bad.map((r) => r.placement.id) };
      },
    },
    runtimeCheck(10, 5, false),
    upsBottomCheck(5),
    blankingCheck(5),
    checklistCheck,
    noErrors,
    noWarnings,
  ],
);

/** Does every connected PSU of the device end up behind a UPS? */
function isBehindUps(c: CheckContext, placementId: string): boolean {
  const links = c.state.links.filter((l) => l.from.placementId === placementId && l.to.kind === 'outlet');
  if (links.length === 0) return false;
  return links.every((l) => {
    if (l.to.kind !== 'outlet') return false;
    const target = c.resolved.find((r) => r.placement.id === (l.to.kind === 'outlet' ? l.to.placementId : ''));
    if (!target) return false;
    if (target.item.ups) return true;
    const up = c.state.links.find((x) => x.from.placementId === target.placement.id && x.from.inlet === 0);
    const parent = up && up.to.kind === 'outlet' ? c.resolved.find((r) => up.to.kind === 'outlet' && r.placement.id === up.to.placementId) : undefined;
    return parent?.item.ups !== undefined;
  });
}

// ---- 5. UPS sized for 15 minutes ----------------------------------------------------------------------------------------

const UPS15: WorkOrder = build(
  {
    id: 'ups-15-min',
    title: 'Dimensionar el UPS para 15 minutos',
    level: 2,
    minutes: 25,
    brief:
      'La sala de backup monta dos storage 4U, un storage 2U, un switch de 48 puertos y un router. Debe aguantar 15 minutos con carga típica para apagarse de forma ordenada. Elige el UPS y las baterías del inventario.',
    objectives: [
      'Montar todo el equipo y alimentarlo desde el UPS.',
      'Elegir el UPS por vatios Y por VA, con la carga pico al 80 % como máximo.',
      'Agregar battery packs hasta lograr 15 minutos o más con la carga típica.',
      'Verificar que el PDU y el feed no se sobrecarguen.',
    ],
    constraints: [
      'Línea de 230 V y 16 A (feed A).',
      'Inventario de UPS: 2 de 1500 VA (1000 W) y 1 de 3000 VA (2700 W, admite battery packs).',
      'El battery pack de 3U solo es compatible con el UPS de 6000 VA, que no está en el inventario.',
    ],
    hints: [
      'Suma la carga típica de todo el equipo y úsala para la autonomía; el pico, para dimensionar W y VA.',
      'Dos UPS pequeños no logran 15 minutos con la carga repartida: sus baterías son chicas.',
      'La autonomía mejora con cada battery pack, pero ponlos pegados al UPS y abajo.',
    ],
    rackId: 'rack-24u',
    site: { voltage: 230, feeds: [{ id: 'A', breakerAmps: 16 }] },
    inventory: inv(
      ['stor-4u-24', 2], ['stor-2u-12', 1], ['sw-48', 1], ['router-1u', 1], ['ups-1500-230', 2], ['ups-3000-230', 1],
      ['bp-3000', 2], ['bp-6000', 1], ['pdu-1u-230-10a', 1], ['pdu-1u-230-16a', 1], ['blank-1u', 20], ['blank-2u', 10],
    ),
    ignoreCodes: [...REDUNDANCY, 'single-corded'],
    initialState: () => new RackBuilder('rack-24u').state,
  },
  [
    requires({ 'stor-4u-24': 2, 'stor-2u-12': 1, 'sw-48': 1, 'router-1u': 1 }, 10, 'Es la carga que debe respaldar el UPS.'),
    poweredCheck(10),
    {
      id: 'all-on-ups',
      title: 'Todo el equipo cuelga de un UPS',
      critical: true,
      weight: 10,
      explain: 'El equipo que queda directo en el PDU de la pared se apaga en el primer corte.',
      run: (c) => {
        const bad = c.resolved.filter((r) => r.item.power && !r.item.ups && !r.item.pdu && !isBehindUps(c, r.placement.id));
        return bad.length === 0
          ? { passed: true, detail: 'Todo el equipo tiene respaldo.' }
          : { passed: false, detail: `Sin respaldo: ${bad.map((r) => r.item.shortName).join(', ')}.`, placementIds: bad.map((r) => r.placement.id) };
      },
    },
    noCode('ups-size', 'El UPS soporta la carga (W y VA) con margen', ['ups-overload', 'ups-over-80'], 15, 'Un UPS tiene dos límites, W y VA, y se planea al 80 % como máximo para dejar margen y alargar la vida de la batería.', true),
    runtimeCheck(15, 20, true),
    noCode('pdu-feed', 'PDU y feed dentro del 80 %', ['pdu-overload', 'pdu-over-80', 'feed-overload', 'feed-over-80'], 10, 'La corriente pico no debe pasar del 80 % del PDU ni del breaker.'),
    upsBottomCheck(10),
    blankingCheck(5),
    checklistCheck,
    noErrors,
    noWarnings,
  ],
);

// ---- 6. Find and fix the mistakes -----------------------------------------------------------------------------------------

function badRack(): RackState {
  const b = new RackBuilder('rack-42u');
  const pduA = b.zeroU('pdu-0u-full-32a', 0);
  const pduB = b.zeroU('pdu-0u-full-32a', 1);
  b.feed(pduA, 'A').feed(pduB, 'A'); // mistake: both PDUs on the same feed
  const stor = b.place('stor-2u-12', 5);
  const srvA = b.place('srv-2u', 7);
  const srvB = b.place('srv-2u', 9);
  const srv1 = b.place('srv-1u', 12, 'rear'); // mistake: mounted by the rear face
  const sw = b.place('sw-48', 14);
  b.place('pp-24', 15); // mistake: no cable manager
  const ups = b.place('ups-3000-230', 20); // mistake: UPS up high
  const srv4 = b.place('srv-4u', 30); // mistake: 45 kg server up high
  const kvm = b.place('kvm-1u', 40); // mistake: KVM way above ergonomic height
  b.feed(ups, 'B');
  b.plugAll(stor, [pduA, pduB]).plugAll(srvB, [pduA, pduB]).plugAll(srv1, [pduA, pduB]).plugAll(srv4, [pduA, pduB]);
  b.plugAll(srvA, [pduA]); // mistake: both PSUs on the same PDU
  b.plugAll(sw, [ups]).plugAll(kvm, [pduA]);
  return b.state;
}

const planted = (id: string, title: string, codes: FindingCode[], explain: string): CheckDef =>
  noCode(id, title, codes, 10, explain);

const BAD_RACK: WorkOrder = build(
  {
    id: 'rack-mal-armado',
    title: 'Este rack está mal armado: encuentra y corrige los errores',
    level: 3,
    minutes: 30,
    brief:
      'Heredaste un rack de otra persona. Funciona hoy, pero tiene errores de montaje, energía y aire que causarán problemas. Encuentra cada uno y corrígelo sin quitar equipos.',
    objectives: [
      'Revisar los hallazgos del rack y entender qué dice cada uno.',
      'Corregir la posición, el cableado de energía y el flujo de aire.',
      'Tapar huecos, confirmar tierra y etiquetas, y no retirar ningún equipo.',
    ],
    constraints: [
      'No puedes quitar equipos: solo moverlos, recablearlos y agregar cable managers o blanking panels.',
      'Sala a 230 V con feeds A y B de 32 A.',
    ],
    hints: [
      'Hay al menos 8 problemas distintos: uno de cada categoría (peso, energía, aire, cableado, ergonomía y checklist).',
      'El UPS y el servidor 4U están demasiado arriba; hay espacio libre en las primeras U.',
      'Revisa de qué feed cuelga cada PDU y a qué PDU va cada PSU.',
    ],
    rackId: 'rack-42u',
    site: { voltage: 230, feeds: [{ id: 'A', breakerAmps: 32 }, { id: 'B', breakerAmps: 32 }] },
    inventory: inv(['cm-1u', 2], ['cm-2u', 1], ['blank-1u', 30], ['blank-2u', 20]),
    initialState: badRack,
  },
  [
    {
      id: 'keep-equipment',
      title: 'No retiraste ningún equipo',
      critical: true,
      weight: 5,
      explain: 'En un rack en producción primero se reubica y se recablea; retirar equipo corta el servicio.',
      run: (c) => {
        const initial = c.order.initialState();
        const missing = initial.placements.filter((p) => !c.state.placements.some((q) => q.id === p.id));
        return missing.length === 0
          ? { passed: true, detail: 'Todos los equipos siguen en el rack.' }
          : { passed: false, detail: `Falta equipo que estaba al inicio: ${missing.map((m) => getItem(m.itemId)?.shortName ?? m.itemId).join(', ')}.` };
      },
    },
    planted('ups-low', 'El UPS está en las primeras U', ['ups-not-at-bottom'], 'El UPS pesa 38 kg: arriba sube el centro de gravedad y es peligroso de instalar o retirar.'),
    planted('heavy-low', 'El servidor 4U (45 kg) está en la mitad baja', ['heavy-high', 'top-heavy'], 'Los equipos de 20 kg o más van en la mitad inferior del rack.'),
    planted('same-pdu', 'Ningún equipo tiene sus dos PSU en el mismo PDU', ['redundancy-same-pdu', 'redundancy-same-ups'], 'Dos PSU en el mismo PDU comparten breaker y cable: la redundancia es falsa.'),
    planted('same-feed', 'Los PDU A y B cuelgan de feeds distintos', ['redundancy-same-feed'], 'Con los dos PDU en el feed A, una caída del feed A apaga todos los equipos; para eso existe el feed B.'),
    planted('manager', 'El patch panel tiene su cable manager', ['patch-panel-no-manager'], 'Sin manager los patch cords cuelgan y tapan los puertos.'),
    planted('airflow', 'Todos los equipos aspiran aire por el frente', ['airflow-reversed', 'mixed-airflow'], 'Un servidor montado por la cara trasera aspira aire caliente del pasillo caliente.'),
    planted('kvm', 'La KVM está a una altura cómoda', ['kvm-height'], 'Una consola a 1,8 m obliga a trabajar con los brazos en alto.'),
    planted('gaps', 'Los huecos están tapados', ['open-u-gaps'], 'Las U abiertas recirculan aire caliente.'),
    planted('grounding', 'Puesta a tierra confirmada', ['checklist-grounding', 'checklist-labels'], 'Tierra y etiquetas son parte de la entrega.'),
    noErrors,
    noWarnings,
  ],
);

// ---- 7. Dual UPS, A/B ---------------------------------------------------------------------------------------------------

const DUAL_UPS: WorkOrder = build(
  {
    id: 'ups-doble-ab',
    title: 'Dos UPS en rutas A y B',
    level: 3,
    minutes: 35,
    brief:
      'Una clínica monta un rack crítico: dos servidores 2U, un storage y un switch. Cada servidor debe tener dos rutas completas (A y B), cada una con su UPS y su feed, y cualquiera de ellas debe poder llevar toda la carga si la otra falla.',
    objectives: [
      'Montar dos UPS de 3000 VA abajo, cada uno en su feed.',
      'Conectar la PSU 1 de cada equipo al UPS A y la PSU 2 al UPS B.',
      'Comprobar que un UPS solo lleva toda la carga sin pasar del 80 % de sus W ni de sus VA.',
      'Dejar tapados los huecos y 9U o más de reserva.',
    ],
    constraints: [
      'Sala a 230 V con feeds A y B de 16 A.',
      'Los UPS de 1500 VA del inventario no alcanzan para llevar la carga solos.',
    ],
    hints: [
      'Con el feed B caído, el UPS A lleva el pico de todos los equipos: suma W y VA.',
      'El switch tiene una sola PSU: al conectarlo a un UPS queda en una sola ruta (single-corded).',
    ],
    rackId: 'rack-42u',
    site: { voltage: 230, feeds: [{ id: 'A', breakerAmps: 16 }, { id: 'B', breakerAmps: 16 }] },
    inventory: inv(
      ['srv-2u', 2], ['stor-2u-12', 1], ['sw-48', 1], ['ups-3000-230', 2], ['ups-1500-230', 2], ['bp-3000', 2],
      ['pdu-1u-230-16a', 2], ['blank-1u', 30], ['blank-2u', 20],
    ),
    ignoreCodes: ['single-corded'],
    initialState: () => new RackBuilder('rack-42u').state,
  },
  [
    requires({ 'srv-2u': 2, 'stor-2u-12': 1, 'sw-48': 1, 'ups-3000-230': 2 }, 10, 'Es el equipo y los dos UPS que pidió el cliente.'),
    poweredCheck(10),
    {
      id: 'two-feeds',
      title: 'Cada UPS está en un feed distinto',
      critical: true,
      weight: 10,
      explain: 'Dos UPS en el mismo feed no protegen contra la caída de ese feed.',
      run: (c) => {
        const feeds = c.stats.upses.map((u) => u.feed);
        const ok = feeds.length >= 2 && new Set(feeds).size === feeds.length && feeds.every((f) => f !== null);
        return ok ? { passed: true, detail: `UPS en los feeds ${feeds.join(' y ')}.` } : { passed: false, detail: 'Los UPS no están conectados a feeds distintos.' };
      },
    },
    noCode('dual-path', 'Cada equipo con doble PSU usa los dos UPS', REDUNDANCY, 15, 'Si las dos PSU cuelgan del mismo UPS, ese UPS es un punto único de falla.', true),
    noCode('failover', 'Una ruta aguanta toda la carga (≤ 80 %)', ['failover-overload', 'failover-over-80', 'ups-overload', 'ups-over-80', 'feed-overload', 'feed-over-80'], 15, 'Tras la falla de A o B, la ruta restante lleva el pico completo: debe seguir al 80 % o menos.', true),
    runtimeCheck(15, 10, false),
    upsBottomCheck(10),
    noCode('weight', 'Lo pesado abajo', ['heavy-high', 'top-heavy'], 5, 'Equipos de 20 kg o más en la mitad inferior.'),
    blankingCheck(5),
    growthCheck(9, 5),
    checklistCheck,
    noErrors,
    noWarnings,
  ],
);

// ---- Public API ----------------------------------------------------------------------------------------------------------

export const WORK_ORDERS: WorkOrder[] = [BRANCH, SERVER_ROOM, COMMS, POE, UPS15, BAD_RACK, DUAL_UPS];

export function getWorkOrder(id: string): WorkOrder | undefined {
  return WORK_ORDERS.find((o) => o.id === id);
}

function summarize(o: WorkOrder): WorkOrderSummary {
  return {
    id: o.id,
    title: o.title,
    level: o.level,
    minutes: o.minutes,
    brief: o.brief,
    objectives: o.objectives,
    constraints: o.constraints,
    hints: o.hints,
    rackId: o.rackId,
    site: o.site,
    inventory: o.inventory,
    poeDemand: o.poeDemand,
    passScore: o.passScore,
    checklist: o.checks.map((c) => ({ id: c.id, title: c.title, critical: c.critical, weight: c.weight })),
  };
}

/** The catalogue of orders for the list screen (serializable). */
export function listWorkOrders(): WorkOrderSummary[] {
  return WORK_ORDERS.map(summarize);
}

export function getWorkOrderSummary(id: string): WorkOrderSummary | undefined {
  const o = getWorkOrder(id);
  return o ? summarize(o) : undefined;
}

/** The rack the learner starts from (empty, or the existing one of orders 4 and 6). */
export function startWorkOrder(id: string): RackState | undefined {
  return getWorkOrder(id)?.initialState();
}

/** Grades a rack against an order. Returns `undefined` for an unknown order id. */
export function evaluateWorkOrder(orderId: string, state: RackState): WorkOrderResult | undefined {
  const order = getWorkOrder(orderId);
  if (!order) return undefined;
  const findings = validateRack(state, order.site);
  const stats = computeStats(state, order.site);
  const resolved = resolvePlacements(state);
  const ctx: CheckContext = {
    state,
    site: order.site,
    findings,
    stats,
    resolved,
    order,
    of: (itemId) => resolved.filter((r) => r.item.id === itemId),
    withCodes: (...codes) => findings.filter((f) => codes.includes(f.code)),
  };
  const checks: WorkOrderCheckResult[] = order.checks.map((def) => {
    // An empty rack would pass most "no problems" checks by default: nothing built, nothing graded as done.
    const out = state.placements.length === 0 && def.id !== 'inventory' ? { passed: false, detail: 'El rack está vacío: aún no hay nada que evaluar.' } : def.run(ctx);
    return {
      id: def.id,
      title: def.title,
      passed: out.passed,
      critical: def.critical,
      weight: def.weight,
      explain: def.explain,
      detail: out.detail,
      placementIds: out.placementIds ?? [],
      units: out.units ?? [],
    };
  });
  const total = checks.reduce((s, c) => s + c.weight, 0);
  const earned = checks.reduce((s, c) => s + (c.passed ? c.weight : 0), 0);
  const score = total === 0 ? 0 : Math.round((100 * earned) / total);
  const passed = score >= order.passScore && checks.every((c) => c.passed || !c.critical);
  return { orderId, checks, score, passScore: order.passScore, passed, findings, stats };
}

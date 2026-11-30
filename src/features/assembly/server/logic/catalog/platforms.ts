import type { PlatformId, PlatformSpec } from '../types';

/**
 * The three platforms (chassis + motherboard). Generic, vendor-neutral models whose limits follow
 * what real machines of each class and generation look like:
 *  - tower-entry: LGA1200 entry board, DDR4 ECC UDIMM, 2 channels × 2 slots.
 *  - rack-1u:     2 × LGA4677, DDR5 RDIMM, 8 channels × 1 slot per CPU (16 slots).
 *  - rack-2u:     2 × LGA3647, DDR4 RDIMM/LRDIMM, 6 channels × 2 slots per CPU (24 slots).
 */
export const PLATFORMS: readonly PlatformSpec[] = [
  {
    id: 'tower-entry',
    name: 'Tower TW-104',
    tagline: 'Servidor tower de entrada: 1 socket, 4 bays LFF.',
    description:
      'Chassis tower silencioso para oficina pequeña. Un socket LGA1200, 4 slots DDR4 ECC UDIMM y 4 bays LFF cableados ' +
      '(no hot-swap). Barato y simple, pero sin PSU redundante: cualquier mantenimiento implica apagarlo.',
    price: 450,
    chassis: {
      form: 'tower',
      rackUnits: 5,
      depthMm: 450,
      maxHeatsinkHeight: 'tower',
      railKit: {
        type: 'none',
        included: false,
        note: 'Va de pie sobre el piso o una repisa. Existe un kit de conversión a rack (5U) que se compra aparte.',
      },
    },
    cpu: { sockets: 1, socket: 'LGA1200', families: ['entry-e11'] },
    memory: {
      generation: 'DDR4',
      kinds: ['UDIMM'],
      channelsPerCpu: 2,
      slotsPerChannel: 2,
      maxDimmGb: 32,
      maxSpeedMhz: 3200,
      maxSpeed2DpcMhz: 3200,
      recommendedDimmsPerCpu: [1, 2, 4],
      populationNote:
        'Orden A1, A2, A3, A4. A1 y A2 (tabs blancos) son el primer slot de cada channel: con 2 DIMMs ahí trabajas en dual-channel.',
    },
    storage: {
      bays: {
        count: 4,
        form: 'LFF',
        hotSwap: false,
        attach: 'direct-cable',
        interfaces: ['SATA', 'SAS'],
        nvmeBays: [],
        expander: false,
      },
      onboardSataPorts: 4,
      m2: { count: 1, interfaces: ['SATA', 'NVMe'] },
    },
    pcie: [
      { n: 1, height: 'full-height', mechanical: 16, lanes: 16, gen: 4, cpu: 1, riser: null },
      { n: 2, height: 'full-height', mechanical: 8, lanes: 4, gen: 3, cpu: 1, riser: null },
      { n: 3, height: 'full-height', mechanical: 8, lanes: 4, gen: 3, cpu: 1, riser: null },
    ],
    ocp: null,
    psu: { bays: 1, form: 'fixed', maxWatts: 500 },
    fans: { positions: 2, type: 'fan-92', hotPlug: false, minSingleCpu: 1, minDualCpu: 1 },
    shroudPartId: null,
    bmc: {
      name: 'BMC básico',
      dedicatedPort: true,
      note: 'Puerto RJ45 dedicado para administración remota (consola, encendido, sensores). Funciona con standby power.',
    },
    onboardNics: { ports: 2, speedGbe: 1, connector: 'RJ45' },
    basePower: { idleW: 18, peakW: 28 },
    beeper: true,
  },
  {
    id: 'rack-1u',
    name: 'Rack RK-1208',
    tagline: 'Servidor rack 1U: 2 sockets, 16 DIMMs DDR5, 8 bays SFF hot-swap.',
    description:
      'Mucho cómputo en una sola rack unit. Dos sockets LGA4677, 16 slots DDR5 RDIMM (8 channels por CPU), 8 bays SFF hot-swap ' +
      '(los bays 5 a 8 también aceptan NVMe U.2), PSUs hot-plug redundantes, slots PCIe low-profile en risers y un slot OCP 3.0.',
    price: 1900,
    chassis: {
      form: 'rack',
      rackUnits: 1,
      depthMm: 750,
      maxHeatsinkHeight: '1U',
      railKit: {
        type: 'sliding',
        included: true,
        note: 'Sliding rails: permiten sacar el servidor del rack para abrir la tapa sin desmontarlo. Requiere rack de 4 postes.',
      },
    },
    cpu: { sockets: 2, socket: 'LGA4677', families: ['scalable-g4'] },
    memory: {
      generation: 'DDR5',
      kinds: ['RDIMM'],
      channelsPerCpu: 8,
      slotsPerChannel: 1,
      maxDimmGb: 64,
      maxSpeedMhz: 4800,
      maxSpeed2DpcMhz: 4800,
      recommendedDimmsPerCpu: [1, 2, 4, 6, 8],
      populationNote:
        'Slots A1–A8 pertenecen al CPU 1 y B1–B8 al CPU 2; cada slot es un channel. Llena en orden (A1, A2, …) y usa 1, 2, 4, 6 u 8 DIMMs por CPU, iguales en ambos CPUs.',
    },
    storage: {
      bays: {
        count: 8,
        form: 'SFF',
        hotSwap: true,
        attach: 'backplane',
        interfaces: ['SATA', 'SAS'],
        nvmeBays: [5, 6, 7, 8],
        expander: false,
      },
      onboardSataPorts: 8,
      m2: { count: 2, interfaces: ['NVMe'] },
    },
    pcie: [
      { n: 1, height: 'low-profile', mechanical: 16, lanes: 16, gen: 4, cpu: 1, riser: 'Riser 1' },
      { n: 2, height: 'low-profile', mechanical: 8, lanes: 8, gen: 4, cpu: 1, riser: 'Riser 1' },
      { n: 3, height: 'low-profile', mechanical: 16, lanes: 16, gen: 4, cpu: 2, riser: 'Riser 2' },
    ],
    ocp: { cpu: 1, gen: 4, lanes: 16 },
    psu: { bays: 2, form: 'hot-plug', maxWatts: 1100 },
    fans: { positions: 7, type: 'fan-40-dual', hotPlug: true, minSingleCpu: 5, minDualCpu: 7 },
    shroudPartId: 'shroud-1u',
    bmc: {
      name: 'BMC con KVM remoto',
      dedicatedPort: true,
      note: 'Puerto RJ45 dedicado de management. Conéctalo a una red de administración separada, nunca a la red de usuarios.',
    },
    onboardNics: { ports: 2, speedGbe: 1, connector: 'RJ45' },
    basePower: { idleW: 40, peakW: 60 },
    beeper: false,
  },
  {
    id: 'rack-2u',
    name: 'Rack RK-2212',
    tagline: 'Servidor rack 2U: 2 sockets, 24 DIMMs DDR4, 12 bays LFF hot-swap.',
    description:
      'El caballo de batalla para almacenamiento. Dos sockets LGA3647, 24 slots DDR4 RDIMM/LRDIMM (6 channels × 2 slots por CPU), ' +
      '12 bays LFF hot-swap con SAS expander, 6 slots PCIe (los slots 4 a 6 dependen del CPU 2) y PSUs hot-plug redundantes.',
    price: 1500,
    chassis: {
      form: 'rack',
      rackUnits: 2,
      depthMm: 720,
      maxHeatsinkHeight: '2U',
      railKit: {
        type: 'sliding',
        included: true,
        note: 'Sliding rails con cable management arm opcional. Cargado de drives pesa más de 25 kg: se monta entre dos personas.',
      },
    },
    cpu: { sockets: 2, socket: 'LGA3647', families: ['scalable-g2'] },
    memory: {
      generation: 'DDR4',
      kinds: ['RDIMM', 'LRDIMM'],
      channelsPerCpu: 6,
      slotsPerChannel: 2,
      maxDimmGb: 64,
      maxSpeedMhz: 2933,
      maxSpeed2DpcMhz: 2666,
      recommendedDimmsPerCpu: [1, 2, 3, 4, 6, 12],
      populationNote:
        'Slots A1–A12 (CPU 1) y B1–B12 (CPU 2). A1–A6 (tabs blancos) son el primer slot de cada channel; A7–A12 (tabs negros), el segundo. ' +
        'Llena en orden. Lo ideal son 6 o 12 DIMMs iguales por CPU. Con 2 DIMMs por channel la velocidad máxima baja a 2666 MHz.',
    },
    storage: {
      bays: {
        count: 12,
        form: 'LFF',
        hotSwap: true,
        attach: 'backplane',
        interfaces: ['SATA', 'SAS'],
        nvmeBays: [],
        expander: true,
      },
      onboardSataPorts: 12,
      m2: { count: 0, interfaces: [] },
    },
    pcie: [
      { n: 1, height: 'full-height', mechanical: 16, lanes: 16, gen: 3, cpu: 1, riser: 'Riser 1' },
      { n: 2, height: 'full-height', mechanical: 8, lanes: 8, gen: 3, cpu: 1, riser: 'Riser 1' },
      { n: 3, height: 'low-profile', mechanical: 8, lanes: 8, gen: 3, cpu: 1, riser: null },
      { n: 4, height: 'full-height', mechanical: 16, lanes: 16, gen: 3, cpu: 2, riser: 'Riser 2' },
      { n: 5, height: 'full-height', mechanical: 8, lanes: 8, gen: 3, cpu: 2, riser: 'Riser 2' },
      { n: 6, height: 'low-profile', mechanical: 8, lanes: 8, gen: 3, cpu: 2, riser: null },
    ],
    ocp: null,
    psu: { bays: 2, form: 'hot-plug', maxWatts: 1600 },
    fans: { positions: 6, type: 'fan-60', hotPlug: true, minSingleCpu: 4, minDualCpu: 6 },
    shroudPartId: 'shroud-2u',
    bmc: {
      name: 'BMC con KVM remoto',
      dedicatedPort: true,
      note: 'Puerto RJ45 dedicado de management. Con él lees el event log aunque el servidor no haga POST.',
    },
    onboardNics: { ports: 4, speedGbe: 1, connector: 'RJ45' },
    basePower: { idleW: 50, peakW: 75 },
    beeper: false,
  },
];

const BY_ID: Record<string, PlatformSpec> = Object.fromEntries(PLATFORMS.map((p) => [p.id, p]));

export function getPlatform(id: PlatformId): PlatformSpec {
  const platform = BY_ID[id];
  if (!platform) throw new Error(`Unknown platform: ${String(id)}`);
  return platform;
}

export function findPlatform(id: string): PlatformSpec | null {
  return BY_ID[id] ?? null;
}

import { getPlatform } from './catalog/platforms';
import type { CpuIndex, PlatformId, PlatformSpec, SlotId, SlotInfo, SlotKind } from './types';

/**
 * Slot ids are stable strings `<kind>:<n>`:
 *   cpu:1  paste:1  heatsink:1  dimm:A1  m2:1  pcie:1  ocp:1  bay:1  caddy:1  psu:1  fan:1  shroud:1
 * DIMM slots use the label printed on the board: letter A = CPU 1, B = CPU 2; the number is the
 * manufacturer population order.
 */

const DIMM_BANK: Record<CpuIndex, string> = { 1: 'A', 2: 'B' };

export const slotId = {
  cpu: (n: CpuIndex): SlotId => `cpu:${n}`,
  paste: (n: CpuIndex): SlotId => `paste:${n}`,
  heatsink: (n: CpuIndex): SlotId => `heatsink:${n}`,
  dimm: (label: string): SlotId => `dimm:${label}`,
  m2: (n: number): SlotId => `m2:${n}`,
  pcie: (n: number): SlotId => `pcie:${n}`,
  ocp: (): SlotId => 'ocp:1',
  bay: (n: number): SlotId => `bay:${n}`,
  caddy: (n: number): SlotId => `caddy:${n}`,
  psu: (n: number): SlotId => `psu:${n}`,
  fan: (n: number): SlotId => `fan:${n}`,
  shroud: (): SlotId => 'shroud:1',
} as const;

function base(id: SlotId, kind: SlotKind, label: string, index: number): SlotInfo {
  return { id, kind, label, index, cpu: null, internal: true, hotPlug: false, dimm: null, pcie: null, bay: null, m2: null };
}

/** DIMM labels of one CPU in population order ("A1", "A2", …). */
export function dimmLabels(platform: PlatformSpec, cpu: CpuIndex): string[] {
  const count = platform.memory.channelsPerCpu * platform.memory.slotsPerChannel;
  return Array.from({ length: count }, (_, i) => `${DIMM_BANK[cpu]}${i + 1}`);
}

function buildSlots(platform: PlatformSpec): SlotInfo[] {
  const slots: SlotInfo[] = [];
  const cpus: CpuIndex[] = platform.cpu.sockets === 2 ? [1, 2] : [1];

  for (const cpu of cpus) {
    slots.push({ ...base(slotId.cpu(cpu), 'cpu', `CPU ${cpu}`, cpu), cpu });
    slots.push({ ...base(slotId.paste(cpu), 'paste', `Thermal paste CPU ${cpu}`, cpu), cpu });
    slots.push({ ...base(slotId.heatsink(cpu), 'heatsink', `Heatsink CPU ${cpu}`, cpu), cpu });
  }

  const { channelsPerCpu } = platform.memory;
  for (const cpu of cpus) {
    dimmLabels(platform, cpu).forEach((label, i) => {
      slots.push({
        ...base(slotId.dimm(label), 'dimm', `DIMM ${label}`, i + 1),
        cpu,
        dimm: { label, channel: i % channelsPerCpu, positionInChannel: Math.floor(i / channelsPerCpu), order: i + 1 },
      });
    });
  }

  for (let n = 1; n <= platform.storage.m2.count; n++) {
    slots.push({ ...base(slotId.m2(n), 'm2', `M.2 slot ${n}`, n), cpu: 1, m2: { interfaces: [...platform.storage.m2.interfaces] } });
  }

  for (const spec of platform.pcie) {
    slots.push({ ...base(slotId.pcie(spec.n), 'pcie', `PCIe slot ${spec.n}`, spec.n), cpu: spec.cpu, pcie: spec });
  }
  if (platform.ocp) {
    slots.push({ ...base(slotId.ocp(), 'ocp', 'OCP 3.0 slot', 1), cpu: platform.ocp.cpu });
  }

  const bays = platform.storage.bays;
  for (let n = 1; n <= bays.count; n++) {
    const bay = { form: bays.form, hotSwap: bays.hotSwap, nvme: bays.nvmeBays.includes(n) };
    if (bays.hotSwap) {
      slots.push({ ...base(slotId.caddy(n), 'caddy', `Caddy del bay ${n}`, n), internal: false, hotPlug: true, bay });
    }
    slots.push({ ...base(slotId.bay(n), 'bay', `Bay ${n}`, n), internal: !bays.hotSwap, hotPlug: bays.hotSwap, bay });
  }

  const hotPlugPsu = platform.psu.form === 'hot-plug';
  for (let n = 1; n <= platform.psu.bays; n++) {
    slots.push({ ...base(slotId.psu(n), 'psu', `PSU ${n}`, n), internal: !hotPlugPsu, hotPlug: hotPlugPsu });
  }

  for (let n = 1; n <= platform.fans.positions; n++) {
    slots.push({ ...base(slotId.fan(n), 'fan', `Fan ${n}`, n), hotPlug: platform.fans.hotPlug });
  }

  if (platform.shroudPartId) {
    slots.push(base(slotId.shroud(), 'shroud', 'Air shroud', 1));
  }

  return slots;
}

const CACHE = new Map<PlatformId, { list: SlotInfo[]; byId: Record<SlotId, SlotInfo> }>();

function cached(platformId: PlatformId) {
  let entry = CACHE.get(platformId);
  if (!entry) {
    const list = buildSlots(getPlatform(platformId));
    entry = { list, byId: Object.fromEntries(list.map((s) => [s.id, s])) };
    CACHE.set(platformId, entry);
  }
  return entry;
}

/** Every slot of a platform, in a sensible assembly order. */
export function listSlots(platformId: PlatformId): readonly SlotInfo[] {
  return cached(platformId).list;
}

export function findSlot(platformId: PlatformId, id: SlotId): SlotInfo | null {
  return cached(platformId).byId[id] ?? null;
}

export function slotsOfKind(platformId: PlatformId, kind: SlotKind): SlotInfo[] {
  return cached(platformId).list.filter((s) => s.kind === kind);
}

/** Label of a slot, falling back to the raw id for unknown slots. */
export function slotLabel(platformId: PlatformId, id: SlotId): string {
  return findSlot(platformId, id)?.label ?? id;
}

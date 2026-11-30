import { platformOf } from './build';
import { findPart } from './catalog/parts';
import { estimatePower } from './power';
import { raidLayout, raidSurvives } from './raidMath';
import { listSlots } from './slots';
import type {
  BootCandidate,
  BuildState,
  CardPart,
  ControllerId,
  CpuIndex,
  CpuPart,
  DimmPart,
  DrivePart,
  InstalledItem,
  PlatformSpec,
  PowerEstimate,
  PsuPart,
  SlotId,
  SlotInfo,
  StorageCableTarget,
  StorageControllerPart,
  VdState,
  VdStatus,
} from './types';

/**
 * Derived facts about a build: what is electrically alive and what the firmware can see.
 * `validateBuild`, `simulatePost`, the RAID utility and the content validators all read this one
 * analysis, which is what keeps symptoms and findings consistent with each other.
 */

export type CpuStatus = 'absent' | 'ok' | 'unseated' | 'damaged' | 'socket-mismatch' | 'unsupported-family' | 'no-boot-cpu';

export interface CpuFact {
  index: CpuIndex;
  slot: SlotId;
  item: InstalledItem | null;
  part: CpuPart | null;
  status: CpuStatus;
  working: boolean;
}

export type DimmStatus = 'ok' | 'no-cpu' | 'unseated' | 'damaged' | 'unsupported-type' | 'too-large';

export interface DimmFact {
  slot: SlotId;
  label: string;
  cpu: CpuIndex;
  channel: number;
  order: number;
  item: InstalledItem;
  part: DimmPart;
  status: DimmStatus;
  /** Initialised by the firmware and counted as usable memory. */
  detected: boolean;
}

export type SpeedLimiter = 'slowest-dimm' | 'cpu' | '2dpc' | 'platform';

export interface CpuMemoryFacts {
  cpu: CpuIndex;
  count: number;
  capacityGb: number;
  orders: number[];
  orderOk: boolean;
  /** Installed GB per channel. */
  channelGb: number[];
  channelsUsed: number;
  channelsEqual: boolean;
  countRecommended: boolean;
}

export interface MemoryFacts {
  dimms: DimmFact[];
  /** Why memory training fails for the whole system, if it does. */
  fatal: 'unsupported-type' | 'mixed-types' | null;
  installedGb: number;
  usableGb: number;
  speedMhz: number | null;
  /** Fastest rated speed among the detected DIMMs. */
  ratedMaxMhz: number | null;
  speedLimiters: SpeedLimiter[];
  ecc: boolean;
  perCpu: CpuMemoryFacts[];
}

export type CardStatus = 'ok' | 'unseated' | 'damaged' | 'no-cpu' | 'too-tall';

export interface CardFact {
  slot: SlotId;
  info: SlotInfo;
  item: InstalledItem;
  part: CardPart;
  status: CardStatus;
  detected: boolean;
}

export interface ControllerFact {
  id: ControllerId;
  kind: 'onboard-sata' | 'onboard-nvme' | 'card';
  mode: 'AHCI' | 'NVMe' | 'RAID' | 'HBA';
  name: string;
  slot: SlotId | null;
  uid: string | null;
  part: StorageControllerPart | null;
}

export type DriveStatus =
  | 'ok'
  | 'unseated'
  | 'damaged'
  | 'no-caddy'
  | 'no-cable'
  | 'no-controller'
  | 'sas-on-sata'
  | 'nvme-no-bay'
  | 'm2-interface'
  | 'no-port';

export type DriveRole = 'passthrough' | 'member' | 'hot-spare' | 'unconfigured';

export interface DriveFact {
  slot: SlotId;
  info: SlotInfo;
  item: InstalledItem;
  part: DrivePart;
  status: DriveStatus;
  detected: boolean;
  controller: ControllerId | null;
  role: DriveRole | null;
}

export type PsuStatus = 'ok' | 'no-cord' | 'unseated' | 'damaged';

export interface PsuFact {
  slot: SlotId;
  item: InstalledItem;
  part: PsuPart;
  status: PsuStatus;
  working: boolean;
}

export interface Analysis {
  build: BuildState;
  platform: PlatformSpec;
  slots: readonly SlotInfo[];
  cpus: CpuFact[];
  installedCpus: number;
  memory: MemoryFacts;
  cards: CardFact[];
  controllers: ControllerFact[];
  backplane: { cable: StorageCableTarget; controller: ControllerFact | null; problem: 'no-cable' | 'no-controller' | null };
  drives: DriveFact[];
  vds: VdStatus[];
  bootCandidates: BootCandidate[];
  /** The device the firmware would boot: the OS volume when an OS exists, else the first candidate. */
  bootDevice: BootCandidate | null;
  psus: PsuFact[];
  fans: { slot: SlotId; item: InstalledItem; working: boolean }[];
  workingFans: number;
  requiredFans: number;
  power: PowerEstimate;
}

/** True when at least one healthy PSU has its power cord plugged in (standby power on the board). */
export function hasStandbyPower(build: BuildState): boolean {
  return Object.entries(build.slots).some(([slot, item]) => {
    if (!slot.startsWith('psu:')) return false;
    const part = findPart(item.partId);
    return part?.category === 'psu' && item.seated && !item.damaged && build.workplace.cords.includes(slot);
  });
}

export function cpuWorking(a: Pick<Analysis, 'cpus'>, index: CpuIndex): boolean {
  return a.cpus.some((c) => c.index === index && c.working);
}

function analyzeCpus(build: BuildState, platform: PlatformSpec, slots: readonly SlotInfo[]): CpuFact[] {
  const facts: CpuFact[] = [];
  for (const slot of slots) {
    if (slot.kind !== 'cpu') continue;
    const index = slot.index as CpuIndex;
    const item = build.slots[slot.id] ?? null;
    const found = item ? findPart(item.partId) : null;
    const part = found?.category === 'cpu' ? found : null;
    let status: CpuStatus = 'absent';
    if (item && part) {
      if (!item.seated) status = 'unseated';
      else if (item.damaged) status = 'damaged';
      else if (part.socket !== platform.cpu.socket) status = 'socket-mismatch';
      else if (!platform.cpu.families.includes(part.family)) status = 'unsupported-family';
      else status = 'ok';
    }
    facts.push({ index, slot: slot.id, item, part, status, working: status === 'ok' });
  }
  // CPU 1 is the boot processor: CPU 2 alone cannot start the board.
  const cpu1 = facts.find((c) => c.index === 1);
  for (const fact of facts) {
    if (fact.index === 2 && fact.status === 'ok' && !cpu1?.working) {
      fact.status = 'no-boot-cpu';
      fact.working = false;
    }
  }
  return facts;
}

function analyzeMemory(build: BuildState, platform: PlatformSpec, slots: readonly SlotInfo[], cpus: CpuFact[]): MemoryFacts {
  const mem = platform.memory;
  const dimms: DimmFact[] = [];
  for (const slot of slots) {
    if (slot.kind !== 'dimm' || !slot.dimm || !slot.cpu) continue;
    const item = build.slots[slot.id];
    if (!item) continue;
    const part = findPart(item.partId);
    if (part?.category !== 'dimm') continue;
    let status: DimmStatus = 'ok';
    if (!cpuWorking({ cpus }, slot.cpu)) status = 'no-cpu';
    else if (!item.seated) status = 'unseated';
    else if (item.damaged) status = 'damaged';
    else if (part.generation !== mem.generation || !mem.kinds.includes(part.kind)) status = 'unsupported-type';
    else if (part.sizeGb > mem.maxDimmGb) status = 'too-large';
    dimms.push({ slot: slot.id, label: slot.dimm.label, cpu: slot.cpu, channel: slot.dimm.channel, order: slot.dimm.order, item, part, status, detected: false });
  }

  const ok = dimms.filter((d) => d.status === 'ok');
  let fatal: MemoryFacts['fatal'] = null;
  if (dimms.some((d) => d.status === 'unsupported-type')) fatal = 'unsupported-type';
  else if (new Set(ok.map((d) => d.part.kind)).size > 1) fatal = 'mixed-types';
  if (!fatal) for (const d of ok) d.detected = true;
  const detected = dimms.filter((d) => d.detected);

  let speedMhz: number | null = null;
  let ratedMaxMhz: number | null = null;
  const speedLimiters: SpeedLimiter[] = [];
  if (detected.length > 0) {
    const dimmMin = Math.min(...detected.map((d) => d.part.speedMhz));
    ratedMaxMhz = Math.max(...detected.map((d) => d.part.speedMhz));
    const cpuSpeeds = cpus.filter((c) => c.working && c.part).map((c) => (c.part as CpuPart).maxMemorySpeedMhz);
    const cpuMin = cpuSpeeds.length > 0 ? Math.min(...cpuSpeeds) : Infinity;
    const perChannel = new Map<string, number>();
    for (const d of detected) perChannel.set(`${d.cpu}:${d.channel}`, (perChannel.get(`${d.cpu}:${d.channel}`) ?? 0) + 1);
    const twoDpc = [...perChannel.values()].some((n) => n >= 2);
    const platformMax = twoDpc ? mem.maxSpeed2DpcMhz : mem.maxSpeedMhz;
    speedMhz = Math.min(dimmMin, cpuMin, platformMax);
    if (speedMhz < ratedMaxMhz) {
      if (dimmMin === speedMhz) speedLimiters.push('slowest-dimm');
      if (cpuMin === speedMhz) speedLimiters.push('cpu');
      if (platformMax === speedMhz) speedLimiters.push(twoDpc && mem.maxSpeed2DpcMhz < mem.maxSpeedMhz ? '2dpc' : 'platform');
    }
  }

  const perCpu: CpuMemoryFacts[] = cpus.map((c) => {
    const mine = dimms.filter((d) => d.cpu === c.index);
    const orders = mine.map((d) => d.order).sort((x, y) => x - y);
    const channelGb = Array.from({ length: mem.channelsPerCpu }, () => 0);
    for (const d of mine) channelGb[d.channel] += d.part.sizeGb;
    const used = channelGb.filter((gb) => gb > 0);
    return {
      cpu: c.index,
      count: mine.length,
      capacityGb: mine.reduce((acc, d) => acc + d.part.sizeGb, 0),
      orders,
      orderOk: orders.every((order, i) => order === i + 1),
      channelGb,
      channelsUsed: used.length,
      channelsEqual: used.every((gb) => gb === used[0]),
      countRecommended: mine.length === 0 || mem.recommendedDimmsPerCpu.includes(mine.length),
    };
  });

  return {
    dimms,
    fatal,
    installedGb: dimms.reduce((acc, d) => acc + d.part.sizeGb, 0),
    usableGb: detected.reduce((acc, d) => acc + d.part.sizeGb, 0),
    speedMhz,
    ratedMaxMhz,
    speedLimiters,
    ecc: detected.length > 0 && detected.every((d) => d.part.ecc),
    perCpu,
  };
}

function isCard(part: ReturnType<typeof findPart>): part is CardPart {
  return part?.category === 'storage-controller' || part?.category === 'nic' || part?.category === 'boot-card';
}

function analyzeCards(build: BuildState, slots: readonly SlotInfo[], cpus: CpuFact[]): CardFact[] {
  const cards: CardFact[] = [];
  for (const slot of slots) {
    if (slot.kind !== 'pcie' && slot.kind !== 'ocp') continue;
    const item = build.slots[slot.id];
    if (!item) continue;
    const part = findPart(item.partId);
    if (!isCard(part)) continue;
    let status: CardStatus = 'ok';
    if (!item.seated) status = 'unseated';
    else if (item.damaged) status = 'damaged';
    else if (slot.cpu && !cpuWorking({ cpus }, slot.cpu)) status = 'no-cpu';
    else if (slot.pcie && part.card.height === 'full-height' && slot.pcie.height === 'low-profile') status = 'too-tall';
    cards.push({ slot: slot.id, info: slot, item, part, status, detected: status === 'ok' });
  }
  return cards;
}

function analyzeStorage(
  build: BuildState,
  platform: PlatformSpec,
  slots: readonly SlotInfo[],
  cards: CardFact[],
): Pick<Analysis, 'controllers' | 'backplane' | 'drives'> {
  const controllers: ControllerFact[] = [
    { id: 'onboard-sata', kind: 'onboard-sata', mode: 'AHCI', name: 'Onboard SATA controller (AHCI)', slot: null, uid: null, part: null },
  ];
  if (platform.storage.m2.interfaces.includes('NVMe') || platform.storage.bays.nvmeBays.length > 0) {
    controllers.push({ id: 'onboard-nvme', kind: 'onboard-nvme', mode: 'NVMe', name: 'NVMe (PCIe directo al CPU)', slot: null, uid: null, part: null });
  }
  for (const card of cards) {
    if (card.detected && card.part.category === 'storage-controller') {
      controllers.push({
        id: card.slot,
        kind: 'card',
        mode: card.part.mode === 'raid' ? 'RAID' : 'HBA',
        name: card.part.name,
        slot: card.slot,
        uid: card.item.uid,
        part: card.part,
      });
    }
  }

  const cable = build.storageCable;
  let backplaneController: ControllerFact | null = null;
  let problem: 'no-cable' | 'no-controller' | null = null;
  if (cable === null) problem = 'no-cable';
  else {
    backplaneController = controllers.find((c) => c.id === cable && c.kind !== 'onboard-nvme') ?? null;
    if (!backplaneController) problem = 'no-controller';
  }

  const drives: DriveFact[] = [];
  const bays = platform.storage.bays;
  for (const slot of slots) {
    if (slot.kind !== 'bay' && slot.kind !== 'm2') continue;
    const item = build.slots[slot.id];
    if (!item) continue;
    const part = findPart(item.partId);
    if (part?.category !== 'drive') continue;

    let status: DriveStatus = 'ok';
    let controller: ControllerId | null = null;
    if (!item.seated) status = 'unseated';
    else if (item.damaged) status = 'damaged';
    else if (slot.kind === 'm2') {
      if (!slot.m2?.interfaces.includes(part.interface)) status = 'm2-interface';
      else controller = part.interface === 'NVMe' ? 'onboard-nvme' : 'onboard-sata';
    } else if (slot.bay?.hotSwap && !build.slots[`caddy:${slot.index}`]) status = 'no-caddy';
    else if (part.interface === 'NVMe') {
      if (slot.bay?.nvme) controller = 'onboard-nvme';
      else status = 'nvme-no-bay';
    } else if (problem) status = problem;
    else if (backplaneController) {
      if (backplaneController.kind === 'onboard-sata') {
        if (part.interface === 'SAS') status = 'sas-on-sata';
        else if (slot.index > platform.storage.onboardSataPorts) status = 'no-port';
        else controller = backplaneController.id;
      } else if (backplaneController.part) {
        if (!backplaneController.part.interfaces.includes(part.interface)) status = 'sas-on-sata';
        else if (slot.index > backplaneController.part.ports && !bays.expander) status = 'no-port';
        else controller = backplaneController.id;
      }
    }

    drives.push({ slot: slot.id, info: slot, item, part, status, detected: status === 'ok', controller, role: null });
  }

  // Role of each visible drive.
  const memberUids = new Set(build.raid.vds.flatMap((vd) => vd.members.map((m) => m.uid)));
  const spareUids = new Set(build.raid.hotSpares.map((s) => s.uid));
  for (const d of drives) {
    if (!d.detected) continue;
    const ctrl = controllers.find((c) => c.id === d.controller);
    if (ctrl?.mode === 'RAID') d.role = memberUids.has(d.item.uid) ? 'member' : spareUids.has(d.item.uid) ? 'hot-spare' : 'unconfigured';
    else d.role = 'passthrough';
  }

  return { controllers, backplane: { cable, controller: backplaneController, problem }, drives };
}

function analyzeVds(build: BuildState, controllers: ControllerFact[], drives: DriveFact[]): VdStatus[] {
  const byUid = new Map(drives.map((d) => [d.item.uid, d]));
  return build.raid.vds.map((vd) => {
    const layout = raidLayout(
      vd.level,
      vd.members.map((m) => m.capacityGb),
    );
    const facts = vd.members.map((m) => byUid.get(m.uid) ?? null);
    const memberSlots = facts.map((f) => f?.slot ?? null);
    const visible = facts.map((f) => f !== null && f.detected);
    const hostId = facts.find((f, i) => visible[i] && f?.controller)?.controller ?? null;
    const host = hostId ? (controllers.find((c) => c.id === hostId) ?? null) : null;

    let state: VdState;
    if (!layout.ok) state = 'failed';
    else if (!host) {
      // Nothing visible: either every member is gone/dead (failed) or the set is simply unreachable.
      const lost = vd.members.map((m, i) => m.state !== 'online' || (facts[i] !== null && (facts[i]?.item.damaged ?? false)) || facts[i] === null);
      state = raidSurvives(vd.level, lost) ? 'offline' : vd.members.every((m, i) => m.state === 'online' && facts[i] !== null && !facts[i]?.item.damaged) ? 'offline' : 'failed';
    } else if (host.mode !== 'RAID') state = 'offline';
    else if (host.uid !== vd.controllerUid) state = 'foreign';
    else {
      const lost = vd.members.map((m, i) => m.state !== 'online' || !visible[i]);
      if (!raidSurvives(vd.level, lost)) state = 'failed';
      else if (vd.members.some((m, i) => m.state === 'rebuilding' && visible[i])) state = 'rebuilding';
      else if (lost.some(Boolean)) state = 'degraded';
      else state = 'optimal';
    }
    return { vd, state, layout, memberSlots, controller: hostId };
  });
}

function analyzeBoot(build: BuildState, cards: CardFact[], controllers: ControllerFact[], drives: DriveFact[], vds: VdStatus[]): BootCandidate[] {
  const candidates: BootCandidate[] = [];
  for (const card of cards) {
    if (card.detected && card.part.category === 'boot-card') {
      candidates.push({
        ref: { kind: 'card', uid: card.item.uid },
        label: card.part.name,
        capacityGb: card.part.capacityGb,
        faultTolerance: card.part.mirrored ? 1 : 0,
        controller: card.slot,
      });
    }
  }
  const raw = drives.filter((d) => d.detected && d.role === 'passthrough');
  const pushDrive = (d: DriveFact): void => {
    candidates.push({ ref: { kind: 'drive', uid: d.item.uid }, label: `${d.info.label}: ${d.part.name}`, capacityGb: d.part.capacityGb, faultTolerance: 0, controller: d.controller ?? '' });
  };
  raw.filter((d) => d.controller === 'onboard-nvme').forEach(pushDrive);
  for (const s of vds) {
    if (s.state !== 'optimal' && s.state !== 'degraded' && s.state !== 'rebuilding') continue;
    const lost = s.vd.members.filter((m, i) => m.state !== 'online' || s.memberSlots[i] === null).length;
    candidates.push({
      ref: { kind: 'vd', id: s.vd.id },
      label: `${s.vd.name} (RAID ${s.vd.level})`,
      capacityGb: s.layout.usableGb,
      faultTolerance: Math.max(0, s.layout.faultTolerance - lost),
      controller: s.controller ?? '',
    });
  }
  raw.filter((d) => d.controller !== 'onboard-nvme').forEach(pushDrive);
  void controllers;
  void build;
  return candidates;
}

function sameRef(a: BootCandidate['ref'], b: BootCandidate['ref']): boolean {
  if (a.kind === 'vd' && b.kind === 'vd') return a.id === b.id;
  if (a.kind !== 'vd' && b.kind !== 'vd') return a.kind === b.kind && a.uid === b.uid;
  return false;
}

export function analyze(build: BuildState): Analysis {
  const platform = platformOf(build);
  const slots = listSlots(build.platformId);
  const cpus = analyzeCpus(build, platform, slots);
  const memory = analyzeMemory(build, platform, slots, cpus);
  const cards = analyzeCards(build, slots, cpus);
  const { controllers, backplane, drives } = analyzeStorage(build, platform, slots, cards);
  const vds = analyzeVds(build, controllers, drives);
  const bootCandidates = analyzeBoot(build, cards, controllers, drives, vds);
  const os = build.os;
  const bootDevice = os ? (bootCandidates.find((c) => sameRef(c.ref, os)) ?? null) : (bootCandidates[0] ?? null);

  const psus: PsuFact[] = [];
  const fans: Analysis['fans'] = [];
  for (const slot of slots) {
    const item = build.slots[slot.id];
    if (!item) continue;
    const part = findPart(item.partId);
    if (slot.kind === 'psu' && part?.category === 'psu') {
      const status: PsuStatus = !item.seated ? 'unseated' : item.damaged ? 'damaged' : !build.workplace.cords.includes(slot.id) ? 'no-cord' : 'ok';
      psus.push({ slot: slot.id, item, part, status, working: status === 'ok' });
    }
    if (slot.kind === 'fan' && part?.category === 'fan') {
      fans.push({ slot: slot.id, item, working: item.seated && !item.damaged });
    }
  }

  const installedCpus = cpus.filter((c) => c.item !== null).length;
  return {
    build,
    platform,
    slots,
    cpus,
    installedCpus,
    memory,
    cards,
    controllers,
    backplane,
    drives,
    vds,
    bootCandidates,
    bootDevice,
    psus,
    fans,
    workingFans: fans.filter((f) => f.working).length,
    requiredFans: installedCpus >= 2 ? platform.fans.minDualCpu : platform.fans.minSingleCpu,
    power: estimatePower(build),
  };
}

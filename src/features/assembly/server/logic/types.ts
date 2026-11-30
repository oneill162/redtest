/**
 * Shared types of the server-assembly logic layer.
 *
 * Everything that describes a build (`BuildState` and what hangs from it) is plain JSON data:
 * no classes, functions, Maps, Dates or undefined-only meaning, so it can be saved on the device as is.
 */

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

export type PlatformId = 'tower-entry' | 'rack-1u' | 'rack-2u';
export type PartId = string;
/** Stable slot id, e.g. `cpu:1`, `dimm:A3`, `pcie:2`, `bay:7`, `psu:1`. See `slots.ts`. */
export type SlotId = string;

export type SocketType = 'LGA1200' | 'LGA3647' | 'LGA4677';
export type MemoryGeneration = 'DDR4' | 'DDR5';
export type DimmKind = 'UDIMM' | 'RDIMM' | 'LRDIMM';
/** `U.2` is a 2.5" NVMe drive (SFF-8639 connector): mechanically an SFF drive. */
export type DriveForm = 'LFF' | 'SFF' | 'U.2' | 'M.2';
export type BayForm = 'LFF' | 'SFF';
export type StorageInterface = 'SATA' | 'SAS' | 'NVMe';
export type DriveMedia = 'HDD' | 'SSD';
export type CardHeight = 'low-profile' | 'full-height';
/** Height class of a heatsink / of the room under a chassis cover. Ordered 1U < 2U < tower. */
export type HeightClass = '1U' | '2U' | 'tower';
export type RaidLevel = 0 | 1 | 5 | 6 | 10;
export type EightyPlus = 'Bronze' | 'Silver' | 'Gold' | 'Platinum' | 'Titanium';
export type PsuForm = 'fixed' | 'hot-plug';
export type FanType = 'fan-92' | 'fan-40-dual' | 'fan-60';
export type NicConnector = 'RJ45' | 'SFP+' | 'SFP28';
export type CpuIndex = 1 | 2;

// ---------------------------------------------------------------------------------------------
// Catalog: parts
// ---------------------------------------------------------------------------------------------

export type PartCategory =
  | 'cpu'
  | 'heatsink'
  | 'thermal-paste'
  | 'dimm'
  | 'drive'
  | 'caddy'
  | 'blank'
  | 'storage-controller'
  | 'nic'
  | 'boot-card'
  | 'psu'
  | 'fan'
  | 'shroud';

interface PartBase {
  id: PartId;
  category: PartCategory;
  /** Display name (Spanish with English technical terms). */
  name: string;
  /** One or two sentences: what it is and when it is the right choice. */
  description: string;
  /** Price in generic "créditos". */
  price: number;
}

export interface CpuPart extends PartBase {
  category: 'cpu';
  socket: SocketType;
  /** Platform compatibility family: same socket does not imply same family. */
  family: string;
  cores: number;
  threads: number;
  baseGhz: number;
  tdpW: number;
  /** Highest memory speed the integrated memory controller runs. */
  maxMemorySpeedMhz: number;
}

export interface HeatsinkPart extends PartBase {
  category: 'heatsink';
  socket: SocketType;
  /** Highest CPU TDP it can dissipate with the chassis airflow. */
  ratedTdpW: number;
  height: HeightClass;
  /** True when it carries its own fan (tower coolers). */
  active: boolean;
}

export interface ThermalPastePart extends PartBase {
  category: 'thermal-paste';
}

export interface DimmPart extends PartBase {
  category: 'dimm';
  generation: MemoryGeneration;
  kind: DimmKind;
  ecc: boolean;
  sizeGb: number;
  speedMhz: number;
  /** Peak power draw of one module. */
  powerW: number;
}

export interface DrivePart extends PartBase {
  category: 'drive';
  form: DriveForm;
  interface: StorageInterface;
  media: DriveMedia;
  /** Marketed (decimal) capacity in GB. */
  capacityGb: number;
  rpm: number | null;
  idleW: number;
  activeW: number;
}

export interface CaddyPart extends PartBase {
  category: 'caddy';
  bayForm: BayForm;
  /** Drive form factors this carrier can hold. */
  holds: DriveForm[];
}

export interface BlankPart extends PartBase {
  category: 'blank';
  blankFor: 'bay-lff' | 'bay-sff' | 'psu';
}

/** Physical description shared by every add-in card. */
export interface CardFormFactor {
  connector: 'pcie' | 'ocp';
  height: CardHeight;
  /** Width of the edge connector (x4 / x8 / x16). */
  lanes: 4 | 8 | 16;
  /** PCIe generation. */
  gen: 2 | 3 | 4 | 5;
}

export interface StorageControllerPart extends PartBase {
  category: 'storage-controller';
  card: CardFormFactor;
  /** `raid` builds virtual disks; `hba` passes every drive straight to the operating system. */
  mode: 'raid' | 'hba';
  ports: number;
  interfaces: StorageInterface[];
  raidLevels: RaidLevel[];
  cacheMb: number;
  cacheProtection: 'none' | 'flash-backed';
  powerW: number;
}

export interface NicPart extends PartBase {
  category: 'nic';
  card: CardFormFactor;
  ports: number;
  speedGbe: number;
  connector: NicConnector;
  powerW: number;
}

export interface BootCardPart extends PartBase {
  category: 'boot-card';
  card: CardFormFactor;
  /** Usable capacity of the integrated mirror. */
  capacityGb: number;
  mirrored: boolean;
  powerW: number;
}

export interface PsuPart extends PartBase {
  category: 'psu';
  watts: number;
  efficiency: EightyPlus;
  form: PsuForm;
}

export interface FanPart extends PartBase {
  category: 'fan';
  fanType: FanType;
  /** Draw at full speed. */
  powerW: number;
}

export interface ShroudPart extends PartBase {
  category: 'shroud';
  platformId: PlatformId;
}

export type CardPart = StorageControllerPart | NicPart | BootCardPart;

export type Part =
  | CpuPart
  | HeatsinkPart
  | ThermalPastePart
  | DimmPart
  | DrivePart
  | CaddyPart
  | BlankPart
  | StorageControllerPart
  | NicPart
  | BootCardPart
  | PsuPart
  | FanPart
  | ShroudPart;

// ---------------------------------------------------------------------------------------------
// Catalog: platforms (chassis + motherboard)
// ---------------------------------------------------------------------------------------------

export interface PcieSlotSpec {
  /** Slot number printed on the chassis. */
  n: number;
  height: CardHeight;
  /** Physical connector width: the widest card that fits. */
  mechanical: 4 | 8 | 16;
  /** Lanes actually wired. */
  lanes: 4 | 8 | 16;
  gen: 3 | 4 | 5;
  /** CPU whose PCIe lanes feed the slot: without that CPU the slot is dead. */
  cpu: CpuIndex;
  /** Riser the slot sits on, when any. */
  riser: string | null;
}

export interface PlatformSpec {
  id: PlatformId;
  name: string;
  tagline: string;
  description: string;
  price: number;
  chassis: {
    form: 'tower' | 'rack';
    /** Height in rack units (the tower can lie in a rack with a conversion kit). */
    rackUnits: number;
    depthMm: number;
    maxHeatsinkHeight: HeightClass;
    railKit: { type: 'sliding' | 'static' | 'none'; included: boolean; note: string };
  };
  cpu: {
    sockets: 1 | 2;
    socket: SocketType;
    /** CPU families the chipset + firmware accept. */
    families: string[];
  };
  memory: {
    generation: MemoryGeneration;
    /** Module kinds the board supports (never mixed RDIMM + LRDIMM). */
    kinds: DimmKind[];
    channelsPerCpu: number;
    slotsPerChannel: number;
    maxDimmGb: number;
    /** Highest speed with one DIMM per channel. */
    maxSpeedMhz: number;
    /** Highest speed once any channel carries two DIMMs. */
    maxSpeed2DpcMhz: number;
    /** DIMM counts per CPU the manufacturer validated as balanced. */
    recommendedDimmsPerCpu: number[];
    populationNote: string;
  };
  storage: {
    bays: {
      count: number;
      form: BayForm;
      hotSwap: boolean;
      /** `backplane`: drives slide into a board; `direct-cable`: every drive gets its own data cable. */
      attach: 'backplane' | 'direct-cable';
      /** What the SAS/SATA side of the bays can carry (the controller decides what actually works). */
      interfaces: StorageInterface[];
      /** 1-based bay numbers also wired for NVMe (U.2). */
      nvmeBays: number[];
      /** A SAS expander lets a controller with fewer ports reach every bay. */
      expander: boolean;
    };
    /** Ports of the onboard SATA (AHCI) controller reachable from the bays. */
    onboardSataPorts: number;
    m2: { count: number; interfaces: StorageInterface[] };
  };
  pcie: PcieSlotSpec[];
  ocp: { cpu: CpuIndex; gen: 3 | 4 | 5; lanes: 8 | 16 } | null;
  psu: { bays: 1 | 2; form: PsuForm; maxWatts: number };
  fans: { positions: number; type: FanType; hotPlug: boolean; minSingleCpu: number; minDualCpu: number };
  shroudPartId: PartId | null;
  bmc: { name: string; dedicatedPort: boolean; note: string };
  onboardNics: { ports: number; speedGbe: number; connector: NicConnector };
  /** Motherboard, BMC and backplane, without any part installed. */
  basePower: { idleW: number; peakW: number };
  /** Entry boards have a speaker and beep on POST errors; rack servers rely on LEDs and the BMC log. */
  beeper: boolean;
}

// ---------------------------------------------------------------------------------------------
// Slots (derived from the platform)
// ---------------------------------------------------------------------------------------------

export type SlotKind =
  | 'cpu'
  | 'paste'
  | 'heatsink'
  | 'dimm'
  | 'm2'
  | 'pcie'
  | 'ocp'
  | 'bay'
  | 'caddy'
  | 'psu'
  | 'fan'
  | 'shroud';

export interface SlotInfo {
  id: SlotId;
  kind: SlotKind;
  /** Label as printed on the hardware ("DIMM A3", "PCIe slot 2"). */
  label: string;
  /** 1-based position within its kind. */
  index: number;
  /** CPU that owns the slot (CPU, heatsink, paste, DIMM, PCIe, OCP). */
  cpu: CpuIndex | null;
  /** True when the chassis cover must be open to reach it. */
  internal: boolean;
  /** True when the part may be serviced with the system powered. */
  hotPlug: boolean;
  dimm: { label: string; channel: number; positionInChannel: number; order: number } | null;
  pcie: PcieSlotSpec | null;
  bay: { form: BayForm; hotSwap: boolean; nvme: boolean } | null;
  m2: { interfaces: StorageInterface[] } | null;
}

// ---------------------------------------------------------------------------------------------
// Build state
// ---------------------------------------------------------------------------------------------

export type DamageCause = 'esd' | 'live-power' | 'wear' | 'factory';

/** One physical part instance, in a slot or on the bench. */
export interface InstalledItem {
  /** Instance id, unique within the build ("i12"). RAID membership and the OS refer to it. */
  uid: string;
  partId: PartId;
  /** False = present but not fully inserted / latched / fastened. */
  seated: boolean;
  /** True = the part is dead or unreliable and must be replaced. */
  damaged: boolean;
  damageCause: DamageCause | null;
}

export interface Workplace {
  esdStrap: boolean;
  coverOpen: boolean;
  /** The power button was pressed and main power is on. */
  powerOn: boolean;
  /** PSU slots with a power cord plugged in. */
  cords: SlotId[];
}

/** Where the data cable of the front bays goes. */
export type StorageCableTarget = 'onboard-sata' | SlotId | null;
/** Controller id: `onboard-sata`, `onboard-nvme` or the slot id of a controller / boot card. */
export type ControllerId = string;

export type VdMemberState = 'online' | 'failed' | 'rebuilding';
export interface VdMember {
  /** `InstalledItem.uid` of the drive. */
  uid: string;
  state: VdMemberState;
  /** Capacity of the member, recorded so the layout survives the drive leaving the machine. */
  capacityGb: number;
}

export interface VirtualDisk {
  id: string;
  name: string;
  level: RaidLevel;
  /** uid of the controller card that owns the configuration. A different card sees it as foreign. */
  controllerUid: string;
  /** Ordered members. RAID 10 mirrors are consecutive pairs: [0,1], [2,3]… */
  members: VdMember[];
}

export interface HotSpare {
  controllerUid: string;
  uid: string;
}

export type BootRef =
  | { kind: 'vd'; id: string }
  | { kind: 'drive'; uid: string }
  | { kind: 'card'; uid: string };

export interface BuildState {
  version: 1;
  platformId: PlatformId;
  /** Occupied slots only. */
  slots: Record<SlotId, InstalledItem>;
  /** Removed parts lying on the bench; they keep their identity (and damage). */
  bench: InstalledItem[];
  workplace: Workplace;
  storageCable: StorageCableTarget;
  raid: { vds: VirtualDisk[]; hotSpares: HotSpare[] };
  /** Where the (simulated) operating system lives, if one was installed. */
  os: BootRef | null;
  counters: {
    nextUid: number;
    nextVd: number;
    seq: number;
    /** Unprotected handlings since the last ESD damage. */
    esdExposure: number;
    /** Handlings under standby power since the last damage. */
    standbyExposure: number;
  };
  stats: { esdViolations: number; liveWorkViolations: number; damagedParts: number };
  log: LogEntry[];
}

// ---------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------

export type Action =
  | { type: 'install'; slot: SlotId; part: PartId }
  /** Install a part that is lying on the bench (keeps its identity). */
  | { type: 'install-from-bench'; slot: SlotId; uid: string }
  | { type: 'remove'; slot: SlotId }
  | { type: 'reseat'; slot: SlotId }
  | { type: 'discard'; uid: string }
  | { type: 'set-esd-strap'; on: boolean }
  | { type: 'open-cover' }
  | { type: 'close-cover' }
  | { type: 'connect-power'; slot: SlotId }
  | { type: 'disconnect-power'; slot: SlotId }
  | { type: 'press-power' }
  | { type: 'connect-storage-cable'; to: StorageCableTarget }
  | { type: 'raid-create'; controller: SlotId; level: RaidLevel; drives: SlotId[]; name?: string }
  | { type: 'raid-delete'; vd: string }
  | { type: 'raid-hot-spare'; controller: SlotId; drive: SlotId; on: boolean }
  | { type: 'raid-rebuild'; vd: string; drive: SlotId }
  | { type: 'raid-finish-rebuild'; vd: string }
  | { type: 'raid-import-foreign'; controller: SlotId }
  | { type: 'install-os'; target: BootRef };

export type RefusalCode =
  | 'UNKNOWN_SLOT'
  | 'UNKNOWN_PART'
  | 'COVER_CLOSED'
  | 'SLOT_OCCUPIED'
  | 'SLOT_EMPTY'
  | 'WRONG_KIND'
  | 'KEYING'
  | 'BLOCKED'
  | 'REQUIRES'
  | 'NOT_AVAILABLE'
  | 'RAID_INVALID';

export interface Refusal {
  code: RefusalCode;
  /** Spanish, addressed to the learner, with the physical reason. */
  reason: string;
  slots: SlotId[];
}

export type EventType =
  | 'installed'
  | 'removed'
  | 'reseated'
  | 'discarded'
  | 'esd-risk'
  | 'live-work'
  | 'part-damaged'
  | 'system-crash'
  | 'paste-spent'
  | 'esd-strap'
  | 'cover-opened'
  | 'cover-closed'
  | 'power-connected'
  | 'power-disconnected'
  | 'power-on'
  | 'power-off'
  | 'power-lost'
  | 'no-power'
  | 'cable-connected'
  | 'cable-disconnected'
  | 'vd-created'
  | 'vd-deleted'
  | 'vd-degraded'
  | 'vd-failed'
  | 'rebuild-started'
  | 'rebuild-finished'
  | 'hot-spare-set'
  | 'hot-spare-cleared'
  | 'foreign-imported'
  | 'os-installed'
  | 'os-lost'
  | 'raid-note';

export interface BuildEvent {
  type: EventType;
  tone: 'info' | 'success' | 'warning' | 'danger';
  /** Spanish message ready for a toast. */
  message: string;
  slots: SlotId[];
  /** True when a real technician would not notice it at that moment (ESD damage is invisible). */
  latent: boolean;
}

export interface ActionResult {
  /** False when the action was refused; `build` is then the unchanged input (plus the log entry). */
  ok: boolean;
  build: BuildState;
  events: BuildEvent[];
  refusal: Refusal | null;
}

export interface LogEntry {
  seq: number;
  action: Action;
  ok: boolean;
  refusal: RefusalCode | null;
  events: EventType[];
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

export type Severity = 'error' | 'warning' | 'info';

/** What the problem does when the power button is pressed. */
export type PostEffect = 'no-power' | 'no-post' | 'halt' | 'degraded' | 'none';

export type PostStage = 'power' | 'cpu' | 'memory' | 'cooling' | 'pci' | 'storage' | 'budget' | 'boot';

export type FindingCode =
  | 'CPU1_MISSING'
  | 'CPU2_WITHOUT_CPU1'
  | 'CPU_SOCKET_MISMATCH'
  | 'CPU_UNSUPPORTED_FAMILY'
  | 'CPU_MIXED_MODELS'
  | 'HEATSINK_MISSING'
  | 'HEATSINK_UNDERRATED'
  | 'HEATSINK_TOO_TALL'
  | 'THERMAL_PASTE_MISSING'
  | 'FANS_BELOW_MINIMUM'
  | 'SHROUD_MISSING'
  | 'MEM_NONE'
  | 'MEM_NO_CPU'
  | 'MEM_CPU_NO_DIMMS'
  | 'MEM_TYPE_UNSUPPORTED'
  | 'MEM_MIXED_TYPES'
  | 'MEM_NON_ECC'
  | 'MEM_DIMM_TOO_LARGE'
  | 'MEM_ORDER'
  | 'MEM_UNBALANCED'
  | 'MEM_CPU_ASYMMETRIC'
  | 'MEM_SPEED_DOWNCLOCK'
  | 'CARD_NO_CPU'
  | 'CARD_TOO_TALL'
  | 'CARD_BRACKET'
  | 'CARD_LINK_REDUCED'
  | 'CONTROLLER_UNUSED'
  | 'STORAGE_CABLE_MISSING'
  | 'DRIVE_SAS_ON_SATA'
  | 'DRIVE_NVME_NO_BAY'
  | 'M2_INTERFACE_UNSUPPORTED'
  | 'DRIVE_NO_CADDY'
  | 'DRIVE_NO_PORT'
  | 'BAY_NO_BLANK'
  | 'DRIVES_UNCONFIGURED'
  | 'NO_BOOT_DEVICE'
  | 'OS_VOLUME_MISSING'
  | 'RAID_INVALID_LAYOUT'
  | 'RAID_VD_DEGRADED'
  | 'RAID_VD_REBUILDING'
  | 'RAID_VD_FAILED'
  | 'RAID_VD_FOREIGN'
  | 'RAID_VD_OFFLINE'
  | 'RAID_MIXED_SIZES'
  | 'RAID_MIXED_MEDIA'
  | 'RAID_NO_CACHE_PROTECTION'
  | 'RAID5_LARGE_DRIVES'
  | 'RAID_HOT_SPARE_TOO_SMALL'
  | 'PSU_MISSING'
  | 'POWER_CORD_DISCONNECTED'
  | 'PSU_UNDERSIZED'
  | 'PSU_LOW_MARGIN'
  | 'PSU_NO_REDUNDANCY'
  | 'PSU_REDUNDANCY_INSUFFICIENT'
  | 'PSU_MISMATCH'
  | 'PSU_EXCEEDS_PLATFORM'
  | 'PSU_BAY_NO_BLANK'
  | 'COVER_OPEN'
  | 'COVER_OPEN_RUNNING'
  | 'STANDBY_POWER_COVER_OPEN'
  | 'ESD_STRAP_OFF'
  | 'PART_UNSEATED'
  | 'PART_DAMAGED';

export interface Finding {
  code: FindingCode;
  severity: Severity;
  /** Short Spanish headline. */
  title: string;
  /** What exactly is wrong in this build (slot labels, numbers). */
  detail: string;
  /** The reason behind the rule. */
  why: string;
  /** What to do about it. */
  fix: string;
  /** Slots to highlight. */
  slots: SlotId[];
  /** Part ids involved. */
  parts: PartId[];
  /** What happens at power-on because of this finding. */
  effect: PostEffect;
  /** POST stage where it shows up. */
  stage: PostStage;
  /** English line the firmware / BMC log prints for it, when it notices at all. */
  firmware: string | null;
}

// ---------------------------------------------------------------------------------------------
// Power
// ---------------------------------------------------------------------------------------------

export interface PowerLine {
  /** Slot id, or `platform` for the base board. */
  source: SlotId | 'platform';
  partId: PartId | null;
  label: string;
  idleW: number;
  typicalW: number;
  peakW: number;
}

export interface PowerEstimate {
  lines: PowerLine[];
  /** DC load the PSUs must deliver. */
  idleW: number;
  typicalW: number;
  peakW: number;
  /** Efficiency assumed for the wall figures (0..1) and where it comes from. */
  efficiency: number;
  efficiencySource: string;
  /** AC drawn from the outlet = DC load / efficiency. */
  wallIdleW: number;
  wallTypicalW: number;
  wallPeakW: number;
  /** Heat released into the room: wall watts × 3.412. */
  btuPerHourTypical: number;
  btuPerHourPeak: number;
  /** Smallest standard PSU size that keeps ≥ 20 % headroom over the peak. */
  recommendedPsuW: number;
  psu: {
    installed: number;
    /** Sum of healthy installed PSUs. */
    totalW: number;
    /** Capacity that survives the loss of the largest PSU (0 with a single PSU). */
    redundantW: number;
    /** Capacity used for sizing: redundantW with two PSUs, totalW with one. */
    sizingW: number;
    /** (sizingW − peakW) / sizingW, or null without PSUs. */
    margin: number | null;
    redundancy: 'none' | 'redundant' | 'insufficient';
  };
}

// ---------------------------------------------------------------------------------------------
// POST
// ---------------------------------------------------------------------------------------------

export type PostOutcome = 'no-power' | 'no-post' | 'halted' | 'booted-warnings' | 'booted-clean';

export interface PostLine {
  /** Milliseconds since the power button was pressed. */
  atMs: number;
  stage: PostStage;
  /** English, as real firmware prints it. */
  text: string;
  level: 'info' | 'ok' | 'warn' | 'error';
  /** `screen` = visible on the monitor; `bmc` = only in the BMC event log (no video). */
  source: 'screen' | 'bmc';
  slots: SlotId[];
  /** Finding that produced the line, when it reports a problem. */
  code: FindingCode | null;
}

export interface LedIndication {
  /** `system-power`, `system-health` or a slot id. */
  target: 'system-power' | 'system-health' | SlotId;
  color: 'off' | 'green' | 'amber' | 'blue';
  blink: boolean;
  /** Spanish explanation of what the LED is telling. */
  meaning: string;
}

export interface InventoryDrive {
  slot: SlotId;
  partId: PartId;
  model: string;
  capacityGb: number;
  interface: StorageInterface;
  /** `online` = member of a healthy array or passthrough; `unconfigured` = behind a RAID controller without VD. */
  state: 'online' | 'unconfigured' | 'hot-spare' | 'rebuilding' | 'failed';
}

export interface InventoryVirtualDisk {
  id: string;
  name: string;
  level: RaidLevel;
  usableGb: number;
  state: VdState;
}

export interface InventoryController {
  id: ControllerId;
  name: string;
  mode: 'AHCI' | 'NVMe' | 'RAID' | 'HBA' | 'BOOT';
  drives: InventoryDrive[];
  virtualDisks: InventoryVirtualDisk[];
}

export interface Inventory {
  cpus: { slot: SlotId; partId: PartId; model: string; cores: number; threads: number }[];
  memory: {
    /** Sum of every DIMM physically installed. */
    installedGb: number;
    /** What the firmware initialised and hands to the operating system. */
    usableGb: number;
    speedMhz: number | null;
    ecc: boolean;
    dimms: { slot: SlotId; partId: PartId; sizeGb: number }[];
  };
  controllers: InventoryController[];
  nics: { slot: SlotId | 'onboard'; name: string; ports: number; speedGbe: number; connector: NicConnector }[];
  psus: { slot: SlotId; partId: PartId; watts: number; status: 'ok' | 'no-ac' | 'failed' }[];
  bootDevice: BootCandidate | null;
}

export interface BootCandidate {
  ref: BootRef;
  label: string;
  capacityGb: number;
  /** Drive failures it survives. */
  faultTolerance: number;
  controller: ControllerId;
}

export interface PostResult {
  outcome: PostOutcome;
  /** The conclusion a technician would reach, taken from the finding that stopped the boot. */
  diagnosis: { code: FindingCode; title: string; detail: string } | null;
  lines: PostLine[];
  leds: LedIndication[];
  beep: { pattern: string; meaning: string } | null;
  inventory: Inventory;
  /** Parts that are installed but the firmware never listed. */
  undetected: { slot: SlotId; partId: PartId; reason: string }[];
  /** Findings that have a visible effect at power-on, most serious first. */
  causes: FindingCode[];
  durationMs: number;
}

// ---------------------------------------------------------------------------------------------
// RAID
// ---------------------------------------------------------------------------------------------

export type VdState = 'optimal' | 'degraded' | 'rebuilding' | 'failed' | 'foreign' | 'offline';

export interface RaidLayout {
  ok: boolean;
  /** Spanish reason when `ok` is false. */
  error: string | null;
  level: RaidLevel;
  drives: number;
  rawGb: number;
  usableGb: number;
  /** Capacity lost because members are larger than the smallest one. */
  wastedGb: number;
  /** Capacity spent on redundancy (mirror copies or parity). */
  redundancyGb: number;
  /** Drive failures survived in the worst case. */
  faultTolerance: number;
  /** Drive failures survived in the best case (RAID 10: one per mirror). */
  bestCaseFaultTolerance: number;
  /** usableGb / rawGb. */
  efficiency: number;
}

export interface VdStatus {
  vd: VirtualDisk;
  state: VdState;
  layout: RaidLayout;
  /** Slot of each member, in order; null when the drive is not in the machine. */
  memberSlots: (SlotId | null)[];
  /** Controller currently driving the members, when they are visible at all. */
  controller: ControllerId | null;
}

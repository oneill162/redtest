/**
 * Rack planning — data model.
 * Everything here is plain JSON data (no classes, no functions) so a `RackState` can be saved on the device as-is.
 * Learner-facing strings (Spanish, technical terms in English) live in the catalog, rule table and learning content.
 */

// ---------------------------------------------------------------------------------------------------------------------
// Site (the room the rack lives in)
// ---------------------------------------------------------------------------------------------------------------------

/** Nominal single-phase voltage available at the rack (208 V = line-to-line on a 120/208 V three-phase system). */
export type SiteVoltage = 120 | 208 | 230;

export type FeedId = 'A' | 'B';

/** One power path that reaches the rack. `breakerAmps` is the branch circuit breaker that protects it. */
export interface SiteFeed {
  id: FeedId;
  breakerAmps: number;
}

export interface Site {
  voltage: SiteVoltage;
  feeds: SiteFeed[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------------------------------------------------

export interface RackModel {
  id: string;
  name: string;
  description: string;
  heightU: number;
  mounting: 'floor' | 'wall';
  widthMm: number;
  /** External depth of the enclosure. */
  externalDepthMm: number;
  /** Deepest equipment that fits between the front rails and the rear door / wall. */
  usableDepthMm: number;
  /** Static load rating (equipment weight the frame can carry). */
  weightCapacityKg: number;
  /** Number of vertical 0U PDU positions at the rear (0 = no 0U space). */
  zeroUSlots: number;
  /** Height of the bottom of U1 above the floor; `null` for wall racks (installation height is chosen on site). */
  baseHeightMm: number | null;
}

export type EquipmentCategory =
  | 'server'
  | 'storage'
  | 'switch'
  | 'router'
  | 'firewall'
  | 'patch-panel'
  | 'cable-manager'
  | 'ups'
  | 'battery'
  | 'pdu'
  | 'kvm'
  | 'shelf'
  | 'blanking'
  | 'fan-tray'
  | 'brush-panel'
  | 'desktop';

/**
 * How the equipment is held:
 * - `rails`: four-post mounting (sliding or fixed rails). Uses the full depth of its U, so nothing can share that U at the rear.
 * - `cage-nuts`: two-post mounting by its ears on one face (front or rear). The opposite face stays usable if depth allows.
 * - `shelf`: no ears at all; it must sit on a shelf.
 * - `zero-u`: vertical PDU on the rear side channel; it uses no rack units.
 */
export type Mounting = 'rails' | 'cage-nuts' | 'shelf' | 'zero-u';

/** Direction of the cooling air relative to the equipment's own front panel. */
export type Airflow = 'front-to-back' | 'back-to-front' | 'side-to-side' | 'bottom-to-top' | 'passive';

/** Appliance inlets (IEC 60320). C14 pairs with C13 (10 A IEC / 15 A UL), C20 pairs with C19 (16 A IEC / 20 A UL). */
export type InletType = 'C14' | 'C20';

export type OutletType = 'C13' | 'C19' | 'NEMA 5-15R' | 'NEMA 5-20R';

/** Input connection of a PDU or UPS. The last three can only go to a site feed (dedicated receptacle or hardwired). */
export type InputPlug =
  | 'C14'
  | 'C20'
  | 'NEMA 5-15P'
  | 'NEMA 5-20P'
  | 'NEMA L5-30P'
  | 'NEMA L6-30P / IEC 60309 32 A'
  | 'hardwired';

export interface PowerSpec {
  /** Typical draw in normal operation (W). For PoE switches: without any PoE load. */
  typicalW: number;
  /** Maximum expected draw (W). For PoE switches: without any PoE load. */
  maxW: number;
  /** Power factor used to convert W to VA (VA = W / PF). */
  powerFactor: number;
  /** Number of power supplies. With 2 or more, any single one can carry the whole device (1+1 redundancy). */
  psuCount: number;
  inlet: InletType;
}

export interface NetworkSpec {
  /** Access / downlink ports. */
  ports: number;
  uplinks: number;
  media: 'copper' | 'fiber';
}

export type PoeStandard = '802.3af' | '802.3at' | '802.3bt';

export interface PoeSpec {
  standard: PoeStandard;
  /** Highest PD class a port can power (af: 3, at: 4, bt Type 3: 6, bt Type 4: 8). */
  maxClass: number;
  /** Total PoE power the switch can deliver at its ports (W). */
  budgetW: number;
}

export interface PatchSpec {
  ports: number;
  media: 'copper' | 'fiber';
}

export interface OutletGroup {
  type: OutletType;
  count: number;
}

export interface PduSpec {
  form: 'horizontal' | 'vertical';
  /** Nameplate current per site voltage it supports (the keys are the supported voltages). */
  ratedAmps: Partial<Record<SiteVoltage, number>>;
  inputPlug: InputPlug;
  outlets: OutletGroup[];
  /** `true`: shows the current it carries (metered). `false`: basic power strip. */
  metered: boolean;
  /** Length of a vertical PDU; it must fit in the rack's height. */
  lengthMm?: number;
}

export interface UpsSpec {
  topology: 'line-interactive' | 'online';
  ratedVA: number;
  ratedW: number;
  voltages: SiteVoltage[];
  inputPlug: InputPlug;
  outlets: OutletGroup[];
  /** Output / input power in normal operation (0..1). The rest is heat inside the rack. */
  efficiency: number;
  /** Usable energy of the internal battery at a low discharge rate (Wh). See `upsRuntimeMinutes`. */
  batteryWh: number;
  /** How many external battery packs it accepts (0 = none). */
  maxBatteryPacks: number;
}

export interface BatterySpec {
  /** Usable energy at a low discharge rate (Wh). */
  energyWh: number;
  /** Catalog ids of the UPS models this pack connects to. */
  compatibleUps: string[];
}

export interface ShelfSpec {
  capacityKg: number;
}

export interface EquipmentModel {
  id: string;
  category: EquipmentCategory;
  /** Full Spanish name for lists and detail views. */
  name: string;
  /** Short label that fits inside a 1U slot drawing. */
  shortName: string;
  /** One or two Spanish sentences: what it is and what to watch for when mounting it. */
  description: string;
  /** Rack units it occupies (0 for vertical 0U PDUs). */
  rackUnits: number;
  depthMm: number;
  weightKg: number;
  mounting: Mounting;
  airflow: Airflow;
  power?: PowerSpec;
  network?: NetworkSpec;
  poe?: PoeSpec;
  patch?: PatchSpec;
  pdu?: PduSpec;
  ups?: UpsSpec;
  battery?: BatterySpec;
  shelf?: ShelfSpec;
}

/** A kind of PoE powered device (PD) a learner can plan on a PoE switch. */
export interface PdType {
  id: string;
  name: string;
  /** IEEE 802.3 PD class. */
  poeClass: number;
  /** Power the switch (PSE) must reserve per device of this class (W). */
  pseWatts: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// Rack state (saved on the device)
// ---------------------------------------------------------------------------------------------------------------------

export type Face = 'front' | 'rear';

export type Mount =
  /** Occupies `rackUnits` starting at `bottomU` (U1 is the lowest position), fixed to the front or rear posts. */
  | { kind: 'u'; bottomU: number; face: Face }
  /** Vertical PDU position at the rear of the rack (0-based). */
  | { kind: 'zero-u'; slot: number };

export interface PoeDemand {
  /** `PdType.id`. */
  pdTypeId: string;
  count: number;
}

export interface Placement {
  /** Instance id, unique inside the rack ("p1", "p2"…). */
  id: string;
  /** Catalog id of the equipment. */
  itemId: string;
  mount: Mount;
  /** Only for PoE switches: the powered devices planned on its ports. */
  poe?: PoeDemand[];
}

/** The plug end of a power cord: PSU number `inlet` (0-based) of a device, or the single input (0) of a PDU / UPS. */
export interface PlugRef {
  placementId: string;
  inlet: number;
}

export type PowerTarget =
  /** Straight to a site feed. Only PDUs and UPS units connect this way. */
  | { kind: 'feed'; feed: FeedId }
  /** Outlet number `outlet` (0-based, see `listOutlets`) of a PDU or UPS placed in the rack. */
  | { kind: 'outlet'; placementId: string; outlet: number };

export interface PowerLink {
  from: PlugRef;
  to: PowerTarget;
}

/** External battery pack `packId` cabled to UPS `upsId` (both are placement ids). */
export interface BatteryLink {
  packId: string;
  upsId: string;
}

export type ChecklistKey = 'grounded' | 'labeled';

export interface RackState {
  version: 1;
  /** Catalog id of the rack model. */
  rackId: string;
  placements: Placement[];
  links: PowerLink[];
  batteryLinks: BatteryLink[];
  /** Things the simulator cannot see and the learner confirms by hand. */
  checklist: Record<ChecklistKey, boolean>;
  /** Next number used to build a placement id. */
  nextId: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------------------------------

export type RefusalCode =
  | 'unknown-rack'
  | 'unknown-item'
  | 'unknown-placement'
  | 'wrong-mount-kind'
  | 'out-of-bounds'
  | 'overlap'
  | 'too-deep'
  | 'depth-conflict'
  | 'no-zero-u-space'
  | 'zero-u-slot-taken'
  | 'zero-u-too-long'
  | 'needs-shelf'
  | 'shelf-too-small'
  | 'shelf-in-use'
  | 'no-power-inlet'
  | 'unknown-inlet'
  | 'device-needs-outlet'
  | 'not-a-power-source'
  | 'pdu-daisy-chain'
  | 'ups-needs-feed'
  | 'plug-needs-feed'
  | 'unknown-outlet'
  | 'wrong-inlet'
  | 'outlet-taken'
  | 'no-free-outlet'
  | 'not-connected'
  | 'not-a-battery'
  | 'not-a-ups'
  | 'battery-incompatible'
  | 'battery-limit'
  | 'no-poe'
  | 'invalid-poe';

export interface Refusal {
  ok: false;
  code: RefusalCode;
  /** Spanish sentence for the learner: what is physically impossible and why. */
  reason: string;
  /** Placements involved (e.g. the equipment already in that position), so the UI can highlight them. */
  placementIds: string[];
  /** Rack units involved. */
  units: number[];
}

export interface ActionOk {
  ok: true;
  state: RackState;
  /** Placement created or changed by the action, when there is one. */
  placementId?: string;
}

export type ActionResult = ActionOk | Refusal;

/** Result of a dry run (`canPlace`, `canConnectPower`). */
export type Check = { ok: true } | Refusal;

// ---------------------------------------------------------------------------------------------------------------------
// Elevation (what the UI draws)
// ---------------------------------------------------------------------------------------------------------------------

export interface ElevationCell {
  placementId: string;
  itemId: string;
  /**
   * `mounted`: the equipment is fixed to this face.
   * `through`: it is fixed to the opposite face but its body fills this side too (four-post equipment).
   */
  role: 'mounted' | 'through';
  /** Bottom and top U of the whole item. */
  bottomU: number;
  topU: number;
  /** `true` on the lowest / highest U of the item (handy to draw one box per item). */
  isBottom: boolean;
  isTop: boolean;
}

export interface ElevationRow {
  u: number;
  front: ElevationCell | null;
  rear: ElevationCell | null;
  /** Depth still free for equipment mounted on that face of this U (0 when the face is taken). */
  frontFreeDepthMm: number;
  rearFreeDepthMm: number;
}

export interface ZeroUCell {
  slot: number;
  placementId: string | null;
  itemId: string | null;
}

export interface Elevation {
  rackId: string;
  heightU: number;
  /** One row per rack unit, from the top (U = heightU) down to U1 — the order in which a rack is drawn. */
  rows: ElevationRow[];
  zeroU: ZeroUCell[];
}

export interface FreeBlock {
  bottomU: number;
  sizeU: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// Power flow and statistics
// ---------------------------------------------------------------------------------------------------------------------

export interface Load {
  watts: number;
  va: number;
}

export type LoadBasis = 'typical' | 'peak';

/**
 * `normal`: every site feed is up.
 * `feed-down`: the feeds in `failedFeeds` are lost for good (a UPS on them ends up empty), the rest keep working.
 * `outage`: the utility is gone; only what hangs from a UPS keeps running, on battery.
 */
export type FlowScenario = 'normal' | 'feed-down' | 'outage';

export interface PsuFlow {
  inlet: number;
  connected: boolean;
  /** The PDU / UPS it is plugged into (placement id). */
  sourceId: string | null;
  /** UPS in its path, if any. */
  upsId: string | null;
  /** Site feed at the root of its path. */
  feed: FeedId | null;
  /** `true` when its path delivers power in this scenario. */
  live: boolean;
  load: Load;
}

export interface DeviceFlow {
  placementId: string;
  /** What the device needs in this basis (independent of the wiring). */
  demand: Load;
  /** Part of `demand.watts` that leaves the rack through the network cables as PoE. */
  poeWatts: number;
  powered: boolean;
  psus: PsuFlow[];
}

export interface UnitFlow {
  placementId: string;
  kind: 'pdu' | 'ups';
  /** Directly upstream: a feed, a UPS (placement id) or nothing. */
  feed: FeedId | null;
  upsId: string | null;
  connected: boolean;
  live: boolean;
  /** Load at its outlets. */
  output: Load;
  /** Load it takes from upstream (a UPS adds its losses; 0 for a UPS on battery). */
  input: Load;
  /** Output current at the site voltage (what the PDU rating and a metered PDU refer to). */
  outputAmps: number;
  /** Input current at the site voltage. */
  inputAmps: number;
}

export interface FeedFlow {
  feed: FeedId;
  breakerAmps: number;
  live: boolean;
  load: Load;
  amps: number;
}

export interface PowerFlow {
  basis: LoadBasis;
  scenario: FlowScenario;
  failedFeeds: FeedId[];
  devices: DeviceFlow[];
  units: UnitFlow[];
  feeds: FeedFlow[];
}

export interface PduStats {
  placementId: string;
  /** Nameplate current at the site voltage (0 when the PDU is not made for it). */
  ratedAmps: number;
  /** 80 % of the nameplate: the planning limit for continuous loads. */
  limitAmps: number;
  typical: Load;
  peak: Load;
  typicalAmps: number;
  peakAmps: number;
  /** Peak current as a fraction of the nameplate (0..1+). */
  peakRatio: number;
  outletsTotal: number;
  outletsUsed: number;
  feed: FeedId | null;
  upsId: string | null;
}

export interface FeedStats {
  feed: FeedId;
  breakerAmps: number;
  limitAmps: number;
  typical: Load;
  peak: Load;
  typicalAmps: number;
  peakAmps: number;
  /** Peak current on this feed if every other feed is lost (equals `peakAmps` on single-feed sites). */
  failoverPeakAmps: number;
}

export interface UpsStats {
  placementId: string;
  ratedW: number;
  ratedVA: number;
  /** Load it carries when the utility fails (every device with a PSU behind it), typical and peak. */
  typical: Load;
  peak: Load;
  /** Peak load as a fraction of the rating: the larger of W / ratedW and VA / ratedVA. */
  peakRatio: number;
  batteryPacks: number;
  batteryWh: number;
  /** Estimated minutes on battery at the typical load; `null` with no load. 0 when overloaded. */
  runtimeMin: number | null;
  /** Same at the peak load. */
  runtimePeakMin: number | null;
  feed: FeedId | null;
}

export interface RackStats {
  heightU: number;
  /** U with something mounted on either face (blanking panels included). */
  usedU: number;
  /** U completely empty, front and rear. */
  freeU: number;
  /** U whose front is open: equipment could go there, but until then hot air can come back through it. */
  openFrontU: number;
  /** U covered only by blanking panels. */
  blankedU: number;
  /** U without real equipment (empty or blanked): the space reserved for growth. */
  growthU: number;
  largestFreeBlock: FreeBlock | null;
  weightKg: number;
  weightCapacityKg: number;
  /** Height of the centre of gravity of the mounted equipment, in U from the bottom; `null` for an empty rack. */
  centerOfGravityU: number | null;
  /** Design load of all equipment in the rack, wired or not. */
  typical: Load;
  peak: Load;
  /** PoE power that leaves the rack through the cables (does not heat the rack). */
  poeWatts: number;
  poeBudgetW: number;
  /** Heat released inside the rack: equipment draw minus PoE delivered plus UPS losses. */
  heatTypicalW: number;
  heatPeakW: number;
  btuPerHourTypical: number;
  btuPerHourPeak: number;
  coolingTonsTypical: number;
  coolingTonsPeak: number;
  pdus: PduStats[];
  feeds: FeedStats[];
  upses: UpsStats[];
  /** Powered equipment with no PSU connected. */
  unpoweredIds: string[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------------------------------

export type Severity = 'error' | 'warn' | 'info';

export type FindingCategory = 'physical' | 'power' | 'cooling' | 'cabling' | 'planning' | 'checklist';

export type FindingCode =
  // physical
  | 'out-of-bounds'
  | 'overlap'
  | 'depth-exceeded'
  | 'depth-tight'
  | 'over-weight'
  | 'ups-not-at-bottom'
  | 'heavy-high'
  | 'top-heavy'
  | 'shelf-missing'
  | 'shelf-overload'
  // power
  | 'voltage-mismatch'
  | 'feed-unavailable'
  | 'unit-unfed'
  | 'device-unpowered'
  | 'psu-unconnected'
  | 'not-enough-outlets'
  | 'pdu-overload'
  | 'pdu-over-80'
  | 'feed-overload'
  | 'feed-over-80'
  | 'ups-overload'
  | 'ups-over-80'
  | 'ups-runtime'
  | 'ups-runtime-short'
  | 'redundancy-same-pdu'
  | 'redundancy-same-feed'
  | 'redundancy-same-ups'
  | 'single-corded'
  | 'failover-overload'
  | 'failover-over-80'
  | 'poe-over-budget'
  | 'poe-ports-exceeded'
  | 'poe-class-unsupported'
  | 'battery-unlinked'
  | 'battery-not-adjacent'
  // cooling
  | 'open-u-gaps'
  | 'mixed-airflow'
  | 'airflow-reversed'
  | 'wall-rack-heat'
  // cabling and ergonomics
  | 'patch-panel-no-manager'
  | 'patch-panel-far'
  | 'kvm-height'
  // planning
  | 'no-growth-space'
  // checklist
  | 'checklist-grounding'
  | 'checklist-labels';

/** Static, learner-facing description of a rule (the "why" behind every finding with that code). */
export interface RuleInfo {
  code: FindingCode;
  severity: Severity;
  category: FindingCategory;
  /** Short Spanish title. */
  title: string;
  /** Why it matters in a real installation. */
  why: string;
  /** How to fix it in the simulator. */
  fix: string;
}

export interface Finding {
  code: FindingCode;
  severity: Severity;
  category: FindingCategory;
  title: string;
  /** What exactly is wrong in this rack, with the numbers. */
  detail: string;
  why: string;
  fix: string;
  /** Placements to highlight. */
  placementIds: string[];
  /** Rack units to highlight. */
  units: number[];
  /** Feeds involved. */
  feeds: FeedId[];
  /** Numbers behind `detail` (amps, limits, minutes…) for gauges and tests. */
  data: Record<string, number | string>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Learning content
// ---------------------------------------------------------------------------------------------------------------------

/** Machine-checkable goal of a tutorial step. */
export type StepExpect =
  | { kind: 'checklist'; item: ChecklistKey }
  /** At least `count` (default 1) units of `itemId` mounted; optionally at an exact position. */
  | { kind: 'placed'; itemId: string; bottomU?: number; face?: Face; count?: number }
  /** The single input of every unit of `itemId` goes to a site feed. */
  | { kind: 'fed-from-feed'; itemId: string }
  /** Every PSU / input of every unit of `itemId` is plugged into a unit of `sourceItemId`. */
  | { kind: 'plugged-into'; itemId: string; sourceItemId: string }
  /** The PoE plan of the switch `itemId` covers `demand`. */
  | { kind: 'poe-plan'; itemId: string; demand: PoeDemand[] }
  /** No rack unit is left open at the front. */
  | { kind: 'no-open-u' }
  /** `validateRack` reports nothing at `warn` level or above. */
  | { kind: 'clean' };

export interface TutorialStep {
  id: string;
  title: string;
  /** What to do, in the imperative ("Monta el UPS en U1"). */
  instruction: string;
  /** The reason behind the step. */
  why: string;
  /** Extra help when the learner is stuck. */
  hint: string;
  expect: StepExpect;
  /** Catalog items worth highlighting in the palette during this step. */
  focusItemIds: string[];
}

export interface Tutorial {
  id: string;
  title: string;
  intro: string;
  rackId: string;
  site: Site;
  inventory: InventoryLine[];
  steps: TutorialStep[];
  outro: string;
}

export interface TutorialStepStatus {
  stepId: string;
  done: boolean;
}

export interface TutorialProgress {
  steps: TutorialStepStatus[];
  /** Index of the first step that is not done; equals `steps.length` when the tutorial is complete. */
  currentIndex: number;
  completed: boolean;
}

/** What the learner may add in an exercise: a catalog item and how many units are in stock. */
export interface InventoryLine {
  itemId: string;
  max: number;
}

export interface WorkOrderCheckResult {
  id: string;
  title: string;
  passed: boolean;
  /** A failed critical check fails the whole work order, whatever the score. */
  critical: boolean;
  weight: number;
  /** Why this point matters (always shown). */
  explain: string;
  /** What was found in the learner's rack. */
  detail: string;
  placementIds: string[];
  units: number[];
}

export interface WorkOrderResult {
  orderId: string;
  checks: WorkOrderCheckResult[];
  /** 0..100. */
  score: number;
  /** Score needed to pass (0..100). */
  passScore: number;
  passed: boolean;
  findings: Finding[];
  stats: RackStats;
}

export interface WorkOrderSummary {
  id: string;
  title: string;
  /** 1 = starter, 2 = intermediate, 3 = advanced. */
  level: 1 | 2 | 3;
  /** Rough time in minutes. */
  minutes: number;
  /** The customer's request. */
  brief: string;
  objectives: string[];
  constraints: string[];
  hints: string[];
  rackId: string;
  site: Site;
  inventory: InventoryLine[];
  /** PoE devices the order asks to power, if any. */
  poeDemand: PoeDemand[];
  passScore: number;
  /** Titles of the points that will be graded, in order. */
  checklist: { id: string; title: string; critical: boolean; weight: number }[];
}

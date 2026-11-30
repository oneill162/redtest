/**
 * Power math: device demand, load flow through PDUs / UPS / feeds in different scenarios, UPS runtime, heat.
 * All formulas are deterministic; rules of thumb are named as such.
 */
import { getPdType } from './catalog';
import { resolvePlacements } from './geometry';
import type { Resolved } from './geometry';
import type {
  DeviceFlow,
  EquipmentModel,
  FeedFlow,
  FeedId,
  FlowScenario,
  Load,
  LoadBasis,
  Placement,
  PowerFlow,
  PsuFlow,
  RackState,
  Site,
  UnitFlow,
  UpsSpec,
} from './types';

/** 1 W dissipated continuously = 3.412 BTU/h. */
export const BTU_PER_WATT_HOUR = 3.412142;
/** 1 ton of refrigeration = 12 000 BTU/h (about 3.517 kW). */
export const BTU_PER_TON = 12000;
/**
 * Continuous loads are planned at no more than 80 % of the circuit rating. Mandatory for branch circuits under the
 * NEC (North America); a widely used design margin everywhere else.
 */
export const CONTINUOUS_LOAD_FACTOR = 0.8;
/** Rule of thumb: a PoE switch turns about 90 % of the extra power it draws into PoE at the ports. */
export const POE_EFFICIENCY = 0.9;
/** Input power factor of an online (double-conversion) UPS with active PFC. */
export const UPS_ONLINE_INPUT_PF = 0.99;
/**
 * Runtime model: share of the internal battery's energy that is lost when it is discharged at the UPS's full rated
 * power (lead-acid batteries deliver less energy the faster they are drained). Calibrated on typical runtime charts:
 * about 7 min at full load and 23 min at half load for a 1500 VA / 1000 W line-interactive unit.
 */
export const RUNTIME_RATE_DERATING = 0.55;

export function wattsToBtuPerHour(watts: number): number {
  return watts * BTU_PER_WATT_HOUR;
}

export function btuPerHourToTons(btuPerHour: number): number {
  return btuPerHour / BTU_PER_TON;
}

export function ampsAt(va: number, voltage: number): number {
  return va / voltage;
}

/** Nameplate current of a PDU at the site voltage, or 0 when it is not built for that voltage. */
export function pduRatedAmps(item: EquipmentModel, site: Site): number {
  return item.pdu?.ratedAmps[site.voltage] ?? 0;
}

// ---- PoE --------------------------------------------------------------------------------------------------------------

export interface PoeAllocation {
  /** Power the plan reserves at the switch ports (sum of PSE class power). */
  plannedW: number;
  /** Number of powered devices planned. */
  devices: number;
  /** Highest PD class in the plan (0 with no plan). */
  highestClass: number;
  /** What the switch can really deliver: the plan, capped by its PoE budget. */
  deliveredW: number;
}

/** Totals of the PoE plan of a placement (zeros for anything that is not a PoE switch). */
export function poeAllocation(placement: Placement, item: EquipmentModel): PoeAllocation {
  if (!item.poe) return { plannedW: 0, devices: 0, highestClass: 0, deliveredW: 0 };
  let plannedW = 0;
  let devices = 0;
  let highestClass = 0;
  for (const line of placement.poe ?? []) {
    const pd = getPdType(line.pdTypeId);
    if (!pd) continue;
    plannedW += pd.pseWatts * line.count;
    devices += line.count;
    if (line.count > 0) highestClass = Math.max(highestClass, pd.poeClass);
  }
  return { plannedW, devices, highestClass, deliveredW: Math.min(plannedW, item.poe.budgetW) };
}

/**
 * Electrical demand of one piece of equipment. PoE switches add the planned PoE load divided by `POE_EFFICIENCY`.
 * Returns `null` for passive items and for PDUs / UPS units (they pass load through instead of creating it).
 */
export function deviceDemand(placement: Placement, item: EquipmentModel, basis: LoadBasis): { load: Load; poeWatts: number } | null {
  if (!item.power || item.pdu || item.ups) return null;
  const base = basis === 'typical' ? item.power.typicalW : item.power.maxW;
  const poeWatts = poeAllocation(placement, item).deliveredW;
  const watts = base + poeWatts / POE_EFFICIENCY;
  return { load: { watts, va: watts / item.power.powerFactor }, poeWatts };
}

// ---- UPS runtime ------------------------------------------------------------------------------------------------------

/**
 * Estimated minutes on battery.
 *
 *   usable Wh = (internal + external Wh) − RUNTIME_RATE_DERATING × (load / rated W) × internal Wh
 *   minutes   = 60 × usable Wh / load
 *
 * The second term models that a battery drained fast gives back less energy; external packs share the current, so
 * they add their full energy. The result always falls when the load grows and rises with more battery. It is an
 * approximation for planning: real runtime depends on battery age and temperature (check the maker's runtime chart).
 *
 * Returns `null` with no load and 0 when the load exceeds the UPS rating (it cannot hold it at all).
 */
export function upsRuntimeMinutes(ups: UpsSpec, loadW: number, externalBatteryWh = 0): number | null {
  if (loadW <= 0) return null;
  if (loadW > ups.ratedW) return 0;
  const usableWh = ups.batteryWh + externalBatteryWh - RUNTIME_RATE_DERATING * (loadW / ups.ratedW) * ups.batteryWh;
  return (60 * usableWh) / loadW;
}

/** External battery energy (Wh) and pack count cabled to a UPS. */
export function batteryOf(state: RackState, upsPlacementId: string, resolved: Resolved[] = resolvePlacements(state)): { packs: number; energyWh: number } {
  let packs = 0;
  let energyWh = 0;
  for (const link of state.batteryLinks) {
    if (link.upsId !== upsPlacementId) continue;
    const pack = resolved.find((r) => r.placement.id === link.packId);
    if (!pack?.item.battery) continue;
    packs += 1;
    energyWh += pack.item.battery.energyWh;
  }
  return { packs, energyWh };
}

// ---- Load flow ----------------------------------------------------------------------------------------------------------

export interface FlowOptions {
  basis: LoadBasis;
  /** Default `normal`. */
  scenario?: FlowScenario;
  /** Feeds lost in the `feed-down` scenario. */
  failedFeeds?: FeedId[];
}

interface UnitNode {
  r: Resolved;
  kind: 'pdu' | 'ups';
  feed: FeedId | null;
  upsId: string | null;
  connected: boolean;
  live: boolean;
  output: Load;
}

/**
 * Who carries how much in a given scenario.
 *
 * - A device spreads its demand evenly over its PSUs that still receive power; with none, it is off.
 * - A PDU passes its outlets' load upstream. A UPS takes `output / efficiency` from its feed.
 * - `feed-down`: a failed feed takes down everything that hangs from it, UPS included (its battery only buys minutes).
 * - `outage`: no feed at all; only UPS-backed paths stay up, and the UPS takes nothing from upstream.
 */
export function computePowerFlow(state: RackState, site: Site, options: FlowOptions): PowerFlow {
  const scenario: FlowScenario = options.scenario ?? 'normal';
  const failedFeeds = scenario === 'feed-down' ? (options.failedFeeds ?? []) : [];
  const resolved = resolvePlacements(state);
  const siteFeeds = new Set(site.feeds.map((f) => f.id));

  const feedLive = (feed: FeedId): boolean => {
    if (!siteFeeds.has(feed)) return false;
    if (scenario === 'outage') return false;
    return !failedFeeds.includes(feed);
  };

  // 1. Resolve the upstream path of every PDU and UPS (UPS first: PDUs may hang from them).
  const nodes = new Map<string, UnitNode>();
  const inputLink = (id: string) => state.links.find((l) => l.from.placementId === id && l.from.inlet === 0);
  for (const r of resolved) {
    if (!r.item.ups) continue;
    const link = inputLink(r.placement.id);
    const feed = link?.to.kind === 'feed' ? link.to.feed : null;
    // On battery a UPS keeps going as long as it had a working feed to charge from.
    const live = feed !== null && (scenario === 'outage' ? siteFeeds.has(feed) : feedLive(feed));
    nodes.set(r.placement.id, { r, kind: 'ups', feed, upsId: null, connected: feed !== null, live, output: { watts: 0, va: 0 } });
  }
  for (const r of resolved) {
    if (!r.item.pdu) continue;
    const link = inputLink(r.placement.id);
    let feed: FeedId | null = null;
    let upsId: string | null = null;
    let live = false;
    let connected = false;
    if (link?.to.kind === 'feed') {
      feed = link.to.feed;
      connected = true;
      live = feedLive(feed);
    } else if (link?.to.kind === 'outlet') {
      const ups = nodes.get(link.to.placementId);
      if (ups?.kind === 'ups') {
        upsId = ups.r.placement.id;
        feed = ups.feed;
        connected = true;
        live = ups.live;
      }
    }
    nodes.set(r.placement.id, { r, kind: 'pdu', feed, upsId, connected, live, output: { watts: 0, va: 0 } });
  }

  // 2. Devices share their demand among live PSUs.
  const devices: DeviceFlow[] = [];
  for (const r of resolved) {
    const demand = deviceDemand(r.placement, r.item, options.basis);
    if (!demand || !r.item.power) continue;
    const psus: PsuFlow[] = [];
    for (let inlet = 0; inlet < r.item.power.psuCount; inlet++) {
      const link = state.links.find((l) => l.from.placementId === r.placement.id && l.from.inlet === inlet);
      const node = link?.to.kind === 'outlet' ? nodes.get(link.to.placementId) : undefined;
      psus.push({
        inlet,
        connected: node !== undefined,
        sourceId: node ? node.r.placement.id : null,
        upsId: node ? (node.kind === 'ups' ? node.r.placement.id : node.upsId) : null,
        feed: node ? node.feed : null,
        live: node ? node.live : false,
        load: { watts: 0, va: 0 },
      });
    }
    const livePsus = psus.filter((p) => p.live);
    for (const psu of livePsus) {
      psu.load = { watts: demand.load.watts / livePsus.length, va: demand.load.va / livePsus.length };
      const node = psu.sourceId ? nodes.get(psu.sourceId) : undefined;
      if (node) {
        node.output.watts += psu.load.watts;
        node.output.va += psu.load.va;
      }
    }
    devices.push({ placementId: r.placement.id, demand: demand.load, poeWatts: demand.poeWatts, powered: livePsus.length > 0, psus });
  }

  // 3. PDUs behind a UPS pass their load on to it.
  for (const node of nodes.values()) {
    if (node.kind !== 'pdu' || !node.upsId || !node.live) continue;
    const ups = nodes.get(node.upsId);
    if (ups) {
      ups.output.watts += node.output.watts;
      ups.output.va += node.output.va;
    }
  }

  // 4. Inputs, currents and feeds.
  const feedLoads = new Map<FeedId, Load>();
  const units: UnitFlow[] = [];
  for (const r of resolved) {
    const node = nodes.get(r.placement.id);
    if (!node) continue;
    let input: Load = { watts: 0, va: 0 };
    if (node.live) {
      if (node.kind === 'pdu') {
        input = { ...node.output };
      } else if (scenario !== 'outage' && r.item.ups) {
        const watts = node.output.watts / r.item.ups.efficiency;
        const va = r.item.ups.topology === 'online' ? watts / UPS_ONLINE_INPUT_PF : node.output.va / r.item.ups.efficiency;
        input = { watts, va };
      }
    }
    if (node.live && node.upsId === null && node.feed !== null && scenario !== 'outage') {
      const sum = feedLoads.get(node.feed) ?? { watts: 0, va: 0 };
      feedLoads.set(node.feed, { watts: sum.watts + input.watts, va: sum.va + input.va });
    }
    units.push({
      placementId: r.placement.id,
      kind: node.kind,
      feed: node.feed,
      upsId: node.upsId,
      connected: node.connected,
      live: node.live,
      output: { ...node.output },
      input,
      outputAmps: ampsAt(node.output.va, site.voltage),
      inputAmps: ampsAt(input.va, site.voltage),
    });
  }

  const feeds: FeedFlow[] = site.feeds.map((f) => {
    const load = feedLoads.get(f.id) ?? { watts: 0, va: 0 };
    return { feed: f.id, breakerAmps: f.breakerAmps, live: feedLive(f.id), load, amps: ampsAt(load.va, site.voltage) };
  });

  return { basis: options.basis, scenario, failedFeeds, devices, units, feeds };
}

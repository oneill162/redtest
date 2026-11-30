/**
 * Rack statistics: space, weight, power, current per PDU and per feed, UPS load and runtime, heat.
 */
import { getItem, getRack, outletTypesOf } from './catalog';
import { getElevation, isUMounted, largestFreeBlock, resolvePlacements } from './geometry';
import {
  CONTINUOUS_LOAD_FACTOR,
  batteryOf,
  btuPerHourToTons,
  computePowerFlow,
  deviceDemand,
  pduRatedAmps,
  upsRuntimeMinutes,
  wattsToBtuPerHour,
} from './power';
import type { FeedStats, Load, PduStats, PowerFlow, RackState, RackStats, Site, UpsStats } from './types';

const ZERO: Load = { watts: 0, va: 0 };

function upsLossWatts(state: RackState, flow: PowerFlow): number {
  let loss = 0;
  for (const unit of flow.units) {
    if (unit.kind !== 'ups' || !unit.live) continue;
    loss += Math.max(unit.input.watts - unit.output.watts, 0);
  }
  return loss;
}

/** Everything the dashboard of a rack needs, for a given site. */
export function computeStats(state: RackState, site: Site): RackStats {
  const rack = getRack(state.rackId);
  const resolved = resolvePlacements(state);
  const elevation = getElevation(state);

  // ---- Space ----
  let usedU = 0;
  let freeU = 0;
  let openFrontU = 0;
  let blankedU = 0;
  let growthU = 0;
  for (const row of elevation.rows) {
    const cells = [row.front, row.rear].filter((c) => c !== null);
    const real = cells.some((c) => getItem(c.itemId)?.category !== 'blanking');
    if (cells.length > 0) usedU += 1;
    else freeU += 1;
    if (row.front === null) openFrontU += 1;
    if (!real) {
      growthU += 1;
      if (cells.length > 0) blankedU += 1;
    }
  }

  // ---- Weight ----
  let weightKg = 0;
  let moment = 0;
  let mountedKg = 0;
  for (const r of resolved) {
    weightKg += r.item.weightKg;
    if (isUMounted(r)) {
      moment += r.item.weightKg * (r.bottomU - 1 + (r.topU - r.bottomU + 1) / 2);
      mountedKg += r.item.weightKg;
    }
  }

  // ---- Design load ----
  const typical: Load = { ...ZERO };
  const peak: Load = { ...ZERO };
  let poeWatts = 0;
  let poeBudgetW = 0;
  for (const r of resolved) {
    const t = deviceDemand(r.placement, r.item, 'typical');
    const p = deviceDemand(r.placement, r.item, 'peak');
    if (t && p) {
      typical.watts += t.load.watts;
      typical.va += t.load.va;
      peak.watts += p.load.watts;
      peak.va += p.load.va;
      poeWatts += t.poeWatts;
    }
    if (r.item.poe) poeBudgetW += r.item.poe.budgetW;
  }

  // ---- Flows ----
  const normalTypical = computePowerFlow(state, site, { basis: 'typical' });
  const normalPeak = computePowerFlow(state, site, { basis: 'peak' });
  const outageTypical = computePowerFlow(state, site, { basis: 'typical', scenario: 'outage' });
  const outagePeak = computePowerFlow(state, site, { basis: 'peak', scenario: 'outage' });

  const pdus: PduStats[] = [];
  const upses: UpsStats[] = [];
  for (const r of resolved) {
    const id = r.placement.id;
    if (r.item.pdu) {
      const t = normalTypical.units.find((u) => u.placementId === id);
      const p = normalPeak.units.find((u) => u.placementId === id);
      const ratedAmps = pduRatedAmps(r.item, site);
      const outletsTotal = outletTypesOf(r.item).length;
      const outletsUsed = state.links.filter((l) => l.to.kind === 'outlet' && l.to.placementId === id).length;
      pdus.push({
        placementId: id,
        ratedAmps,
        limitAmps: ratedAmps * CONTINUOUS_LOAD_FACTOR,
        typical: t ? t.output : { ...ZERO },
        peak: p ? p.output : { ...ZERO },
        typicalAmps: t ? t.outputAmps : 0,
        peakAmps: p ? p.outputAmps : 0,
        peakRatio: p && ratedAmps > 0 ? p.outputAmps / ratedAmps : 0,
        outletsTotal,
        outletsUsed,
        feed: p ? p.feed : null,
        upsId: p ? p.upsId : null,
      });
    }
    if (r.item.ups) {
      const t = outageTypical.units.find((u) => u.placementId === id);
      const p = outagePeak.units.find((u) => u.placementId === id);
      const battery = batteryOf(state, id, resolved);
      const typicalLoad = t ? t.output : { ...ZERO };
      const peakLoad = p ? p.output : { ...ZERO };
      upses.push({
        placementId: id,
        ratedW: r.item.ups.ratedW,
        ratedVA: r.item.ups.ratedVA,
        typical: typicalLoad,
        peak: peakLoad,
        peakRatio: Math.max(peakLoad.watts / r.item.ups.ratedW, peakLoad.va / r.item.ups.ratedVA),
        batteryPacks: battery.packs,
        batteryWh: r.item.ups.batteryWh + battery.energyWh,
        runtimeMin: upsRuntimeMinutes(r.item.ups, typicalLoad.watts, battery.energyWh),
        runtimePeakMin: upsRuntimeMinutes(r.item.ups, peakLoad.watts, battery.energyWh),
        feed: p ? p.feed : null,
      });
    }
  }

  const feeds: FeedStats[] = site.feeds.map((f) => {
    const t = normalTypical.feeds.find((x) => x.feed === f.id);
    const p = normalPeak.feeds.find((x) => x.feed === f.id);
    const others = site.feeds.filter((x) => x.id !== f.id).map((x) => x.id);
    const failover =
      others.length === 0
        ? normalPeak
        : computePowerFlow(state, site, { basis: 'peak', scenario: 'feed-down', failedFeeds: others });
    const alone = failover.feeds.find((x) => x.feed === f.id);
    return {
      feed: f.id,
      breakerAmps: f.breakerAmps,
      limitAmps: f.breakerAmps * CONTINUOUS_LOAD_FACTOR,
      typical: t ? t.load : { ...ZERO },
      peak: p ? p.load : { ...ZERO },
      typicalAmps: t ? t.amps : 0,
      peakAmps: p ? p.amps : 0,
      failoverPeakAmps: alone ? alone.amps : 0,
    };
  });

  const heatTypicalW = typical.watts - poeWatts + upsLossWatts(state, normalTypical);
  const heatPeakW = peak.watts - poeWatts + upsLossWatts(state, normalPeak);
  const btuPerHourTypical = wattsToBtuPerHour(heatTypicalW);
  const btuPerHourPeak = wattsToBtuPerHour(heatPeakW);

  return {
    heightU: rack?.heightU ?? 0,
    usedU,
    freeU,
    openFrontU,
    blankedU,
    growthU,
    largestFreeBlock: largestFreeBlock(state),
    weightKg,
    weightCapacityKg: rack?.weightCapacityKg ?? 0,
    centerOfGravityU: mountedKg > 0 ? moment / mountedKg : null,
    typical,
    peak,
    poeWatts,
    poeBudgetW,
    heatTypicalW,
    heatPeakW,
    btuPerHourTypical,
    btuPerHourPeak,
    coolingTonsTypical: btuPerHourToTons(btuPerHourTypical),
    coolingTonsPeak: btuPerHourToTons(btuPerHourPeak),
    pdus,
    feeds,
    upses,
    unpoweredIds: normalPeak.devices.filter((d) => d.psus.every((p) => !p.connected)).map((d) => d.placementId),
  };
}

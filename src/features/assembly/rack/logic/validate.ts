/**
 * `validateRack`: every rule of good rack practice, as findings with a stable code, severity and affected items.
 * Pure and deterministic. Findings come sorted: errors first, then warnings, then info (stable inside each group).
 */
import { compatibleOutlets, getPdType, getRack, plugFitsOutlet } from './catalog';
import { listOutlets } from './actions';
import {
  collisionsOf,
  formatUnits,
  gapBetween,
  heightOfUnitMm,
  isUMounted,
  itemsOnShelf,
  labelOf,
  openFrontUnits,
  resolvePlacements,
  shelfUnder,
} from './geometry';
import type { Resolved, ResolvedU } from './geometry';
import { CONTINUOUS_LOAD_FACTOR, computePowerFlow, pduRatedAmps, poeAllocation } from './power';
import { RULES } from './rules';
import { computeStats } from './stats';
import type { Finding, FindingCode, OutletType, RackState, Severity, Site } from './types';

const EPS = 1e-9;
const SEVERITY_RANK: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

/** Thresholds of the rules of thumb, exported so the UI and the README can quote them. */
export const THRESHOLDS = {
  /** Depth that must stay free behind active equipment (mm). */
  rearClearanceMm: 100,
  /** Equipment from this weight (kg) is "heavy". */
  heavyKg: 20,
  /** UPS and batteries must end within this fraction of the rack height (from the bottom). */
  bottomFraction: 1 / 3,
  /** Centre of gravity above this fraction of the height is top-heavy (floor racks, from 100 kg). */
  topHeavyFraction: 0.55,
  topHeavyMinKg: 100,
  /** Minimum UPS runtime to shut down in an orderly way (min). */
  minRuntimeMin: 10,
  /** UPS peak load above this fraction of its rating is a warning. */
  upsLoadFraction: 0.8,
  /** Max gap (U) between a battery pack and its UPS. */
  batteryMaxGapU: 2,
  /** Max gap (U) between a patch panel and the nearest switch. */
  patchMaxGapU: 4,
  /** Bottom of a KVM must be between these heights above the floor (mm). */
  kvmMinMm: 800,
  kvmMaxMm: 1300,
  /** Share of the rack height reserved for growth. */
  growthFraction: 0.2,
  /** Passive heat dissipation of a closed wall rack (W). */
  wallRackMaxHeatW: 400,
};

interface Extra {
  placementIds?: string[];
  units?: number[];
  feeds?: Finding['feeds'];
  data?: Finding['data'];
  severity?: Severity;
}

function unitsOf(r: ResolvedU): number[] {
  const out: number[] = [];
  for (let u = r.bottomU; u <= r.topU; u++) out.push(u);
  return out;
}

function runsOf(units: number[]): { bottomU: number; topU: number }[] {
  const sorted = [...units].sort((a, b) => a - b);
  const runs: { bottomU: number; topU: number }[] = [];
  for (const u of sorted) {
    const last = runs[runs.length - 1];
    if (last && last.topU === u - 1) last.topU = u;
    else runs.push({ bottomU: u, topU: u });
  }
  return runs;
}

const fmt = (n: number, digits = 1): string => (Math.round(n * 10 ** digits) / 10 ** digits).toString();

export function validateRack(state: RackState, site: Site): Finding[] {
  const rack = getRack(state.rackId);
  if (!rack) return [];
  const resolved = resolvePlacements(state);
  const us = resolved.filter(isUMounted);
  const stats = computeStats(state, site);
  const peakFlow = computePowerFlow(state, site, { basis: 'peak' });
  const findings: Finding[] = [];

  const add = (code: FindingCode, detail: string, extra: Extra = {}): void => {
    const rule = RULES[code];
    findings.push({
      code,
      severity: extra.severity ?? rule.severity,
      category: rule.category,
      title: rule.title,
      detail,
      why: rule.why,
      fix: rule.fix,
      placementIds: extra.placementIds ?? [],
      units: extra.units ?? [],
      feeds: extra.feeds ?? [],
      data: extra.data ?? {},
    });
  };
  const byId = (id: string): Resolved | undefined => resolved.find((r) => r.placement.id === id);
  const nameOf = (id: string): string => {
    const r = byId(id);
    return r ? labelOf(r) : id;
  };
  const hasPlacements = resolved.length > 0;

  // ================= physical =================
  for (const r of us) {
    if (r.bottomU < 1 || r.topU > rack.heightU) {
      add('out-of-bounds', `${labelOf(r)} no cabe: el rack va de U1 a U${rack.heightU}.`, { placementIds: [r.placement.id] });
    }
  }
  for (const r of resolved) {
    if (r.placement.mount.kind !== 'zero-u') continue;
    const slot = r.placement.mount.slot;
    if (rack.zeroUSlots === 0 || slot < 0 || slot >= rack.zeroUSlots) {
      add('out-of-bounds', `${r.item.shortName} está en una posición vertical que este rack no tiene.`, { placementIds: [r.placement.id] });
    }
  }
  const zeroUs = resolved.filter((r) => r.placement.mount.kind === 'zero-u');
  for (let i = 0; i < zeroUs.length; i++) {
    for (let j = i + 1; j < zeroUs.length; j++) {
      const a = zeroUs[i].placement.mount;
      const b = zeroUs[j].placement.mount;
      if (a.kind === 'zero-u' && b.kind === 'zero-u' && a.slot === b.slot) {
        add('overlap', `${labelOf(zeroUs[i])} y ${labelOf(zeroUs[j])} comparten la misma posición vertical.`, {
          placementIds: [zeroUs[i].placement.id, zeroUs[j].placement.id],
        });
      }
    }
  }
  for (let i = 0; i < us.length; i++) {
    for (let j = i + 1; j < us.length; j++) {
      const a = us[i];
      const b = us[j];
      for (const c of collisionsOf(a.item, a.bottomU, a.face, [b], rack)) {
        const ids = [a.placement.id, b.placement.id];
        const lo = Math.max(a.bottomU, b.bottomU);
        const hi = Math.min(a.topU, b.topU);
        const units = unitsOf({ ...a, bottomU: lo, topU: hi });
        if (c.kind === 'overlap') {
          add('overlap', `${labelOf(a)} y ${labelOf(b)} ocupan el mismo espacio.`, { placementIds: ids, units });
        } else {
          add(
            'depth-exceeded',
            `${labelOf(a)} (${a.item.depthMm} mm) y ${labelOf(b)} (${b.item.depthMm} mm) espalda con espalda superan los ${rack.usableDepthMm} mm del rack.`,
            { placementIds: ids, units },
          );
        }
      }
    }
  }
  for (const r of us) {
    const margin = rack.usableDepthMm - r.item.depthMm;
    if (margin < 0) {
      add('depth-exceeded', `${labelOf(r)} mide ${r.item.depthMm} mm y el rack solo admite ${rack.usableDepthMm} mm.`, {
        placementIds: [r.placement.id],
        units: unitsOf(r),
        data: { depthMm: r.item.depthMm, usableDepthMm: rack.usableDepthMm },
      });
    } else if (margin < THRESHOLDS.rearClearanceMm && (r.item.power || r.item.network || r.item.patch)) {
      add('depth-tight', `${labelOf(r)} deja solo ${margin} mm detrás para cables y conectores (se recomiendan ${THRESHOLDS.rearClearanceMm} mm).`, {
        placementIds: [r.placement.id],
        units: unitsOf(r),
        data: { marginMm: margin },
      });
    }
  }
  if (stats.weightKg > stats.weightCapacityKg) {
    add('over-weight', `El equipo pesa ${fmt(stats.weightKg)} kg y el rack soporta ${stats.weightCapacityKg} kg.`, {
      placementIds: resolved.map((r) => r.placement.id),
      data: { weightKg: stats.weightKg, capacityKg: stats.weightCapacityKg },
    });
  }
  const bottomLimit = Math.ceil(rack.heightU * THRESHOLDS.bottomFraction);
  for (const r of us) {
    if ((r.item.ups || r.item.battery) && r.topU > bottomLimit) {
      add('ups-not-at-bottom', `${labelOf(r)} (${r.item.weightKg} kg) llega a U${r.topU}; debe quedar dentro de U1–U${bottomLimit}.`, {
        placementIds: [r.placement.id],
        units: unitsOf(r),
        data: { weightKg: r.item.weightKg, limitU: bottomLimit },
      });
    } else if (!r.item.ups && !r.item.battery && r.item.weightKg >= THRESHOLDS.heavyKg && r.bottomU > rack.heightU / 2) {
      add('heavy-high', `${labelOf(r)} pesa ${r.item.weightKg} kg y está en la mitad alta del rack.`, {
        placementIds: [r.placement.id],
        units: unitsOf(r),
        data: { weightKg: r.item.weightKg },
      });
    }
  }
  if (
    rack.mounting === 'floor' &&
    stats.centerOfGravityU !== null &&
    stats.weightKg >= THRESHOLDS.topHeavyMinKg &&
    stats.centerOfGravityU > rack.heightU * THRESHOLDS.topHeavyFraction
  ) {
    add('top-heavy', `El centro de gravedad está a ${fmt(stats.centerOfGravityU)} U de ${rack.heightU} U (máximo ${fmt(rack.heightU * THRESHOLDS.topHeavyFraction)} U).`, {
      data: { cogU: stats.centerOfGravityU, heightU: rack.heightU },
    });
  }
  for (const r of us) {
    if (r.item.mounting === 'shelf' && !shelfUnder(r.bottomU, r.face, us)) {
      add('shelf-missing', `${labelOf(r)} no tiene un shelf justo debajo.`, { placementIds: [r.placement.id], units: unitsOf(r) });
    }
    if (r.item.shelf) {
      const load = itemsOnShelf(r, resolved);
      const kg = load.reduce((sum, o) => sum + o.item.weightKg, 0);
      if (kg > r.item.shelf.capacityKg) {
        add('shelf-overload', `${labelOf(r)} carga ${fmt(kg)} kg y soporta ${r.item.shelf.capacityKg} kg.`, {
          placementIds: [r.placement.id, ...load.map((o) => o.placement.id)],
          units: unitsOf(r),
          data: { kg, capacityKg: r.item.shelf.capacityKg },
        });
      }
    }
  }

  // ================= power =================
  const sources = resolved.filter((r) => r.item.pdu || r.item.ups);
  for (const r of sources) {
    const ok = r.item.pdu ? pduRatedAmps(r.item, site) > 0 : r.item.ups?.voltages.includes(site.voltage);
    if (!ok) {
      add('voltage-mismatch', `${labelOf(r)} no está hecho para ${site.voltage} V.`, { placementIds: [r.placement.id], data: { voltage: site.voltage } });
    }
  }
  const siteFeedIds = new Set(site.feeds.map((f) => f.id));
  for (const l of state.links) {
    if (l.to.kind === 'feed' && !siteFeedIds.has(l.to.feed)) {
      add('feed-unavailable', `${nameOf(l.from.placementId)} está conectado al feed ${l.to.feed}, que esta sala no tiene.`, {
        placementIds: [l.from.placementId],
        feeds: [l.to.feed],
      });
    }
  }
  for (const u of peakFlow.units) {
    if (u.live) continue;
    const used = state.links.filter((l) => l.to.kind === 'outlet' && l.to.placementId === u.placementId).length;
    const hasInput = state.links.some((l) => l.from.placementId === u.placementId && l.from.inlet === 0);
    if (!hasInput) {
      add('unit-unfed', `${nameOf(u.placementId)} no tiene cable de entrada${used > 0 ? ` y ${used} equipo(s) cuelgan de él` : ''}.`, {
        placementIds: [u.placementId],
        severity: used > 0 || u.kind === 'ups' ? 'error' : 'warn',
      });
    }
  }
  const unpowered: string[] = [];
  const partial: string[] = [];
  for (const d of peakFlow.devices) {
    if (!d.powered) unpowered.push(d.placementId);
    else if (d.psus.length > 1 && d.psus.some((p) => !p.connected)) partial.push(d.placementId);
  }
  if (unpowered.length > 0) {
    add('device-unpowered', `Sin energía: ${unpowered.map(nameOf).join(', ')}.`, { placementIds: unpowered, units: unpowered.flatMap((id) => { const r = byId(id); return r && isUMounted(r) ? unitsOf(r) : []; }) });
  }
  if (partial.length > 0) {
    add('psu-unconnected', `Con una PSU sin cable: ${partial.map(nameOf).join(', ')}.`, { placementIds: partial });
  }

  // Outlets: match unplugged PSUs with free compatible outlets (C20 first, they have fewer options).
  if (sources.length > 0) {
    const pool = new Map<OutletType, number>();
    for (const s of sources) {
      for (const o of listOutlets(state, s.placement.id)) if (!o.usedBy) pool.set(o.type, (pool.get(o.type) ?? 0) + 1);
    }
    const missingIds: string[] = [];
    const loose = peakFlow.devices
      .flatMap((d) => d.psus.filter((p) => !p.connected).map(() => d.placementId))
      .map((id) => ({ id, plug: byId(id)?.item.power?.inlet ?? 'C14' }))
      .sort((a, b) => (a.plug === b.plug ? 0 : a.plug === 'C20' ? -1 : 1));
    for (const plug of loose) {
      const type = compatibleOutlets(plug.plug).find((t) => (pool.get(t) ?? 0) > 0 && plugFitsOutlet(plug.plug, t));
      if (type) pool.set(type, (pool.get(type) ?? 0) - 1);
      else missingIds.push(plug.id);
    }
    if (missingIds.length > 0) {
      add('not-enough-outlets', `Faltan ${missingIds.length} outlet(s) compatibles libres para las PSU sin conectar.`, {
        placementIds: [...new Set(missingIds)],
        data: { missing: missingIds.length },
      });
    }
  }

  for (const p of stats.pdus) {
    if (p.ratedAmps <= 0) continue;
    const base = { placementIds: [p.placementId], feeds: p.feed ? [p.feed] : [], data: { peakAmps: p.peakAmps, typicalAmps: p.typicalAmps, ratedAmps: p.ratedAmps, limitAmps: p.limitAmps } };
    if (p.peakAmps > p.ratedAmps + EPS) {
      add('pdu-overload', `${nameOf(p.placementId)} lleva ${fmt(p.peakAmps)} A de pico y su nominal es ${p.ratedAmps} A.`, base);
    } else if (p.typicalAmps > p.limitAmps + EPS) {
      add('pdu-over-80', `${nameOf(p.placementId)} lleva ${fmt(p.typicalAmps)} A en uso normal; el 80 % de ${p.ratedAmps} A es ${fmt(p.limitAmps)} A.`, { ...base, severity: 'error' });
    } else if (p.peakAmps > p.limitAmps + EPS) {
      add('pdu-over-80', `${nameOf(p.placementId)} llega a ${fmt(p.peakAmps)} A de pico; el 80 % de ${p.ratedAmps} A es ${fmt(p.limitAmps)} A.`, base);
    }
  }
  for (const f of stats.feeds) {
    const base = { feeds: [f.feed], data: { peakAmps: f.peakAmps, typicalAmps: f.typicalAmps, breakerAmps: f.breakerAmps, limitAmps: f.limitAmps } };
    if (f.peakAmps > f.breakerAmps + EPS) {
      add('feed-overload', `El feed ${f.feed} lleva ${fmt(f.peakAmps)} A de pico y su breaker es de ${f.breakerAmps} A.`, base);
    } else if (f.typicalAmps > f.limitAmps + EPS) {
      add('feed-over-80', `El feed ${f.feed} lleva ${fmt(f.typicalAmps)} A en uso normal; el 80 % de ${f.breakerAmps} A es ${fmt(f.limitAmps)} A.`, { ...base, severity: 'error' });
    } else if (f.peakAmps > f.limitAmps + EPS) {
      add('feed-over-80', `El feed ${f.feed} llega a ${fmt(f.peakAmps)} A de pico; el 80 % de ${f.breakerAmps} A es ${fmt(f.limitAmps)} A.`, base);
    }
  }
  for (const u of stats.upses) {
    const base = { placementIds: [u.placementId], feeds: u.feed ? [u.feed] : [], data: { peakW: u.peak.watts, peakVA: u.peak.va, ratedW: u.ratedW, ratedVA: u.ratedVA, ratio: u.peakRatio } };
    if (u.peakRatio > 1 + EPS) {
      add('ups-overload', `${nameOf(u.placementId)} tendría ${fmt(u.peak.watts, 0)} W / ${fmt(u.peak.va, 0)} VA de pico; su límite es ${u.ratedW} W / ${u.ratedVA} VA.`, base);
    } else if (u.peakRatio > THRESHOLDS.upsLoadFraction + EPS) {
      add('ups-over-80', `${nameOf(u.placementId)} llegaría al ${fmt(u.peakRatio * 100, 0)} % de su capacidad en el pico.`, base);
    }
    if (u.runtimeMin !== null && u.peakRatio <= 1 + EPS) {
      const short = u.runtimeMin < THRESHOLDS.minRuntimeMin;
      add(short ? 'ups-runtime-short' : 'ups-runtime', `${nameOf(u.placementId)}: unos ${fmt(u.runtimeMin, 0)} min con la carga típica (${fmt(u.typical.watts, 0)} W).`, {
        placementIds: [u.placementId],
        feeds: u.feed ? [u.feed] : [],
        data: { runtimeMin: u.runtimeMin, loadW: u.typical.watts },
      });
    }
  }

  // Redundancy of dual-PSU devices.
  const sameUnit: string[] = [];
  const sameUps: string[] = [];
  const sameFeed: string[] = [];
  const singles: string[] = [];
  for (const d of peakFlow.devices) {
    const r = byId(d.placementId);
    const connected = d.psus.filter((p) => p.connected);
    if (connected.length >= 2) {
      const srcs = connected.map((p) => p.sourceId);
      const upsIds = connected.map((p) => p.upsId);
      const feeds = connected.map((p) => p.feed);
      if (srcs.every((s) => s === srcs[0])) {
        (byId(srcs[0] ?? '')?.item.ups ? sameUps : sameUnit).push(d.placementId);
      } else if (upsIds.every((u) => u !== null && u === upsIds[0])) {
        sameUps.push(d.placementId);
      } else if (feeds.every((f) => f !== null && f === feeds[0])) {
        sameFeed.push(d.placementId);
      }
    } else if (
      site.feeds.length > 1 &&
      d.psus.length === 1 &&
      r &&
      ['server', 'storage', 'switch', 'router', 'firewall'].includes(r.item.category)
    ) {
      singles.push(d.placementId);
    }
  }
  const names = (ids: string[]): string => ids.map(nameOf).join(', ');
  if (sameUnit.length > 0) add('redundancy-same-pdu', `Sus dos PSU van al mismo PDU: ${names(sameUnit)}.`, { placementIds: sameUnit });
  if (sameUps.length > 0) add('redundancy-same-ups', `Sus PSU dependen del mismo UPS: ${names(sameUps)}.`, { placementIds: sameUps });
  if (sameFeed.length > 0) {
    add('redundancy-same-feed', `Sus PSU dependen del mismo feed: ${names(sameFeed)}.`, {
      placementIds: sameFeed,
      severity: site.feeds.length > 1 ? 'warn' : 'info',
    });
  }
  if (singles.length > 0) add('single-corded', `Con una sola PSU: ${names(singles)}.`, { placementIds: singles });

  // Failover of A/B power: any one feed lost, the rest must carry everything.
  if (site.feeds.length > 1) {
    for (const lost of site.feeds) {
      const flow = computePowerFlow(state, site, { basis: 'peak', scenario: 'feed-down', failedFeeds: [lost.id] });
      const report = (code: 'failover-overload' | 'failover-over-80', detail: string, ids: string[], feed: Finding['feeds']): void =>
        add(code, `Si cae el feed ${lost.id}: ${detail}`, { placementIds: ids, feeds: feed, data: { lostFeed: lost.id } });
      for (const f of flow.feeds) {
        if (!f.live) continue;
        const normal = peakFlow.feeds.find((x) => x.feed === f.feed);
        if (!normal || f.amps <= normal.amps + EPS) continue;
        if (f.amps > f.breakerAmps + EPS) report('failover-overload', `el feed ${f.feed} llevaría ${fmt(f.amps)} A y su breaker es de ${f.breakerAmps} A.`, [], [f.feed]);
        else if (f.amps > f.breakerAmps * CONTINUOUS_LOAD_FACTOR + EPS) report('failover-over-80', `el feed ${f.feed} llevaría ${fmt(f.amps)} A, más del 80 % de ${f.breakerAmps} A.`, [], [f.feed]);
      }
      for (const u of flow.units) {
        if (!u.live) continue;
        const normal = peakFlow.units.find((x) => x.placementId === u.placementId);
        const r = byId(u.placementId);
        if (!normal || !r) continue;
        if (u.kind === 'pdu') {
          const rated = pduRatedAmps(r.item, site);
          if (rated <= 0 || u.outputAmps <= normal.outputAmps + EPS) continue;
          if (u.outputAmps > rated + EPS) report('failover-overload', `${labelOf(r)} llevaría ${fmt(u.outputAmps)} A y su nominal es ${rated} A.`, [u.placementId], u.feed ? [u.feed] : []);
          else if (u.outputAmps > rated * CONTINUOUS_LOAD_FACTOR + EPS) report('failover-over-80', `${labelOf(r)} llevaría ${fmt(u.outputAmps)} A, más del 80 % de ${rated} A.`, [u.placementId], u.feed ? [u.feed] : []);
        } else if (r.item.ups && u.output.watts > normal.output.watts + EPS) {
          const ratio = Math.max(u.output.watts / r.item.ups.ratedW, u.output.va / r.item.ups.ratedVA);
          if (ratio > 1 + EPS) report('failover-overload', `${labelOf(r)} llevaría el ${fmt(ratio * 100, 0)} % de su capacidad.`, [u.placementId], u.feed ? [u.feed] : []);
          else if (ratio > THRESHOLDS.upsLoadFraction + EPS) report('failover-over-80', `${labelOf(r)} llevaría el ${fmt(ratio * 100, 0)} % de su capacidad.`, [u.placementId], u.feed ? [u.feed] : []);
        }
      }
    }
  }

  // PoE.
  for (const r of resolved) {
    if (!r.item.poe) continue;
    const a = poeAllocation(r.placement, r.item);
    const ids = [r.placement.id];
    if (a.plannedW > r.item.poe.budgetW + EPS) {
      add('poe-over-budget', `${labelOf(r)} reserva ${fmt(a.plannedW)} W de PoE y su budget es ${r.item.poe.budgetW} W.`, {
        placementIds: ids,
        data: { plannedW: a.plannedW, budgetW: r.item.poe.budgetW },
      });
    }
    if (r.item.network && a.devices > r.item.network.ports) {
      add('poe-ports-exceeded', `${labelOf(r)} tiene ${r.item.network.ports} puertos y se planean ${a.devices} dispositivos PoE.`, { placementIds: ids });
    }
    const tooHigh = (r.placement.poe ?? []).filter((l) => l.count > 0 && (getPdType(l.pdTypeId)?.poeClass ?? 0) > r.item.poe!.maxClass);
    if (tooHigh.length > 0) {
      add(
        'poe-class-unsupported',
        `${labelOf(r)} (${r.item.poe.standard}) llega a la clase ${r.item.poe.maxClass}: ${tooHigh.map((l) => getPdType(l.pdTypeId)?.name ?? l.pdTypeId).join(', ')} necesitan más.`,
        { placementIds: ids },
      );
    }
  }
  for (const r of resolved) {
    if (!r.item.battery) continue;
    const link = state.batteryLinks.find((b) => b.packId === r.placement.id);
    const ups = link ? byId(link.upsId) : undefined;
    if (!link || !ups) {
      add('battery-unlinked', `${labelOf(r)} no está conectado a ningún UPS.`, { placementIds: [r.placement.id], units: isUMounted(r) ? unitsOf(r) : [] });
    } else if (isUMounted(r) && isUMounted(ups) && gapBetween(r, ups) > THRESHOLDS.batteryMaxGapU) {
      add('battery-not-adjacent', `${labelOf(r)} está a ${gapBetween(r, ups)}U de ${labelOf(ups)}.`, {
        placementIds: [r.placement.id, ups.placement.id],
        units: unitsOf(r),
        data: { gapU: gapBetween(r, ups) },
      });
    }
  }

  // ================= cooling =================
  if (us.length > 0) {
    const open = openFrontUnits(state);
    if (open.length > 0) {
      const runs = runsOf(open);
      add('open-u-gaps', `${open.length}U abiertas al frente: ${runs.map((x) => formatUnits(x.bottomU, x.topU)).join(', ')}.`, {
        units: open,
        data: { openU: open.length },
      });
    }
  }
  const active = us.filter((r) => ['front-to-back', 'back-to-front', 'side-to-side'].includes(r.item.airflow));
  const side = active.filter((r) => r.item.airflow === 'side-to-side');
  const axial = active.filter((r) => r.item.airflow !== 'side-to-side');
  if (side.length > 0 && axial.length > 0) {
    add('mixed-airflow', `${names(side.map((r) => r.placement.id))} expulsa el aire hacia los lados, junto a equipos front-to-back.`, {
      placementIds: side.map((r) => r.placement.id),
      units: side.flatMap(unitsOf),
    });
  }
  const direction = (r: ResolvedU): 'in' | 'out' => {
    const forward = r.item.airflow === 'front-to-back';
    return (forward ? r.face === 'front' : r.face === 'rear') ? 'in' : 'out';
  };
  const ins = axial.filter((r) => direction(r) === 'in');
  const outs = axial.filter((r) => direction(r) === 'out');
  if (ins.length > 0 && outs.length > 0) {
    const minority = outs.length <= ins.length ? outs : ins;
    add('airflow-reversed', `${names(minority.map((r) => r.placement.id))} toma el aire por el lado contrario al resto del rack.`, {
      placementIds: minority.map((r) => r.placement.id),
      units: minority.flatMap(unitsOf),
    });
  }
  if (
    rack.mounting === 'wall' &&
    stats.heatTypicalW > THRESHOLDS.wallRackMaxHeatW &&
    !us.some((r) => r.item.category === 'fan-tray')
  ) {
    add('wall-rack-heat', `El rack libera unos ${fmt(stats.heatTypicalW, 0)} W de calor y no tiene fan tray.`, { data: { heatW: stats.heatTypicalW } });
  }

  // ================= cabling and ergonomics =================
  const managers = us.filter((r) => r.item.category === 'cable-manager');
  const switches = us.filter((r) => r.item.category === 'switch');
  for (const r of us) {
    if (r.item.category !== 'patch-panel' || r.item.patch?.media !== 'copper') continue;
    const near = managers.some((m) => m.face === r.face && gapBetween(m, r) === 0);
    if (!near) {
      add('patch-panel-no-manager', `${labelOf(r)} no tiene un cable manager pegado arriba o abajo.`, { placementIds: [r.placement.id], units: unitsOf(r) });
    }
    if (switches.length > 0) {
      const nearest = Math.min(...switches.map((s) => gapBetween(s, r)));
      if (nearest > THRESHOLDS.patchMaxGapU) {
        add('patch-panel-far', `${labelOf(r)} está a ${nearest}U del switch más cercano.`, {
          placementIds: [r.placement.id],
          units: unitsOf(r),
          data: { gapU: nearest },
        });
      }
    }
  }
  for (const r of us) {
    if (r.item.category !== 'kvm') continue;
    const h = heightOfUnitMm(rack, r.bottomU);
    if (h !== null && (h < THRESHOLDS.kvmMinMm || h > THRESHOLDS.kvmMaxMm)) {
      add('kvm-height', `${labelOf(r)} está a ${fmt(h / 10, 0)} cm del piso; lo cómodo es entre ${THRESHOLDS.kvmMinMm / 10} y ${THRESHOLDS.kvmMaxMm / 10} cm.`, {
        placementIds: [r.placement.id],
        units: unitsOf(r),
        data: { heightMm: h },
      });
    }
  }

  // ================= planning and checklist =================
  if (hasPlacements) {
    const need = Math.ceil(rack.heightU * THRESHOLDS.growthFraction);
    if (stats.growthU < need) {
      add('no-growth-space', `Solo ${stats.growthU}U libres o con blanking panels; se recomiendan al menos ${need}U (20 %).`, {
        data: { growthU: stats.growthU, neededU: need },
      });
    }
    if (!state.checklist.grounded) add('checklist-grounding', 'Marca que el rack y los equipos están conectados a la barra de tierra.');
    if (!state.checklist.labeled) add('checklist-labels', 'Marca que rack, PDU, cables y equipos están etiquetados.');
  }

  return findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => SEVERITY_RANK[a.f.severity] - SEVERITY_RANK[b.f.severity] || a.i - b.i)
    .map((x) => x.f);
}

/** Findings of a code, handy for the UI and tests. */
export function findingsOf(findings: Finding[], code: FindingCode): Finding[] {
  return findings.filter((f) => f.code === code);
}

/** Counts per severity. */
export function summarizeFindings(findings: Finding[]): Record<Severity, number> {
  const out: Record<Severity, number> = { error: 0, warn: 0, info: 0 };
  for (const f of findings) out[f.severity] += 1;
  return out;
}

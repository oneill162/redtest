/**
 * Actions on a rack. Each one is a pure function: it returns a new `RackState` or a `Refusal` with a Spanish reason
 * when the request is physically impossible. Bad practice is NOT refused here — that is `validateRack`'s job.
 *
 * Power topology of the simulator: equipment PSU → outlet of a PDU or UPS; PDU → outlet of a UPS or a site feed;
 * UPS → site feed.
 */
import { compatibleOutlets, getItem, getPdType, getRack, outletTypesOf, plugFitsOutlet } from './catalog';
import { canPlace, isUMounted, itemsOnShelf, labelOf, openFrontUnits, refuse, resolveOne, resolvePlacements } from './geometry';
import type { Resolved } from './geometry';
import type {
  ActionResult,
  Check,
  ChecklistKey,
  EquipmentModel,
  FeedId,
  InletType,
  InputPlug,
  Mount,
  OutletType,
  PlugRef,
  PoeDemand,
  PowerLink,
  PowerTarget,
  RackState,
  Refusal,
} from './types';

/** An empty rack of the given catalog model. */
export function createRack(rackId: string): RackState {
  return {
    version: 1,
    rackId,
    placements: [],
    links: [],
    batteryLinks: [],
    checklist: { grounded: false, labeled: false },
    nextId: 1,
  };
}

/** Drops placements and cables that point to things that no longer exist (use it on states loaded from storage). */
export function sanitizeState(state: RackState): RackState {
  const placements = state.placements.filter((p) => getItem(p.itemId) !== undefined);
  const ids = new Set(placements.map((p) => p.id));
  const links = state.links.filter(
    (l) => ids.has(l.from.placementId) && (l.to.kind === 'feed' || ids.has(l.to.placementId)),
  );
  const batteryLinks = state.batteryLinks.filter((b) => ids.has(b.packId) && ids.has(b.upsId));
  return { ...state, placements, links, batteryLinks };
}

// ---- Mounting ---------------------------------------------------------------------------------------------------------

/** Mounts one unit of `itemId` at `mount`. */
export function placeItem(state: RackState, itemId: string, mount: Mount): ActionResult {
  const check = canPlace(state, itemId, mount);
  if (!check.ok) return check;
  const id = `p${state.nextId}`;
  return {
    ok: true,
    placementId: id,
    state: { ...state, placements: [...state.placements, { id, itemId, mount }], nextId: state.nextId + 1 },
  };
}

function shelfInUse(state: RackState, r: Resolved): Resolved | undefined {
  if (!r.item.shelf || !isUMounted(r)) return undefined;
  return itemsOnShelf(r, resolvePlacements(state))[0];
}

/** Moves a placement to another position. Its power cords stay connected. */
export function moveItem(state: RackState, placementId: string, mount: Mount): ActionResult {
  const r = resolveOne(state, placementId);
  if (!r) return refuse('unknown-placement', 'Ese equipo ya no está en el rack.');
  const riding = shelfInUse(state, r);
  if (riding) {
    return refuse('shelf-in-use', `Retira primero ${labelOf(riding)}: está apoyado en este shelf.`, [riding.placement.id]);
  }
  const check = canPlace(state, r.item.id, mount, placementId);
  if (!check.ok) return check;
  return {
    ok: true,
    placementId,
    state: { ...state, placements: state.placements.map((p) => (p.id === placementId ? { ...p, mount } : p)) },
  };
}

/** Takes a placement out of the rack together with every cord plugged into it or coming out of it. */
export function removeItem(state: RackState, placementId: string): ActionResult {
  const r = resolveOne(state, placementId);
  if (!r) return refuse('unknown-placement', 'Ese equipo ya no está en el rack.');
  const riding = shelfInUse(state, r);
  if (riding) {
    return refuse('shelf-in-use', `Retira primero ${labelOf(riding)}: está apoyado en este shelf.`, [riding.placement.id]);
  }
  return {
    ok: true,
    state: {
      ...state,
      placements: state.placements.filter((p) => p.id !== placementId),
      links: state.links.filter(
        (l) => l.from.placementId !== placementId && !(l.to.kind === 'outlet' && l.to.placementId === placementId),
      ),
      batteryLinks: state.batteryLinks.filter((b) => b.packId !== placementId && b.upsId !== placementId),
    },
  };
}

/**
 * Covers every open front U with blanking panels (2U where two fit, 1U otherwise).
 * Handy as a "tapar huecos" button once the learner has understood why.
 */
export function fillBlanking(state: RackState): ActionResult {
  let current = state;
  const open = openFrontUnits(current);
  let index = 0;
  while (index < open.length) {
    const u = open[index];
    const pair = open[index + 1] === u + 1;
    const two = pair ? placeItem(current, 'blank-2u', { kind: 'u', bottomU: u, face: 'front' }) : null;
    if (two?.ok) {
      current = two.state;
      index += 2;
      continue;
    }
    const one = placeItem(current, 'blank-1u', { kind: 'u', bottomU: u, face: 'front' });
    if (one.ok) current = one.state;
    index += 1;
  }
  return { ok: true, state: current };
}

// ---- Power ------------------------------------------------------------------------------------------------------------

export interface InletInfo {
  inlet: number;
  /** `psu`: power supply of a device. `input`: the feed cord of a PDU or UPS. */
  role: 'psu' | 'input';
  plug: InletType | InputPlug;
  /** Where it is plugged, if anywhere. */
  link: PowerLink | null;
}

export interface OutletInfo {
  outlet: number;
  type: OutletType;
  /** The plug using it, if any. */
  usedBy: PlugRef | null;
}

function plugsOf(item: EquipmentModel): { role: InletInfo['role']; plug: InletType | InputPlug; count: number } | null {
  if (item.pdu) return { role: 'input', plug: item.pdu.inputPlug, count: 1 };
  if (item.ups) return { role: 'input', plug: item.ups.inputPlug, count: 1 };
  if (item.power) return { role: 'psu', plug: item.power.inlet, count: item.power.psuCount };
  return null;
}

function linkOf(state: RackState, from: PlugRef): PowerLink | undefined {
  return state.links.find((l) => l.from.placementId === from.placementId && l.from.inlet === from.inlet);
}

/** The power inlets of a placement (PSUs of a device, or the input of a PDU / UPS) and where each is plugged. */
export function listInlets(state: RackState, placementId: string): InletInfo[] {
  const r = resolveOne(state, placementId);
  const plugs = r ? plugsOf(r.item) : null;
  if (!r || !plugs) return [];
  const out: InletInfo[] = [];
  for (let inlet = 0; inlet < plugs.count; inlet++) {
    out.push({ inlet, role: plugs.role, plug: plugs.plug, link: linkOf(state, { placementId, inlet }) ?? null });
  }
  return out;
}

/** The outlets of a PDU or UPS and what is plugged into each (empty list for anything else). */
export function listOutlets(state: RackState, placementId: string): OutletInfo[] {
  const r = resolveOne(state, placementId);
  if (!r) return [];
  return outletTypesOf(r.item).map((type, outlet) => {
    const link = state.links.find((l) => l.to.kind === 'outlet' && l.to.placementId === placementId && l.to.outlet === outlet);
    return { outlet, type, usedBy: link ? link.from : null };
  });
}

/** Target of a connection request. Leave `outlet` out to take the first free compatible outlet. */
export type PowerTargetRequest = { kind: 'feed'; feed: FeedId } | { kind: 'outlet'; placementId: string; outlet?: number };

function resolveConnection(state: RackState, from: PlugRef, to: PowerTargetRequest): Refusal | { ok: true; target: PowerTarget } {
  const source = resolveOne(state, from.placementId);
  if (!source) return refuse('unknown-placement', 'Ese equipo ya no está en el rack.');
  const plugs = plugsOf(source.item);
  if (!plugs) {
    return refuse('no-power-inlet', `${source.item.shortName} es pasivo: no lleva alimentación.`, [from.placementId]);
  }
  if (!Number.isInteger(from.inlet) || from.inlet < 0 || from.inlet >= plugs.count) {
    return refuse('unknown-inlet', `${source.item.shortName} solo tiene ${plugs.count} entrada(s) de alimentación.`, [from.placementId]);
  }

  if (to.kind === 'feed') {
    if (plugs.role === 'psu') {
      return refuse(
        'device-needs-outlet',
        `Las PSU no van directo al feed de la sala: conecta ${source.item.shortName} a un outlet de un PDU o del UPS.`,
        [from.placementId],
      );
    }
    return { ok: true, target: { kind: 'feed', feed: to.feed } };
  }

  const target = resolveOne(state, to.placementId);
  if (!target) return refuse('unknown-placement', 'Ese PDU o UPS ya no está en el rack.');
  if (!target.item.pdu && !target.item.ups) {
    return refuse('not-a-power-source', `${target.item.shortName} no tiene outlets: solo un PDU o un UPS reparten energía.`, [to.placementId]);
  }
  if (source.item.ups) {
    return refuse(
      'ups-needs-feed',
      'El UPS se alimenta de un circuito propio del feed de la sala, no de un outlet de otro equipo del rack.',
      [from.placementId, to.placementId],
    );
  }
  if (source.item.pdu && target.item.pdu) {
    return refuse(
      'pdu-daisy-chain',
      'Un PDU no se conecta a otro PDU (daisy chain): toda la carga pasaría por el primero y por un solo cable. Conéctalo a un UPS o a un feed.',
      [from.placementId, to.placementId],
    );
  }

  const outlets = listOutlets(state, to.placementId);
  const accepted = compatibleOutlets(plugs.plug);
  const isMine = (o: OutletInfo) => o.usedBy?.placementId === from.placementId && o.usedBy.inlet === from.inlet;

  if (to.outlet !== undefined) {
    const chosen = outlets[to.outlet];
    if (!chosen) {
      return refuse('unknown-outlet', `${target.item.shortName} no tiene ese outlet.`, [to.placementId]);
    }
    if (!plugFitsOutlet(plugs.plug, chosen.type)) {
      return refuse('wrong-inlet', wrongInletReason(source.item, plugs.plug, chosen.type), [from.placementId, to.placementId]);
    }
    if (chosen.usedBy && !isMine(chosen)) {
      return refuse('outlet-taken', 'Ese outlet ya está ocupado por otro equipo.', [chosen.usedBy.placementId, to.placementId]);
    }
    return { ok: true, target: { kind: 'outlet', placementId: to.placementId, outlet: chosen.outlet } };
  }

  const compatible = outlets.filter((o) => plugFitsOutlet(plugs.plug, o.type));
  if (compatible.length === 0) {
    if (accepted.length === 0) {
      return refuse(
        'plug-needs-feed',
        `${source.item.shortName} usa una conexión ${plugs.plug}: solo va a un circuito dedicado del feed, no a un outlet del rack.`,
        [from.placementId, to.placementId],
      );
    }
    const offered = [...new Set(outlets.map((o) => o.type))].join(' y ');
    return refuse(
      'wrong-inlet',
      `${source.item.shortName} usa ${plugName(plugs.plug)} y necesita un outlet ${accepted.join(' o ')}; ${target.item.shortName} solo tiene ${offered}.`,
      [from.placementId, to.placementId],
    );
  }
  // Prefer the outlet type listed first for this plug (C13 before NEMA for a C14, C19 before 5-20R for a C20).
  const free = compatible
    .filter((o) => o.usedBy === null || isMine(o))
    .sort((a, b) => accepted.indexOf(a.type) - accepted.indexOf(b.type) || a.outlet - b.outlet);
  if (free.length === 0) {
    return refuse(
      'no-free-outlet',
      `${target.item.shortName} ya no tiene outlets ${[...new Set(compatible.map((o) => o.type))].join(' / ')} libres: hay más plugs que outlets.`,
      [to.placementId],
    );
  }
  return { ok: true, target: { kind: 'outlet', placementId: to.placementId, outlet: free[0].outlet } };
}

function plugName(plug: InletType | InputPlug): string {
  return plug === 'C14' || plug === 'C20' ? `inlet ${plug}` : `plug ${plug}`;
}

function wrongInletReason(item: EquipmentModel, plug: InletType | InputPlug, outlet: OutletType): string {
  const accepted = compatibleOutlets(plug);
  if (accepted.length === 0) {
    return `${item.shortName} usa una conexión ${plug}: solo va a un circuito dedicado del feed.`;
  }
  return `${item.shortName} usa ${plugName(plug)}: su cable no entra en un outlet ${outlet}. Necesita ${accepted.join(' o ')}.`;
}

/** Dry run of `connectPower`. */
export function canConnectPower(state: RackState, from: PlugRef, to: PowerTargetRequest): Check {
  const result = resolveConnection(state, from, to);
  return result.ok ? { ok: true } : result;
}

/**
 * Plugs a power cord: PSU `from.inlet` of a device (or the input of a PDU / UPS) into an outlet or a site feed.
 * If that plug was already connected somewhere else it is moved.
 */
export function connectPower(state: RackState, from: PlugRef, to: PowerTargetRequest): ActionResult {
  const result = resolveConnection(state, from, to);
  if (!result.ok) return result;
  const link: PowerLink = { from: { placementId: from.placementId, inlet: from.inlet }, to: result.target };
  const links = state.links.filter((l) => !(l.from.placementId === from.placementId && l.from.inlet === from.inlet));
  return { ok: true, placementId: from.placementId, state: { ...state, links: [...links, link] } };
}

/** Unplugs the cord of `from`. */
export function disconnectPower(state: RackState, from: PlugRef): ActionResult {
  if (!linkOf(state, from)) return refuse('not-connected', 'Esa entrada no tiene ningún cable conectado.', [from.placementId]);
  return {
    ok: true,
    placementId: from.placementId,
    state: {
      ...state,
      links: state.links.filter((l) => !(l.from.placementId === from.placementId && l.from.inlet === from.inlet)),
    },
  };
}

/**
 * Plugs every free PSU of a device, alternating between the given PDUs / UPS units (first PSU to the first source,
 * second PSU to the second…). Stops at the first refusal. A shortcut for the UI and for building exercises.
 */
export function connectAllPsus(state: RackState, placementId: string, sourceIds: string[]): ActionResult {
  let current = state;
  if (sourceIds.length === 0) return refuse('not-a-power-source', 'Elige al menos un PDU o UPS.');
  for (const inlet of listInlets(state, placementId)) {
    if (inlet.link) continue;
    const result = connectPower(current, { placementId, inlet: inlet.inlet }, { kind: 'outlet', placementId: sourceIds[inlet.inlet % sourceIds.length] });
    if (!result.ok) return result;
    current = result.state;
  }
  return { ok: true, placementId, state: current };
}

// ---- Battery packs ----------------------------------------------------------------------------------------------------

/** Cables an external battery pack to a UPS (replaces any previous connection of that pack). */
export function connectBattery(state: RackState, packId: string, upsId: string): ActionResult {
  const pack = resolveOne(state, packId);
  const ups = resolveOne(state, upsId);
  if (!pack || !ups) return refuse('unknown-placement', 'Ese equipo ya no está en el rack.');
  if (!pack.item.battery) return refuse('not-a-battery', `${pack.item.shortName} no es un battery pack.`, [packId]);
  if (!ups.item.ups) return refuse('not-a-ups', `${ups.item.shortName} no es un UPS.`, [upsId]);
  if (!pack.item.battery.compatibleUps.includes(ups.item.id)) {
    const reason =
      ups.item.ups.maxBatteryPacks === 0
        ? `${ups.item.shortName} no tiene conector para baterías externas.`
        : `${pack.item.shortName} usa otro voltaje de batería y otro conector: no es compatible con ${ups.item.shortName}.`;
    return refuse('battery-incompatible', reason, [packId, upsId]);
  }
  const others = state.batteryLinks.filter((b) => b.packId !== packId);
  const already = others.filter((b) => b.upsId === upsId).length;
  if (already >= ups.item.ups.maxBatteryPacks) {
    return refuse('battery-limit', `${ups.item.shortName} admite como máximo ${ups.item.ups.maxBatteryPacks} battery packs.`, [upsId]);
  }
  return { ok: true, placementId: packId, state: { ...state, batteryLinks: [...others, { packId, upsId }] } };
}

export function disconnectBattery(state: RackState, packId: string): ActionResult {
  if (!state.batteryLinks.some((b) => b.packId === packId)) {
    return refuse('not-connected', 'Ese battery pack no está conectado a ningún UPS.', [packId]);
  }
  return { ok: true, placementId: packId, state: { ...state, batteryLinks: state.batteryLinks.filter((b) => b.packId !== packId) } };
}

// ---- PoE plan and checklist ---------------------------------------------------------------------------------------------

/**
 * Records which powered devices (PDs) a PoE switch feeds. Lines with the same PD type are merged and empty lines
 * dropped. Budget, port count and class limits are judged by `validateRack`, not here: over-subscribing is possible
 * in real life, it just does not work.
 */
export function setPoeLoad(state: RackState, placementId: string, demand: PoeDemand[]): ActionResult {
  const r = resolveOne(state, placementId);
  if (!r) return refuse('unknown-placement', 'Ese equipo ya no está en el rack.');
  if (!r.item.poe) return refuse('no-poe', `${r.item.shortName} no entrega PoE.`, [placementId]);
  const merged = new Map<string, number>();
  for (const line of demand) {
    if (!getPdType(line.pdTypeId) || !Number.isInteger(line.count) || line.count < 0) {
      return refuse('invalid-poe', 'Indica un tipo de dispositivo PoE válido y una cantidad entera.', [placementId]);
    }
    merged.set(line.pdTypeId, (merged.get(line.pdTypeId) ?? 0) + line.count);
  }
  const poe: PoeDemand[] = [...merged.entries()].filter(([, count]) => count > 0).map(([pdTypeId, count]) => ({ pdTypeId, count }));
  return {
    ok: true,
    placementId,
    state: {
      ...state,
      placements: state.placements.map((p) => {
        if (p.id !== placementId) return p;
        if (poe.length === 0) return { id: p.id, itemId: p.itemId, mount: p.mount };
        return { ...p, poe };
      }),
    },
  };
}

/** Ticks or unticks a checklist item (grounding, labels). */
export function setChecklist(state: RackState, key: ChecklistKey, done: boolean): RackState {
  return { ...state, checklist: { ...state.checklist, [key]: done } };
}

/** `true` when the rack model exists in the catalog. */
export function isKnownRack(rackId: string): boolean {
  return getRack(rackId) !== undefined;
}

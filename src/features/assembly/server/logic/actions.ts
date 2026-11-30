import { analyze, hasStandbyPower } from './analysis';
import { cloneBuild, partAt, platformOf, slotOfUid } from './build';
import { findPart, listParts } from './catalog/parts';
import { estimateRebuildHours, raidLayout, raidLevelInfo } from './raidMath';
import { findSlot, slotLabel } from './slots';
import type {
  Action,
  ActionResult,
  BootRef,
  BuildEvent,
  BuildState,
  DamageCause,
  EventType,
  InstalledItem,
  Part,
  PartId,
  Refusal,
  RefusalCode,
  SlotId,
  SlotInfo,
  VirtualDisk,
} from './types';

/**
 * Actions: pure functions `(build, action) → { ok, build, events, refusal }`. The input is never mutated.
 *
 * Physically impossible actions are refused with a Spanish reason (cover closed, slot occupied, part does not
 * fit the keying). Possible-but-wrong actions are allowed and have deterministic consequences.
 */

/** Unprotected (no ESD strap) handlings of sensitive parts before the part being handled is damaged. */
export const ESD_THRESHOLD = 3;
/** Handlings of non-hot-plug parts under standby power (cord plugged, server off) before damage. */
export const STANDBY_THRESHOLD = 2;
/** Handling a non-hot-plug part while the server is running damages it immediately and crashes the system. */
export const LIVE_THRESHOLD = 1;

/** Categories that contain exposed electronics: they suffer ESD and live-power damage. */
const SENSITIVE = new Set(['cpu', 'dimm', 'drive', 'storage-controller', 'nic', 'boot-card']);

interface Ctx {
  build: BuildState;
  events: BuildEvent[];
}

function refusal(code: RefusalCode, reason: string, slots: SlotId[] = []): Refusal {
  return { code, reason, slots };
}

function emit(ctx: Ctx, type: EventType, tone: BuildEvent['tone'], message: string, slots: SlotId[] = [], latent = false): void {
  ctx.events.push({ type, tone, message, slots, latent });
}

const label = (build: BuildState, slot: SlotId): string => slotLabel(build.platformId, slot);

// ---------------------------------------------------------------------------------------------
// Fit rules (shared by install, install-from-bench and the UI preview)
// ---------------------------------------------------------------------------------------------

/** Whether `part` can physically sit in `slot` (keying, form factor, requirements). Ignores occupancy and cover. */
export function checkFit(build: BuildState, slot: SlotInfo, part: Part): Refusal | null {
  const platform = platformOf(build);
  const id = slot.id;
  const wrong = (what: string): Refusal => refusal('WRONG_KIND', `${part.name} no va en ${slot.label}: ${what}`, [id]);
  const keying = (why: string): Refusal => refusal('KEYING', `${part.name} no encaja en ${slot.label}: ${why}`, [id]);

  switch (part.category) {
    case 'cpu':
      if (slot.kind !== 'cpu') return wrong('una CPU solo va en un socket.');
      if (part.socket !== platform.cpu.socket) return keying(`es ${part.socket} y la placa es ${platform.cpu.socket}; los sockets LGA tienen distinto tamaño y patrón de pines.`);
      return null;
    case 'thermal-paste':
      if (slot.kind !== 'paste') return wrong('la pasta térmica se aplica sobre la CPU.');
      if (!build.slots[`cpu:${slot.index}`]) return refusal('REQUIRES', 'Primero instala la CPU: la pasta va sobre su tapa metálica (IHS).', [id, `cpu:${slot.index}`]);
      return null;
    case 'heatsink':
      if (slot.kind !== 'heatsink') return wrong('un heatsink se monta sobre una CPU.');
      if (part.socket !== platform.cpu.socket) return keying(`sus anclajes son para ${part.socket} y la placa es ${platform.cpu.socket}.`);
      if (!build.slots[`cpu:${slot.index}`]) return refusal('REQUIRES', 'No hay CPU debajo: instala primero la CPU (y la pasta térmica).', [id, `cpu:${slot.index}`]);
      return null;
    case 'dimm':
      if (slot.kind !== 'dimm') return wrong('un módulo de memoria va en un slot DIMM.');
      if (part.generation !== platform.memory.generation) {
        return keying(`es ${part.generation} y los slots son ${platform.memory.generation}: la muesca (key) está en otra posición y no entra.`);
      }
      return null;
    case 'drive': {
      if (slot.kind === 'm2') return part.form === 'M.2' ? null : keying('ese slot solo recibe drives M.2.');
      if (slot.kind !== 'bay') return wrong('un drive va en un bay o en un slot M.2.');
      if (part.form === 'M.2') return keying('un M.2 es una tarjeta pequeña, no se monta en un bay.');
      const bay = slot.bay;
      if (!bay) return null;
      if (bay.hotSwap) {
        const caddy = build.slots[`caddy:${slot.index}`];
        const caddyPart = caddy ? findPart(caddy.partId) : null;
        if (caddyPart?.category === 'caddy' && !caddyPart.holds.includes(part.form)) {
          return keying(`el caddy instalado solo sujeta drives ${caddyPart.holds.join('/')}.`);
        }
        if (!caddy && bay.form === 'SFF' && part.form === 'LFF') return keying('un drive de 3,5" no cabe en un bay de 2,5".');
        return null;
      }
      if (bay.form === 'LFF' && part.form !== 'LFF') return keying('un drive de 2,5" queda flojo en un bay de 3,5" sin adaptador.');
      if (bay.form === 'SFF' && part.form === 'LFF') return keying('un drive de 3,5" no cabe en un bay de 2,5".');
      return null;
    }
    case 'caddy':
      if (slot.kind !== 'caddy') return wrong('el caddy (carrier) va en el frente del bay hot-swap.');
      if (slot.bay && part.bayForm !== slot.bay.form) return keying(`es un caddy ${part.bayForm} y el bay es ${slot.bay.form}.`);
      return null;
    case 'blank':
      if (part.blankFor === 'psu') {
        if (slot.kind !== 'psu') return wrong('el filler de PSU tapa una bahía de fuente vacía.');
        return platform.psu.form === 'hot-plug' ? null : keying('esta plataforma tiene la fuente fija: no hay bahía que tapar.');
      }
      if (slot.kind !== 'bay') return wrong('el filler de bay tapa un bay vacío.');
      if (!slot.bay?.hotSwap) return keying('los bays de este chassis no son hot-swap y no usan fillers.');
      return part.blankFor === `bay-${slot.bay.form.toLowerCase()}` ? null : keying(`es un filler para otro tamaño de bay (${slot.bay.form}).`);
    case 'storage-controller':
    case 'nic':
    case 'boot-card': {
      if (part.card.connector === 'ocp') {
        return slot.kind === 'ocp' ? null : wrong('es una tarjeta OCP 3.0: solo entra en el slot OCP.');
      }
      if (slot.kind !== 'pcie' || !slot.pcie) return wrong(slot.kind === 'ocp' ? 'el slot OCP solo recibe tarjetas OCP 3.0.' : 'una tarjeta va en un slot PCIe.');
      if (part.card.lanes > slot.pcie.mechanical) {
        return keying(`es x${part.card.lanes} y el slot es x${slot.pcie.mechanical} con extremo cerrado.`);
      }
      return null;
    }
    case 'psu':
      if (slot.kind !== 'psu') return wrong('una fuente va en una bahía de PSU.');
      return part.form === platform.psu.form ? null : keying(`es una fuente ${part.form} y la bahía es ${platform.psu.form}.`);
    case 'fan':
      if (slot.kind !== 'fan') return wrong('un ventilador va en su posición de fan.');
      return part.fanType === platform.fans.type ? null : keying(`es un fan ${part.fanType} y las posiciones son ${platform.fans.type}.`);
    case 'shroud':
      if (slot.kind !== 'shroud') return wrong('el air shroud va sobre CPUs y DIMMs.');
      return part.platformId === platform.id ? null : keying('es un shroud de otro chassis.');
  }
}

/** Dry run of an install: the refusal an `install` would produce, or null when it would be accepted. */
export function canInstall(build: BuildState, slotId: SlotId, partId: PartId): Refusal | null {
  const slot = findSlot(build.platformId, slotId);
  if (!slot) return refusal('UNKNOWN_SLOT', 'Ese slot no existe en este chassis.');
  const part = findPart(partId);
  if (!part) return refusal('UNKNOWN_PART', 'Esa pieza no existe en el catálogo.');
  const fit = checkFit(build, slot, part);
  if (fit) return fit;
  if (build.slots[slotId]) return refusal('SLOT_OCCUPIED', `${slot.label} ya está ocupado: retira primero lo que hay.`, [slotId]);
  if (slot.internal && !build.workplace.coverOpen) return refusal('COVER_CLOSED', `${slot.label} está dentro del chassis: abre la tapa primero.`, [slotId]);
  return null;
}

/** Catalog parts that physically fit a slot (ignores occupancy and cover): for pickers in the UI. */
export function partsForSlot(build: BuildState, slotId: SlotId): Part[] {
  const slot = findSlot(build.platformId, slotId);
  if (!slot) return [];
  const cats = ['cpu', 'thermal-paste', 'heatsink', 'dimm', 'drive', 'caddy', 'blank', 'storage-controller', 'nic', 'boot-card', 'psu', 'fan', 'shroud'] as const;
  const out: Part[] = [];
  for (const c of cats) for (const p of listParts(c)) if (checkFit(build, slot, p) === null) out.push(p);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Damage model
// ---------------------------------------------------------------------------------------------

function damage(ctx: Ctx, slot: SlotInfo, item: InstalledItem, cause: DamageCause, part: Part): void {
  if (item.damaged) return;
  item.damaged = true;
  item.damageCause = cause;
  ctx.build.stats.damagedParts += 1;
  const why = cause === 'esd' ? 'una descarga electrostática (ESD) que no sentiste' : 'tensión presente durante la manipulación';
  emit(ctx, 'part-damaged', 'danger', `${part.name} (${slot.label}) quedó dañado por ${why}. El daño es latente: lo notarás después como fallas.`, [slot.id], true);
}

/** Applies the workplace-safety rules to one handling (install / remove / reseat) of `item`. */
function handling(ctx: Ctx, slot: SlotInfo, item: InstalledItem, part: Part): void {
  if (!SENSITIVE.has(part.category)) return;
  const b = ctx.build;
  let cause: DamageCause | null = null;

  if (!slot.hotPlug) {
    if (b.workplace.powerOn) {
      b.stats.liveWorkViolations += 1;
      cause = 'live-power';
      b.workplace.powerOn = false;
      emit(ctx, 'system-crash', 'danger', `Manipulaste ${slot.label} con el servidor encendido: se cayó el sistema.`, [slot.id]);
    } else if (hasStandbyPower(b)) {
      b.stats.liveWorkViolations += 1;
      b.counters.standbyExposure += 1;
      emit(ctx, 'live-work', 'warning', `Trabajas en ${slot.label} con el cable de poder conectado: la placa tiene standby power aunque esté apagada.`, [slot.id]);
      if (b.counters.standbyExposure >= STANDBY_THRESHOLD) {
        cause = 'live-power';
        b.counters.standbyExposure = 0;
      }
    }
  }

  if (!b.workplace.esdStrap) {
    b.stats.esdViolations += 1;
    b.counters.esdExposure += 1;
    emit(ctx, 'esd-risk', 'warning', `Manipulas ${part.name} sin pulsera antiestática (ESD): cada descarga que no sientes acumula riesgo.`, [slot.id]);
    if (b.counters.esdExposure >= ESD_THRESHOLD) {
      cause = cause ?? 'esd';
      b.counters.esdExposure = 0;
    }
  }

  if (cause) damage(ctx, slot, item, cause, part);
}

// ---------------------------------------------------------------------------------------------
// Individual actions
// ---------------------------------------------------------------------------------------------

function place(ctx: Ctx, slot: SlotInfo, item: InstalledItem, part: Part): void {
  ctx.build.slots[slot.id] = item;
  handling(ctx, slot, item, part);
  emit(ctx, 'installed', 'success', `${part.name} instalado en ${slot.label}.`, [slot.id]);

  if (part.category === 'drive' && slot.bay?.hotSwap && !ctx.build.slots[`caddy:${slot.index}`]) {
    emit(ctx, 'installed', 'warning', `El drive en ${slot.label} está suelto: sin caddy no hace contacto con el backplane.`, [slot.id]);
  }
}

function doInstall(ctx: Ctx, slotId: SlotId, partId: PartId): Refusal | null {
  const refused = canInstall(ctx.build, slotId, partId);
  if (refused) return refused;
  const slot = findSlot(ctx.build.platformId, slotId) as SlotInfo;
  const part = findPart(partId) as Part;
  const item: InstalledItem = { uid: `i${ctx.build.counters.nextUid++}`, partId, seated: true, damaged: false, damageCause: null };
  place(ctx, slot, item, part);
  return null;
}

function doInstallFromBench(ctx: Ctx, slotId: SlotId, uid: string): Refusal | null {
  const idx = ctx.build.bench.findIndex((i) => i.uid === uid);
  if (idx < 0) return refusal('NOT_AVAILABLE', 'Esa pieza no está sobre la mesa.');
  const item = ctx.build.bench[idx] as InstalledItem;
  const refused = canInstall(ctx.build, slotId, item.partId);
  if (refused) return refused;
  const slot = findSlot(ctx.build.platformId, slotId) as SlotInfo;
  const part = findPart(item.partId) as Part;
  ctx.build.bench.splice(idx, 1);
  item.seated = true;
  place(ctx, slot, item, part);
  return null;
}

function doRemove(ctx: Ctx, slotId: SlotId): Refusal | null {
  const b = ctx.build;
  const slot = findSlot(b.platformId, slotId);
  if (!slot) return refusal('UNKNOWN_SLOT', 'Ese slot no existe en este chassis.');
  const item = b.slots[slotId];
  if (!item) return refusal('SLOT_EMPTY', `${slot.label} está vacío.`, [slotId]);
  if (slot.internal && !b.workplace.coverOpen) return refusal('COVER_CLOSED', `${slot.label} está dentro del chassis: abre la tapa primero.`, [slotId]);
  const part = findPart(item.partId) as Part;

  if (slot.kind === 'cpu' && (b.slots[`heatsink:${slot.index}`] || b.slots[`paste:${slot.index}`])) {
    return refusal('BLOCKED', 'Retira primero el heatsink: está montado sobre la CPU.', [slotId, `heatsink:${slot.index}`]);
  }
  if (slot.kind === 'paste' && b.slots[`heatsink:${slot.index}`]) {
    return refusal('BLOCKED', 'La pasta está bajo el heatsink: retira el heatsink primero.', [slotId, `heatsink:${slot.index}`]);
  }
  if (slot.kind === 'caddy' && b.slots[`bay:${slot.index}`]) {
    return refusal('BLOCKED', 'Saca primero el drive: el caddy lo lleva dentro.', [slotId, `bay:${slot.index}`]);
  }

  handling(ctx, slot, item, part);
  delete b.slots[slotId];

  if (slot.kind === 'paste') {
    emit(ctx, 'paste-spent', 'info', 'Limpiaste la pasta térmica: la usada se descarta.', [slotId]);
  } else {
    b.bench.push(item);
    emit(ctx, 'removed', 'info', `${part.name} retirado de ${slot.label} y puesto sobre la mesa.`, [slotId]);
  }
  if (slot.kind === 'heatsink' && b.slots[`paste:${slot.index}`]) {
    delete b.slots[`paste:${slot.index}`];
    emit(ctx, 'paste-spent', 'warning', 'Al levantar el heatsink la pasta térmica quedó usada: límpiala y aplica pasta nueva antes de volver a montarlo.', [`paste:${slot.index}`]);
  }
  return null;
}

function doReseat(ctx: Ctx, slotId: SlotId): Refusal | null {
  const b = ctx.build;
  const slot = findSlot(b.platformId, slotId);
  if (!slot) return refusal('UNKNOWN_SLOT', 'Ese slot no existe en este chassis.');
  const item = b.slots[slotId];
  if (!item) return refusal('SLOT_EMPTY', `${slot.label} está vacío.`, [slotId]);
  if (slot.internal && !b.workplace.coverOpen) return refusal('COVER_CLOSED', `${slot.label} está dentro del chassis: abre la tapa primero.`, [slotId]);
  if (slot.kind === 'heatsink') {
    return refusal('BLOCKED', 'Un heatsink no se reasienta sobre pasta ya usada: retíralo, limpia, aplica pasta nueva y móntalo de nuevo.', [slotId]);
  }
  if (slot.kind === 'paste') return refusal('WRONG_KIND', 'La pasta térmica no se reasienta.', [slotId]);
  const part = findPart(item.partId) as Part;
  handling(ctx, slot, item, part);
  const was = item.seated;
  item.seated = true;
  emit(ctx, 'reseated', 'success', was ? `${slot.label}: ya estaba firme; lo presionaste de nuevo.` : `${part.name} reasentado en ${slot.label}: ahora hace buen contacto.`, [slotId]);
  return null;
}

function doPower(ctx: Ctx, slotId: SlotId, connect: boolean): Refusal | null {
  const b = ctx.build;
  const slot = findSlot(b.platformId, slotId);
  if (!slot || slot.kind !== 'psu') return refusal('UNKNOWN_SLOT', 'Ese no es un PSU: el cable de poder se conecta a una fuente.');
  const part = partAt(b, slotId);
  if (!part) return refusal('REQUIRES', `${slot.label} está vacía: instala una fuente antes de conectar el cable.`, [slotId]);
  const connected = b.workplace.cords.includes(slotId);
  if (connect) {
    if (!connected) {
      b.workplace.cords.push(slotId);
      emit(ctx, 'power-connected', b.workplace.coverOpen ? 'warning' : 'info', b.workplace.coverOpen ? `Cable conectado a ${slot.label} con la tapa abierta: la placa ya tiene standby power; no toques componentes.` : `Cable de poder conectado a ${slot.label}.`, [slotId]);
    }
  } else if (connected) {
    b.workplace.cords = b.workplace.cords.filter((s) => s !== slotId);
    emit(ctx, 'power-disconnected', 'info', `Cable desconectado de ${slot.label}.`, [slotId]);
  }
  return null;
}

function doCloseCover(ctx: Ctx): Refusal | null {
  const b = ctx.build;
  if (!b.workplace.coverOpen) return null;
  const platform = platformOf(b);
  const order: Record<string, number> = { '1U': 1, '2U': 2, tower: 3 };
  const blockers: SlotId[] = [];
  const reasons: string[] = [];
  for (const [slotId, item] of Object.entries(b.slots)) {
    const part = findPart(item.partId);
    const slot = findSlot(b.platformId, slotId);
    if (part?.category === 'heatsink' && (order[part.height] ?? 0) > (order[platform.chassis.maxHeatsinkHeight] ?? 0)) {
      blockers.push(slotId);
      reasons.push(`el heatsink de ${slot?.label ?? slotId} (${part.height}) choca con la tapa de este chassis`);
    }
    if (slot?.pcie && (part?.category === 'storage-controller' || part?.category === 'nic' || part?.category === 'boot-card') && part.card.height === 'full-height' && slot.pcie.height === 'low-profile') {
      blockers.push(slotId);
      reasons.push(`la tarjeta de ${slot.label} es full-height y el slot es low-profile`);
    }
  }
  if (blockers.length > 0) return refusal('BLOCKED', `La tapa no cierra: ${reasons.join('; ')}.`, blockers);
  b.workplace.coverOpen = false;
  emit(ctx, 'cover-closed', 'success', 'Tapa cerrada: el flujo de aire queda encauzado.');
  return null;
}

function doStorageCable(ctx: Ctx, to: BuildState['storageCable']): Refusal | null {
  const b = ctx.build;
  if (!b.workplace.coverOpen) return refusal('COVER_CLOSED', 'El cable de datos del backplane está dentro: abre la tapa.');
  if (b.workplace.powerOn) return refusal('BLOCKED', 'Apaga el servidor antes de mover cables de datos.');
  if (to !== null && to !== 'onboard-sata') {
    const part = partAt(b, to);
    if (part?.category !== 'storage-controller') return refusal('REQUIRES', 'Ese slot no tiene un controller de almacenamiento (RAID/HBA).', [to]);
  }
  b.storageCable = to;
  emit(ctx, to === null ? 'cable-disconnected' : 'cable-connected', 'info', to === null ? 'Cable de datos del backplane desconectado.' : `Cable de datos de los bays conectado a ${to === 'onboard-sata' ? 'los puertos SATA de la placa' : label(b, to)}.`, to && to !== 'onboard-sata' ? [to] : []);
  return null;
}

// --- RAID ------------------------------------------------------------------------------------

function needPower(ctx: Ctx): Refusal | null {
  return ctx.build.workplace.powerOn ? null : refusal('REQUIRES', 'La utilidad de RAID se abre durante el POST: enciende el servidor primero.');
}

function doRaidCreate(ctx: Ctx, a: Extract<Action, { type: 'raid-create' }>): Refusal | null {
  const need = needPower(ctx);
  if (need) return need;
  const b = ctx.build;
  const an = analyze(b);
  const ctrl = an.controllers.find((c) => c.id === a.controller && c.kind === 'card');
  if (!ctrl?.part) return refusal('RAID_INVALID', 'No hay un controller detectado en ese slot.', [a.controller]);
  if (ctrl.mode !== 'RAID' || !ctrl.part.raidLevels.includes(a.level)) {
    return refusal('RAID_INVALID', ctrl.mode === 'HBA' ? `${ctrl.part.name} es un HBA: pasa los drives tal cual al sistema y no crea arrays.` : `${ctrl.part.name} no soporta RAID ${a.level} (soporta ${ctrl.part.raidLevels.join(', ')}).`, [a.controller]);
  }
  const members: VirtualDisk['members'] = [];
  for (const slotId of a.drives) {
    const d = an.drives.find((x) => x.slot === slotId);
    if (!d || !d.detected || d.controller !== a.controller) return refusal('RAID_INVALID', `${label(b, slotId)} no está visible para ese controller.`, [slotId]);
    if (d.role !== 'unconfigured') return refusal('RAID_INVALID', `${label(b, slotId)} ya pertenece a un array o es hot spare.`, [slotId]);
    members.push({ uid: d.item.uid, state: 'online', capacityGb: d.part.capacityGb });
  }
  if (new Set(a.drives).size !== a.drives.length) return refusal('RAID_INVALID', 'Repetiste un drive en la selección.');
  const layout = raidLayout(a.level, members.map((m) => m.capacityGb));
  if (!layout.ok) return refusal('RAID_INVALID', layout.error ?? 'Layout RAID inválido.', a.drives);
  const n = b.counters.nextVd++;
  const vd: VirtualDisk = { id: `vd${n}`, name: a.name?.trim() || `VD${n}`, level: a.level, controllerUid: ctrl.uid as string, members };
  b.raid.vds.push(vd);
  emit(ctx, 'vd-created', 'success', `${vd.name}: RAID ${a.level} creado con ${members.length} drives, ${layout.usableGb} GB útiles.`, a.drives);
  return null;
}

function doRaidDelete(ctx: Ctx, id: string): Refusal | null {
  const need = needPower(ctx);
  if (need) return need;
  const b = ctx.build;
  const vd = b.raid.vds.find((v) => v.id === id);
  if (!vd) return refusal('RAID_INVALID', 'Ese virtual disk no existe.');
  b.raid.vds = b.raid.vds.filter((v) => v.id !== id);
  emit(ctx, 'vd-deleted', 'warning', `${vd.name} eliminado: los datos del array se pierden.`);
  if (b.os?.kind === 'vd' && b.os.id === id) {
    b.os = null;
    emit(ctx, 'os-lost', 'danger', 'El sistema operativo estaba en ese virtual disk y se perdió.');
  }
  return null;
}

function doRaidSpare(ctx: Ctx, a: Extract<Action, { type: 'raid-hot-spare' }>): Refusal | null {
  const need = needPower(ctx);
  if (need) return need;
  const b = ctx.build;
  const an = analyze(b);
  const ctrl = an.controllers.find((c) => c.id === a.controller && c.kind === 'card');
  if (!ctrl || ctrl.mode !== 'RAID' || !ctrl.uid) return refusal('RAID_INVALID', 'Ese slot no tiene un RAID controller detectado.', [a.controller]);
  const d = an.drives.find((x) => x.slot === a.drive);
  if (!d || !d.detected || d.controller !== a.controller) return refusal('RAID_INVALID', 'El drive no está visible para ese controller.', [a.drive]);
  if (a.on) {
    if (d.role !== 'unconfigured') return refusal('RAID_INVALID', 'Solo un drive sin configurar puede ser hot spare.', [a.drive]);
    b.raid.hotSpares.push({ controllerUid: ctrl.uid, uid: d.item.uid });
    emit(ctx, 'hot-spare-set', 'success', `${label(b, a.drive)} asignado como hot spare: reemplaza solo al primer drive que falle.`, [a.drive]);
  } else {
    b.raid.hotSpares = b.raid.hotSpares.filter((s) => s.uid !== d.item.uid);
    emit(ctx, 'hot-spare-cleared', 'info', `${label(b, a.drive)} ya no es hot spare.`, [a.drive]);
  }
  return null;
}

function doRaidRebuild(ctx: Ctx, a: Extract<Action, { type: 'raid-rebuild' }>): Refusal | null {
  const need = needPower(ctx);
  if (need) return need;
  const b = ctx.build;
  const an = analyze(b);
  const s = an.vds.find((v) => v.vd.id === a.vd);
  if (!s) return refusal('RAID_INVALID', 'Ese virtual disk no existe.');
  if (s.state !== 'degraded') return refusal('RAID_INVALID', s.state === 'optimal' ? 'El array está optimal: no hay nada que reconstruir.' : `El array está ${s.state}: un rebuild solo es posible en un array degraded.`);
  const d = an.drives.find((x) => x.slot === a.drive);
  if (!d || !d.detected || d.controller !== s.controller || d.role === 'member') return refusal('RAID_INVALID', 'El drive de reemplazo debe estar visible, sin configurar y en el mismo controller.', [a.drive]);
  const lostIdx = s.vd.members.findIndex((m, i) => m.state !== 'online' || s.memberSlots[i] === null || !an.drives.find((x) => x.item.uid === m.uid)?.detected);
  if (lostIdx < 0) return refusal('RAID_INVALID', 'No hay un miembro perdido que reemplazar.');
  const lost = s.vd.members[lostIdx] as VirtualDisk['members'][number];
  if (d.part.capacityGb < lost.capacityGb) return refusal('RAID_INVALID', `El drive de reemplazo (${d.part.capacityGb} GB) es más pequeño que el miembro perdido (${lost.capacityGb} GB).`, [a.drive]);
  const vd = b.raid.vds.find((v) => v.id === a.vd) as VirtualDisk;
  vd.members[lostIdx] = { uid: d.item.uid, state: 'rebuilding', capacityGb: lost.capacityGb };
  b.raid.hotSpares = b.raid.hotSpares.filter((x) => x.uid !== d.item.uid);
  emit(ctx, 'rebuild-started', 'info', `Rebuild de ${vd.name} iniciado sobre ${label(b, a.drive)}: ~${estimateRebuildHours(lost.capacityGb, d.part.media)} h en un drive de ${lost.capacityGb} GB (regla práctica).`, [a.drive]);
  return null;
}

function doRaidFinish(ctx: Ctx, id: string): Refusal | null {
  const b = ctx.build;
  const vd = b.raid.vds.find((v) => v.id === id);
  if (!vd) return refusal('RAID_INVALID', 'Ese virtual disk no existe.');
  const rebuilding = vd.members.filter((m) => m.state === 'rebuilding');
  if (rebuilding.length === 0) return refusal('RAID_INVALID', 'No hay un rebuild en curso en ese array.');
  for (const m of rebuilding) m.state = 'online';
  emit(ctx, 'rebuild-finished', 'success', `Rebuild de ${vd.name} terminado: el array vuelve a tener toda su redundancia si no faltan más miembros.`);
  return null;
}

function doRaidImport(ctx: Ctx, controllerSlot: SlotId): Refusal | null {
  const need = needPower(ctx);
  if (need) return need;
  const b = ctx.build;
  const an = analyze(b);
  const ctrl = an.controllers.find((c) => c.id === controllerSlot && c.kind === 'card');
  if (!ctrl?.uid || ctrl.mode !== 'RAID') return refusal('RAID_INVALID', 'Ese slot no tiene un RAID controller detectado.', [controllerSlot]);
  const foreign = an.vds.filter((v) => v.state === 'foreign' && v.controller === controllerSlot);
  if (foreign.length === 0) return refusal('RAID_INVALID', 'Ese controller no ve ninguna foreign configuration.', [controllerSlot]);
  for (const f of foreign) {
    const vd = b.raid.vds.find((v) => v.id === f.vd.id) as VirtualDisk;
    vd.controllerUid = ctrl.uid;
    emit(ctx, 'foreign-imported', 'success', `Foreign configuration importada: ${vd.name} ahora pertenece a este controller.`, [controllerSlot]);
  }
  return null;
}

function doInstallOs(ctx: Ctx, target: BootRef): Refusal | null {
  const b = ctx.build;
  const an = analyze(b);
  const ok = an.bootCandidates.some((c) => JSON.stringify(c.ref) === JSON.stringify(target));
  if (!ok) return refusal('NOT_AVAILABLE', 'Ese destino no está disponible para el instalador: no es un volumen o drive que el firmware vea como booteable.');
  b.os = target;
  emit(ctx, 'os-installed', 'success', 'Sistema operativo instalado en el volumen elegido.');
  return null;
}

// ---------------------------------------------------------------------------------------------
// Post-action settling (power loss, hot spares)
// ---------------------------------------------------------------------------------------------

function settle(ctx: Ctx): void {
  const b = ctx.build;
  if (b.workplace.powerOn && !hasStandbyPower(b)) {
    b.workplace.powerOn = false;
    emit(ctx, 'power-lost', 'danger', 'El servidor se apagó de golpe: no queda ninguna fuente alimentando la placa.');
  }
  if (b.raid.hotSpares.length === 0 || !b.workplace.powerOn) return;
  const an = analyze(b);
  for (const s of an.vds) {
    if (s.state !== 'degraded') continue;
    const vd = b.raid.vds.find((v) => v.id === s.vd.id) as VirtualDisk;
    const lostIdx = vd.members.findIndex((m, i) => m.state !== 'online' || s.memberSlots[i] === null || !an.drives.find((x) => x.item.uid === m.uid)?.detected);
    const spare = an.drives.find((d) => d.role === 'hot-spare' && d.controller === s.controller && b.raid.hotSpares.some((h) => h.uid === d.item.uid && h.controllerUid === vd.controllerUid));
    const lost = lostIdx >= 0 ? vd.members[lostIdx] : undefined;
    if (!spare || !lost || spare.part.capacityGb < lost.capacityGb) continue;
    vd.members[lostIdx] = { uid: spare.item.uid, state: 'rebuilding', capacityGb: lost.capacityGb };
    b.raid.hotSpares = b.raid.hotSpares.filter((h) => h.uid !== spare.item.uid);
    emit(ctx, 'rebuild-started', 'info', `El hot spare en ${label(b, spare.slot)} reemplazó al miembro perdido de ${vd.name}: rebuild automático iniciado.`, [spare.slot]);
  }
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

function perform(ctx: Ctx, action: Action): Refusal | null {
  const b = ctx.build;
  switch (action.type) {
    case 'install':
      return doInstall(ctx, action.slot, action.part);
    case 'install-from-bench':
      return doInstallFromBench(ctx, action.slot, action.uid);
    case 'remove':
      return doRemove(ctx, action.slot);
    case 'reseat':
      return doReseat(ctx, action.slot);
    case 'discard': {
      const before = b.bench.length;
      b.bench = b.bench.filter((i) => i.uid !== action.uid);
      if (b.bench.length === before) return refusal('NOT_AVAILABLE', 'Esa pieza no está sobre la mesa.');
      emit(ctx, 'discarded', 'info', 'Pieza descartada (e-waste).');
      return null;
    }
    case 'set-esd-strap':
      b.workplace.esdStrap = action.on;
      emit(ctx, 'esd-strap', 'info', action.on ? 'Pulsera antiestática puesta y conectada a tierra al chassis.' : 'Te quitaste la pulsera antiestática.');
      return null;
    case 'open-cover':
      if (!b.workplace.coverOpen) {
        b.workplace.coverOpen = true;
        emit(ctx, 'cover-opened', b.workplace.powerOn ? 'warning' : 'info', b.workplace.powerOn ? 'Abriste la tapa con el servidor encendido: se rompe el flujo de aire y los fans suben de velocidad.' : 'Tapa abierta.');
      }
      return null;
    case 'close-cover':
      return doCloseCover(ctx);
    case 'connect-power':
      return doPower(ctx, action.slot, true);
    case 'disconnect-power':
      return doPower(ctx, action.slot, false);
    case 'press-power':
      if (b.workplace.powerOn) {
        b.workplace.powerOn = false;
        emit(ctx, 'power-off', 'info', 'Servidor apagado (shutdown).');
      } else if (!hasStandbyPower(b)) {
        emit(ctx, 'no-power', 'warning', 'Presionas el botón y no pasa nada: no llega energía a la placa.');
      } else {
        b.workplace.powerOn = true;
        emit(ctx, 'power-on', 'success', 'Botón de encendido presionado: comienza el POST.');
      }
      return null;
    case 'connect-storage-cable':
      return doStorageCable(ctx, action.to);
    case 'raid-create':
      return doRaidCreate(ctx, action);
    case 'raid-delete':
      return doRaidDelete(ctx, action.vd);
    case 'raid-hot-spare':
      return doRaidSpare(ctx, action);
    case 'raid-rebuild':
      return doRaidRebuild(ctx, action);
    case 'raid-finish-rebuild':
      return doRaidFinish(ctx, action.vd);
    case 'raid-import-foreign':
      return doRaidImport(ctx, action.controller);
    case 'install-os':
      return doInstallOs(ctx, action.target);
  }
}

/** Applies one action. Never throws on a refused action: check `result.ok` / `result.refusal`. */
export function applyAction(input: BuildState, action: Action): ActionResult {
  const ctx: Ctx = { build: cloneBuild(input), events: [] };
  const refused = perform(ctx, action);
  if (refused) {
    const unchanged = cloneBuild(input);
    unchanged.log.push({ seq: unchanged.counters.seq++, action, ok: false, refusal: refused.code, events: [] });
    return { ok: false, build: unchanged, events: [], refusal: refused };
  }
  settle(ctx);
  ctx.build.log.push({ seq: ctx.build.counters.seq++, action, ok: true, refusal: null, events: ctx.events.map((e) => e.type) });
  return { ok: true, build: ctx.build, events: ctx.events, refusal: null };
}

/** Applies several actions in order, stopping at the first refusal. */
export function applyActions(input: BuildState, actions: readonly Action[]): { build: BuildState; events: BuildEvent[]; failedAt: number | null; refusal: Refusal | null } {
  let build = input;
  const events: BuildEvent[] = [];
  for (let i = 0; i < actions.length; i++) {
    const r = applyAction(build, actions[i] as Action);
    build = r.build;
    events.push(...r.events);
    if (!r.ok) return { build, events, failedAt: i, refusal: r.refusal };
  }
  return { build, events, failedAt: null, refusal: null };
}

/** Same as `applyActions` but throws when an action is refused (authoring scenarios and tests). */
export function play(input: BuildState, actions: readonly Action[]): BuildState {
  const r = applyActions(input, actions);
  if (r.failedAt !== null) {
    throw new Error(`Action #${r.failedAt} ${JSON.stringify(actions[r.failedAt])} refused: ${r.refusal?.reason ?? ''}`);
  }
  return r.build;
}

/** Slot of a part instance, wherever it is (convenience re-export for UIs tracking uids). */
export { slotOfUid };

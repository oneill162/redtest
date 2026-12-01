/**
 * Patching model: wall outlets -> (permanent link) -> patch panel ports -> (patch cord) -> switch ports.
 * Finding ids: outlet ids, panel port ids, switch port ids, cord ids, and label keys (`outlet:<id>`, `port:<id>`, `cord:<id>:a|b`).
 * Label scheme (TIA-606 style, simplified): see `validateLabel`.
 */
import type { Finding } from './types';
import { round2 } from './types';
import { CABLING_RULES } from './reference';

export type DeviceKind = 'pc' | 'phone' | 'ap' | 'printer' | 'camera';

export interface PatchOutlet {
  id: string;
  room: string;
  device: DeviceKind;
  vlan: number;
  /** The device needs PoE from the switch port. */
  poe: boolean;
  /** Installed horizontal cable (outlet to patch panel), metres. */
  permanentLinkM: number;
  /** Panel port the permanent link ends on (fixed in the wall, cannot change). */
  panelPortId: string;
}

export interface PanelPort {
  id: string;
  panel: string;
  number: number;
  rackU: number;
}

export interface SwitchPort {
  id: string;
  /** Access VLAN configured on the port; null = port not configured (shutdown). */
  vlan: number | null;
  poe: boolean;
  rackU: number;
}

/** A row of the documentation table: this outlet must reach this switch port (and VLAN). */
export interface DocRow {
  outletId: string;
  switchPortId: string;
  vlan: number;
}

export interface Cord {
  id: string;
  /** Patch panel port end. */
  from: string;
  /** Switch port end. */
  to: string;
  lengthM: number;
}

export interface PatchState {
  cords: Cord[];
  /** Label text keyed by `outlet:<id>`, `port:<panelPortId>`, `cord:<cordId>:a` (panel end), `cord:<cordId>:b` (switch end). */
  labels: Record<string, string>;
  nextId: number;
}

export interface PatchingSite {
  /** Telecom space identifier, e.g. '1A' = floor 1, room A. */
  space: string;
  outlets: PatchOutlet[];
  panelPorts: PanelPort[];
  switchPorts: SwitchPort[];
  docs: DocRow[];
  /** Cord from the wall outlet to the device, metres (counts towards the 10 m cord budget). */
  workAreaCordM: number;
  /** Cord lengths available in the box, metres. */
  cordLengthsM: number[];
  /** Whether the job also requires labelling per the scheme. */
  labelTask: boolean;
}

export const RACK_UNIT_M = 0.0445;

export function emptyPatchState(): PatchState {
  return { cords: [], labels: {}, nextId: 1 };
}

/** Minimum cord length (m) needed between two rack positions, with 0.3 m of slack for the bend and strain. */
export function neededCordM(uA: number, uB: number): number {
  return round2(0.3 + Math.abs(uA - uB) * RACK_UNIT_M);
}

/** Shortest available cord that reaches. */
export function bestCordM(site: PatchingSite, needed: number): number {
  const sorted = [...site.cordLengthsM].sort((a, b) => a - b);
  return sorted.find((l) => l >= needed) ?? sorted[sorted.length - 1];
}

// ---------------------------------------------------------------- Labels

export type LabelKind = 'link' | 'switch-port' | 'cord-end';

export interface LabelCheck {
  ok: boolean;
  code?: 'empty' | 'lowercase' | 'spaces' | 'bad-chars' | 'format' | 'too-long';
  message?: string;
}

/**
 * Scheme (simplified TIA-606):
 * - link ID, on the wall outlet AND on its patch panel port: `<space>-<panel letter(s)><port 2-3 digits>`, e.g. `1A-B05`.
 * - switch port reference: `<switch name><n>-<port 2-3 digits>`, e.g. `SW1-07`.
 * - patch cord end: the identifier of the FAR end (link ID or switch port reference).
 * Uppercase, digits and hyphen only; no spaces; at most 12 characters; never rely on colour alone.
 */
const LINK_RE = /^[0-9]{1,2}[A-Z]-[A-Z]{1,2}[0-9]{2,3}$/;
const SWPORT_RE = /^[A-Z]{2,3}[0-9]{1,2}-[0-9]{2,3}$/;

export function validateLabel(kind: LabelKind, text: string): LabelCheck {
  if (text.trim() === '') return { ok: false, code: 'empty', message: 'Falta la etiqueta.' };
  if (/\s/.test(text)) return { ok: false, code: 'spaces', message: 'Sin espacios: se pierden al leer y al buscar en la documentación.' };
  if (text !== text.toUpperCase()) return { ok: false, code: 'lowercase', message: 'Usa solo mayúsculas para evitar confundir letras (l/1, o/0).' };
  if (!/^[A-Z0-9-]+$/.test(text)) return { ok: false, code: 'bad-chars', message: 'Solo letras, números y guion.' };
  if (text.length > 12) return { ok: false, code: 'too-long', message: 'Máximo 12 caracteres para que quepa y se lea en la etiqueta.' };
  const okLink = LINK_RE.test(text);
  const okSw = SWPORT_RE.test(text);
  const ok = kind === 'link' ? okLink : kind === 'switch-port' ? okSw : okLink || okSw;
  if (!ok)
    return {
      ok: false,
      code: 'format',
      message: kind === 'link' ? 'Formato esperado: espacio-panel+puerto, por ejemplo 1A-B05.' : kind === 'switch-port' ? 'Formato esperado: switch-puerto, por ejemplo SW1-07.' : 'La etiqueta del cord debe ser el ID del otro extremo: un link (1A-B05) o un puerto de switch (SW1-07).',
    };
  return { ok: true };
}

export function linkLabel(site: PatchingSite, panelPortId: string): string {
  const p = site.panelPorts.find((x) => x.id === panelPortId);
  if (!p) return '';
  return `${site.space}-${p.panel}${String(p.number).padStart(2, '0')}`;
}

/** The labels the scheme expects given the placed cords (outlets and panel ports always; cord ends for each cord). */
export function expectedLabels(site: PatchingSite, state: PatchState): Record<string, string> {
  const out: Record<string, string> = {};
  for (const o of site.outlets) {
    const l = linkLabel(site, o.panelPortId);
    out[`outlet:${o.id}`] = l;
    out[`port:${o.panelPortId}`] = l;
  }
  for (const c of state.cords) {
    out[`cord:${c.id}:a`] = c.to;
    out[`cord:${c.id}:b`] = linkLabel(site, c.from);
  }
  return out;
}

// ---------------------------------------------------------------- Actions

export type PatchRefusal = { ok: false; code: string; reason: string; ids: string[] };
export type PatchActionResult = { ok: true; state: PatchState; cordId?: string } | PatchRefusal;

export function addCord(site: PatchingSite, state: PatchState, from: string, to: string, lengthM: number): PatchActionResult {
  const pp = site.panelPorts.find((p) => p.id === from);
  const sp = site.switchPorts.find((p) => p.id === to);
  if (!pp) return { ok: false, code: 'not-a-panel-port', reason: 'Un extremo del cord va a un puerto del patch panel; el otro, a un puerto del switch.', ids: [from] };
  if (!sp) return { ok: false, code: 'not-a-switch-port', reason: 'El otro extremo del cord va a un puerto del switch.', ids: [to] };
  if (!site.cordLengthsM.includes(lengthM)) return { ok: false, code: 'unknown-length', reason: `No hay cords de ${lengthM} m en la caja.`, ids: [] };
  const usedPanel = state.cords.find((c) => c.from === from);
  if (usedPanel) return { ok: false, code: 'panel-port-in-use', reason: `El puerto ${from} del patch panel ya tiene un cord.`, ids: [from, usedPanel.id] };
  const usedSwitch = state.cords.find((c) => c.to === to);
  if (usedSwitch) return { ok: false, code: 'switch-port-in-use', reason: `El puerto ${to} del switch ya tiene un cord.`, ids: [to, usedSwitch.id] };
  const id = `C${state.nextId}`;
  return { ok: true, cordId: id, state: { ...state, cords: [...state.cords, { id, from, to, lengthM }], nextId: state.nextId + 1 } };
}

export function removeCord(state: PatchState, cordId: string): PatchActionResult {
  if (!state.cords.some((c) => c.id === cordId)) return { ok: false, code: 'unknown-cord', reason: 'Ese cord no existe.', ids: [cordId] };
  const labels = { ...state.labels };
  delete labels[`cord:${cordId}:a`];
  delete labels[`cord:${cordId}:b`];
  return { ok: true, state: { ...state, cords: state.cords.filter((c) => c.id !== cordId), labels } };
}

export function setLabel(state: PatchState, key: string, text: string): PatchState {
  return { ...state, labels: { ...state.labels, [key]: text } };
}

// ---------------------------------------------------------------- Tracing and validation

export interface TraceResult {
  outletId: string;
  panelPortId: string;
  cord: Cord | null;
  switchPortId: string | null;
}

export function traceOutlet(site: PatchingSite, state: PatchState, outletId: string): TraceResult | null {
  const o = site.outlets.find((x) => x.id === outletId);
  if (!o) return null;
  const cord = state.cords.find((c) => c.from === o.panelPortId) ?? null;
  return { outletId, panelPortId: o.panelPortId, cord, switchPortId: cord ? cord.to : null };
}

export interface PatchRow {
  outletId: string;
  expectedSwitchPortId: string;
  reachedSwitchPortId: string | null;
  ok: boolean;
}

export interface PatchingReport {
  rows: PatchRow[];
  findings: Finding[];
  /** Every documented outlet reaches its documented port. */
  connectionsOk: boolean;
  /** Labels match the scheme (always true when the job has no label task). */
  labelsOk: boolean;
  complete: boolean;
}

export function validatePatching(site: PatchingSite, state: PatchState): PatchingReport {
  const findings: Finding[] = [];
  const f = (code: string, severity: Finding['severity'], message: string, ids: string[]) => findings.push({ code, severity, message, ids });
  const rows: PatchRow[] = [];
  const documentedPanelPorts = new Set<string>();
  for (const d of site.docs) {
    const o = site.outlets.find((x) => x.id === d.outletId);
    if (!o) continue;
    documentedPanelPorts.add(o.panelPortId);
    const t = traceOutlet(site, state, o.id)!;
    const reached = t.switchPortId;
    const ok = reached === d.switchPortId;
    rows.push({ outletId: o.id, expectedSwitchPortId: d.switchPortId, reachedSwitchPortId: reached, ok });
    if (!t.cord) {
      f('unpatched', 'error', `La toma ${o.id} (${o.room}, ${o.device}) no tiene patch cord: ${o.panelPortId} está sin conectar a un switch.`, [o.id, o.panelPortId]);
      continue;
    }
    const sp = site.switchPorts.find((p) => p.id === reached);
    if (sp && sp.vlan === null) f('port-unconfigured', 'error', `${sp.id} no está configurado (shutdown): ${o.id} quedaría sin enlace.`, [o.id, sp.id, t.cord.id]);
    if (sp && sp.vlan !== null && sp.vlan !== o.vlan) f('wrong-vlan', 'error', `${o.id} necesita VLAN ${o.vlan} y ${sp.id} es VLAN ${sp.vlan}: el equipo quedaría en la red equivocada.`, [o.id, sp.id, t.cord.id]);
    if (sp && o.poe && !sp.poe) f('no-poe', 'error', `${o.id} (${o.device}) necesita PoE y ${sp.id} no lo entrega.`, [o.id, sp.id, t.cord.id]);
    if (!ok && sp && sp.vlan === o.vlan && (!o.poe || sp.poe))
      f('wrong-port', 'warning', `${o.id} está en ${reached} y la documentación dice ${d.switchPortId}: funciona, pero la tabla y el panel ya no coinciden. Cambia el cord o actualiza la tabla.`, [o.id, sp.id, t.cord.id]);
    // cord length
    const pp = site.panelPorts.find((p) => p.id === o.panelPortId);
    if (pp && sp) {
      const need = neededCordM(pp.rackU, sp.rackU);
      if (t.cord.lengthM < need) f('cord-too-short', 'error', `El cord ${t.cord.id} (${t.cord.lengthM} m) no llega sin tensar: se necesitan al menos ${need} m.`, [t.cord.id]);
      else if (t.cord.lengthM > bestCordM(site, need) * 2) f('cord-too-long', 'warning', `El cord ${t.cord.id} sobra mucho (${t.cord.lengthM} m para ${need} m necesarios): el exceso hace desorden y tapa puertos.`, [t.cord.id]);
    }
    // channel budget
    const cords = round2(t.cord.lengthM + site.workAreaCordM);
    if (cords > CABLING_RULES.patchCordsMaxM) f('cords-over-10m', 'error', `Los cords suman ${cords} m (máximo ${CABLING_RULES.patchCordsMaxM} m).`, [o.id, t.cord.id]);
    if (o.permanentLinkM + cords > CABLING_RULES.channelMaxM) f('channel-too-long', 'error', `${o.id}: canal de ${round2(o.permanentLinkM + cords)} m supera los ${CABLING_RULES.channelMaxM} m.`, [o.id]);
  }
  for (const c of state.cords) {
    const pp = site.panelPorts.find((p) => p.id === c.from);
    if (pp && !documentedPanelPorts.has(pp.id)) f('dead-link', 'warning', `El cord ${c.id} sale de ${pp.id}, que no llega a ninguna toma documentada.`, [c.id, pp.id]);
  }

  let labelsOk = true;
  if (site.labelTask) {
    const exp = expectedLabels(site, state);
    for (const [key, want] of Object.entries(exp)) {
      const got = state.labels[key] ?? '';
      if (got === want) continue;
      labelsOk = false;
      const kind: LabelKind = key.startsWith('cord:') ? 'cord-end' : 'link';
      const chk = validateLabel(kind, got);
      if (!chk.ok) f(`label-${chk.code}`, 'error', `${key}: "${got}" no cumple el esquema. ${chk.message} Debe ser ${want}.`, [key]);
      else f('label-wrong', 'error', `${key}: dice "${got}" y debería decir ${want}.`, [key]);
    }
    for (const o of site.outlets) {
      const a = state.labels[`outlet:${o.id}`];
      const b = state.labels[`port:${o.panelPortId}`];
      if (a && b && a !== b) f('label-mismatch', 'error', `La toma ${o.id} dice ${a} y su puerto ${o.panelPortId} dice ${b}: los dos extremos del link llevan la misma etiqueta.`, [`outlet:${o.id}`, `port:${o.panelPortId}`]);
    }
  }
  const connectionsOk = rows.length === site.docs.length && rows.every((r) => r.ok) && !findings.some((x) => x.severity === 'error' && !x.code.startsWith('label-'));
  return { rows, findings, connectionsOk, labelsOk, complete: connectionsOk && labelsOk };
}

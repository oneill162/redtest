/** Patching jobs of growing size, including a relabel-and-fix job. Data is generated deterministically. */
import {
  addCord, bestCordM, emptyPatchState, expectedLabels, neededCordM, validatePatching,
  type DeviceKind, type PanelPort, type PatchingSite, type PatchOutlet, type PatchState, type SwitchPort,
} from '../patching';
import { buildResult, type ExerciseBase, type ValidationResult } from '../types';

export interface PatchingJob extends ExerciseBase {
  kind: 'patching';
  site: PatchingSite;
  /** Starting state (empty cords for build jobs; broken for the relabel-and-fix job). */
  initial: PatchState;
  /** A state that fully solves the job. */
  solution: PatchState;
}

interface OutletSpec { device: DeviceKind; vlan: number; poe: boolean; room: string; linkM: number }
interface SwitchSpec { name: string; baseU: number; ports: Array<{ vlan: number | null; poe: boolean }> }

function buildSite(opts: {
  space: string;
  outlets: OutletSpec[];
  panels: Array<{ letter: string; baseU: number }>;
  switches: SwitchSpec[];
  labelTask: boolean;
}): PatchingSite {
  const panelPorts: PanelPort[] = [];
  const outlets: PatchOutlet[] = [];
  opts.outlets.forEach((o, i) => {
    const panel = opts.panels[Math.floor(i / 24)];
    const number = (i % 24) + 1;
    const id = `${panel.letter}${String(number).padStart(2, '0')}`;
    panelPorts.push({ id: `PP-${id}`, panel: panel.letter, number, rackU: panel.baseU });
    outlets.push({ id: `WO-${String(i + 1).padStart(2, '0')}`, room: o.room, device: o.device, vlan: o.vlan, poe: o.poe, permanentLinkM: o.linkM, panelPortId: `PP-${id}` });
  });
  const switchPorts: SwitchPort[] = [];
  for (const sw of opts.switches) {
    sw.ports.forEach((p, i) => switchPorts.push({ id: `${sw.name}-${String(i + 1).padStart(2, '0')}`, vlan: p.vlan, poe: p.poe, rackU: sw.baseU }));
  }
  // documentation: assign each outlet (in order) to the next free port of the same VLAN with PoE if needed
  const used = new Set<string>();
  const docs = outlets.map((o) => {
    const sp = switchPorts.find((p) => !used.has(p.id) && p.vlan === o.vlan && (!o.poe || p.poe));
    if (!sp) throw new Error(`No switch port for ${o.id}`);
    used.add(sp.id);
    return { outletId: o.id, switchPortId: sp.id, vlan: o.vlan };
  });
  return { space: opts.space, outlets, panelPorts, switchPorts, docs, workAreaCordM: 3, cordLengthsM: [0.3, 0.5, 1, 2, 3], labelTask: opts.labelTask };
}

function solve(site: PatchingSite, labelled: boolean): PatchState {
  let s = emptyPatchState();
  for (const d of site.docs) {
    const o = site.outlets.find((x) => x.id === d.outletId)!;
    const pp = site.panelPorts.find((p) => p.id === o.panelPortId)!;
    const sp = site.switchPorts.find((p) => p.id === d.switchPortId)!;
    const r = addCord(site, s, pp.id, sp.id, bestCordM(site, neededCordM(pp.rackU, sp.rackU)));
    if (!r.ok) throw new Error(r.reason);
    s = r.state;
  }
  if (labelled) s = { ...s, labels: expectedLabels(site, s) };
  return s;
}

const rep = <T,>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
const sp = (n: number, vlan: number | null, poe: boolean) => rep(n, { vlan, poe });
const o = (n: number, device: DeviceKind, vlan: number, poe: boolean, room: string, linkM: number): OutletSpec[] => rep(n, { device, vlan, poe, room, linkM });
const h = (a: string, b: string, c: string): [string, string, string] => [a, b, c];

const site1 = buildSite({
  space: '1A', labelTask: false,
  outlets: o(4, 'pc', 10, false, 'Oficina 101', 42),
  panels: [{ letter: 'A', baseU: 20 }],
  switches: [{ name: 'SW1', baseU: 18, ports: [...sp(6, 10, false), ...sp(2, null, false)] }],
});
const site2 = buildSite({
  space: '1A', labelTask: false,
  outlets: [...o(6, 'pc', 10, false, 'Oficina 102', 38), ...o(2, 'printer', 20, false, 'Sala de impresión', 55)],
  panels: [{ letter: 'A', baseU: 20 }],
  switches: [{ name: 'SW1', baseU: 18, ports: [...sp(8, 10, false), ...sp(6, 20, false), ...sp(2, null, false)] }],
});
const site3 = buildSite({
  space: '1A', labelTask: false,
  outlets: [...o(6, 'pc', 10, false, 'Área abierta', 35), ...o(4, 'phone', 20, true, 'Área abierta', 36), ...o(2, 'ap', 30, true, 'Cielo falso', 70)],
  panels: [{ letter: 'A', baseU: 20 }],
  switches: [{ name: 'SW1', baseU: 17, ports: [...sp(8, 10, false), ...sp(8, 20, true), ...sp(4, 30, true), ...sp(4, null, false)] }],
});
const site4 = buildSite({
  space: '2B', labelTask: true,
  outlets: [...o(4, 'pc', 10, false, 'Soporte', 40), ...o(2, 'phone', 20, true, 'Soporte', 41), ...o(2, 'camera', 40, true, 'Pasillo', 66)],
  panels: [{ letter: 'A', baseU: 20 }],
  switches: [{ name: 'SW1', baseU: 18, ports: [...sp(6, 10, false), ...sp(4, 20, true), ...sp(4, 40, true)] }],
});
const site5 = buildSite({
  space: '3C', labelTask: true,
  outlets: [...o(12, 'pc', 10, false, 'Piso 3 oeste', 48), ...o(8, 'phone', 20, true, 'Piso 3 oeste', 49), ...o(4, 'ap', 30, true, 'Cielo falso', 72), ...o(2, 'printer', 50, false, 'Copiadora', 55), ...o(2, 'camera', 40, true, 'Acceso', 80)],
  panels: [{ letter: 'A', baseU: 22 }, { letter: 'B', baseU: 20 }],
  switches: [
    { name: 'SW1', baseU: 18, ports: [...sp(12, 10, false), ...sp(12, 20, true)] },
    { name: 'SW2', baseU: 15, ports: [...sp(4, 30, true), ...sp(2, 40, true), ...sp(2, 50, false), ...sp(8, 10, false), ...sp(8, 20, true)] },
  ],
});

// Relabel-and-fix: start from the solution, then break cords and labels.
function brokenInitial(site: PatchingSite): PatchState {
  const good = solve(site, true);
  const cords = good.cords.map((c) => ({ ...c }));
  // swap the switch ends of the first two cords (wrong ports), drop the last cord, lengthen one cord
  const a = cords[0]; const b = cords[1];
  const t = a.to; a.to = b.to; b.to = t;
  cords.pop();
  cords[2].lengthM = 3;
  const labels = { ...good.labels };
  labels['outlet:WO-01'] = 'wo-01';
  labels['port:PP-A01'] = '2B-A1';
  labels['outlet:WO-02'] = '2B-A02';
  labels['port:PP-A02'] = '2B-A03';
  labels['outlet:WO-03'] = '2B A03';
  delete labels['port:PP-A03'];
  return { cords, labels, nextId: good.nextId };
}

export const PATCHING_JOBS: PatchingJob[] = [
  {
    id: 'patch-1-primer-parche', kind: 'patching', difficulty: 1, title: 'Tu primer patch panel',
    brief: 'Conecta con patch cords las 4 tomas de la oficina 101 al switch SW1 según la tabla de documentación. Todos los equipos son PC en la VLAN 10.',
    site: site1, initial: emptyPatchState(), solution: solve(site1, false),
    hints: h('Cada toma llega a un puerto del patch panel; el patch cord va del panel al switch.', 'Usa la tabla: toma → puerto de switch. Todos son VLAN 10.', 'Elige el cord más corto que alcance: casi siempre 0,5 m en un rack ordenado.'),
    explanation: 'Cada outlet termina en un puerto del patch panel (permanent link fijo en la pared). El patch cord conecta ese puerto con el puerto del switch de la tabla. El cord más corto que alcance evita el desorden y mantiene los cords dentro del presupuesto de 10 m.',
  },
  {
    id: 'patch-2-dos-vlans', kind: 'patching', difficulty: 2, title: 'Dos VLANs: PCs e impresoras',
    brief: 'Conecta 8 tomas: 6 PC (VLAN 10) y 2 impresoras (VLAN 20). Cada puerto del switch ya tiene su access VLAN configurada. Respeta la tabla.',
    site: site2, initial: emptyPatchState(), solution: solve(site2, false),
    hints: h('Un puerto en la VLAN equivocada deja al equipo en otra red.', 'Los puertos 1-8 son VLAN 10, los 9-14 son VLAN 20 y los 15-16 están sin configurar.', 'Las impresoras van a puertos de la VLAN 20 según la tabla.'),
    explanation: 'La VLAN de un equipo la define el access port donde se conecta: pasar una impresora a un puerto de VLAN 10 la dejaría en la red de los PC. La documentación evita adivinar y se mantiene al día solo si el patching la respeta.',
  },
  {
    id: 'patch-3-poe', kind: 'patching', difficulty: 2, title: 'Teléfonos y access points con PoE',
    brief: 'Conecta 12 tomas: 6 PC (VLAN 10), 4 teléfonos IP (VLAN 20, PoE) y 2 access points (VLAN 30, PoE). Solo algunos puertos del switch entregan PoE.',
    site: site3, initial: emptyPatchState(), solution: solve(site3, false),
    hints: h('Los teléfonos y APs necesitan puertos con PoE.', 'Los PC pueden ir a puertos sin PoE y así no gastas presupuesto de energía.', 'Puertos 1-8 VLAN 10 sin PoE; 9-16 VLAN 20 con PoE; 17-20 VLAN 30 con PoE.'),
    explanation: 'Un equipo PoE conectado a un puerto sin PoE no enciende. Y al contrario: poner PC en puertos PoE no los daña, pero desperdicia puertos que los teléfonos necesitan. Revisa también las longitudes: el AP (link 70 m) + cords sigue dentro de 100 m.',
  },
  {
    id: 'patch-4-reetiquetar', kind: 'patching', difficulty: 3, title: 'Reetiqueta y corrige',
    brief: 'Un técnico dejó este cuarto a medias: hay cords en puertos equivocados, falta uno, algún cord es demasiado largo y las etiquetas no siguen el esquema. Corrige las conexiones y etiqueta tomas, puertos y cords. Esquema: link 2B-A01 (espacio-panel+puerto) en toma y puerto; cada extremo de cord lleva el ID del extremo opuesto (SW1-03 o 2B-A01).',
    site: site4, initial: brokenInitial(site4), solution: solve(site4, true),
    hints: h('Compara cada cord con la tabla: dos están intercambiados y uno falta.', 'La etiqueta del link es la misma en la toma y en su puerto del patch panel: espacio-panel+puerto de dos dígitos (por ejemplo 2B-A01).', 'Cada cord lleva en un extremo el ID del puerto del switch y en el otro el link del panel; solo mayúsculas, sin espacios.'),
    explanation: 'Un cableado documentado es un cableado mantenible: toma y puerto comparten el mismo ID de link, y cada cord indica a dónde va en sus dos extremos. Las etiquetas deben estar en mayúsculas, sin espacios y con el formato fijo, y nunca depender solo del color.',
  },
  {
    id: 'patch-5-dos-switches', kind: 'patching', difficulty: 3, title: 'Piso completo: 2 paneles, 2 switches',
    brief: 'Conecta 28 tomas (PC, teléfonos, APs, impresoras y cámaras) repartidas entre 2 patch panels y 2 switches, respetando VLAN, PoE, longitudes y etiquetado.',
    site: site5, initial: emptyPatchState(), solution: solve(site5, true),
    hints: h('Empieza por los equipos con PoE y VLAN especial: APs y cámaras.', 'SW1 tiene 12 puertos VLAN 10 y 12 VLAN 20 PoE; SW2 trae los de VLAN 30/40/50 y más PC y teléfonos.', 'Etiqueta toda la instalación con el esquema: 3C-A01… en el panel A y 3C-B01… en el B.'),
    explanation: 'Con dos switches y dos paneles el riesgo está en la longitud (el panel B está más lejos de SW1) y en la documentación. Un cord más largo del necesario ensucia el rack; uno demasiado corto queda tenso. Etiquetar cada link y cada cord en ambos extremos permite encontrar una conexión sin rastrear el cable.',
  },
];

export interface PatchingAnswer { state: PatchState }

export function validatePatchingJob(job: PatchingJob, ans: PatchingAnswer): ValidationResult {
  const rep = validatePatching(job.site, ans.state);
  const errorCodes = (pred: (c: string) => boolean) => rep.findings.filter((f) => f.severity === 'error' && pred(f.code));
  const items: Parameters<typeof buildResult>[1] = [];
  for (const r of rep.rows) {
    items.push({ code: `row-${r.outletId}`, ok: r.ok, label: `${r.outletId} → ${r.expectedSwitchPortId}`, detail: r.ok ? undefined : r.reachedSwitchPortId ? `Está en ${r.reachedSwitchPortId}.` : 'Sin patch cord.', ids: [r.outletId] });
  }
  const group = (code: string, label: string, pred: (c: string) => boolean) => {
    const fs = errorCodes(pred);
    items.push({ code, ok: fs.length === 0, label, detail: fs.map((f) => f.message).join(' ') || undefined, ids: [...new Set(fs.flatMap((f) => f.ids))] });
  };
  group('vlan', 'Cada equipo queda en su VLAN', (c) => c === 'wrong-vlan' || c === 'port-unconfigured');
  group('poe', 'Los equipos PoE están en puertos con PoE', (c) => c === 'no-poe');
  group('lengths', 'Longitudes de cords y canal dentro de reglas', (c) => c === 'cord-too-short' || c === 'cords-over-10m' || c === 'channel-too-long');
  const warn = rep.findings.filter((f) => f.severity === 'warning');
  items.push({ code: 'tidy', ok: warn.length === 0, critical: false, label: 'Cords sin sobrantes ni cables sin destino', detail: warn.map((f) => f.message).join(' ') || undefined, ids: [...new Set(warn.flatMap((f) => f.ids))] });
  if (job.site.labelTask) {
    group('labels', 'Etiquetas según el esquema (toma = puerto del panel; cada extremo del cord nombra el otro)', (c) => c.startsWith('label-'));
  }
  return buildResult(job.id, items, job.explanation);
}

import { analyze } from './analysis';
import type { Analysis, DriveFact } from './analysis';
import { formatCapacity } from './raidMath';
import { slotLabel } from './slots';
import { EFFECT_RANK, STAGE_ORDER, WORKPLACE_CODES, validateBuild } from './validate';
import type {
  BuildState,
  Finding,
  Inventory,
  InventoryController,
  InventoryDrive,
  LedIndication,
  PostLine,
  PostOutcome,
  PostResult,
  PostStage,
  SlotId,
} from './types';

/**
 * Simulated power-on. `simulatePost` ignores the `powerOn` flag: it answers "what happens if the technician presses
 * the button on this build as it stands". Every symptom comes from `validateBuild` (same rules, same codes).
 */

const SEV: Record<Finding['severity'], number> = { error: 0, warning: 1, info: 2 };

function causesOf(findings: Finding[]): Finding[] {
  return findings
    .filter((f) => f.effect !== 'none' && f.severity !== 'info' && !WORKPLACE_CODES.includes(f.code))
    .sort((x, y) => EFFECT_RANK[y.effect] - EFFECT_RANK[x.effect] || SEV[x.severity] - SEV[y.severity] || STAGE_ORDER.indexOf(x.stage) - STAGE_ORDER.indexOf(y.stage));
}

function undetectedOf(a: Analysis): PostResult['undetected'] {
  const out: PostResult['undetected'] = [];
  const cpuWhy: Record<string, string> = {
    unseated: 'Mal asentada: sin contacto en el socket.', damaged: 'Dañada: no responde.', 'socket-mismatch': 'Socket incompatible.',
    'unsupported-family': 'Familia de CPU no soportada por el firmware.', 'no-boot-cpu': 'No hay CPU 1: la placa no arranca desde el socket 2.',
  };
  for (const c of a.cpus) if (c.item && c.part && !c.working) out.push({ slot: c.slot, partId: c.part.id, reason: cpuWhy[c.status] ?? 'No detectada.' });
  const dimmWhy: Record<string, string> = {
    'no-cpu': 'Su CPU no está funcionando: el controller de memoria está en la CPU.', unseated: 'Mal asentado.', damaged: 'Dañado.',
    'unsupported-type': 'Tipo de DIMM no soportado por la placa.', 'too-large': 'Capacidad mayor que el máximo de la placa.', ok: 'No inicializado: la memoria falló en el entrenamiento (mezcla o tipo no soportado).',
  };
  for (const d of a.memory.dimms) if (!d.detected) out.push({ slot: d.slot, partId: d.part.id, reason: dimmWhy[d.status] ?? 'No detectado.' });
  const cardWhy: Record<string, string> = { unseated: 'Mal asentada.', damaged: 'Dañada.', 'no-cpu': 'Su slot depende de una CPU ausente.', 'too-tall': 'Full-height en slot low-profile.' };
  for (const c of a.cards) if (!c.detected) out.push({ slot: c.slot, partId: c.part.id, reason: cardWhy[c.status] ?? 'No detectada.' });
  const driveWhy: Record<string, string> = {
    unseated: 'Mal asentado.', damaged: 'Dañado.', 'no-caddy': 'Sin caddy: no hace contacto con el backplane.', 'no-cable': 'El backplane no tiene cable de datos.',
    'no-controller': 'El cable va a un controller que no existe.', 'sas-on-sata': 'Interfaz no soportada por el controller.', 'nvme-no-bay': 'El bay no tiene lanes NVMe.',
    'm2-interface': 'El slot M.2 no soporta esa interfaz.', 'no-port': 'El controller no tiene puerto para ese bay.',
  };
  for (const d of a.drives) if (!d.detected) out.push({ slot: d.slot, partId: d.part.id, reason: driveWhy[d.status] ?? 'No detectado.' });
  return out;
}

function memberState(a: Analysis, d: DriveFact): InventoryDrive['state'] {
  if (d.role === 'unconfigured') return 'unconfigured';
  if (d.role === 'hot-spare') return 'hot-spare';
  if (d.role === 'member') {
    for (const vd of a.build.raid.vds) {
      const m = vd.members.find((x) => x.uid === d.item.uid);
      if (m) return m.state === 'rebuilding' ? 'rebuilding' : m.state === 'failed' ? 'failed' : 'online';
    }
  }
  return 'online';
}

function ledsOf(a: Analysis, findings: Finding[], outcome: PostOutcome): LedIndication[] {
  const leds: LedIndication[] = [];
  if (outcome === 'no-power') {
    leds.push({ target: 'system-power', color: 'off', blink: false, meaning: 'Apagado: la placa no recibe energía (ni siquiera standby).' });
    leds.push({ target: 'system-health', color: 'off', blink: false, meaning: 'Sin indicación: no hay energía para el panel.' });
  } else {
    leds.push({ target: 'system-power', color: 'green', blink: false, meaning: 'Encendido: la fuente entrega energía a la placa.' });
    const health: LedIndication =
      outcome === 'no-post' || outcome === 'halted'
        ? { target: 'system-health', color: 'amber', blink: false, meaning: 'Ámbar fijo: falla crítica; el sistema no pudo continuar.' }
        : outcome === 'booted-warnings'
          ? { target: 'system-health', color: 'amber', blink: true, meaning: 'Ámbar parpadeando: el sistema funciona pero hay un componente degradado. Revisa el log del BMC.' }
          : { target: 'system-health', color: 'green', blink: false, meaning: 'Verde: todo en orden.' };
    leds.push(health);
  }
  for (const p of a.psus) {
    const color = p.status === 'ok' ? 'green' : p.status === 'no-cord' ? 'off' : 'amber';
    leds.push({ target: p.slot, color, blink: false, meaning: p.status === 'ok' ? 'PSU con entrada AC y salida correcta.' : p.status === 'no-cord' ? 'Sin entrada AC (cable desconectado o sin energía).' : p.status === 'unseated' ? 'PSU sin contacto con el midplane.' : 'PSU con falla.' });
  }
  if (outcome !== 'no-power') {
    const seen = new Set(leds.map((l) => l.target));
    for (const f of findings) {
      if (f.severity === 'info' || WORKPLACE_CODES.includes(f.code)) continue;
      for (const s of f.slots) {
        if (seen.has(s)) continue;
        if (!/^(dimm|psu|fan|bay|pcie|ocp|cpu|m2):/.test(s)) continue;
        seen.add(s);
        leds.push({ target: s, color: 'amber', blink: f.severity === 'warning', meaning: f.title });
      }
    }
    for (const d of a.drives) {
      if (d.detected && d.info.bay?.hotSwap && !seen.has(d.slot)) leds.push({ target: d.slot, color: 'green', blink: true, meaning: 'Drive detectado (LED de actividad).' });
    }
  }
  return leds;
}

export function simulatePost(build: BuildState, analysis: Analysis = analyze(build), findings: Finding[] = validateBuild(build, analysis)): PostResult {
  const a = analysis;
  const pid = build.platformId;
  const L = (s: SlotId): string => slotLabel(pid, s);
  const causes = causesOf(findings);
  const hardRank = causes.length ? EFFECT_RANK[(causes[0] as Finding).effect] : 0;

  const visibleWarnings = findings.some((f) => f.severity !== 'info' && f.firmware !== null && !WORKPLACE_CODES.includes(f.code));
  const outcome: PostOutcome = hardRank >= 4 ? 'no-power' : hardRank === 3 ? 'no-post' : hardRank === 2 ? 'halted' : visibleWarnings ? 'booted-warnings' : 'booted-clean';
  const stoppers = causes.filter((f) => EFFECT_RANK[f.effect] >= 2);
  const stopStage: PostStage | null = stoppers.length ? ([...stoppers].sort((x, y) => STAGE_ORDER.indexOf(x.stage) - STAGE_ORDER.indexOf(y.stage))[0] as Finding).stage : null;
  const stopIdx = stopStage ? STAGE_ORDER.indexOf(stopStage) : STAGE_ORDER.length;
  const reached = (s: PostStage): boolean => outcome !== 'no-power' && STAGE_ORDER.indexOf(s) <= stopIdx;

  const lines: PostLine[] = [];
  let t = 0;
  const say = (stage: PostStage, text: string, level: PostLine['level'], extra: { slots?: SlotId[]; code?: Finding['code'] | null; dt?: number; bmc?: boolean } = {}): void => {
    t += extra.dt ?? 120;
    lines.push({ atMs: t, stage, text, level, source: outcome === 'no-post' || extra.bmc || text.startsWith('BMC:') ? 'bmc' : 'screen', slots: extra.slots ?? [], code: extra.code ?? null });
  };

  // Power
  say('power', 'BMC: AC present, standby power good.', 'info', { dt: 200 });
  for (const p of a.psus) {
    const n = p.slot.split(':')[1];
    say('power', `BMC: Power Supply ${n} (${p.part.watts} W, 80 PLUS ${p.part.efficiency}): ${p.status === 'ok' ? 'OK' : p.status === 'no-cord' ? 'AC lost' : p.status === 'unseated' ? 'presence lost' : 'failure detected'}.`, p.status === 'ok' ? 'ok' : 'error', { slots: [p.slot] });
  }
  if (outcome === 'no-power') {
    lines.length = 0;
    t = 0;
    say('power', 'BMC: No AC input detected. The system cannot power on.', 'error', { code: causes[0]?.code ?? null, slots: causes[0]?.slots ?? [], bmc: true, dt: 300 });
  } else {
    say('power', 'BMC: Power button pressed, powering on.', 'info', { dt: 300 });
  }

  const finish = (stage: PostStage): void => {
    for (const f of findings) {
      if (f.stage !== stage || !f.firmware || f.severity === 'info' || WORKPLACE_CODES.includes(f.code)) continue;
      if (outcome === 'no-power' && stage !== 'power') continue;
      if (stage === 'power' && lines.some((l) => l.code === f.code)) continue;
      say(stage, f.firmware, f.severity === 'error' ? 'error' : 'warn', { slots: f.slots, code: f.code });
    }
  };

  if (outcome !== 'no-power') {
    for (const stage of STAGE_ORDER) {
      if (stage === 'power') {
        finish('power');
        continue;
      }
      if (!reached(stage)) break;
      if (stage === 'cpu') {
        say('cpu', 'Initializing processors...', 'info', { dt: 900 });
        for (const c of a.cpus) if (c.working && c.part) say('cpu', `CPU${c.index}: ${c.part.name}, ${c.part.cores} cores / ${c.part.threads} threads, ${c.part.baseGhz} GHz.`, 'ok', { slots: [c.slot] });
      } else if (stage === 'memory') {
        say('memory', 'Memory training in progress...', 'info', { dt: 1500 });
        const ok = a.memory.dimms.filter((d) => d.detected);
        for (const d of ok) say('memory', `DIMM ${d.label}: ${d.part.sizeGb} GB ${d.part.generation} ${d.part.kind}${d.part.ecc ? ' ECC' : ''}, ${d.part.speedMhz} MT/s.`, 'ok', { slots: [d.slot], dt: 160 });
        if (ok.length > 0) {
          say('memory', `Memory: ${a.memory.usableGb} GB usable at ${a.memory.speedMhz} MT/s, ECC ${a.memory.ecc ? 'enabled' : 'disabled'}.`, 'ok');
          if (a.memory.installedGb > a.memory.usableGb) say('memory', `Memory: ${a.memory.installedGb} GB installed, only ${a.memory.usableGb} GB usable.`, 'warn', { slots: a.memory.dimms.filter((d) => !d.detected).map((d) => d.slot) });
        }
      } else if (stage === 'cooling') {
        say('cooling', `Fans: ${a.workingFans}/${a.requiredFans} required fans OK.`, a.workingFans >= a.requiredFans ? 'ok' : 'error', { dt: 600 });
      } else if (stage === 'pci') {
        say('pci', 'Enumerating PCIe devices...', 'info', { dt: 600 });
        say('pci', `Onboard NIC: ${a.platform.onboardNics.ports} x ${a.platform.onboardNics.speedGbe} GbE ${a.platform.onboardNics.connector}.`, 'ok');
        for (const c of a.cards) if (c.detected) say('pci', `${c.info.label}: ${c.part.name}.`, 'ok', { slots: [c.slot] });
      } else if (stage === 'storage') {
        say('storage', 'Initializing storage controllers...', 'info', { dt: 900 });
        for (const d of a.drives) if (d.detected) say('storage', `${d.info.label}: ${d.part.name} (${formatCapacity(d.part.capacityGb)} ${d.part.interface} ${d.part.media}).`, 'ok', { slots: [d.slot], dt: 250 });
        for (const s of a.vds) {
          if (s.layout.ok) say('storage', `Virtual Drive ${s.vd.name}: RAID ${s.vd.level}, ${formatCapacity(s.layout.usableGb)}, ${s.state === 'optimal' ? 'Optimal' : s.state}.`, s.state === 'optimal' ? 'ok' : 'warn', { slots: s.memberSlots.filter((m): m is SlotId => m !== null) });
        }
      } else if (stage === 'boot') {
        say('boot', a.bootDevice ? `Boot device: ${a.bootDevice.label} (${formatCapacity(a.bootDevice.capacityGb)}).` : 'Searching for boot device...', a.bootDevice ? 'ok' : 'warn', { dt: 800 });
      }
      finish(stage);
      if (stopStage === stage) {
        say(stage, outcome === 'no-post' ? 'BMC: POST did not complete. No video output.' : 'System halted.', 'error', { bmc: outcome === 'no-post', dt: 200 });
        break;
      }
    }
    if (stopStage === null) say('boot', a.bootDevice ? 'Loading operating system...' : 'System ready (no operating system installed).', 'ok', { dt: 500 });
  }

  // Beep codes (only boards with a speaker)
  let beep: PostResult['beep'] = null;
  if (a.platform.beeper && (outcome === 'no-post' || outcome === 'halted') && stopStage) {
    if (stopStage === 'memory') beep = { pattern: '1 largo + 3 cortos', meaning: 'Falla de memoria (patrón típico de BIOS AMI): ningún DIMM utilizable.' };
    else if (stopStage === 'cpu') beep = { pattern: '5 cortos', meaning: 'Falla del procesador (patrón típico de BIOS AMI).' };
    else if (stopStage === 'cooling') beep = { pattern: 'continuo', meaning: 'Alarma térmica / de ventilador.' };
  }

  // Inventory
  const inventory: Inventory = {
    cpus: reached('cpu') ? a.cpus.filter((c) => c.working && c.part).map((c) => ({ slot: c.slot, partId: (c.part as NonNullable<typeof c.part>).id, model: (c.part as NonNullable<typeof c.part>).name, cores: (c.part as NonNullable<typeof c.part>).cores, threads: (c.part as NonNullable<typeof c.part>).threads })) : [],
    memory: reached('memory')
      ? { installedGb: a.memory.installedGb, usableGb: a.memory.usableGb, speedMhz: a.memory.speedMhz, ecc: a.memory.ecc, dimms: a.memory.dimms.filter((d) => d.detected).map((d) => ({ slot: d.slot, partId: d.part.id, sizeGb: d.part.sizeGb })) }
      : { installedGb: a.memory.installedGb, usableGb: 0, speedMhz: null, ecc: false, dimms: [] },
    controllers: [],
    nics: [],
    psus: a.psus.map((p) => ({ slot: p.slot, partId: p.part.id, watts: p.part.watts, status: p.status === 'ok' ? 'ok' : p.status === 'no-cord' ? 'no-ac' : 'failed' })),
    bootDevice: reached('boot') && stopStage === null ? a.bootDevice : null,
  };
  if (reached('pci') && a.cpus.some((c) => c.index === 1 && c.working)) {
    inventory.nics.push({ slot: 'onboard', name: 'Onboard NIC', ports: a.platform.onboardNics.ports, speedGbe: a.platform.onboardNics.speedGbe, connector: a.platform.onboardNics.connector });
  }
  if (reached('pci')) {
    for (const c of a.cards) if (c.detected && c.part.category === 'nic') inventory.nics.push({ slot: c.slot, name: c.part.name, ports: c.part.ports, speedGbe: c.part.speedGbe, connector: c.part.connector });
  }
  if (reached('storage')) {
    for (const ctrl of a.controllers) {
      const drives: InventoryDrive[] = a.drives
        .filter((d) => d.detected && d.controller === ctrl.id)
        .map((d) => ({ slot: d.slot, partId: d.part.id, model: d.part.name, capacityGb: d.part.capacityGb, interface: d.part.interface, state: memberState(a, d) }));
      const virtualDisks = a.vds.filter((s) => s.controller === ctrl.id && s.layout.ok).map((s) => ({ id: s.vd.id, name: s.vd.name, level: s.vd.level, usableGb: s.layout.usableGb, state: s.state }));
      if (ctrl.id === 'onboard-nvme' && drives.length === 0) continue;
      const entry: InventoryController = { id: ctrl.id, name: ctrl.name, mode: ctrl.mode, drives, virtualDisks };
      inventory.controllers.push(entry);
    }
    for (const c of a.cards) if (c.detected && c.part.category === 'boot-card') inventory.controllers.push({ id: c.slot, name: c.part.name, mode: 'BOOT', drives: [], virtualDisks: [] });
  }

  void L;
  return {
    outcome,
    diagnosis: causes[0] ? { code: causes[0].code, title: causes[0].title, detail: causes[0].detail } : null,
    lines,
    leds: ledsOf(a, findings, outcome),
    beep,
    inventory,
    undetected: undetectedOf(a),
    causes: [...new Set(causes.map((f) => f.code))],
    durationMs: (lines[lines.length - 1]?.atMs ?? 0) + 400,
  };
}

/** What the learner is allowed to observe from the outside (for diagnostics): no finding codes, no fixes. */
export interface Symptoms {
  outcome: PostOutcome;
  headline: string;
  screen: string[];
  bmcLog: string[];
  leds: LedIndication[];
  beep: PostResult['beep'];
  inventory: Inventory;
  undetected: PostResult['undetected'];
}

const HEADLINES: Record<PostOutcome, string> = {
  'no-power': 'El servidor no enciende: sin luces ni ventiladores.',
  'no-post': 'Enciende (ventiladores y LED de poder) pero no da video ni llega al POST.',
  halted: 'Hace POST, muestra un error y se detiene.',
  'booted-warnings': 'Arranca, pero el LED de salud está en ámbar y hay avisos en el log.',
  'booted-clean': 'Arranca sin avisos.',
};

export function symptomsOf(build: BuildState): Symptoms {
  const post = simulatePost(build);
  return {
    outcome: post.outcome,
    headline: HEADLINES[post.outcome],
    screen: post.lines.filter((l) => l.source === 'screen').map((l) => l.text),
    bmcLog: post.lines.filter((l) => l.source === 'bmc').map((l) => l.text),
    leds: post.leds,
    beep: post.beep,
    inventory: post.inventory,
    undetected: post.undetected,
  };
}

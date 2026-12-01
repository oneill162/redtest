import { describe, expect, it } from 'vitest';
import {
  addCord, emptyPatchState, expectedLabels, linkLabel, neededCordM, removeCord, setLabel, traceOutlet, validateLabel, validatePatching,
} from './patching';
import { PATCHING_JOBS } from './exercises/patching';

const job = (n: number) => PATCHING_JOBS[n - 1];

describe('labels', () => {
  it('accepts the scheme', () => {
    expect(validateLabel('link', '1A-B05').ok).toBe(true);
    expect(validateLabel('link', '2B-A01').ok).toBe(true);
    expect(validateLabel('switch-port', 'SW1-07').ok).toBe(true);
    expect(validateLabel('cord-end', 'SW1-07').ok).toBe(true);
    expect(validateLabel('cord-end', '1A-B05').ok).toBe(true);
  });
  it('rejects bad labels with a reason', () => {
    expect(validateLabel('link', '').code).toBe('empty');
    expect(validateLabel('link', '1a-b05').code).toBe('lowercase');
    expect(validateLabel('link', '1A B05').code).toBe('spaces');
    expect(validateLabel('link', '1A_B05').code).toBe('bad-chars');
    expect(validateLabel('link', '1A-B5').code).toBe('format');
    expect(validateLabel('link', 'SW1-07').code).toBe('format');
    expect(validateLabel('switch-port', '1A-B05').code).toBe('format');
    expect(validateLabel('link', '1A-B0512345678').code).toBe('too-long');
  });
  it('builds link labels from the site', () => {
    expect(linkLabel(job(4).site, 'PP-A01')).toBe('2B-A01');
    expect(linkLabel(job(5).site, 'PP-B03')).toBe('3C-B03');
  });
});

describe('actions', () => {
  const site = job(1).site;
  it('adds and removes cords, refusing impossible ones', () => {
    const r = addCord(site, emptyPatchState(), 'PP-A01', 'SW1-01', 0.5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.cordId).toBe('C1');
    expect(addCord(site, r.state, 'PP-A01', 'SW1-02', 0.5)).toMatchObject({ ok: false, code: 'panel-port-in-use' });
    expect(addCord(site, r.state, 'PP-A02', 'SW1-01', 0.5)).toMatchObject({ ok: false, code: 'switch-port-in-use' });
    expect(addCord(site, r.state, 'SW1-02', 'PP-A02', 0.5)).toMatchObject({ ok: false, code: 'not-a-panel-port' });
    expect(addCord(site, r.state, 'PP-A02', 'PP-A03', 0.5)).toMatchObject({ ok: false, code: 'not-a-switch-port' });
    expect(addCord(site, r.state, 'PP-A02', 'SW1-02', 7)).toMatchObject({ ok: false, code: 'unknown-length' });
    const s2 = setLabel(r.state, 'cord:C1:a', 'SW1-01');
    const removed = removeCord(s2, 'C1');
    expect(removed.ok && removed.state.cords).toEqual([]);
    expect(removed.ok && removed.state.labels).toEqual({});
    expect(removeCord(r.state, 'C9').ok).toBe(false);
    expect(JSON.parse(JSON.stringify(r.state))).toEqual(r.state);
  });
  it('traces outlet to switch port', () => {
    const r = addCord(site, emptyPatchState(), 'PP-A01', 'SW1-03', 0.5);
    if (!r.ok) throw new Error('x');
    expect(traceOutlet(site, r.state, 'WO-01')?.switchPortId).toBe('SW1-03');
    expect(traceOutlet(site, r.state, 'WO-02')?.switchPortId).toBeNull();
  });
  it('cord length model: 0.3 m + 44.5 mm per rack unit', () => {
    expect(neededCordM(20, 18)).toBe(0.39);
    expect(neededCordM(22, 15)).toBe(0.61);
  });
});

describe('jobs', () => {
  it('grow in size and every documentation row is internally consistent', () => {
    expect(PATCHING_JOBS.map((j) => j.site.outlets.length)).toEqual([4, 8, 12, 8, 28]);
    for (const j of PATCHING_JOBS) {
      const ports = new Set(j.site.docs.map((d) => d.switchPortId));
      expect(ports.size).toBe(j.site.docs.length);
      for (const d of j.site.docs) {
        const o = j.site.outlets.find((x) => x.id === d.outletId)!;
        const sp = j.site.switchPorts.find((x) => x.id === d.switchPortId)!;
        expect(sp.vlan).toBe(o.vlan);
        expect(d.vlan).toBe(o.vlan);
        if (o.poe) expect(sp.poe).toBe(true);
      }
    }
  });
  it('every solution validates clean', () => {
    for (const j of PATCHING_JOBS) {
      const r = validatePatching(j.site, j.solution);
      expect(r.findings.filter((f) => f.severity !== 'info')).toEqual([]);
      expect(r.complete).toBe(true);
    }
  });
  it('the relabel job starts broken in cords and labels', () => {
    const j = job(4);
    const r = validatePatching(j.site, j.initial);
    expect(r.connectionsOk).toBe(false);
    expect(r.labelsOk).toBe(false);
    const codes = new Set(r.findings.map((f) => f.code));
    expect(codes).toContain('unpatched');
    expect(codes).toContain('wrong-port');
    expect(codes).toContain('label-lowercase');
    expect(codes).toContain('label-spaces');
    expect(codes).toContain('label-format');
    expect(codes).toContain('label-wrong');
    expect(codes).toContain('label-mismatch');
    expect(expectedLabels(j.site, j.solution)['cord:C1:a']).toBe('SW1-01');
  });
  it('typical mistakes are detected', () => {
    const j = job(3);
    // swap two documented ports: PC cord moved to a phone PoE port
    const cords = j.solution.cords.map((c) => ({ ...c }));
    cords[0].to = cords[7].to; // PC on VLAN 20 port
    cords[7].to = j.solution.cords[0].to;
    const r = validatePatching(j.site, { ...j.solution, cords });
    expect(r.findings.map((f) => f.code)).toEqual(expect.arrayContaining(['wrong-vlan', 'no-poe']));
    // cords too long: 3 m everywhere
    const long = validatePatching(j.site, { ...j.solution, cords: j.solution.cords.map((c) => ({ ...c, lengthM: 3 })) });
    expect(long.findings.map((f) => f.code)).toContain('cord-too-long');
    // too short
    const short = validatePatching(j.site, { ...j.solution, cords: j.solution.cords.map((c) => ({ ...c, lengthM: 0.3 })) });
    expect(short.findings.map((f) => f.code)).toContain('cord-too-short');
  });
  it('same-VLAN wrong port is only a documentation warning', () => {
    const j = job(1);
    const cords = j.solution.cords.map((c) => ({ ...c }));
    cords[0].to = 'SW1-06';
    const r = validatePatching(j.site, { ...j.solution, cords });
    expect(r.findings.map((f) => f.code)).toContain('wrong-port');
    expect(r.connectionsOk).toBe(false);
  });
  it('channel budget: permanent link + cords must stay within 100 m', () => {
    const j = job(1);
    const site = { ...j.site, outlets: j.site.outlets.map((o) => ({ ...o, permanentLinkM: 98 })) };
    expect(validatePatching(site, j.solution).findings.map((f) => f.code)).toContain('channel-too-long');
    const site2 = { ...j.site, workAreaCordM: 10 };
    expect(validatePatching(site2, j.solution).findings.map((f) => f.code)).toContain('cords-over-10m');
  });
  it('port with no configuration is flagged', () => {
    const j = job(1);
    const cords = j.solution.cords.map((c) => ({ ...c }));
    cords[0].to = 'SW1-07';
    expect(validatePatching(j.site, { ...j.solution, cords }).findings.map((f) => f.code)).toContain('port-unconfigured');
  });
});

import { describe, expect, it } from 'vitest';
import {
  RackBuilder,
  canPlace,
  connectBattery,
  connectPower,
  createRack,
  disconnectPower,
  fillBlanking,
  freeBlocks,
  getElevation,
  heightOfUnitMm,
  getRack,
  largestFreeBlock,
  listOutlets,
  moveItem,
  openFrontUnits,
  placeItem,
  removeItem,
  sanitizeState,
  setPoeLoad,
  validBottomUs,
  validZeroUSlots,
} from './index';

const at = (bottomU: number, face: 'front' | 'rear' = 'front') => ({ kind: 'u' as const, bottomU, face });

describe('catalog sanity', () => {
  it('has the three racks with the expected geometry', () => {
    expect(getRack('rack-42u')?.heightU).toBe(42);
    expect(getRack('rack-24u')?.heightU).toBe(24);
    expect(getRack('rack-12u-wall')).toMatchObject({ heightU: 12, mounting: 'wall', zeroUSlots: 0 });
  });
  it('computes the height of a unit above the floor (1U = 44.45 mm)', () => {
    const rack = getRack('rack-42u')!;
    expect(heightOfUnitMm(rack, 1)).toBe(100);
    expect(heightOfUnitMm(rack, 11)).toBeCloseTo(100 + 10 * 44.45, 6);
    expect(heightOfUnitMm(getRack('rack-12u-wall')!, 3)).toBeNull();
  });
});

describe('placing', () => {
  const empty = createRack('rack-42u');

  it('places and assigns stable ids', () => {
    const a = placeItem(empty, 'srv-2u', at(1));
    expect(a.ok && a.placementId).toBe('p1');
    if (!a.ok) throw new Error();
    const b = placeItem(a.state, 'sw-24', at(3));
    expect(b.ok && b.placementId).toBe('p2');
  });

  it('refuses beyond the rack height, at U0 and with fractional U', () => {
    expect(placeItem(empty, 'srv-2u', at(42))).toMatchObject({ ok: false, code: 'out-of-bounds' });
    expect(placeItem(empty, 'srv-2u', at(0))).toMatchObject({ ok: false, code: 'out-of-bounds' });
    expect(placeItem(empty, 'sw-24', at(1.5))).toMatchObject({ ok: false, code: 'out-of-bounds' });
    expect(placeItem(empty, 'sw-24', at(42)).ok).toBe(true);
  });

  it('refuses equipment deeper than the rack with a Spanish reason', () => {
    const wall = createRack('rack-12u-wall');
    const r = placeItem(wall, 'srv-1u', at(1));
    expect(r).toMatchObject({ ok: false, code: 'too-deep' });
    if (!r.ok) expect(r.reason).toMatch(/mm de fondo/);
    expect(placeItem(createRack('rack-24u'), 'srv-4u', at(1)).ok).toBe(true);
  });

  it('refuses overlap on the same face and reports the occupant', () => {
    const s = new RackBuilder('rack-42u');
    const id = s.place('srv-2u', 5);
    const r = placeItem(s.state, 'sw-24', at(6));
    expect(r).toMatchObject({ ok: false, code: 'overlap', placementIds: [id], units: [6] });
    expect(placeItem(s.state, 'sw-24', at(7)).ok).toBe(true);
    expect(placeItem(s.state, 'sw-24', at(4)).ok).toBe(true);
  });

  it('four-post (rails) equipment fills the whole depth: no sharing the U on the other face', () => {
    const s = new RackBuilder('rack-42u');
    s.place('srv-1u', 5);
    expect(placeItem(s.state, 'sw-24', at(5, 'rear'))).toMatchObject({ ok: false, code: 'overlap' });
    const t = new RackBuilder('rack-42u');
    t.place('sw-24', 5, 'front');
    expect(placeItem(t.state, 'srv-1u', at(5, 'rear'))).toMatchObject({ ok: false, code: 'overlap' });
  });

  it('allows two cage-nut devices on opposite faces when depths fit, refuses when they do not', () => {
    const s = new RackBuilder('rack-12u-wall'); // 500 mm usable
    s.place('sw-24', 3, 'front'); // 250
    expect(placeItem(s.state, 'sw-24', at(3, 'rear')).ok).toBe(true); // 250 + 250 = 500
    const t = new RackBuilder('rack-12u-wall');
    t.place('fw-1u', 3, 'front'); // 400
    expect(placeItem(t.state, 'sw-24', at(3, 'rear'))).toMatchObject({ ok: false, code: 'depth-conflict' }); // 650 > 500
  });

  it('needs a shelf for equipment without ears', () => {
    const s = new RackBuilder('rack-24u');
    expect(placeItem(s.state, 'modem-isp', at(2))).toMatchObject({ ok: false, code: 'needs-shelf' });
    s.place('shelf-cantilever', 1);
    expect(placeItem(s.state, 'modem-isp', at(2)).ok).toBe(true);
  });

  it('vertical PDUs: positions, rack without 0U, length', () => {
    const wall = createRack('rack-12u-wall');
    expect(placeItem(wall, 'pdu-0u-half-16a', { kind: 'zero-u', slot: 0 })).toMatchObject({ ok: false, code: 'no-zero-u-space' });
    const rack = createRack('rack-24u');
    const a = placeItem(rack, 'pdu-0u-half-16a', { kind: 'zero-u', slot: 0 });
    if (!a.ok) throw new Error();
    expect(placeItem(a.state, 'pdu-0u-half-16a', { kind: 'zero-u', slot: 0 })).toMatchObject({ ok: false, code: 'zero-u-slot-taken' });
    expect(placeItem(a.state, 'pdu-0u-half-16a', { kind: 'zero-u', slot: 2 })).toMatchObject({ ok: false, code: 'out-of-bounds' });
    expect(validZeroUSlots(a.state, 'pdu-0u-half-16a')).toEqual([1]);
    // a full-height PDU (1780 mm) does not fit in 24U (24 x 44.45 = 1066.8 mm)
    expect(placeItem(rack, 'pdu-0u-full-32a', { kind: 'zero-u', slot: 0 })).toMatchObject({ ok: false, code: 'zero-u-too-long' });
    expect(placeItem(createRack('rack-42u'), 'pdu-0u-full-32a', { kind: 'zero-u', slot: 0 }).ok).toBe(true);
  });

  it('refuses the wrong kind of mount', () => {
    expect(placeItem(createRack('rack-42u'), 'pdu-0u-half-16a', at(1))).toMatchObject({ ok: false, code: 'wrong-mount-kind' });
    expect(placeItem(createRack('rack-42u'), 'sw-24', { kind: 'zero-u', slot: 0 })).toMatchObject({ ok: false, code: 'wrong-mount-kind' });
  });

  it('canPlace and validBottomUs agree', () => {
    const s = new RackBuilder('rack-12u-wall');
    s.place('router-1u', 5);
    expect(validBottomUs(s.state, 'sw-24', 'front')).toEqual([1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12]);
    expect(canPlace(s.state, 'sw-24', at(5)).ok).toBe(false);
  });
});

describe('moving and removing', () => {
  it('moves to a free place keeping its cords and refuses to collide with others but not with itself', () => {
    const b = new RackBuilder('rack-42u');
    const pdu = b.zeroU('pdu-0u-half-16a', 0);
    const sw = b.place('sw-24', 5);
    b.plugAll(sw, [pdu]);
    const other = b.place('sw-24', 7);
    expect(moveItem(b.state, sw, at(7))).toMatchObject({ ok: false, code: 'overlap', placementIds: [other] });
    const moved = moveItem(b.state, sw, at(6));
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(moved.state.links).toHaveLength(1);
    expect(moveItem(b.state, 'nope', at(1))).toMatchObject({ ok: false, code: 'unknown-placement' });
  });

  it('removing equipment also removes its cords and refuses to remove a shelf that carries something', () => {
    const b = new RackBuilder('rack-24u');
    const pdu = b.place('pdu-1u-230-16a', 1);
    const sw = b.place('sw-24', 2);
    b.plugAll(sw, [pdu]);
    const r = removeItem(b.state, pdu);
    expect(r.ok && r.state.links).toEqual([]);
    const c = new RackBuilder('rack-24u');
    const shelf = c.place('shelf-cantilever', 1);
    const modem = c.place('modem-isp', 2);
    expect(removeItem(c.state, shelf)).toMatchObject({ ok: false, code: 'shelf-in-use', placementIds: [modem] });
    expect(moveItem(c.state, shelf, at(5))).toMatchObject({ ok: false, code: 'shelf-in-use' });
  });

  it('sanitizeState drops unknown items and dangling cords', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-1500-230', 1);
    b.feed(ups, 'A');
    const dirty = { ...b.state, placements: [...b.state.placements, { id: 'p9', itemId: 'gone', mount: at(10) }] };
    expect(sanitizeState(dirty).placements).toHaveLength(1);
  });
});

describe('elevation', () => {
  it('lists rows from the top down with front/rear occupancy and through cells', () => {
    const b = new RackBuilder('rack-24u');
    const srv = b.place('srv-2u', 1); // rails: through at the rear
    b.place('pp-24', 3, 'rear');
    const e = getElevation(b.state);
    expect(e.heightU).toBe(24);
    expect(e.rows).toHaveLength(24);
    expect(e.rows[0].u).toBe(24);
    expect(e.rows[23].u).toBe(1);
    const u1 = e.rows[23];
    expect(u1.front).toMatchObject({ placementId: srv, role: 'mounted', isBottom: true, isTop: false, bottomU: 1, topU: 2 });
    expect(u1.rear).toMatchObject({ placementId: srv, role: 'through' });
    const u2 = e.rows[22];
    expect(u2.front?.isTop).toBe(true);
    const u3 = e.rows[21];
    expect(u3.front).toBeNull();
    expect(u3.rear).toMatchObject({ role: 'mounted' });
    expect(u3.frontFreeDepthMm).toBe(850 - 100);
    expect(e.rows[0].frontFreeDepthMm).toBe(850);
    expect(e.zeroU).toEqual([{ slot: 0, placementId: null, itemId: null }, { slot: 1, placementId: null, itemId: null }]);
  });

  it('includes vertical PDUs in the zero-U strip', () => {
    const b = new RackBuilder('rack-42u');
    const pdu = b.zeroU('pdu-0u-half-16a', 1);
    expect(getElevation(b.state).zeroU[1]).toEqual({ slot: 1, placementId: pdu, itemId: 'pdu-0u-half-16a' });
  });
});

describe('free space', () => {
  it('finds free blocks and the largest (lowest on a tie)', () => {
    const b = new RackBuilder('rack-12u-wall');
    b.place('sw-24', 4);
    b.place('sw-24', 8);
    expect(freeBlocks(b.state)).toEqual([
      { bottomU: 1, sizeU: 3 },
      { bottomU: 5, sizeU: 3 },
      { bottomU: 9, sizeU: 4 },
    ]);
    expect(largestFreeBlock(b.state)).toEqual({ bottomU: 9, sizeU: 4 });
    expect(largestFreeBlock(createRack('rack-12u-wall'))).toEqual({ bottomU: 1, sizeU: 12 });
  });

  it('a four-post item fills both faces; a rear-mounted one leaves the front open', () => {
    const b = new RackBuilder('rack-12u-wall');
    b.place('pp-24', 2, 'rear');
    expect(openFrontUnits(b.state)).toHaveLength(12);
    expect(freeBlocks(b.state).map((x) => x.sizeU)).toEqual([1, 10]);
  });

  it('fillBlanking covers every open front U with 2U panels where possible', () => {
    const b = new RackBuilder('rack-12u-wall');
    b.place('sw-24', 6);
    const r = fillBlanking(b.state);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(openFrontUnits(r.state)).toEqual([]);
    const ids = r.state.placements.map((p) => p.itemId);
    // Open: U1-U5 and U7-U12 -> pairs (1,2) (3,4), single U5, pairs (7,8) (9,10) (11,12).
    expect(ids.filter((i) => i === 'blank-2u')).toHaveLength(5);
    expect(ids.filter((i) => i === 'blank-1u')).toHaveLength(1);
  });
});

describe('power cords', () => {
  const rack = () => new RackBuilder('rack-24u');

  it('refuses a C20 PSU on a C13-only PDU, and a C14 PSU going straight to a feed', () => {
    const b = rack();
    const pdu = b.place('pdu-1u-230-10a', 1); // 8 x C13
    const srv = b.place('srv-4u', 3); // C20 PSUs
    expect(connectPower(b.state, { placementId: srv, inlet: 0 }, { kind: 'outlet', placementId: pdu })).toMatchObject({ ok: false, code: 'wrong-inlet' });
    const sw = b.place('sw-24', 8);
    expect(connectPower(b.state, { placementId: sw, inlet: 0 }, { kind: 'feed', feed: 'A' })).toMatchObject({ ok: false, code: 'device-needs-outlet' });
  });

  it('refuses daisy chains, UPS inputs on outlets and inputs that need a dedicated circuit', () => {
    const b = rack();
    const a = b.place('pdu-1u-230-16a', 1);
    const c = b.place('pdu-1u-230-16a', 2);
    expect(connectPower(b.state, { placementId: c, inlet: 0 }, { kind: 'outlet', placementId: a })).toMatchObject({ ok: false });
    const ups = b.place('ups-3000-230', 3);
    expect(connectPower(b.state, { placementId: ups, inlet: 0 }, { kind: 'outlet', placementId: a })).toMatchObject({ ok: false, code: 'ups-needs-feed' });
    const big = new RackBuilder('rack-42u');
    const vp = big.zeroU('pdu-0u-full-32a', 0);
    const u = big.place('ups-3000-230', 1);
    expect(connectPower(big.state, { placementId: vp, inlet: 0 }, { kind: 'outlet', placementId: u })).toMatchObject({ ok: false, code: 'plug-needs-feed' });
  });

  it('refuses when there are more plugs than outlets', () => {
    const b = rack();
    const ups = b.place('ups-1500-230', 1); // 4 x C13
    for (let i = 0; i < 4; i++) b.plugAll(b.place('sw-24', 3 + i), [ups]);
    const extra = b.place('sw-24', 10);
    expect(connectPower(b.state, { placementId: extra, inlet: 0 }, { kind: 'outlet', placementId: ups })).toMatchObject({ ok: false, code: 'no-free-outlet' });
    expect(listOutlets(b.state, ups).every((o) => o.usedBy !== null)).toBe(true);
  });

  it('refuses a taken outlet when chosen explicitly, and moves a cord that is reconnected', () => {
    const b = rack();
    const pdu = b.place('pdu-1u-230-16a', 1);
    const s1 = b.place('sw-24', 3);
    const s2 = b.place('sw-24', 4);
    b.plug(s1, 0, pdu);
    expect(connectPower(b.state, { placementId: s2, inlet: 0 }, { kind: 'outlet', placementId: pdu, outlet: 0 })).toMatchObject({ ok: false, code: 'outlet-taken' });
    const again = connectPower(b.state, { placementId: s1, inlet: 0 }, { kind: 'outlet', placementId: pdu, outlet: 3 });
    expect(again.ok && again.state.links).toHaveLength(1);
  });

  it('disconnects and reports an unconnected plug', () => {
    const b = rack();
    const pdu = b.place('pdu-1u-230-16a', 1);
    const sw = b.place('sw-24', 3);
    b.plug(sw, 0, pdu);
    const d = disconnectPower(b.state, { placementId: sw, inlet: 0 });
    expect(d.ok && d.state.links).toEqual([]);
    expect(disconnectPower(b.state, { placementId: sw, inlet: 1 })).toMatchObject({ ok: false, code: 'not-connected' });
    expect(connectPower(b.state, { placementId: sw, inlet: 5 }, { kind: 'feed', feed: 'A' })).toMatchObject({ ok: false });
    const panel = b.place('pp-24', 8);
    expect(connectPower(b.state, { placementId: panel, inlet: 0 }, { kind: 'feed', feed: 'A' })).toMatchObject({ ok: false, code: 'no-power-inlet' });
  });

  it('battery packs: compatibility and limit', () => {
    const b = rack();
    const small = b.place('ups-1500-230', 1);
    const big = b.place('ups-3000-230', 3);
    const pack = b.place('bp-3000', 5);
    expect(connectBattery(b.state, pack, small)).toMatchObject({ ok: false, code: 'battery-incompatible' });
    expect(connectBattery(b.state, pack, big).ok).toBe(true);
    expect(connectBattery(b.state, big, pack)).toMatchObject({ ok: false, code: 'not-a-battery' });
  });

  it('PoE plan: only on PoE switches, valid types, merged lines', () => {
    const b = rack();
    const sw = b.place('sw-24', 1);
    const poe = b.place('sw-24-poe', 2);
    expect(setPoeLoad(b.state, sw, [])).toMatchObject({ ok: false, code: 'no-poe' });
    expect(setPoeLoad(b.state, poe, [{ pdTypeId: 'toaster', count: 1 }])).toMatchObject({ ok: false, code: 'invalid-poe' });
    const r = setPoeLoad(b.state, poe, [{ pdTypeId: 'camera', count: 2 }, { pdTypeId: 'camera', count: 3 }, { pdTypeId: 'ip-phone', count: 0 }]);
    expect(r.ok && r.state.placements.find((p) => p.id === poe)?.poe).toEqual([{ pdTypeId: 'camera', count: 5 }]);
  });

  it('every state is JSON-serializable and round-trips', () => {
    const b = rack();
    const pdu = b.place('pdu-1u-230-16a', 1);
    b.plugAll(b.place('srv-2u', 3), [pdu]);
    expect(JSON.parse(JSON.stringify(b.state))).toEqual(b.state);
  });
});

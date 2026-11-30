/**
 * Reference solutions of the work orders and of the tutorial: one valid way to pass each one.
 * Used by the tests and available to the UI for a "ver una solución" button.
 */
import { connectPower, moveItem, removeItem } from './actions';

import { RackBuilder } from './builder';
import { startWorkOrder } from './workorders';
import type { ActionResult, RackState } from './types';

function must(result: ActionResult): RackState {
  if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
  return result.state;
}

function branch(): RackState {
  const b = new RackBuilder('rack-12u-wall');
  const ups = b.place('ups-1500-120', 1);
  const router = b.place('router-1u', 3);
  const fw = b.place('fw-1u', 4);
  const sw = b.place('sw-24', 5);
  b.place('cm-1u', 6);
  b.place('pp-24', 7);
  b.place('shelf-cantilever', 8);
  const modem = b.place('modem-isp', 9);
  b.feed(ups, 'A');
  for (const id of [router, fw, sw, modem]) b.plugAll(id, [ups]);
  return b.blank().tick('grounded', 'labeled').state;
}

function serverRoom(): RackState {
  const b = new RackBuilder('rack-42u');
  const pduA = b.zeroU('pdu-0u-full-32a', 0);
  const pduB = b.zeroU('pdu-0u-full-32a', 1);
  b.feed(pduA, 'A').feed(pduB, 'B');
  const dual = [b.place('stor-2u-12', 1), b.place('srv-2u', 3), b.place('srv-2u', 5), b.place('srv-2u', 7), b.place('srv-1u', 9), b.place('srv-1u', 10), b.place('fw-1u', 11)];
  for (const id of dual) b.plugAll(id, [pduA, pduB]);
  b.plugAll(b.place('sw-48', 12), [pduA]);
  b.plugAll(b.place('sw-48', 13), [pduB]);
  b.plugAll(b.place('kvm-1u', 20), [pduA]);
  return b.blank().tick('grounded', 'labeled').state;
}

function comms(): RackState {
  const b = new RackBuilder('rack-24u');
  const ups = b.place('ups-1500-120', 1);
  const router = b.place('router-1u', 3);
  b.place('pp-48', 4);
  b.place('cm-1u', 6);
  const swA = b.place('sw-48', 7);
  b.place('cm-1u', 8);
  b.place('pp-48', 9);
  b.place('cm-1u', 11);
  const swB = b.place('sw-48', 12);
  b.place('fiber-1u', 13);
  b.feed(ups, 'A');
  for (const id of [router, swA, swB]) b.plugAll(id, [ups]);
  return b.blank().tick('grounded', 'labeled').state;
}

/** Plan of the PoE order: the 802.3at switch takes phones and cameras, the 802.3bt one the access points. */
function poe(): RackState {
  let state = startWorkOrder('poe-existente') as RackState;
  state = must(removeItem(state, 'p1'));
  state = must(removeItem(state, 'p2'));
  const b = new RackBuilder(state);
  const ups = b.place('ups-3000-120', 1);
  const pdu = b.place('pdu-1u-120-20a-m', 3);
  b.feed(ups, 'A').plug(pdu, 0, ups);
  for (const id of ['p3', 'p4', 'p5']) b.plugAll(id, [pdu]);
  const at = b.place('sw-48-poe', 7);
  const bt = b.place('sw-24-poe-bt', 8);
  b.plugAll(at, [pdu]).plugAll(bt, [pdu]);
  b.poe(at, [{ pdTypeId: 'ip-phone', count: 20 }, { pdTypeId: 'camera', count: 10 }]);
  b.poe(bt, [{ pdTypeId: 'ap-wifi', count: 8 }, { pdTypeId: 'ap-wifi-bt', count: 4 }]);
  return b.blank().state;
}

function ups15(): RackState {
  const b = new RackBuilder('rack-24u');
  const ups = b.place('ups-3000-230', 1);
  const pack = b.place('bp-3000', 3);
  b.feed(ups, 'A').battery(pack, ups);
  for (const [item, u] of [['stor-4u-24', 5], ['stor-2u-12', 9], ['stor-4u-24', 11], ['sw-48', 15], ['router-1u', 16]] as const) {
    b.plugAll(b.place(item, u), [ups]);
  }
  return b.blank().tick('grounded', 'labeled').state;
}

function fixedRack(): RackState {
  let s = startWorkOrder('rack-mal-armado') as RackState;
  s = must(connectPower(s, { placementId: 'p2', inlet: 0 }, { kind: 'feed', feed: 'B' }));
  s = must(connectPower(s, { placementId: 'p4', inlet: 1 }, { kind: 'outlet', placementId: 'p2' }));
  s = must(moveItem(s, 'p9', { kind: 'u', bottomU: 1, face: 'front' })); // UPS to the bottom
  s = must(moveItem(s, 'p6', { kind: 'u', bottomU: 12, face: 'front' })); // server back to the front face
  const b = new RackBuilder(s);
  b.place('cm-1u', 16); // manager next to the patch panel
  b.state = must(moveItem(b.state, 'p10', { kind: 'u', bottomU: 17, face: 'front' })); // 4U server lower
  b.state = must(moveItem(b.state, 'p11', { kind: 'u', bottomU: 24, face: 'front' })); // KVM at hand height
  return b.blank().tick('grounded', 'labeled').state;
}

function dualUps(): RackState {
  const b = new RackBuilder('rack-42u');
  const upsA = b.place('ups-3000-230', 1);
  const upsB = b.place('ups-3000-230', 3);
  b.feed(upsA, 'A').feed(upsB, 'B');
  for (const [item, u] of [['srv-2u', 5], ['srv-2u', 7], ['stor-2u-12', 9]] as const) b.plugAll(b.place(item, u), [upsA, upsB]);
  b.plugAll(b.place('sw-48', 11), [upsA]);
  return b.blank().tick('grounded', 'labeled').state;
}

const SOLUTIONS: Record<string, () => RackState> = {
  'sucursal-12u': branch,
  'sala-42u-ab': serverRoom,
  'comunicaciones-24u': comms,
  'poe-existente': poe,
  'ups-15-min': ups15,
  'rack-mal-armado': fixedRack,
  'ups-doble-ab': dualUps,
};

/** A rack that passes the given work order, or `undefined` for an unknown id. */
export function referenceSolution(orderId: string): RackState | undefined {
  return SOLUTIONS[orderId]?.();
}

/** A rack with the tutorial finished (every step done). */
export function tutorialSolution(): RackState {
  const b = new RackBuilder('rack-12u-wall');
  const ups = b.place('ups-1500-120', 1);
  const pdu = b.place('pdu-1u-120-15a', 3);
  b.feed(ups, 'A').plug(pdu, 0, ups);
  b.plugAll(b.place('router-1u', 4), [pdu]);
  b.plugAll(b.place('sw-24', 5), [pdu]);
  b.place('cm-1u', 6);
  b.place('pp-24', 7);
  return b.blank().tick('grounded', 'labeled').state;
}

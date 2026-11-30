/**
 * `RackBuilder`: a small helper to assemble a rack with the real actions and throw if one is refused.
 * Used to create the starting points of work orders, example racks and tests. The state it produces is plain JSON.
 */
import { connectAllPsus, connectBattery, connectPower, createRack, fillBlanking, placeItem, setChecklist, setPoeLoad } from './actions';
import type { ActionResult, ChecklistKey, FeedId, Face, PoeDemand, RackState } from './types';

export class RackBuilder {
  state: RackState;

  constructor(rackIdOrState: string | RackState) {
    this.state = typeof rackIdOrState === 'string' ? createRack(rackIdOrState) : rackIdOrState;
  }

  private apply(result: ActionResult): string {
    if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
    this.state = result.state;
    return result.placementId ?? '';
  }

  /** Mounts `itemId` with its bottom at `bottomU` and returns the placement id. */
  place(itemId: string, bottomU: number, face: Face = 'front'): string {
    return this.apply(placeItem(this.state, itemId, { kind: 'u', bottomU, face }));
  }

  /** Mounts a vertical PDU. */
  zeroU(itemId: string, slot: number): string {
    return this.apply(placeItem(this.state, itemId, { kind: 'zero-u', slot }));
  }

  /** Input cord of a PDU or UPS to a site feed. */
  feed(placementId: string, feed: FeedId): this {
    this.apply(connectPower(this.state, { placementId, inlet: 0 }, { kind: 'feed', feed }));
    return this;
  }

  /** PSU `inlet` of `placementId` (or the input of a PDU) into the first free compatible outlet of `sourceId`. */
  plug(placementId: string, inlet: number, sourceId: string): this {
    this.apply(connectPower(this.state, { placementId, inlet }, { kind: 'outlet', placementId: sourceId }));
    return this;
  }

  /** Every free PSU of a device, alternating over the given sources. */
  plugAll(placementId: string, sourceIds: string[]): this {
    this.apply(connectAllPsus(this.state, placementId, sourceIds));
    return this;
  }

  battery(packId: string, upsId: string): this {
    this.apply(connectBattery(this.state, packId, upsId));
    return this;
  }

  poe(placementId: string, demand: PoeDemand[]): this {
    this.apply(setPoeLoad(this.state, placementId, demand));
    return this;
  }

  tick(...keys: ChecklistKey[]): this {
    for (const key of keys) this.state = setChecklist(this.state, key, true);
    return this;
  }

  blank(): this {
    this.apply(fillBlanking(this.state));
    return this;
  }
}

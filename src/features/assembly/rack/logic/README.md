# Rack planning logic

Pure, deterministic, framework-free TypeScript (no React, DOM, `Math.random` or `Date`) that models planning and
mounting equipment in racks. The UI imports everything from `./index.ts`. All learner-facing strings (Spanish,
technical terms in English) live in the data: the catalog, `rules.ts`, `tutorial.ts` and `workorders.ts`.

Every state object (`RackState`, findings, stats, work order results) is plain JSON: save it as is.

## Data model (`types.ts`)

- `Site { voltage: 120 | 208 | 230, feeds: [{ id: 'A' | 'B', breakerAmps }] }`: the room.
- `RackState { version, rackId, placements, links, batteryLinks, checklist, nextId }`: what the learner builds.
  - `Placement { id, itemId, mount, poe? }`; `mount` is `{kind:'u', bottomU, face:'front'|'rear'}` (U1 is the lowest)
    or `{kind:'zero-u', slot}` for vertical PDUs. `poe` is the PoE plan of a PoE switch (`[{pdTypeId, count}]`).
  - `PowerLink { from: {placementId, inlet}, to: {kind:'feed', feed} | {kind:'outlet', placementId, outlet} }`.
    `inlet` is the PSU number of a device (0-based) or 0 for the single input of a PDU / UPS.
    Topology: PSU -> outlet of a PDU or UPS; PDU -> outlet of a UPS or a feed; UPS -> feed.
  - `BatteryLink { packId, upsId }` for external battery packs. `checklist { grounded, labeled }` are things the
    simulator cannot see and the learner confirms.
- Catalog (`catalog.ts`): 3 racks (`rack-42u`, `rack-24u`, `rack-12u-wall`) and ~45 vendor-neutral equipment models
  (`EQUIPMENT`, ids like `srv-2u`, `sw-48-poe`, `ups-3000-230`, `pdu-0u-half-16a`), PoE device types (`PD_TYPES`).
  Mounting: `rails` (four posts, fills the whole depth of its U), `cage-nuts` (two posts on one face), `shelf`
  (needs a shelf right below), `zero-u` (vertical PDU, no rack units).

## API (`index.ts`)

Actions are pure: they return `{ok:true, state, placementId?}` or a `Refusal {ok:false, code, reason (Spanish),
placementIds, units}`. Refusals cover only the physically impossible; bad practice is `validateRack`'s job.

```ts
import { createRack, placeItem, connectPower, validateRack, computeStats, getElevation } from './index';

let s = createRack('rack-24u');
const site = { voltage: 230, feeds: [{ id: 'A', breakerAmps: 16 }] } as const;

const r = placeItem(s, 'ups-3000-230', { kind: 'u', bottomU: 1, face: 'front' });
if (!r.ok) show(r.reason);           // "No cabe ahí: ..." / "Esa posición ya está ocupada por ..."
else s = r.state;

const c = connectPower(s, { placementId: 'p1', inlet: 0 }, { kind: 'feed', feed: 'A' });
// to an outlet: { kind: 'outlet', placementId: 'p1' }  (first free compatible outlet; add `outlet` to choose)
```

| Area | Functions |
|---|---|
| Mounting | `createRack`, `placeItem`, `moveItem`, `removeItem`, `canPlace` (dry run), `validBottomUs`, `validZeroUSlots` (drop targets), `fillBlanking`, `sanitizeState` |
| Power | `connectPower`, `disconnectPower`, `canConnectPower`, `connectAllPsus`, `listInlets`, `listOutlets`, `connectBattery`, `disconnectBattery`, `setPoeLoad`, `setChecklist` |
| Geometry | `getElevation` (rows top to bottom with `front`/`rear` cells, role `mounted` or `through`, free depth, plus the 0U strip), `freeBlocks`, `largestFreeBlock`, `openFrontUnits`, `heightOfUnitMm` |
| Math | `computeStats`, `computePowerFlow`, `upsRuntimeMinutes`, `poeAllocation`, `wattsToBtuPerHour`, `btuPerHourToTons` |
| Validation | `validateRack(state, site): Finding[]`, `findingsOf`, `summarizeFindings`, `RULES`, `getRule`, `listRules`, `THRESHOLDS` |
| Learning | `TUTORIAL_SMALL_RACK`, `tutorialProgress`, `isExpectMet`, `listWorkOrders`, `getWorkOrderSummary`, `startWorkOrder`, `evaluateWorkOrder`, `referenceSolution`, `tutorialSolution` |
| Testing / demos | `RackBuilder` (throws on a refusal; chainable) |

### Elevation

`getElevation(state)` returns `rows` from `heightU` down to `1`; each row has `front` / `rear` (`ElevationCell | null`
with `placementId`, `itemId`, `role`, `bottomU`, `topU`, `isBottom`, `isTop`) and the free depth per face. Draw one box
per item using `isBottom`/`isTop`. Four-post items appear on the opposite face with `role: 'through'`.

### Stats (`computeStats`)

U used / free / open at the front / blanked / growth (empty or blanked), `largestFreeBlock`, weight and capacity,
centre of gravity (in U from the bottom), design load (`typical`, `peak` in W and VA), PoE delivered and budget, heat
released in the rack (equipment draw minus PoE delivered plus UPS losses), BTU/h and tons of cooling, `pdus[]`
(rated, 80 % limit, amps typical/peak, outlets used/total), `feeds[]` (including `failoverPeakAmps`: current if the
other feeds are lost), `upses[]` (peak ratio, battery Wh, runtime at typical and peak load), `unpoweredIds`.

## Rules of the model (and which are rules of thumb)

- Current = VA / site voltage. A device's VA = W / power factor. PoE switches add `delivered PoE W / 0.9`
  (rule of thumb: ~90 % PoE efficiency) and the PoE watts leave the rack through the cables, so they do not heat it.
- Continuous loads at most 80 % of PDU rating and feed breaker (NEC for branch circuits, design practice elsewhere).
- Heat: 1 W = 3.412 BTU/h; 1 ton = 12 000 BTU/h.
- UPS runtime (planning estimate, not a datasheet):
  `minutes = 60 * (internalWh + externalWh - 0.55 * (load / ratedW) * internalWh) / load`.
  Monotonic: falls with load (more than proportionally), rises with battery. Returns `null` without load and `0`
  when `load > ratedW`. The 0.55 derating is calibrated to typical runtime charts of a 1500 VA unit.
- A UPS has two limits (W and VA). Online UPS input = output / efficiency, VA = W / 0.99.
- A failed feed takes down everything on it, UPS included (the battery only buys minutes). In an `outage` only
  UPS-backed paths stay up.

### `validateRack(state, site)` findings

Each `Finding` has a stable `code`, `severity` (`error` | `warn` | `info`), `category`, `title`, `detail` (with the
numbers of this rack), `why`, `fix`, `placementIds`, `units`, `feeds` and `data` (numbers for gauges). Sorted
errors first. Codes (see `rules.ts` for the full text):

- physical: `out-of-bounds`, `overlap`, `depth-exceeded`, `depth-tight` (<100 mm behind active gear), `over-weight`,
  `ups-not-at-bottom` (must end in the lower third), `heavy-high` (>= 20 kg above mid height), `top-heavy`
  (floor rack, >= 100 kg, centre of gravity above 55 % of height), `shelf-missing`, `shelf-overload`
- power: `voltage-mismatch`, `feed-unavailable`, `unit-unfed`, `device-unpowered`, `psu-unconnected`,
  `not-enough-outlets`, `pdu-overload`, `pdu-over-80`, `feed-overload`, `feed-over-80`, `ups-overload`,
  `ups-over-80`, `ups-runtime` (info), `ups-runtime-short` (< 10 min), `redundancy-same-pdu`,
  `redundancy-same-ups`, `redundancy-same-feed` (warn on A/B sites, info on a single feed), `single-corded`,
  `failover-overload`, `failover-over-80` (A/B only: with any one feed lost, feeds, PDUs and UPS units must carry
  everything), `poe-over-budget`, `poe-ports-exceeded`, `poe-class-unsupported`, `battery-unlinked`,
  `battery-not-adjacent` (> 2U from its UPS)
- cooling: `open-u-gaps`, `mixed-airflow`, `airflow-reversed`, `wall-rack-heat` (> 400 W without fan tray)
- cabling: `patch-panel-no-manager` (copper panels; a manager must touch them), `patch-panel-far` (> 4U from the
  nearest switch), `kvm-height` (bottom of the KVM outside 80-130 cm; floor racks only)
- planning / checklist: `no-growth-space` (< 20 % of U empty or blanked), `checklist-grounding`, `checklist-labels`

Thresholds are exported in `THRESHOLDS`. Rules of thumb are named as such in the learner text.

## Learning content

- **Tutorial** (`TUTORIAL_SMALL_RACK`, 14 steps): a 12U wall rack bottom up. Each `TutorialStep` has `instruction`,
  `why`, `hint`, `focusItemIds` and a machine-checkable `expect` (`placed`, `fed-from-feed`, `plugged-into`,
  `poe-plan`, `no-open-u`, `checklist`, `clean`). `tutorialProgress(tutorial, state)` evaluates all steps
  independently and gives `currentIndex` and `completed`.
- **Work orders** (`WORK_ORDERS`, 7): `sucursal-12u`, `sala-42u-ab`, `comunicaciones-24u`, `poe-existente`,
  `ups-15-min`, `rack-mal-armado`, `ups-doble-ab`. Flow for the UI:
  1. `listWorkOrders()` / `getWorkOrderSummary(id)`: brief, objectives, constraints, hints, `site`, `inventory`
     (`{itemId, max}` the learner may add), `poeDemand`, `passScore`, graded `checklist` titles.
  2. `startWorkOrder(id)`: the starting `RackState` (empty, or already built for `poe-existente` and
     `rack-mal-armado`).
  3. `evaluateWorkOrder(id, state)` -> `WorkOrderResult { checks, score (0-100), passScore, passed, findings, stats }`.
     Each check: `title`, `passed`, `critical`, `weight`, `explain` (why it matters, always shown), `detail` (what was
     found), `placementIds`, `units`. Score = weight of passed checks / total. `passed` needs the score >= passScore
     AND no failed critical check. An empty rack fails every check. Checks that depend on the state use the same
     rules as `validateRack` (a few orders accept some redundancy warnings, see `ignoreCodes`).
  4. `referenceSolution(id)`: a rack that scores 100 (for a "ver solución" button, and the tests).
  The inventory check counts what was added relative to the starting rack, so the existing equipment of an order
  is free.

## Ideas for the UI

- Highlight `placementIds` / `units` of a finding on the elevation; show `data` as a gauge (amps vs limit).
- Use `validBottomUs` / `validZeroUSlots` for drop targets and show `Refusal.reason` as a toast when refused.
- A live panel from `computeStats`: U used, weight vs capacity, amps per PDU and feed, tons of cooling, UPS runtime.
- A "what if feed A fails" toggle: `computePowerFlow(state, site, {basis:'peak', scenario:'feed-down', failedFeeds:['A']})`
  shows which devices stay on (`devices[].powered`) and the amps left on each PDU.
- A button "tapar huecos" (`fillBlanking`) only after the learner has seen the `open-u-gaps` finding.
- Show the `why` of each finding and of each work order check: that is where the learning is.
- Persist `RackState` as JSON; run `sanitizeState` on load.
- Rear view: use `getElevation().rows[].rear` and `zeroU` for PDU cords.

## Verification

`npx vitest run src/features/assembly/rack` (129 tests: geometry and refusals, power/thermal/weight math checked by
hand, runtime monotonicity, every rule code, each work order with a passing reference solution and typical failing
racks) and `npx tsc --noEmit 2>&1 | grep assembly/rack`.

## Known limits

- `shelf-overload` is implemented but cannot be reproduced with the current catalog (the only shelf-mounted item
  weighs 0.5 kg); it has no test.
- Network patching is out of scope. Feed/UPS/PDU failures are modelled as whole-path loss, not partial derating;
  there is no three-phase model and no PDU-level breaker groups.
- The runtime model is a planning approximation, not a manufacturer chart.

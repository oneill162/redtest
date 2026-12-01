# Cabling logic

Pure, deterministic, framework-free TypeScript (no React, DOM, `Math.random` or `Date`) that models structured
cabling practice: terminating twisted pair, testing, choosing media, fiber loss budgets, PoE budgets and patching.
Import everything from `./index.ts`. All learner-facing strings (Spanish, technical terms in English) live in the data.
Every state, finding and result is plain JSON and can be saved as is.

## Files

| File | What |
|---|---|
| `types.ts` | `Finding`, `ChecklistItem`, `ValidationResult`, `buildResult` |
| `wiring.ts` | conductors, T568A/B, wire map, classification, `runBasicTester`, `runCertifier` |
| `reference.ts` | copper categories, rules (90+10 = 100 m...), fiber types, connectors, media catalogue, transceivers, PoE classes |
| `media.ts` | `evaluateChoice`, `candidateChoices` (chooseMedia engine) |
| `fiber.ts` | `computeFiberBudget` |
| `poe.ts` | `computePoeBudget` |
| `patching.ts` | patching model, actions, `validatePatching`, label scheme |
| `exercises/` | exercise data + validators, registry in `exercises/index.ts` |

## Findings

`Finding { code, severity: 'error' | 'warning' | 'info', message (Spanish), ids }`. `code` is stable. `ids` tell the UI what to highlight:

- wiring: `A:<pin>` / `B:<pin>` (plug contact 1..8 at end A or B), `A` / `B` (whole plug).
- media: `medium`, `connector`, `transceiver`, `jacket`, `port`.
- fiber: `fiber`, `connectors`, `splices`, `transceiver`.
- PoE: switch port ids. Patching: outlet ids, panel port ids, switch port ids, cord ids, label keys.

## Twisted pair (`wiring.ts`)

```ts
import { T568A, T568B, makeCable, analyzeCable, runBasicTester, runCertifier } from './index';

const cable = makeCable(T568B, T568A);            // order of conductors by pin, end A and end B
const a = analyzeCable(cable);                     // { kind: 'crossover-fast', info.title/explanation, findings, speedMbps: 100, map }
runBasicTester(cable).steps;                       // [{ step: 1, main: [1], remote: [3], note }, ...]
runCertifier(cable).failing;                       // ['wiremap'] (a straight cable was expected)
```

- `ConductorId`: `wo o wg g wbl bl wbr br` (white-orange... brown). `CONDUCTORS[id]` has `colour` ("blanco/naranja"), a text `code`
  ("B/N") so the UI never relies on colour alone, `pair` (TIA numbering: 1 blue, 2 orange, 3 green, 4 brown) and `partner`.
- `CableSpec { endA, endB, broken?, shorts?, lengthM?, breakAtM? }`; `CableEnd { order, notSeated?: pins[], jacketNotInRelief?, excessUntwist? }`
  (crimp-quality flags). The wire map is computed from the two orders; broken/not seated conductors become open, `shorts` merge conductors.
- `WireClass`: `straight-t568b | straight-t568a | straight-custom | crossover-fast (10/100 half crossover) | crossover-gigabit |
  rollover | open | short | split-pair | reversed-pair | crossed-pair | miswire | invalid`. Split pair = continuity is fine but a pin pair
  (1-2, 3-6, 4-5, 7-8) is not formed by twisted partners. `analyzeCable().speedMbps` gives the expected link speed (0, 100, 1000, null = unpredictable).
- Basic tester: per step the main LED and the remote LEDs lit (empty = open, several = short). `verdict: 'straight-ok' | 'sequence-differs' | 'fault'`.
  `limitations` lists what it cannot see (split pair, NEXT, strain relief).
- Certifier: parameters `wiremap, length, insertion-loss, next, return-loss`, each pass/fail with detail; `failing` lists them. Excess untwist fails NEXT and
  return loss; split pair fails wire map and NEXT; open shows TDR location (`breakAtM` or "in the plug" for not seated). `notDetectable` lists mechanical
  defects no instrument measures (jacket outside the strain relief).

## Reference data (`reference.ts`)

`COPPER_CATEGORIES` (Cat 5e/6/6A/7/8: MHz, reach per rate, shielding, use), `CABLING_RULES` (permanent link 90 m, cords 10 m, channel 100 m, bend radius,
pull tension 110 N, 13 mm untwist, separation from power), `FIBER_TYPES` (OM1..OM5, OS1/OS2: core, jacket colour, dB/km per wavelength, reach 1G/10G/40G/100G),
`LOSS_ALLOWANCES` (`standard` = design maxima 0.75 dB/connector pair, 0.3 dB/fusion splice; `typical` 0.3 / 0.1), `CONNECTORS`, `POLISH` (UPC/APC),
`MEDIA` (what the learner picks, with relative `costPerM`), `TRANSCEIVERS` (1000BASE-T/SX/LX, 10GBASE-T/SR/LR/ER, DAC, AOC, 40G/100G SR4/LR4:
wavelength, connector, reach per medium, power budget), `POE_CLASSES` (af/at/bt: type, class, PSE and PD watts, pairs).
Rules of thumb are labelled as such in `notes`. Costs are relative units, not prices.

## chooseMedia (`media.ts`)

```ts
const scenario: MediaScenario = { distanceM: 70, requiredSpeed: '10G', environment: { emi: false, outdoor: false, betweenBuildings: false, plenum: false },
  ports: 'rj45-10g', budgetUnits: 400 };
const ev = evaluateChoice({ medium: 'cat6-utp', connector: 'rj45', transceiver: '10gbase-t', jacket: 'riser' }, scenario);
// ev.verdict 'wrong', ev.findings [{ code: 'reach', ... }], ev.better = { medium: 'cat6a-utp', ... }
```

Rules checked (codes): `medium-connector, transceiver-medium, transceiver-connector, port-mismatch, reach, speed-short, copper-between-buildings,
emi-unshielded, jacket-plenum, jacket-outdoor, jacket-unavailable, poe-needs-copper, structured-preterminated, legacy-media (warning), over-budget`.
Info codes: `speed-over, port-compat, emi-shield-grounding, jacket-overkill`. `verdict`: `correct` (no errors/warnings and cost within 25% of the cheapest valid
option), `acceptable` (works, but legacy or much costlier), `wrong`. `candidateChoices(scenario)` lists all valid combinations, cheapest first.

## Fiber budget (`fiber.ts`)

`computeFiberBudget({ fiber, wavelengthNm, lengthM, connectorPairs, fusionSplices?, allowance?, transceiver? | powerBudgetDb? })` returns
`fiberLossDb, connectorLossDb, spliceLossDb, totalLossDb, marginDb, marginTargetDb, verdict ('pass' | 'marginal' | 'fail' | 'overload'), findings`.
Margin target: 3 dB (rule of thumb) when the budget is 6 dB or more, 1 dB for short-reach budgets. Example: OS2, 10 km at 1310 nm, 2 connector pairs and 2
fusion splices with 10GBASE-LR (6.2 dB): 4.0 + 1.5 + 0.6 = 6.1 dB, margin 0.1 dB, `marginal`. Reach (modal bandwidth) is checked separately from loss
(`reach` finding makes the verdict `fail` even with spare dB). Receivers that overload (ER) give `overload`.

## PoE (`poe.ts`)

`computePoeBudget({ totalBudgetW, portMaxType: 1..4, ports: [{ id, pdClass, priority? }] })`. The switch reserves the PSE power of the CLASS (class 0 and 3: 15.4 W),
serves `critical`, then `high`, then `low`, in port order within a priority, and skips (does not stop at) a port that does not fit. Ports whose class exceeds
`portMaxType` are denied with `reason: 'port-type'` without using budget. Result: per-port `allocations`, `allocatedW`, `remainingW`, `demandW`, `deniedPortIds`.

## Patching (`patching.ts`)

Chain: wall outlet -(permanent link, fixed)-> patch panel port -(patch cord, placed by the learner)-> switch port.
`PatchingSite { space, outlets, panelPorts, switchPorts, docs (outlet -> switch port + VLAN), workAreaCordM, cordLengthsM, labelTask }`,
`PatchState { cords, labels, nextId }` (the only thing the learner changes).

```ts
let s = emptyPatchState();
const r = addCord(site, s, 'PP-A01', 'SW1-03', 0.5);   // refusals: not-a-panel-port, not-a-switch-port, unknown-length, panel-port-in-use, switch-port-in-use
if (r.ok) s = r.state;
s = setLabel(s, 'outlet:WO-01', '1A-A01');
const report = validatePatching(site, s);                // rows (expected vs reached), findings, connectionsOk, labelsOk, complete
```

Finding codes: `unpatched, wrong-port (warning: same VLAN, table mismatch), wrong-vlan, no-poe, port-unconfigured, cord-too-short, cord-too-long (warning),
cords-over-10m, channel-too-long, dead-link (warning), label-wrong, label-empty, label-lowercase, label-spaces, label-bad-chars, label-too-long, label-format, label-mismatch`.
Cord length model: 0.3 m + 44.5 mm per rack unit between the two ports; the shortest available length that reaches is "best".

Label scheme (TIA-606 style, simplified): link ID `<space>-<panel letters><2-3 digit port>` (e.g. `1A-B05`) on the outlet AND its patch panel port;
switch port `SW1-07`; each cord end carries the identifier of the FAR end. Uppercase, digits and hyphen, no spaces, at most 12 characters.
`validateLabel(kind, text)` explains why a label fails; `expectedLabels(site, state)` gives the label every key should have.
Label keys: `outlet:<id>`, `port:<panelPortId>`, `cord:<cordId>:a` (panel end), `cord:<cordId>:b` (switch end).

## Exercises (`exercises/`)

`EXERCISES`, `listExercises(kind?)`, `getExercise(id)`, `validateExercise(id, answer)` -> `ValidationResult { score 0..100, passed, checklist, mistakes, explanation }`.
Each exercise has `id, kind, title, brief, difficulty 1..3, hints [3 levels], explanation`. Checklist items have `ok`, `critical` (a failing critical item means not passed),
a label, a Spanish `detail` explaining the mistake and `ids` to highlight. `mistakes` are the codes of failing items (common-mistake detection).

| kind | count | answer | validated |
|---|---|---|---|
| `terminate` | 5 (straight B, straight A, crossover 10/100, crossover gigabit, rollover) | `{ endA, endB, prepA?, prepB? }` (conductor order per end, crimp prep flags) | wire-map class + pairs + crimp quality |
| `diagnose` | 11 | `{ diagnosis }` | one of `options`; wrong options are explained by `optionExplanation` |
| `media` | 14 | `{ choice: MediaChoice }` | `evaluateChoice`; each exercise lists `mistakes` with the reason |
| `patching` | 5 (4, 8, 12, 8 relabel-and-fix, 28 outlets) | `{ state: PatchState }` | `validatePatching` |
| `fiber` | 7 | `{ totalLossDb, marginDb, verdict }` (tolerance 0.05 dB) | `computeFiberBudget`; detects forgotten connectors/splices/fiber and ignored reach |
| `poe` | 5 | `{ allocatedW, deniedPortIds }` | `computePoeBudget`; detects use of PD instead of PSE power |

For `diagnose` the UI shows `runBasicTester(ex.cable)` and/or `runCertifier(ex.cable)` according to `ex.instruments`, never the cable itself.
For `patching` the starting state is `job.initial` (empty except in the relabel job); `job.solution` exists for tests and "show me" features.

## Ideas for the UI

- Show every conductor with colour AND text code (B/N, V...), and the pair number; show the plug with pins numbered 1..8 and highlight `A:<pin>` ids.
- Animate the tester: step through `steps`, main LED on the left, remote LEDs on the right; let the learner switch between basic tester and certifier to see why a
  split pair passes one and fails the other.
- Terminate: drag or tap-to-place conductors into the 8 slots, then "crimp" and show the resulting wire map and `info.explanation`.
- Media: show reach bars per transceiver/medium, a cost meter against the budget, and the findings with their `ids` highlighted on the selector.
- Fiber: draw the link as segments (connectors, splices, fiber) and a dB waterfall from the transceiver budget down to the margin.
- PoE: switch face with ports lighting up powered / denied, and a budget bar that fills in service order.
- Patching: rack elevation with panel and switch, cords with length, a doc table that ticks rows as `rows[i].ok`; a label printer for the relabel job.

## Known limits

- PoE allocation is by class only (no LLDP power negotiation, no per-port dynamic consumption, no cable-length derating).
- Bend radius, pull tension and power separation are reference data and notes; no exercise validates them yet.
- Basic tester shield (G) LED and shielded-cable grounding are not modelled.
- Fiber budget has no dispersion/chromatic penalties beyond the per-transceiver reach table; mixed core sizes (62.5 to 50 µm) are not modelled.
- Cost units in the media engine are relative, chosen for sensible rankings, not real prices.

# Server assembly: logic layer

Pure, framework-free, deterministic TypeScript (no React, DOM, `Math.random` or `Date` in rule code). Everything the
UI needs is exported from `index.ts`. All learner-facing text is Spanish (technical terms in English) and lives in the
data and in the findings; firmware / BMC lines are English, as real firmware prints them.

```ts
import { createBuild, applyAction, validateBuild, simulatePost, estimatePower } from '@/features/assembly/server/logic';
```

Run the tests: `npx vitest run src/features/assembly/server`.

## Data model (all JSON-serializable, save it as is)

| Thing | Where | Notes |
|---|---|---|
| Platforms (`tower-entry`, `rack-1u`, `rack-2u`) | `catalog/platforms.ts` (`PLATFORMS`, `getPlatform`) | socket, DIMM channels/slots, bays, PCIe slots (height, lanes, gen, owning CPU), PSU bays, fans, shroud, BMC, onboard NICs |
| Parts (CPU, heatsink, paste, DIMM, drive, caddy, blank, RAID/HBA, NIC, boot card, PSU, fan, shroud) | `catalog/parts.ts` (`PARTS`, `listParts(category)`, `findPart`) | prices in generic "creditos", specs follow real parts |
| Slots | `slots.ts` (`listSlots(platformId)`, `findSlot`, `slotsOfKind`) | stable ids: `cpu:1 paste:1 heatsink:1 dimm:A3 m2:1 pcie:2 ocp:1 bay:5 caddy:5 psu:2 fan:3 shroud:1`. `SlotInfo` says kind, label, owning CPU, whether the cover must be open (`internal`) and whether it is hot-plug |
| `BuildState` | `types.ts` | `slots: Record<SlotId, InstalledItem>`, `bench` (removed parts keep identity and damage), `workplace` (`esdStrap`, `coverOpen`, `powerOn`, `cords`), `storageCable`, `raid` (virtual disks + hot spares), `os`, `stats`, `log` |
| `InstalledItem` | `types.ts` | `{ uid, partId, seated, damaged, damageCause }`. `uid` is what RAID membership and the OS refer to |

`createBuild(platformId)` gives a bare chassis: cover closed, strap off, nothing installed.
`cloneBuild`, `buildCost`, `billOfMaterials`, `newPartsCost(build, baseline)` are in `build.ts`.

## Actions

```ts
const r = applyAction(build, { type: 'install', slot: 'cpu:1', part: 'cpu-1200-4c' });
r.ok        // false: refused
r.refusal   // { code: 'COVER_CLOSED', reason: 'CPU 1 esta dentro del chassis: abre la tapa primero.', slots: ['cpu:1'] }
r.build     // new state (on refusal: the unchanged input + a log entry)
r.events    // BuildEvent[]: { type, tone: 'info'|'success'|'warning'|'danger', message (es), slots, latent }
```

Types: `install`, `install-from-bench`, `remove`, `reseat`, `discard`, `set-esd-strap`, `open-cover`, `close-cover`,
`connect-power` / `disconnect-power` (per PSU slot), `press-power` (toggle), `connect-storage-cable`,
`raid-create`, `raid-delete`, `raid-hot-spare`, `raid-rebuild`, `raid-finish-rebuild`, `raid-import-foreign`, `install-os`.
Other helpers: `applyActions` (stops at first refusal), `play` (throws on refusal; for scenarios/tests),
`canInstall(build, slot, part)` (dry run for drag-and-drop highlighting), `partsForSlot(build, slot)` (picker filter).

**Refused** (physically impossible, `RefusalCode`): `COVER_CLOSED`, `SLOT_OCCUPIED`, `SLOT_EMPTY`, `KEYING` (CPU/heatsink of
another socket, DDR4 in DDR5 slots, card wider than the slot, SFF/LFF mismatch, wrong PSU/fan form, caddy of another size),
`WRONG_KIND`, `REQUIRES` (paste/heatsink need a CPU, RAID needs power on...), `BLOCKED` (remove heatsink before CPU, drive before
caddy, cover blocked by a too-tall heatsink or a full-height card in a low-profile slot), `NOT_AVAILABLE`, `RAID_INVALID`,
`UNKNOWN_SLOT`, `UNKNOWN_PART`.

**Allowed but wrong** (the interesting ones): a UDIMM in an RDIMM board, a NIC in a slot of an absent CPU, SAS drive on onboard
SATA, NVMe in a non-NVMe bay, a drive without caddy, heatsink without paste, wrong population order, etc. They are detected
by `validateBuild` and reproduced by `simulatePost`.

### Damage rules (deterministic, documented constants exported from `actions.ts`)

Applies to parts with exposed electronics (CPU, DIMM, drives, controllers, NICs, boot cards):

- **ESD**: every handling (install / remove / reseat) without the strap adds 1 to `counters.esdExposure` and emits an `esd-risk`
  event. At `ESD_THRESHOLD = 3` the part being handled is damaged (`damageCause: 'esd'`), the counter resets. The
  `part-damaged` event has `latent: true`: a real technician would not notice; show it in the debrief, not as a toast.
- **Standby power**: handling a non-hot-plug part while any cord is plugged in (server off) emits `live-work`; at
  `STANDBY_THRESHOLD = 2` the part is damaged (`'live-power'`).
- **Running server**: handling a non-hot-plug part while `powerOn` crashes the system (`system-crash`) and damages the part at once.
- Hot-plug slots (hot-swap bays, PSUs, fans on racks) can be serviced live; ESD still applies to drives.
- Removing a heatsink spends the thermal paste (`paste-spent`); a heatsink is never "reseated", it is removed and re-mounted with new paste.
- Removing the last working PSU of a running server powers it off (`power-lost`).

`stats` accumulates `esdViolations`, `liveWorkViolations`, `damagedParts` (work orders use them).

## validateBuild(build) -> Finding[]

```ts
const findings = validateBuild(build);
// { code: 'MEM_TYPE_UNSUPPORTED', severity: 'error', title, detail, why, fix, slots: ['dimm:A5'], parts, effect: 'no-post',
//   stage: 'memory', firmware: 'Error: Memory initialization failed...' }
```

Sorted error, warning, info. `slots` are the ids to highlight. `effect` is what it does at power-on
(`no-power | no-post | halt | degraded | none`); `firmware` is the English line the BMC/firmware prints (null = firmware never notices,
e.g. wrong population order). Helpers: `hasFinding`, `findingsOf`, `errorsOf`. Codes (all tested, positive scenario each):

- CPU: `CPU1_MISSING CPU2_WITHOUT_CPU1 CPU_SOCKET_MISMATCH CPU_UNSUPPORTED_FAMILY CPU_MIXED_MODELS`
- Cooling: `HEATSINK_MISSING HEATSINK_UNDERRATED HEATSINK_TOO_TALL THERMAL_PASTE_MISSING FANS_BELOW_MINIMUM SHROUD_MISSING`
- Memory: `MEM_NONE MEM_NO_CPU MEM_CPU_NO_DIMMS MEM_TYPE_UNSUPPORTED MEM_MIXED_TYPES MEM_NON_ECC MEM_DIMM_TOO_LARGE MEM_ORDER MEM_UNBALANCED MEM_CPU_ASYMMETRIC MEM_SPEED_DOWNCLOCK`
- Cards: `CARD_NO_CPU CARD_TOO_TALL CARD_BRACKET CARD_LINK_REDUCED CONTROLLER_UNUSED`
- Storage: `STORAGE_CABLE_MISSING DRIVE_SAS_ON_SATA DRIVE_NVME_NO_BAY M2_INTERFACE_UNSUPPORTED DRIVE_NO_CADDY DRIVE_NO_PORT BAY_NO_BLANK DRIVES_UNCONFIGURED NO_BOOT_DEVICE OS_VOLUME_MISSING`
- RAID: `RAID_INVALID_LAYOUT RAID_VD_DEGRADED RAID_VD_REBUILDING RAID_VD_FAILED RAID_VD_FOREIGN RAID_VD_OFFLINE RAID_MIXED_SIZES RAID_MIXED_MEDIA RAID_NO_CACHE_PROTECTION RAID5_LARGE_DRIVES RAID_HOT_SPARE_TOO_SMALL`
- Power: `PSU_MISSING POWER_CORD_DISCONNECTED PSU_UNDERSIZED PSU_LOW_MARGIN PSU_NO_REDUNDANCY PSU_REDUNDANCY_INSUFFICIENT PSU_MISMATCH PSU_EXCEEDS_PLATFORM PSU_BAY_NO_BLANK`
- Workplace/parts: `COVER_OPEN COVER_OPEN_RUNNING STANDBY_POWER_COVER_OPEN ESD_STRAP_OFF PART_UNSEATED PART_DAMAGED`

`analyze(build)` (in `analysis.ts`) is the derived-facts layer everything else reads (what is electrically alive, what the
firmware sees, drive roles, VD states, boot candidates). Use it for inventory-like UI.

## estimatePower(build)

`{ lines[] per part, idleW, typicalW, peakW (DC), efficiency (80 PLUS of the weakest installed PSU, fixed vs hot-plug tables),
wallIdleW/TypicalW/PeakW, btuPerHourTypical/Peak (wall W x 3.412), recommendedPsuW, psu: { installed, totalW, redundantW, sizingW,
margin, redundancy: 'none'|'redundant'|'insufficient' } }`. Rules of thumb: CPU peak = TDP, idle = 20 % of TDP; typical = idle + 55 % of
the way to peak; PSU should keep >= 20 % headroom over peak; with two PSUs, redundancy needs ONE PSU to carry the peak.

## simulatePost(build) -> PostResult

Answers "what happens when I press the button on this build as it stands" (it ignores `workplace.powerOn`).

```ts
const p = simulatePost(build);
p.outcome      // 'no-power' | 'no-post' | 'halted' | 'booted-warnings' | 'booted-clean'
p.lines        // timed, ordered: { atMs, stage, text (English), level, source: 'screen'|'bmc', slots, code }
p.leds         // { target: 'system-power'|'system-health'|slotId, color, blink, meaning (es) }
p.beep         // only boards with a speaker (tower): { pattern, meaning } or null
p.inventory    // cpus, memory { installedGb, usableGb, speedMhz, ecc }, controllers[drives, virtualDisks], nics, psus, bootDevice
p.undetected   // installed parts the firmware never listed, with a reason (es)
p.diagnosis    // the finding that stopped the boot: what a technician would deduce
```

Outcome comes from the same findings: highest `effect` of a finding wins (`no-power` > `no-post` > `halt` > warnings). A boot with a
firmware-visible warning/error (finding with `firmware !== null`) is `booted-warnings`; silent best-practice findings (population
order, unbalanced memory, low margin...) leave it `booted-clean`. `no-post`: no video, so every line is `source: 'bmc'` (the BMC log is
the only console, like a real rack server). `halted`: video works, the sequence stops at the failing stage and ends in `System halted.`
`symptomsOf(build)` returns only what the learner can observe (no finding codes): use it in diagnostics.

## RAID utility

- Math: `raidLayout(level, sizesGb)` (usable, wasted, redundancy, fault tolerance worst/best case, efficiency, Spanish `error`), `raidSurvives`,
  `raidLevelInfo` / `RAID_LEVELS` (text for the level picker), `estimateRebuildHours`, `formatCapacity`.
  Usable: RAID0 n x min, RAID1 min, RAID5 (n-1) x min, RAID6 (n-2) x min, RAID10 (n/2) x min. Minimum drives 2/2/3/4/4;
  RAID1 exactly 2; RAID10 even.
- Read side: `raidOverview(build)` (state, lost members, rebuild hours, remaining tolerance), `eligibleDrives(build, controllerSlot)`,
  `previewRaid(build, controllerSlot, level, driveSlots)` -> `{ layout, errors, notes }` for the wizard summary.
- Write side (needs the server **on**: the utility lives in the controller option ROM): actions `raid-create`, `raid-delete`,
  `raid-hot-spare`, `raid-rebuild`, `raid-finish-rebuild`, `raid-import-foreign`. A hot spare takes over automatically after the next action
  when a member is lost. VD states: `optimal | degraded | rebuilding | failed | foreign | offline`. A controller replaced by another card
  leaves the array `foreign` until `raid-import-foreign`; an HBA never creates arrays.
- `injectDriveFailure(build, slot)` is for authoring faults (not an action).

## Guided procedures (`procedures.ts`)

`getProcedure(platformId)` -> `{ steps }`; each step has `title`, `instruction`, `why`, `commonMistake`, `slots` (to highlight),
`optional` and `done(build): boolean`, a predicate over **state** (not history), so it also notices undone steps.
`procedureProgress(procedure, build)` -> `{ steps[{id, done, optional}], currentIndex, completed, progress }`. Call it after every action
to advance automatically. `referenceActions(platformId)` is a list of actions that completes the procedure (used by the tests).

## Work orders (`workOrders.ts`)

`WORK_ORDERS` (8 orders, difficulty 1-5): brief, `constraints`, `budget` (`budgetBasis: 'total' | 'new-parts'` for upgrades), `start()`
(bare chassis or an existing server), `tips`, `solution()` (reference actions). `validateWorkOrder(order, build)` ->
`{ items: [{ id, label, why, required, weight, met, detail }], score 0-100, passed, cost, budget, outcome }`. Every order also gets the
generic items `delivered`, `post`, `no-errors`, `budget`, `no-damage` (required) and `safety` (ESD/live work, optional). `passed` = every required item met.

## Diagnostics (`diagnostics.ts`)

`DIAGNOSTICS` (10): `report` (the user's words), `hints[3]`, `explanation` (debrief), `faultCodes`, `create()` (faulty machine),
`isResolved(build)` (a predicate: any valid fix counts), `solution()` (reference actions). Show `diagnosticSymptoms(build)` while
investigating; reveal `faultCodes`/`explanation` only after solving. The machine is fixed with ordinary actions; careless fixes (live work,
no strap, deleting an array) fail or damage parts.

## Blueprints (`blueprint.ts`)

`assemble({ platform, cpus, heatsink, dimms, cards, drives, cable, psus, raid, os, ... })` builds a finished server through the safe
sequence of real actions (`blueprintActions` gives the list). Good for demos, "show me the solution" and tests.

## How the pieces fit

`analysis.ts` (facts) -> `validate.ts` (findings) -> `post.ts` (symptoms). `workOrders.ts`/`diagnostics.ts` only read those, so a symptom the
learner sees always has a finding with the same cause, and fixing the finding fixes the symptom.

## Ideas for the UI

- Highlight `finding.slots` on the chassis picture; use `severity` for icon + text (not color alone); show `why` on tap and `fix` as the next step.
- Drag/tap a part to a slot: preview with `canInstall`; show the `refusal.reason` as a toast. Mark `partsForSlot` in the picker.
- Cover/strap/cord toggles as big touch switches; show standby danger (`STANDBY_POWER_COVER_OPEN`) the moment a cord is connected with the cover open.
- Do not show `latent` events (ESD damage) as they happen; surface them in the diagnostic debrief or as a later "intermittent fault".
- POST screen: play `lines` by `atMs` (scaled by a speed control), `source: 'bmc'` lines in a separate BMC log panel, LEDs and beep as animations.
- Live budget bar: `estimatePower` (typical/peak vs `psu.sizingW`), BTU/h, and the 20 % margin line; 80 PLUS efficiency as a tooltip.
- Memory view: channels as columns, DIMM sizes as bars, `MEM_ORDER`/`MEM_UNBALANCED` highlight, downclock badge from `inventory.memory.speedMhz`.
- RAID wizard with `previewRaid` (capacity, wasted GB, fault tolerance, notes) and a rebuild progress animation (`raidOverview().rebuildHours`).
- Work order sheet: checklist from `validateWorkOrder` with live ticking; budget meter from `orderCost`.
- Diagnostics: tabs for LEDs, BMC log, POST screen, inventory vs installed (`undetected` explains missing parts); hints unlock one by one.
- Persist `BuildState` with `saveJSON`; `log` is the replayable history (it can feed an undo stack by replaying `log` actions).

## Known limits

One bay data cable per server (no split backplanes); no BIOS setup, firmware updates, cabling beyond the storage cable, or OS-level
behaviour (the "OS" is just where the boot volume points); RAID rebuild is instantaneous (`raid-finish-rebuild`) with a time estimate;
temperatures are rule-of-thumb (heatsink rating vs TDP), not a thermal model.

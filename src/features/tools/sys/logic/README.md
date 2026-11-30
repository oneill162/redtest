# sys logic layer

Pure, framework-free TypeScript for the `sys` tools (RAID, storage units, power and cooling, Linux permissions, cron,
availability, backup planning, rack units, command references, practice generators).
Import everything from `./index` (`@/features/tools/sys/logic`).

## Conventions

- **No throwing.** Every calculator returns `Result<T, Code>`: `{ ok: true, value }` or `{ ok: false, error: { code, message, field? } }`.
  `message` is Spanish and ready to show; `field` names the offending input so the UI can mark it.
- **Worked steps.** Results carry `steps: Step[]` (`{ title, detail, formula?, result? }`), Spanish text, technical terms in English. Render them as the "how" panel.
- **Formatting.** `formatNumber(3.6379, 2)` -> `"3.64"`, groups of 3 digits use a no-break space from 5 digits up. `formatDuration(31536)` -> `"8 h 45 min 36 s"`. `parseDecimal("1,5")` -> `1.5`.
- **Units.** Capacities are `SizeView` = `{ bytes, decimal: {text}, binary: {text} }` so the UI can show "4 TB" and "3.64 TiB" side by side.
- **Seeded randomness.** `createRng(seed)` (mulberry32) - same seed, same sequence.

## RAID (`raid.ts`)

- `calculateRaid({ level, diskSizes, unit?, hotSpares?, spans?, rebuildRateMBps? })` - levels `'0' | '1' | '5' | '6' | '10' | '50' | '60' | 'JBOD'`.
  Returns `usable`, `overhead`, `efficiencyPercent`, `faultTolerance { guaranteed, bestCase }`, `performance`, `rebuild` (time and risk note), `layout` (per-disk segments `data | parity | mirror | spare` to draw), `stripes`, `osView`, `steps`, `warnings`. Mixed sizes use the smallest.
  `calculateRaid({ level: '5', diskSizes: [4, 4, 4, 4], unit: 'TB' })` -> usable 12 TB (10.91 TiB), tolerates 1.
- `compareRaidLevels({ diskSizes, unit?, hotSpares? })` - one row per level, valid ones with a full result, invalid ones with the reason; plus `highlights`.
- `validateRaidDiskCount`, `validSpanCounts`, `uniformDisks(6, 4)`, `RAID_LEVEL_INFO`, `RAID_LEVELS`.

## Storage units (`units.ts`)

- `convertStorage(500, 'GB', 'GiB')` -> 465.66 GiB with steps and a table. `convertToAll`, `parseSize('4 TB')`, `toBytes`, `fromBytes`, `formatBytes(bytes, 'binary')`, `sizeView`.
- `explainAdvertisedCapacity(4, 'TB')` -> why a 4 TB disk shows 3.64 TiB (steps, OS views).
- `estimateFilesystemOverhead(4, 'TB', 'ext4')` -> labelled rule-of-thumb usable space. `FILESYSTEM_PROFILES`, `DECIMAL_VS_BINARY_GAP`.

## Power and cooling (`power.ts`)

- `calculatePower({ items: [{ name, watts, quantity?, powerFactor? }], tariffPerKwh?, hoursPerMonth?, averageLoadPercent? })` -> total W, VA, amps at 120/208/230 V, BTU/h, tons, kWh and cost per month.
- `checkCircuit({ loadVa, voltage, breakerAmps, redundantFeeds? })` - 80 % continuous-load rule. `COMMON_CIRCUITS`.
- `sizeUps({ loadWatts, loadVa?, growthPercent?, maxLoadPercent? })` -> recommended VA/W and nearest standard size (`STANDARD_UPS_VA`).
- `estimateUpsRuntime({ loadWatts, batteryVoltage, batteryAh, batteryCount?, ... })` - simplified Peukert model; read the `caveats` it returns.

## Linux permissions (`permissions.ts`)

- `octalToSymbolic('4755')` -> `rwsr-xr-x`, `symbolicToOctal('rwxr-x---')` -> `750`, `parseMode(x)`.
- `describePermissions('750', 'file' | 'directory')` - Spanish explanation per class, file versus directory, special bits.
- `checkAccess({ mode, kind, as: 'user'|'group'|'other', action })` - "can group delete files in this directory?". `resolveClass`.
- `applyChmod('644', 'u+x,g-w,o=r')` - symbolic or octal, with per-clause steps (GNU rules).
- `umaskToDefaults('027')` -> files 640, directories 750. `umaskForMode`, `COMMON_UMASKS`.
- `PERMISSION_PRESETS` - 644, 600, 755, 700, 750, 664, 1777, 2775... each with when to use it.

## Cron (`cron.ts`)

- `parseCron('*/15 9-17 * jan-mar mon-fri')` -> `CronSchedule` (expanded `values` per field). Supports lists, ranges, steps, names, `@hourly/@daily/@weekly/@monthly/@yearly/@reboot`. Errors say which field and why (`field-count`, `out-of-range`, `unknown-name`, `invalid-range`, `invalid-step`...).
- `describeCron('30 2 * * *')` -> `{ text: 'Todos los días a las 02:30', fieldNotes, warnings }`. Warns about the day-of-month OR day-of-week rule.
- `nextRuns('0 9 * * 1-5', new Date(), 5, { timezone?: 'local' | 'utc' })` -> next dates strictly after `from`.
- `buildCron({ every: 'day', hour: 2, minute: 30 })` -> `{ expression: '30 2 * * *', description }`. Choices: `minutes | hour | day | weekdays | week | month | year | reboot`.

## Availability (`availability.ts`)

- `downtimeForAvailability(99.9)` -> rows per day/week/month/year (`8 h 45 min 36 s` per year), `nines`.
- `availabilityFromDowntime(seconds, 'year' | seconds)`, `serialAvailability([99.9, 99.9])`, `parallelAvailability([99, 99])` -> 99.99, `evaluateAvailabilityTree(node)` for nested diagrams, `availabilityFromMtbf(mtbfHours, mttrHours)`, `AVAILABILITY_TARGETS`.

## Backup planning (`backup.ts`)

- `planBackupStorage({ dataSize, unit?, scheme: 'full'|'incremental'|'differential', dailyChangePercent?, compressionRatio?, cycleDays?, retainCycles? })` -> per-day backups of a cycle, retained and peak storage, restore chain length. `compareBackupSchemes`.
- `planGfs({ dataSize, dailyKept?, weeklyKept?, monthlyKept?, yearlyKept?, ... })` - grandfather-father-son tiers with storage and coverage.
- `transferTime({ dataSize, throughput, throughputUnit?: 'MB/s'|'MiB/s'|'GB/s'|'Mbps'|'Gbps', efficiencyPercent?, windowHours?, purpose?: 'backup'|'restore' })` -> time, fits window, required throughput.
- `evaluate321({ totalCopies, mediaTypes, offsiteCopies, hasImmutableOrOffline?, restoreTestedWithoutErrors? })` -> checklist (3-2-1 and 3-2-1-1-0) with advice.
- `evaluateRpoRto({ backupIntervalHours, restoreHours, rpoHours, rtoHours })`, `RPO_RTO_DEFINITIONS`, `RPO_RTO_TIERS`.

## Rack units (`rack.ts`)

- `unitsToLength(42)` -> 1866.9 mm / 73.5 in. `lengthToUnits(1000, 'mm')`, `fitDevices(42, [{ name, units, quantity? }], reservedU)`, `devicesThatFit(42, 2)`.
- Reference: `RACK_WIDTHS`, `RACK_DEPTHS`, `COMMON_RACK_SIZES`, `RACK_FACTS`.

## Command references

- Linux: `LINUX_COMMANDS` (195 entries: `name, category, purpose, flags[], examples[], danger?, related[], keywords[]`), `LINUX_CATEGORIES`, `getLinuxCommand('df')`, `linuxCommandsByCategory`, `searchLinuxCommands('espacio en disco', { category?, limit? })` -> `[{ command, score }]` (Spanish or English, accent-insensitive). `danger` is set for destructive commands.
- IOS: `IOS_COMMANDS` (100+ entries: `command, group, mode, syntax, purpose, example, verify, platform`), `IOS_GROUPS`, `IOS_MODES` (prompt per mode), `iosCommandsByGroup`, `searchIosCommands('guardar configuración')`.

## Practice generators (`practice.ts`)

Kinds (`PRACTICE_KINDS`): `perm-octal-to-symbolic`, `perm-symbolic-to-octal`, `perm-who-can`, `perm-umask`, `cron-read`, `raid-capacity`, `unit-conversion`.

```ts
const q = generateQuestion('raid-capacity', 'leccion-3', { difficulty: 2 }); // same seed -> same question
// q.prompt, q.format ('text' | 'choice' | 'number'), q.choices?, q.hint, q.solution (Step[])
const result = checkAnswer(q, '16'); // { correct, feedback, expected, solution, explanation }
const quiz = generateQuiz({ seed: 'dia-1', count: 10, kinds?, difficulty? });
```

For choice questions pass the choice `id` to `checkAnswer`. Numbers accept `3,64` and `3.64`; octal accepts `0755`/`755`; symbolic accepts the 10-character `ls -l` form.

## Tests

`npx vitest run src/features/tools/sys` - hand-checked values in every `*.test.ts`.

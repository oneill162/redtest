# Network workspace (`src/features/netlab`)

`<NetLab sim={…} />` is the reusable network workspace: a pan/zoom canvas of devices and cables, a toolbar, a
device panel (Resumen / Físico / CLI) and a packet-animation layer, all driven by one `Simulator`
(`src/sim/api.ts`). It is embedded by the free sandbox, by guided labs and by maintenance incidents.

```tsx
import { NetLab, type NetLabHandle } from '@/features/netlab';

const lab = useRef<NetLabHandle>(null);
<NetLab
  ref={lab}
  sim={sim}                                         // createSimulator() / loadSimulator(snapshot) from '@/sim'
  permissions={{ canEditTopology: false }}          // missing keys are allowed
  panelTabs={[{ id: 'guide', label: 'Guía', scope: 'global', render: () => <Instructions /> }]}
  toolbarExtras={<Button size="sm">Comprobar</Button>}
  onChange={(s) => saveJSON(key, s.serialize())}    // debounced autosave
  onCommand={(deviceId, line) => checkProgress()}   // after each CLI command finished
/>;
await lab.current?.runCommand('PC1', 'ping 192.168.1.1');
```

The component fills its parent (`height: 100%`, flex child): give the parent a definite height. The host must
render `<ToastHost />` and `<ConfirmHost />` once (the app shell already does). Swapping the `sim` prop resets
the whole workspace (UI state, console sessions, animation).

## Props and handle (`types.ts`)

| Prop | Purpose |
|---|---|
| `sim` | The network. The workspace drives its virtual clock; nobody else should call `advance` meanwhile. |
| `permissions` | `canEditTopology` (add / remove / cable), `canConfigure` (GUI forms; passed to tabs), `canPower`. |
| `panelTabs`, `defaultTab` | Host tabs: `scope: 'device'` (after Resumen / Físico / CLI) or `'global'` (always there, also with nothing selected: lab instructions, incident brief). |
| `toolbarExtras` | Controls at the end of the toolbar (second row on phones and tablets). |
| `canvasOverlay` | Host content over the bottom-left corner of the canvas (it stays above the phone sheet). |
| `onChange`, `changeDebounceMs` | Called after the network changed (default 800 ms debounce, at most 4× that under steady traffic; flushed on unmount). |
| `onSelectionChange`, `onCommand` | Selection changes; a CLI command finished on a device. |
| `autoPlay`, `initialMode` | Start with the clock running; `'realtime'` or `'step'`. |
| `revealFaults` | `false` hides cable damage (maintenance): a cut cable is just "down". |

`NetLabHandle`: `selectDevice(nameOrId | null)`, `openTerminal(nameOrId)`, `runCommand(nameOrId, line)` (resolves when
the command finished), `fitView()`, `showTab(tabId)`.

## Folder map

| Path | Role |
|---|---|
| `NetLab.tsx` | Root: creates the per-mount state, the clock driver, the context; lays out `Workspace` + phone `Sheet`. |
| `types.ts`, `index.ts` | Public props / handle / tab types; public exports (component, hooks, selectors, messages). |
| `state/uiStore.ts` | UI state of one workspace (vanilla zustand store per mount): tool, selection, cable flow, panel, animation mode… |
| `state/actions.ts` | Everything the learner can do (tap device / link / canvas, place, cable, delete, power, step, handle methods). Checks permissions, confirms, explains errors in Spanish. |
| `state/simStore.ts` | `useSimSelector` / `useSimVersion`: `useSyncExternalStore` on `sim.subscribe` + `sim.version`. |
| `state/selectors.ts` | Pure view models read from the simulator (`selectDeviceNode`, `selectLink`, `selectInterfaceRows`, `selectPorts`, `selectPortChoices`…) and `shallowEqual` / `deepEqual`. |
| `state/clock.ts`, `state/useSimClock.ts` | Clock maths (`frameAdvance`, speeds, `formatSimTime`) and the rAF driver (`useClockDriver`, `useSimClock`, `stepVisible`). |
| `state/sessions.ts` | One console session per device (`createConsoleSession`), alive while the workspace is mounted. |
| `state/messages.ts` | All Spanish texts for machine codes: cable names, connect errors, link-down reasons, drop reasons. |
| `state/context.tsx` | `NetLabContext` (`useNetLab()`), `useUi(selector)`, LED registry. |
| `canvas/` | `Canvas` (SVG, pan/zoom, fit / reveal, overlays), `DeviceNode`, `DeviceIcon`, `LinkLine`, `Legend`, `Overlays` (empty state, storm notice, frame card), `geometry.ts` (pure). |
| `anim/` | `queue.ts` (pure re-timing of frames), `PacketLayer.tsx` (imperative SVG layer), `describe.ts` (step captions). |
| `panel/` | `Panel` (tabs), `tabs.tsx` (built-in tab registry), `SummaryTab`, `PhysicalTab`, `CliTab`, `LinkTab`, `SelectionActions`. |
| `toolbar/` | `NetToolbar`, `FlowBanner` / `StepBanner`, `DevicePalette`, `PortPicker`. |

## State: who owns what

* **Network data lives only in the simulator.** Components read it with `useSimSelector(sim, selector, isEqual, deps)`;
  the selector runs once per `sim.version` and the component re-renders only when `isEqual` reports a change.
  Selectors return fresh objects (never references into `sim.state`, which is mutated in place). Changes go through
  the simulator API (`sim.moveDevice`, `sim.connect`, `sim.setPower`…), normally via `state/actions.ts`.
* **UI state lives in the per-mount store** (`useUi((s) => s.tool)`), so two workspaces on a page never interfere.
* **Per-frame things never go through React**: the virtual time (`SimTime` writes to the DOM), travelling packets
  and LED blinks (`PacketLayer`, LED registry), device drags (throttled to one `sim.moveDevice` per frame).
* **Console sessions** are cached per device in `state/sessions.ts`; scrollback and history belong to the
  terminal controller of each session (`getTerminalController(session)` in `src/terminal`), so switching devices,
  tabs or closing the panel loses nothing. Sessions are closed when their device is removed or the workspace unmounts.

### Clock

`useClockDriver(sim, running, speed)` calls `sim.advance(elapsed × speed)` on every animation frame; `frameAdvance`
clamps one frame to `MAX_FRAME_MS` and restarts after the tab was hidden, so a background tab never jumps ahead.
`useSimClock(sim)` is the self-contained variant (own play / pause / speed / `step()`) for screens that drive a
simulator without the workspace. `stepVisible(sim)` is "Siguiente": it calls `sim.step()` until something a
person can see happened.

### Animation

`PacketQueue` (pure, tested) receives `frame-tx` / `frame-drop` / `storm` events and re-times them on the real clock:

* `'realtime'` ("Tiempo real"): each frame is a fixed-length pulse; frames of one conversation are chained hop by hop.
* `'step'` ("Paso a paso"): the clock is paused, `actions.step()` runs one visible step and everything it emitted
  travels together, then stays parked at its destination until the next step.

At most `maxActive` shapes exist; the overflow raises the storm flag (the canvas shows a notice instead).
`PacketLayer` draws from `queue.frame(now)` inside its own rAF loop, which sleeps when idle. With reduced motion the
shapes do not travel: the link flashes and the protocol label sits at its middle. Tapping a shape or a drop mark opens
the inspection card (`uiStore.inspect`).

## Layout and gestures

* **Phone** (`compact`): two-row toolbar; the panel is a non-modal bottom sheet with three snap points
  (`SHEET_SNAPS`: peek, half, full). Focusing the terminal input raises it to full height; a new selection brings it
  back down; flows that need taps on the canvas (move, cable from a device or port) close it.
* **Tablet**: two-row toolbar, panel docked at the bottom. **Desktop**: one-row toolbar, panel docked on the right.
  "Ampliar el panel" (`uiStore.panelWide`) enlarges the dock, e.g. for 80-column CLI output.
* **View**: `CanvasView` (`fit`, `centre`, `reveal`, `refitIfUntouched`) is registered by `Canvas`. After a fit the
  view is "pristine" until the learner pans or zooms; a pristine view is fitted again whenever the visible area
  changes (dock opens / grows, phone sheet moves, rotation). Otherwise the selected device is just kept in sight.
* Links are straight, fan out when several join the same two devices (`pairSlots`), and curve around a device that
  sits on their straight path (`detourBend` → `selectLinkBend`), so no cable is hidden behind a node. `LinkLine` and
  `PacketLayer` build the same `linkGeometry`, and `pointAlong` follows the curve.
* Every action has a tap path. Dragging a device is an enhancement (`usePointerDrag`); "Mover" then a tap does the
  same. A second finger always turns the gesture into a pinch zoom: a device drag in progress is cancelled and the
  device returns to where it was.

## How to add a panel tab

Built-in tab for the selected device (GUI config forms, live tables, packet inspector…):

1. Write the component under `panel/`. Read the network with `useSimSelector` and act through `useNetLab()`
   (`sim`, `actions`, `permissions`, `compact`, `revealFaults`).
2. Add an entry to `deviceTabs()` in `panel/tabs.tsx`:

   ```tsx
   { id: 'config', label: 'Config', icon: 'Settings', scope: 'device',
     render: ({ deviceId, permissions }) => (deviceId ? <ConfigTab deviceId={deviceId} readOnly={!permissions.canConfigure} /> : null) },
   ```

   Use `flush: true` when the content manages its own scrolling and padding (terminals, tables).
3. `store.getState().setPanelTab('config')` or `handle.showTab('config')` activates it.

Hosts add tabs at run time through `panelTabs` (same shape). A `'global'` tab is also shown with nothing selected
and keeps the panel available; the render function receives `PanelTabContext`.

The panel for a selected cable is `LinkTab`; `tabsFor()` in `panel/Panel.tsx` decides which tabs a selection gets.

## How to add a canvas tool

1. Add the id to `Tool` in `state/uiStore.ts` (and any state its flow needs, reset in `cancelFlow` / `setTool`).
2. Add its button in `toolbar/NetToolbar.tsx` (`toolButton(id, icon, label)`), gated by a permission if needed.
3. Implement what a tap means in `tapDevice` / `tapLink` / `tapCanvas` of `state/actions.ts`.
4. If the flow has several steps, describe the current step in `toolbar/FlowBanner.tsx` with a way to cancel.
5. Optional cursor / highlight: `data-tool` on the `<svg>` and `data-target` on nodes are styled in `canvas/Canvas.module.css`.

Quick one-shot actions on the selection (no mode) go in `panel/SelectionActions.tsx` instead.

## Other extension points

* New device kind or icon: `visualKind()` in `state/selectors.ts` and `canvas/DeviceIcon.tsx`.
* New link state or cable look: `selectLink()` (state), `LinkLine.tsx` + `Canvas.module.css` (`data-state`, `data-cable`), `Legend.tsx`.
* New kernel error or reason code: add its Spanish text in `state/messages.ts`.
* Frame colours: `data-proto` rules in `Canvas.module.css` (shared by packets, chips and the legend).

## Verifying

```sh
npx tsc --noEmit 2>&1 | grep "src/features/netlab"
npx vitest run src/features/netlab          # geometry (incl. detours), animation queue, clock maths, selectors, UI store
```

Browser checks live outside the repo in `.scratch/netlab/` (git-ignored): `main.tsx` mounts a demo topology
(`?empty`, `?loop`, `?loop&stp`, `?lab`, `?readonly`, `?step`, `?hidefaults`), `serve.sh` starts Vite on port 5231
without HMR, `check.cjs`, `explore.cjs`, `explore2.cjs` and `keyboard.cjs` drive the UI by taps at 360×640 (touch), 768×1024 and
1280×800 (plus a 640×360 landscape phone, where the panel docks on the right because the screen is short).

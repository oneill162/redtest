# Network simulation kernel (`src/sim/core`)

A deterministic discrete-event simulator of Ethernet/IPv4 networks. It implements the `Simulator` contract of
`src/sim/api.ts` over the state model of `src/sim/types.ts`.

Design rule: **no special cases**. A wrong VLAN, a missing return route, a native-VLAN mismatch or a loop without
spanning tree fail because the same forwarding code that makes a healthy network work produces that failure.
Nothing uses `Math.random`, `Date.now` or real timers: everything happens on the virtual clock (`advance` / `step`).

```ts
import { topology, pingFrom } from '@/sim';

const sim = topology()
  .device('R1', 'router-4g').device('SW1', 'switch-24').device('PC1', 'pc')
  .link('R1:g0/0', 'SW1:g0/1').link('PC1:eth0', 'SW1:fa0/1')
  .ip('R1:g0/0', '192.168.1.1/24')
  .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
  .build();                                   // saves IOS startup-configs and lets spanning tree converge
pingFrom(sim, 'PC1', '192.168.1.1').received; // 4
```

## Files

| File | Role |
|---|---|
| `index.ts`, `factory.ts` | `createSimulator`, `loadSimulator`, `simulatorFactory`, re-exports |
| `simulator.ts` | `NetworkSimulator`: the public API (topology, configure, power, persistence) |
| `kernel.ts` | `Kernel`: clock + event queue, per-device volatile memory, **reconcile**, module plumbing, timers, power |
| `catalog.ts` | Device models, `defaultConfig(modelId)`, default `SimOptions` |
| `names.ts` | `resolveInterfaceName`, `shortInterfaceName` |
| `l1.ts` | Carrier, speed/duplex, faults, the wire (`transmit` → `arrive`) |
| `l2.ts` | VLAN classification, MAC table, flooding, port security, storm containment, BPDU guard, CDP-style warnings |
| `stp.ts` | Spanning tree per VLAN as a graph computation + port state timers |
| `l3.ts` | Interface state, routing table/FIB, ARP (incl. proxy ARP), IPv4 input/forward/output, hooks, ICMP |
| `transport.ts` | UDP sockets, simplified TCP, listeners derived from config |
| `traffic.ts` | `ping`, `traceroute`, `tcpProbe`, `httpGet`, `resolveName`, DHCP entry points |
| `packets.ts` | Wire formats and `summarizeFrame` (the `FrameSummary` with its layer breakdown) |
| `hooks.ts` | **The module API** (types only) |
| `modules/*.ts` | Registered modules: `hostfw`, `acl`, `nat`, `dhcp`, `dns`, `http`, `ospf` (placeholders except `http`) |
| `builder.ts` | `topology()` fluent builder, `parsePortRef`, `ensureInterface` |
| `testing.ts` | `runTask`, `pingFrom`, `settle`, `collectEvents`, `traceLines` |

## State: config, runtime, memory

* `device.config` — what people configure. Changed only through `sim.configure(id, mutate)`.
* `device.runtime` — operational state, JSON-serializable: ports, `interfaces` (status of every configured
  interface), MAC/ARP tables, `routes`, STP views, logs, `injectedRoutes`, `modules` (module-private state).
* `Kernel.memOf(deviceId)` (`DeviceMem`) — volatile, **not** serialized: L3 interface list, FIB, pending ARP
  queues, sockets, TCP connections, flood/flap detectors. Rebuilt by reconcile; lost on power-off, load and fork.
* `state.engine` — id counters, per-link loss counters, CDP warning times and **module timers**.

### Reconcile

Every mutating API call ends in `Kernel.reconcile()`, which derives everything from config + topology, in order:

1. clear err-disable on ports the administrator shut down (`shutdown` / `no shutdown` recovery);
2. **links** (`reconcileLinks`): carrier, negotiated speed/duplex, `downReason`; emits `link-state`;
3. **BPDU guard** (may err-disable a port → the pass restarts);
4. **MAC tables**: static/sticky/secure entries from config, purge of dynamic entries that no longer make sense;
5. **spanning tree** (`computeStp`): roles for every (switch, port, VLAN), states move towards them;
6. **interfaces** (`reconcileInterfaces`): status of physical ports, subinterfaces, SVIs, loopbacks; syslog lines;
7. **routes** (`reconcileRoutes`): connected/local, static (recursive resolution, administrative distance),
   default gateway, DHCP default route, module-injected routes → `runtime.routes` and the FIB;
8. CDP-style warnings (native VLAN / duplex mismatch);
9. **modules**: listeners registered by modules are dropped, then every module's `reconcile(ctx, device)` runs for
   every powered device, then `onInterfaceChange` for interfaces whose up/up state changed.

It is idempotent (a second run changes nothing and emits nothing) and linear in the size of the network.
Code running inside an event asks for a pass with `requestReconcile()`; it runs right after the current event.

### Clock and events

`Kernel.schedule(delayMs, fn, traffic)` pushes a closure on a binary heap ordered by (time, insertion order).
`advance(ms)` runs everything up to `now + ms`; `step()` runs the next instant and returns the events it emitted.
`traffic = true` marks user-visible work: `hasPendingTraffic()` is true while any such event is pending.
Housekeeping uses named ticks (`ensureTick`): `l1` (intermittent faults), `mac` and `arp` (aging), `stp`
(listening → learning → forwarding), `cdp` (periodic warnings).

`version` increases (and `subscribe` listeners run) once per API call / `advance` in which something observable
changed. Pure passage of time does not bump it: a UI that shows the clock should read `sim.now` itself.

## Event flow of a frame

`PC1 ping → switch → router → PC2`:

1. `traffic.ping` → `ipSend` (l3): `local-out` hooks → route lookup in the FIB → `egress` hooks → `l3Transmit`.
2. No ARP entry: the packet is queued, an ARP request is broadcast (retry every 500 ms, 3 tries, then the queued
   packets fail with host unreachable). ARP replies are unicast; entries expire after `arpTimeoutMs`.
3. `l2Output` → `transmit` (l1): checks carrier, updates tx counters and `lastTxAt`, decides deterministic loss
   (degraded cable, duplex mismatch), emits **`frame-tx`** and schedules `arrive` after `linkDelayMs`.
4. `arrive`: emits **`frame-rx`** (or `frame-drop` when lost / link went down), updates rx counters, → `portInput`.
5. Switch port (`switchInput`): `ingressVlan` (access/trunk/native/allowed) → STP state → port security → MAC
   learning → hop budget → `bridgeForward` (known unicast to one port, otherwise flood inside the VLAN; the SVI of
   the VLAN, if up, receives frames for its MAC and broadcasts). `egressTag` decides tagged/untagged per port.
6. Routed port (`routedPortInput`): picks the subinterface by 802.1Q tag → `l3Input` (destination MAC check) →
   ARP or `ipInput`.
7. `ipInput`: `ingress` hooks → local? (`local-in` hooks → ICMP/UDP/TCP/raw handler) : routing device? →
   `forward`: route lookup (no route → ICMP net unreachable) → TTL check (→ ICMP time exceeded) → `forward`
   hooks → TTL-1 → `egress` hooks → `l3Transmit` (ARP, …) and the frame goes back to step 3.
8. The echo reply travels the same way in reverse. ICMP errors are ordinary packets: no route back, no error.

Every drop goes through `Kernel.drop`, which emits `frame-drop` with a `DropReason` and an English detail.

## Behaviour notes (what is modelled, and how)

* **Layer 1** — link up only when both devices are powered, both ports enabled and not err-disabled, the cable
  matches the port media, there is no `cut`, and (with `strictCabling`) the copper cable type is right. Speed is
  the highest common one unless hard-set (both hard-set and different → down). Duplex: forced-vs-auto leaves the
  auto end at half → `duplexMismatch`, 15 % deterministic loss + error counters. `degraded`: 35 % loss.
  `intermittent`: down during the last 30 % of every `intermittentPeriodMs`. Loss uses a hash of
  (link id, n-th frame on that link): traffic elsewhere cannot change the pattern.
* **Spanning tree** is computed centrally — no BPDUs travel. Endpoints (switch, port, VLAN) are joined into segments
  with the same `egressTag`/`ingressVlan` functions the data path uses; a switch with STP disabled is transparent.
  Classic vector iteration yields root/designated/alternate roles. Timers: `stpForwardDelayMs` per phase (pvst),
  `stpRapidDelayMs` total (rapid-pvst), PortFast = immediate. A topology change flushes dynamic MACs of the VLAN.
* **Storm containment** — with STP off a loop really floods. Three brakes: `stormHopBudget` switches per frame,
  a per-switch flood limiter (300 floods / 100 ms, then `storm-control` drops + `%STORM_CONTROL-3-FILTERED`), and
  `storm` events. MAC flapping is logged (`%SW_MATM-4-MACFLAP_NOTIF`).
* **Routing** — connected/local routes only for up/up interfaces with an address; longest prefix; administrative
  distance (floating statics); recursive next hops (never through the default route); exit-interface-only routes
  (they work on Ethernet because IOS routers answer **proxy ARP**); `defaultGateway` for hosts, L2 switches and
  Linux boxes. Hosts never forward (`ipRouting` false → `not-for-me`).
* **TCP** — SYN, SYN-ACK, ACK, optional server greeting or one request/response, FIN. Closed port → RST
  (`refused`); silence → SYN retransmitted at 1 s and 3 s, then `timeout`. Listening ports come from config
  (`derivedTcpListeners`) plus `ctx.listenTcp`.
* **Power** — off wipes runtime, memory and timers; on boots instantly: IOS loads `startupConfig` or factory
  defaults (so the hostname goes back to `Router`/`Switch`), Linux keeps its config.

Deliberate simplifications: no BPDU/CDP frames on the wire; a native-VLAN mismatch leaks traffic (no PVID
inconsistency blocking); packets wait in the ARP queue instead of being dropped (no `.!!!!`); no ICMP redirects,
fragmentation or IPv6; boot takes no time; a fork/load loses frames in flight and open sockets.

## Persistence

* `serialize()` deep-copies `state` (JSON). `loadSimulator(snapshot)` copies it again, fills what is missing
  (options, engine counters, runtime of hand-written snapshots) and runs a reconcile.
* `fork()` = load of the current state with the same module list: an independent simulator at the same virtual
  time. MAC/ARP tables, STP states (including half-finished listening/learning timers), routes and module state
  are in `runtime`, so they come along; a validator can ping in the fork at once.
* **How timers survive.** Nothing in the event queue is serializable, so nothing important lives only there:
  STP transitions are `nextAt` fields in port runtime, aging uses `learnedAt`, flapping derives from `now`, and
  module timers are records in `state.engine.timers` (`{ deviceId, module, name, at, periodMs, payload }`).
  The `Kernel` constructor re-arms all of them from state. Periodic module timers keep their phase (`at` is
  absolute virtual time).

## Module (hook) API

A module is a plain object implementing `SimModule` (`hooks.ts`). Built-ins are listed in `modules/index.ts`;
extra ones can be passed for tests: `createSimulator(options, { modules: [myModule] })` or
`topology(options, { modules: [myModule] })`.

**Modules are shared by every simulator instance (the live one and all forks).** Never keep state in module-level
variables: use `ctx.moduleState(deviceId, moduleId, init)` (stored in `device.runtime.modules[moduleId]`,
serialized, wiped on power-off). All callbacks receive the `KernelContext` of the instance that calls them.

### Callbacks

| Member | When |
|---|---|
| `init(ctx)` | once per simulator instance (create, load, fork), before the first reconcile |
| `reconcile(ctx, device)` | end of every reconcile, for every powered device. Register listeners here; keep it idempotent and cheap |
| `onInterfaceChange(ctx, device, iface, up)` | an L3 interface changed its up/up state |
| `onDeviceDown(ctx, device)` | device powered off or removed (its module state and timers are already gone) |
| `onTimer(ctx, timer)` | one of the module's persistent timers expired |
| `onClearTable(ctx, device, table)` | `sim.clearTable()` |
| `resolveName`, `dhcpRenew`, `dhcpRelease`, `listeningPorts` | delegated parts of the public API (see `hooks.ts`) |

### Packet hooks

`hooks: { ingress?, 'local-in'?, forward?, 'local-out'?, egress? }`, each `(ctx, pkt) => verdict`.
`order: { ingress: 50 }` positions the hook inside its stage (lower first, default 100; ties by registration order).

| Stage | Runs | Known in `pkt` |
|---|---|---|
| `ingress` | packet arrived on an L3 interface, before the local/forward decision | `inInterface` |
| `local-in` | packet is for this device, before ICMP/UDP/TCP | `inInterface` |
| `forward` | transit packet, after route lookup and TTL check, TTL not yet decremented | `inInterface`, `outInterface`, `nextHop` |
| `local-out` | packet generated by this device, before the egress hooks | — (`origin: 'local'`) |
| `egress` | last step before ARP/transmit (transit and local packets) | `outInterface`, `nextHop`, `inInterface` for transit |

Verdicts: `undefined`/`{ action: 'pass' }`; `{ action: 'rewrite', packet }` (a modified **copy**; later hooks and
routing see it — a destination rewritten at `ingress` is routed to its new address);
`{ action: 'drop', reason, detail, respond? }` (emits `frame-drop`; `respond` = `'none'` (default, silent),
`'tcp-reset'` or `'icmp-<net|host|port|protocol|admin-prohibited>'`); `{ action: 'consume' }`.
A drop of a locally generated packet is reported to the sender synchronously (`SendResult` `filtered`,
ping status `send-failed`). Packets a device sends to its own addresses skip the hooks.
Built-in order: `ingress` acl 50 → nat 100; `egress` nat 100 → acl 150 (the IOS order of operations).

### Kernel services (`KernelContext`)

* Views: `now`, `state`, `options`, `getDevice`, `interfaces(deviceId)`, `getInterface`, `lookupRoute`,
  `isLocalAddress`.
* Sockets: `listenUdp(deviceId, port, module, handler, { name?, acceptAnyDestination? })`,
  `listenTcp(deviceId, port, module, { name, app?, banner?, onRequest? })`,
  `handleIpProtocol(deviceId, 'ospf', module, handler)` — all three must be called from `reconcile` (they are
  dropped before each pass, so a listener exists exactly while the config says so);
  `openUdpSocket(deviceId, handler, onError?)` — ephemeral client socket, independent of reconcile.
* Sending: `sendUdp(deviceId, { dst, srcPort, dstPort, app?, info?, data?, sizeBytes?, src?, ttl? }, opts)` and
  `sendIp(deviceId, { dst, protocol, payload, src?, ttl? }, opts)` with
  `opts = { traceId?, outInterface?, dstMac?, background? }`. Broadcast/multicast destinations and interfaces
  without an address need `outInterface`. `background: true` keeps control-plane chatter out of
  `hasPendingTraffic()`.
* Timers: `setTimer({ deviceId, module, name, delayMs, periodMs?, payload?, background? })` (persistent, re-arming
  an existing name replaces it), `cancelTimer`, `getTimer`; `after(delayMs, fn, { background? })` (volatile).
* Routes: `setRoutes(deviceId, owner, routes)` replaces what `owner` offers (`source`, `distance`, `metric`,
  `nextHop` and/or `interface`); they compete with static routes by distance and are resolved like them.
* Misc: `moduleState`, `log`, `emit`, `touch`, `newTraceId`, `requestReconcile`, `createTask`.

### Worked example

A module that (1) refuses ICMP crossing routers named `FW*`, (2) counts a heartbeat per router every second and
(3) serves a UDP echo on port 7 where a `tcpListeners` entry called `echo` is enabled. `hooks.test.ts` exercises
exactly these mechanisms.

```ts
import type { SimModule } from '@/sim';

interface DemoState { beats: number }

export const demoModule: SimModule = {
  id: 'demo',
  order: { forward: 60 },
  hooks: {
    forward: (_ctx, pkt) =>
      pkt.device.config.hostname.startsWith('FW') && pkt.packet.protocol === 'icmp'
        ? { action: 'drop', reason: 'acl-denied', detail: 'demo: ICMP not allowed through', respond: 'icmp-admin-prohibited' }
        : undefined,
  },
  reconcile(ctx, device) {
    // persistent periodic timer: created once, survives serialize/load/fork, dies with the device's power
    if (device.kind === 'router' && !ctx.getTimer(device.id, 'demo', 'beat')) {
      ctx.setTimer({ deviceId: device.id, module: 'demo', name: 'beat', delayMs: 1000, periodMs: 1000 });
    }
    // listener that exists only while the configuration asks for it
    if (device.config.services.tcpListeners.some((l) => l.name === 'echo' && l.enabled)) {
      ctx.listenUdp(device.id, 7, 'demo', (msg) => {
        ctx.sendUdp(device.id,
          { dst: msg.packet.src, srcPort: 7, dstPort: msg.datagram.srcPort, info: 'echo reply', data: msg.datagram.data, sizeBytes: msg.datagram.sizeBytes },
          { traceId: msg.traceId });
      }, { name: 'echo' });
    }
  },
  onTimer(ctx, timer) {
    const state = ctx.moduleState<DemoState>(timer.deviceId, 'demo', () => ({ beats: 0 }));
    state.beats++;
    ctx.touch(); // runtime changed: let React-side observers know
  },
};
```

With it, a ping through `FW1` ends as `{ status: 'unreachable', detail: 'admin-prohibited', from: <FW1 address> }`
and the trace shows a `frame-drop` (`acl-denied`) followed by the ICMP error travelling back.

## Test helpers

```ts
import { topology, runTask, pingFrom, settle, collectEvents, traceLines } from '@/sim';

const sim = topology().device(/* … */).build();
const rec = collectEvents(sim);                      // { events, clear(), stop() }
const res = pingFrom(sim, 'PC1', '10.0.0.2', { count: 1 });          // advances the clock until the ping ends
const probe = runTask(sim, sim.tcpProbe(sim.findDevice('PC1')!.id, '10.0.0.2', 22));
settle(sim);                                          // advance until no user traffic is in flight
console.log(traceLines(rec.events).join('\n'));       // "4150 tx dev2:eth0>dev1:FastEthernet0/1 #1/1 ARP Who has …"
```

Kernel tasks expose `settled` and `result`, so validators can stay synchronous:
`const t = fork.ping(id, target); fork.advance(10_000); t.result`. Promises (`task.promise`) resolve on the
microtask after the clock reaches the relevant event.

Suites (`npx vitest run src/sim/core`): `names`, `l1`, `l2`, `stp`, `l3`, `transport`, `lifecycle`
(power, serialize/load, fork, determinism), `hooks` (module API), `builder`.

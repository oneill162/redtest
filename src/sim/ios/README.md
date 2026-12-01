# IOS-style command line (`src/sim/ios`)

The command line of the simulated routers and switches. Someone who learns on it should feel at home on real
equipment: same modes and prompts, same abbreviation rules, same `?` help, same error messages with the caret
marker and the same `show` layouts. The platform name in `show version` is generic (no vendor trademarks).

The CLI owns **no configuration**. Every command reads `device.config` / `device.runtime` and writes through
`sim.configure()`, so the graphical editor and the terminal always agree, and a change made in one shows up in
`show running-config` of the other at once.

```ts
import { createConsoleSession } from '@/sim/console';          // what UI and shells use
import { applyIosConfig, runIosCommand, showRunningConfig } from '@/sim/ios';

const session = createConsoleSession(sim, id);                   // ShellSession for <Terminal>
applyIosConfig(sim, id, 'hostname R1\ninterface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown');
await runIosCommand(sim, id, 'show ip interface brief');         // text a validator can inspect
showRunningConfig(sim, id);                                      // canonical listing, "!" … "end"
```

## Public API (`index.ts`, a contract with the rest of the app)

| Export | What it does |
|---|---|
| `createIosSession(sim, deviceId, options)` | Interactive `ShellSession`. `options.via`: `'console'` (default) or `'vty'` (remote login, with `user` / `from`). Normally obtained through `createConsoleSession`. |
| `applyIosConfig(sim, deviceId, text)` | Applies text as if pasted in global configuration mode. Returns `ConfigError[]` (`{ line, text, message }`, 1-based line, IOS message) and keeps going after an error. Never blocks on a question. |
| `showRunningConfig(sim, deviceId)` | The running configuration as text (no "Building configuration..." header). `''` for non-IOS devices. |
| `runIosCommand(sim, deviceId, lines)` | Runs privileged-EXEC lines (separated by `\n`) without a terminal and resolves with what they printed. Clock-driven commands (`ping`) resolve as the virtual clock advances. Confirmations take their default answer. |

`applyIosConfig` treats a text that contains a `version` line (every `show running-config` listing does) as a
start-up file: interfaces without a `shutdown` line come up, as when a device boots from it. Hand-written snippets
behave as a paste: write `no shutdown` where you want it.

## Architecture

```
index.ts          public API
session.ts        IosSession: login, prompt, history, console messages, power, nested telnet/ssh sessions
runner.ts         one line → tree of the mode → parse → handler; output modifiers; help; completion; applyText; runBatch
grammar.ts        the declarative grammar and THE engine (parse, errors, help, completion)
argtypes.ts       typed arguments: A.B.C.D, numbers, words, free text, VLAN lists, MACs, ports, interface names/ranges
context.ts        CliContext (what handlers receive), output sinks, BatchHost
registry.ts       volatile per-device facts: lines in use (show users), software clock (clock set)
types.ts          modes, Env, Args, Cli, Host
util.ts           text layout, VLAN lists, type 7 / "type 5" encodings, clock formats, named ports
commands/exec.ts    user + privileged EXEC (show tree, ping, traceroute, telnet, ssh, copy, reload, clear…)
commands/config.ts  global configuration
commands/iface.ts   interface / interface range / subinterface
commands/sub.ts     vlan, line, router ospf, dhcp pool
commands/acl.ts     numbered and named access lists
show/config.ts      running-config renderer (pure: DeviceConfig → text)
show/*.ts           one pure function per show command (View → text)
testkit.ts          FakeIO, seat(), run(), campusNetwork() for the suites
```

### The grammar and its single engine

A mode is a list of `Node`s built with two functions:

```ts
kw('shutdown', 'Shutdown the selected interface', handler)                       // keyword
arg('address', ipv4, 'IP address', arg('mask', ipv4, 'IP subnet mask', handler)) // typed argument
```

* children are further nodes; a **handler** among the parts means "`<cr>` is accepted here";
* options: `{ when: (env) => boolean }` (availability: device class, privilege, kind of interface selected),
  `{ hidden: true }` (accepted, never offered), `{ set: { key: value } }` (flags stored in the arguments),
  `{ lazy: () => Node[] }` (recursive tails such as `ping … repeat … size …`);
* optional parts are simply alternative children; `no` and `default` are keywords whose children are the same
  tree built with `no = true` (handlers look at `a.has('no')`).

From that one description `grammar.ts` derives everything, so no command implements any of it by hand:

| Behaviour | Rule |
|---|---|
| Abbreviation | A keyword matches by unique prefix, case-insensitive; an exact match beats longer keywords (`ip` vs `ipv6`). Arguments are tried alongside keywords and the parser backtracks. |
| `% Ambiguous command:  "sh i"` | Several keywords share the prefix and no argument fits. |
| `% Incomplete command.` | The line ended where no `<cr>` is accepted, or in the middle of a multi-token argument. |
| `% Invalid input detected at '^' marker.` | The caret goes under the first character that rules out every keyword and argument at that point (`show ip rxute` → under `x`; `interface g0/9` → under `9`). The deepest failure of all alternatives wins. It is indented by the length of the prompt the line was typed after. |
| `sho?` | Words that complete the one being typed, on one line. |
| `show ?` | Every possible next token with its description (arguments first, keywords sorted), `<cr>` when the command may end, and `\|  Output modifiers` after any complete `show`. |
| Tab | Completes the last word when exactly one keyword (or interface type) matches; otherwise nothing, as on IOS. |

Interface names go through `src/sim/core/names.ts` (`resolveInterfaceName`), so `g0/0`, `gi 0/0`,
`GigabitEthernet0/0.10`, `vlan 10` and `lo0` mean the same everywhere in the app.

A line typed in a submode that only exists in global configuration is run from there (`interface g0/1` typed in
`(config-router)#`), as IOS does. A lone unknown word in EXEC is taken as a host name (see below).

### Sessions

`IosSession` implements `ShellSession` (`instantHelp: true`, `contextHelp`, `complete`, `interrupt`,
`onPromptChange`, `closed`).

* **Console**: with no login configured it opens in user EXEC. With `login` + a password, or `login local`, the
  prompt stays empty after "Press RETURN to get started."; the first RETURN prints the MOTD and
  "User Access Verification" and the session asks through `io.readLine` (`Username: `, `Password: ` masked),
  three attempts. `exit` / `logout` return to that state.
* **vty** (`via: 'vty'`): the first question is the session's *prompt* (`Username: ` or `Password: `) so that a
  proxying client can ask it with its own `readLine` (masked for passwords) and hand the answer to `execute`;
  every further question (password after the user name, retries) is asked by the session itself through
  `io.readLine`. `user` (ssh) skips the user-name question. With `login` and no vty password the banner is
  "Password required, but none set" and the session is born `closed`. Three failures close it (`closed = true`,
  `denied = true`). `exit` / `logout` / losing power set `closed`: whoever proxies the session detaches then.
  Reachability and `transport input` are the caller's business (`sim.tcpProbe`; the kernel derives the listening
  ports from the configuration).
* **Power**: while the device is off the prompt is empty and every line answers with the (Spanish) platform
  notice; nothing is accepted. When power returns — also after `reload` — the session is back in user EXEC and
  the boot text is printed.
* **Console messages**: `log` events of the device are printed on console sessions (on vty only after
  `terminal monitor`) with the IOS timestamp. While a command runs they are held back and printed when it ends,
  so they never cut a command's output in two.
* **Nested sessions**: `telnet` / `ssh` check reachability with `sim.tcpProbe`, obtain the remote shell with
  `createConsoleSession(sim, res.deviceId, { via: 'vty', user, from })`, drive its login (reading credentials
  masked), then attach it: prompt, help, completion, Ctrl+C and every line go to the remote shell until it
  reports `closed` (the older `isClosed()` of the Linux shell is honoured too). It works towards any device,
  IOS or Linux, and nests (R1 → R2 → SW1).

### Configuration text

`show/config.ts` renders `DeviceConfig` in canonical IOS order: services, hostname, enable, DHCP, name
resolution, users, spanning tree and VLANs, SSH, interfaces (loopbacks, ports with their subinterfaces, SVIs),
`router ospf`, default gateway, NAT, static routes, access lists, banner, lines. The same function prints
`startup-config` from the NVRAM copy.

Round trip (tested for every feature): the listing applied with `applyIosConfig` to a factory-default device of
the same model reproduces the same listing and the same `DeviceConfig`. Two things are deliberately not in the
listing, as on real equipment: RSA keys (`crypto key generate rsa` must be run again) and anything that is not
configuration (tables, counters, the clock).

Passwords are kept in clear in `DeviceConfig`. `service password-encryption` only changes how they print
(real type 7, which also loads from real configurations). Secrets print as `secret 5 $1$…`: a reversible
stand-in for the MD5 hash that this CLI can read back; a hash pasted from real equipment is kept verbatim and
matches no password.

## How to add a command

1. **Pick the tree**: `commands/exec.ts` (EXEC, `show`), `config.ts` (global), `iface.ts`, `sub.ts`, `acl.ts`.
2. **Write the handler**: `(c, a) => …`. Read state from `c.device`, change it only inside `c.configure((cfg) => …)`,
   print with `c.print` / `c.write`, reject with `c.error('% …')` (that is what `applyIosConfig` reports).
   Honour `a.has('no')` when the node is also registered under `no`. Return a promise only if the command
   waits on the clock (`c.host.track(task).promise`, `c.host.sleep(ms)`) or on the terminal (`c.ask`, `c.confirm`).
3. **Add the node** with `kw` / `arg` and the right `when` (see `commands/common.ts`: `SWITCH`, `ROUTER`, `L3`,
   `L3SWITCH`, `PRIV`, `ON_L2_PORT`, `ON_ROUTED`…). Help, abbreviation, errors and completion come for free.
4. **If it stores something new**, add an optional field to the contract (`src/sim/types.ts`, additive only),
   print it in `show/config.ts` at its canonical position, and make sure the printed line parses back.
5. **Test it**: state changed, line in the running-config, `no` form, `expectRoundTrip` (`config.test.ts`); for a
   show command, the exact text on `campusNetwork()` (`show.test.ts`).

A new `show` is a pure function `(view) => string` in `show/*.ts` plus one `kw(…, out((c) => fn(c)))` line.

## Supported commands

`no` forms exist for everything below unless noted. R = router, S2 = layer-2 switch, S3 = multilayer switch.

**EXEC** — `enable` (secret or password, three attempts), `disable`, `exit`, `logout`, `configure [terminal]`,
`ping HOST [repeat N] [size N] [timeout N] [source ADDRESS|INTERFACE]` (and the extended dialogue),
`traceroute HOST`, `telnet HOST [PORT]`, `ssh [-v 1|2] -l USER HOST`, `copy running-config startup-config`,
`copy startup-config running-config`, `write [memory|erase|terminal]`, `erase startup-config`, `reload`,
`clear mac address-table dynamic`, `clear arp-cache`, `clear ip nat translation *`, `clear ip dhcp binding *`,
`clear counters`, `clear logging`, `clear port-security all|sticky|dynamic [interface X]`,
`clock set hh:mm:ss DAY MONTH YEAR`, `terminal length N`, `terminal [no] monitor`, `undebug all`.

**show** — `running-config [interface X]`, `startup-config`, `version`, `ip interface brief`,
`interfaces [X]`, `interfaces description`, `interfaces status` (S), `interfaces trunk` (S),
`interfaces [X] switchport` (S), `vlan [brief]` (S), `mac address-table [dynamic | interface X | vlan N]` (S),
`spanning-tree [vlan N]` (S), `port-security [interface X | address]` (S), `ip route [A.B.C.D]`, `arp`,
`ip arp`, `protocols`, `ip protocols`, `ip ospf neighbor`, `ip ospf interface brief`, `ip dhcp binding`,
`ip dhcp pool`, `access-lists [NAME]`, `ip access-lists [NAME]`, `ip nat translations`, `ip nat statistics` (R),
`cdp neighbors [detail]`, `users`, `history`, `clock`, `logging`, `ip ssh`, `hosts`, `privilege`, `sessions`.
Every `show` accepts `| include`, `| exclude`, `| begin` and `| section` with a regular expression.

**Global configuration** — `hostname`, `enable secret|password`, `service password-encryption`,
`banner motd` (one line or several, any delimiter), `ip domain-lookup`, `ip domain-name`, `ip name-server`,
`ip host`, `username NAME [privilege N] secret|password X`, `crypto key generate rsa [general-keys] [modulus N]`,
`crypto key zeroize rsa`, `ip ssh version 2`, `cdp run`, `interface X`, `interface range …`,
`default interface X`, `vlan LIST` (S), `spanning-tree mode pvst|rapid-pvst` (S),
`spanning-tree vlan LIST [priority N | root primary|secondary]` (S), `ip routing` (R, S3),
`ip route NET MASK (NEXTHOP | INTERFACE [NEXTHOP]) [DISTANCE]` (R, S3), `ip default-gateway`, `router ospf N`
(R, S3), `ip dhcp excluded-address`, `ip dhcp pool NAME`, `service dhcp`, `access-list N …` (1-99, 100-199),
`ip access-list standard|extended NAME`, `ip nat inside source static …`, `ip nat pool`,
`ip nat inside source list ACL pool NAME | interface IF [overload]` (R), `line console 0`, `line vty A [B]`,
`do …`, `exit`, `end` (also `^Z`).

**Interface** — `description`, `ip address A M`, `ip address dhcp`, `shutdown`, `speed`, `duplex`,
`ip helper-address`, `ip access-group NAME in|out`, `ip nat inside|outside` (R), `ip ospf cost | priority |
hello-interval | dead-interval`, `encapsulation dot1Q N [native]` (subinterfaces), `switchport` / `no switchport`
(S3), `switchport mode access|trunk|dynamic auto|desirable`, `switchport access vlan N`,
`switchport trunk native vlan N`, `switchport trunk allowed vlan LIST | add | remove | except | all | none`,
`switchport trunk encapsulation dot1q` (S3), `switchport nonegotiate`,
`switchport port-security [maximum N | violation shutdown|restrict|protect | mac-address [sticky] [H.H.H]]`,
`spanning-tree portfast`, `spanning-tree bpduguard enable|disable`, `spanning-tree cost N`,
`spanning-tree port-priority N`.

**Submodes** — vlan: `name`. line: `password`, `login [local]`, `transport input ssh|telnet|all|none` (vty),
`exec-timeout M [S]`, `logging synchronous`. router ospf: `router-id`, `network A WILDCARD area N`,
`passive-interface X | default`, `default-information originate`, `redistribute static [subnets]`.
dhcp pool: `network A [MASK | /N]`, `default-router`, `dns-server`, `domain-name`, `lease D [H [M]] | infinite`.
access list: `[SEQ] permit|deny …` (host / any / wildcard, `tcp`/`udp` ports with `eq gt lt neq range` and named
ports, `established`), `remark`, `no SEQ`.

Filler lines of real listings (`version`, `boot-start-marker`, `ip classless`, `ip cef`, `service timestamps`,
`spanning-tree extend system-id`, `line aux 0`…) are accepted silently so that pasted configurations load.

## Known differences from real IOS

* **Stored, behaviour pending the kernel modules**: OSPF, DHCP server, DNS lookups, ACL filtering and NAT keep
  their configuration and print whatever runtime state the kernel modules write (`ospfNeighbors`, `dhcpLeases`,
  `aclHits`, `natTable`); until those modules exist the tables are empty with the right headers. One OSPF
  process per device.
* **ping**: the first echo to a new neighbour is not lost to ARP (the kernel queues it): `!!!!!`, not `.!!!!`.
  ICMP unreachables are not rate-limited: `UUUUU`, not `U.U.U`. A destination with no route still costs the
  timeout per probe and shows `.`.
* **traceroute**: one round-trip time per hop, printed three times. With no route at all a single `* * *` line is
  printed instead of thirty.
* **No paging**: `terminal length` is accepted and ignored; there is no `--More--`.
* **Console without login** opens straight in user EXEC (a real console waits for RETURN first).
* **Lines**: `line vty 0 4` and `line vty 5 15` share one configuration; `exec-timeout` and
  `logging synchronous` are stored and shown, sessions never expire. Privilege levels are 1 and 15 only; no AAA.
* **Switch ports**: a port nobody typed `switchport mode` on is shown as `dynamic auto` (flag
  `switchport.modeExplicit` in the contract) but DTP is not simulated: it works as an access port.
  `switchport port-security` therefore asks for `switchport mode access` first, as on real switches.
* **Banners**: only `banner motd` is stored (`login` / `exec` are accepted and discarded).
* **Secrets** print in a simulator-specific `$1$…` form (see above); real type-5 hashes cannot be verified.
* **Listings** omit defaults a real device would print (`ip cef`, `ip classless`, `line aux 0`, `!` padding…).
  `show interfaces` rates are always 0 and counters come from the kernel's per-port counters.
* **Help** is only available at the end of the line, and `show ip interface` exists only as `brief`.
* **Output modifiers** use JavaScript regular expressions (the common IOS patterns behave the same) and are
  only available on `show` (also after `do`).
* **Clock**: starts at `*00:00:00 UTC Mon Mar 1 1993`; `clock set` and the list of logged-in lines are volatile
  (not part of the saved network).
* Not implemented: `debug`, `show tech-support`, IPv6, VTP, EtherChannel, HSRP, EIGRP/RIP, `aaa`, `archive`,
  file systems other than the two configuration files.

## Tests (`npx vitest run src/sim/ios`)

| Suite | Covers |
|---|---|
| `grammar.test.ts` | Tokenizer, abbreviation, ambiguity, incomplete, caret position, both help forms, completion — on a synthetic grammar and on real devices; device-type restrictions |
| `session.test.ts` | Every mode and prompt, `do`, `end`, enable, console and vty logins, power, console messages, host-name lookup of unknown words, history |
| `config.test.ts` | Each configuration family: simulator state, running-config lines, `no` forms, validation messages and the round trip; full canonical listings |
| `show.test.ts` | Every show command against `campusNetwork()` with the expected text; port security and err-disable; output modifiers |
| `exec.test.ts` | ping and traceroute against the virtual clock (progress, Ctrl+C), save / erase / reload, clear commands, `applyIosConfig`, `runIosCommand` |
| `remote.test.ts` | telnet and ssh router → router → switch → Linux, refusals and time-outs, and Linux PC → router/switch with the real sessions on both sides |

All of them drive sessions through `FakeIO` (`testkit.ts`) and advance the virtual clock; no real timers,
`Date.now` or `Math.random` anywhere in this folder.

# Linux shell (`src/sim/linux`)

The shell of the simulated PCs and servers: a Debian/Ubuntu-flavoured bash with the commands learners use to
configure, test and troubleshoot a network. Output layouts and error texts are English and copied from the real
tools; learner-facing help (`help`, `COMMAND --help`, `man`) is Spanish with technical terms in English.

Public entry points (everything else is the extension API below):

```ts
import { createHostSession, runHostCommand } from '@/sim/linux';

const session = createHostSession(sim, deviceId, { via: 'console' });   // ShellSession for <Terminal>
const { output, exitCode } = await runHostCommand(sim, deviceId, 'ip -br addr');   // as root, for validators
await runHostCommand(sim, id, 'ping -c 2 10.0.0.1', { driveClock: true });          // advances the clock itself
```

`createConsoleSession` (`src/sim/console.ts`) already routes Linux devices here. Remote logins (`via: 'vty'`) start
at a `login:` / `password:` exchange; console sessions start logged in as `admin` and fall back to `login:` after `exit`.

## Files

| File | Role |
|---|---|
| `types.ts` | `LinuxOsState`, `HostAdapter`, `LinuxCommand`, `CommandContext`, `ShellHandle`, `FilesystemPort`, `UnitBackend` |
| `state.ts` | `defaultOsState()`, `createOsApi(adapter)` (reads/writes `device.config.os` through `sim.configure`) |
| `adapter.ts` | `createSimAdapter(sim, deviceId)`: the `HostAdapter` over the simulator |
| `registry.ts` | `registerCommand`, `getCommand`, `listCommands`, `setFilesystemPort`, `registerUnitBackend` |
| `parser.ts` | tokenizer + AST: quotes, escapes, `$(…)`, `\| && \|\| ; &`, redirections |
| `shell.ts` | `LinuxShell`: expansion, pipelines, redirections, dispatch, history, user stack, Ctrl+C |
| `session.ts` | `LinuxSession` (login, prompt, banner, Tab completion), `createHostSession`, `runHostCommand` |
| `identity.ts`, `fmt.ts`, `netutil.ts`, `helptext.ts` | distro constants and `strftime`, text helpers, interface/route views, help rendering |
| `commands/*.ts` | one file per command family; `commands/index.ts` imports them all (this registers them) |
| `testkit.ts` | test helpers: `fakeIO`, `exec` (drives the virtual clock), `referenceNetwork`, `sessionOn` |

## Architecture

**State.** `LinuxOsState` is plain JSON stored in `device.config.os` (so it is saved with labs, copied by `fork()`
and survives power cycles). It is created lazily on the first `os.update()`; `os.get()` always returns a complete
object (defaults fill what is missing). **Network configuration is never duplicated there**: interfaces, default
gateway, static routes, name servers, hosts, services and the firewall live in `DeviceConfig` and are read/written
through `ctx.host` (`HostAdapter`). The hostname is `config.hostname`.

```
LinuxOsState {
  version: 1
  users[] / groups[]        root (locked) and admin (password "admin", groups adm cdrom sudo dip plugdev lxd)
  env                       default environment copied into every session (PATH, LANG, TERM, SHELL)
  history[user]             command history (oldest first, max 1000)
  sudoTimestamps[user]      virtual ms of the last sudo password (valid 15 virtual minutes)
  knownHosts[user]          hosts accepted by ssh
  lastLogin[user]           for the "Last login:" banner
  sysctl                    keys with no network effect (stored only)
  units[name]               { enabled?, activeSince? } for the network-service units
  httpDaemon                'nginx' | 'apache2': what the http service is called in ss/curl/systemctl
  fs? processes? packages? disks? cron?   reserved slots, typed `unknown` until their owner defines them
  extensions?               free namespaced storage (ufw logging lives here)
}
```

Add data lazily so old saved labs keep loading: `ctx.os.update((s) => { s.fs ??= createFs(); })`. Never mutate the
object returned by `os.get()`.

**Host adapter** (`HostAdapter`). Everything the shell needs from outside: `now()`, `device()` (read-only live view),
`configure()`, `findDevice()`, `findDeviceByAddress()`, `peer(port)` (console cables), `ping/traceroute/tcpProbe/httpGet/
resolveName/dnsQuery/dhcpRenew/dhcpRelease/listeningPorts/clearArp`, `openSession()`, `power()`, `subscribe()`.
`createSimAdapter` implements it on the simulator; a fake one can drive the shell standalone later. `dnsQuery` answers
`dig/nslookup/host` (DNS only, never `/etc/hosts`, optional `@server`) by resolving on a `sim.fork()` configured that way,
so the learner's configuration is never touched.

**Everything runs on the virtual clock.** Commands `await` simulator tasks (`task.promise`); nothing uses real timers,
`Date.now` or `Math.random`. Wall-clock time shown by `date`/`uptime`/logs is `EPOCH_MS + sim.now` (2025-01-15 09:00 UTC at
time 0). The UI (or a test) advances the clock; `runHostCommand(..., { driveClock: true })` does it for validators.

**Command registry.**

```ts
registerCommand({
  name: 'mycmd',
  summary: 'una línea en español',                 // shown by `help` and `man`
  usage: 'mycmd [-v] destino',
  help: `OPCIONES\n  -v  detalle\n\nEJEMPLOS\n  mycmd -v 10.0.0.1`,   // Spanish body: --help and man
  category: 'network',                              // network | system | shell | files | text | admin
  path: '/usr/sbin',                                // for `which` (default /usr/bin)
  needsRoot: { message: 'mycmd: Permission denied' },   // optional blanket rule; commands may also test ctx.isRoot
  async run(ctx) {
    ctx.stdout.print('hola');                       // stderr is ctx.stderr; ctx.stdout.write() adds no newline
    const target = ctx.argv[1];                     // argv[0] is the command name
    const res = await ctx.host.ping(target, { count: 1 }).promise;
    return res.received ? 0 : 1;                    // exit code ($?)
  },
  complete: ({ argv, current, host }) => host.device().config.hosts.map((h) => h.name),   // Tab candidates
});
```

then `import './mycmd'` from `commands/index.ts`. `CommandContext` gives `argv`, `stdin` (`null` when nothing was
piped), `stdout`/`stderr` writers, `io` (`readLine({ prompt, mask })`, `openEditor`, `clear`), `user`, `isRoot`, `env`,
`os` (state API), `host` (adapter), `signal` (aborted by Ctrl+C), `shell` (`ShellHandle`: variables, cwd, history, `execArgv`,
`pushUser`, `requestExit`, `onInterrupt`) and `interactive` (stdout is the terminal). Long-running commands should stop on
`ctx.signal` (and register `ctx.shell.onInterrupt(fn)` if they own the terminal, as `ssh` and `ping` do) and still print
their summary. `commands/util.ts` has `parseOpts` (getopt-like) and `badOption`. Helper conventions: root-only operations
print the real message (`RTNETLINK answers: Operation not permitted`, `ERROR: You need to be root to run this script`,
`Failed to start x.service: Interactive authentication required.`) and exit with the real code.

**Shell language.** Quotes and escapes, `$VAR`, `${VAR:-x}`, `$?`, `$(cmd)` and backticks, `~`, `;`, `&&`, `||`, pipes
(stdout text of one command becomes `ctx.stdin` of the next, stage by stage), `VAR=value cmd`, redirections
`> >> < 2> 2>&1 &>` (only `/dev/null`, `/dev/stdout`, `/dev/stderr` until a `FilesystemPort` exists), history
(`!!`, `!n`, `!-n`, `!prefix`, per user, lines starting with a space are not recorded), `sudo` (password once through
`io.readLine({ mask: true })`, 15 virtual minutes; `-i -s -u -k -l -n -v`), `su`, `exit`/`logout`. Not supported: background jobs
(`&` explains why), heredocs, subshells, `if/for/while`, arithmetic, aliases, functions.

**Sessions and remote logins.** `LinuxSession` is a state machine (`login-user` → `login-pass` → `ready` → `closed`).
`ssh`, `telnet` and `screen` obtain the remote session through `host.openSession()` (= `createConsoleSession`, `via: 'vty'`
or `'console'`) and **proxy** it with `proxySession` (`commands/remote.ts`): prompt by prompt, `io.readLine` →
`session.execute`. The proxy masks input when the remote prompt ends in `password:`, forwards Ctrl+C to the remote
session's `interrupt()`, and detects the end of the remote session with `session.isClosed()` (Linux) or, for CLIs that do
not offer it, by `exit/logout/quit` typed at a top-level prompt (`Router>` / `Router#`). A serial console is left with
`~.` + Enter. IOS sessions are expected to authenticate themselves when `via` is `'vty'` (a prompt ending in `Password:`).

**Tab completion.** `session.complete(line)`: command names for the first word and after `| ; && ||` and `sudo`;
otherwise the command's own `complete()` (interface names, subcommands, known hosts), plus `FilesystemPort.completePath`.

## What is modelled (and what is not)

Networking commands: `ip` (addr/link/route/neigh, `-br -4 -o -s -c`, VLAN subinterfaces), `ifconfig`, `route`, `arp`, `netstat`,
`ss`, `hostname`, `hostnamectl`, `ping`, `traceroute`, `tracepath`, `nc`, `telnet`, `ssh`, `screen`/`minicom`, `curl`, `wget`, `dig`,
`nslookup`, `host`, `getent`, `resolvectl`, `dhclient`, `sysctl`, `ufw`, `systemctl`/`service` (ssh, nginx/apache2 = `services.http`,
bind9 = `services.dns`, isc-dhcp-server = `dhcpServer`), plus `uname whoami id groups date uptime reboot/poweroff echo env export
unset history clear exit which type pwd help man sudo su` and minimal `grep head tail wc`. `true`/`false` are hidden helpers.

Deliberate simplifications (the simulator's data model decides):

* One IPv4 address per interface: `ip addr add` on an interface that already has one **replaces** it and says so. No IPv6
  configuration (link-local addresses are derived from the MAC for display). No secondary addresses, MTU, static ARP.
* `ip route add default via G` sets `config.defaultGateway`; other routes go to `config.staticRoutes`.
* `ip link set X up/down` = `shutdown`. `dhclient` sets `dhcpClient` and calls `sim.dhcpRenew` (the DHCP/DNS kernel modules were
  placeholders when this was written: the suites use stand-in modules, see `services.test.ts`).
* `dig @server` is honoured through a fork; record types other than A answer NOERROR/empty.
* `ufw` rules map 1:1 to `config.firewall.rules` (profiles such as `OpenSSH` become port rules; `limit` = allow). The
  kernel's `hostfw` module enforces them once implemented; until then only the configuration changes (tests assert that).
* `ping` waits 2 s (not 10 s) for the last reply and prints nothing for lost packets, exactly like Linux. Without `-c` it
  runs until Ctrl+C. `traceroute` waits 1 s per hop and prints the same RTT for the three probes.
* Console sessions start logged in as `admin` / `admin`; root is locked (use `sudo -i`). Lab authors can change users in the
  OS state.

## Notes for the filesystem + users + text-commands phase

Plug in with `setFilesystemPort(port)` (`FilesystemPort` in `types.ts`) from your module and build the tree in `os.fs`.
Once a port is registered the shell already uses it for:

* redirections `> >> <` (currently they print "redirección a archivos no disponible todavía"), see `LinuxShell.applyRedirects`;
* glob expansion of unquoted `*?[` words (`expandGlob`) in `LinuxShell.expandWord`;
* Tab completion of paths (`completePath`, in `LinuxSession.complete`);
* `curl -o/-O`, `wget` and `grep/head/tail/wc` with file arguments (`commands/http.ts`, `commands/text.ts`).

To do on your side:

* Register `cd` (use `ctx.shell.setCwd(path)`; the prompt already shows `~` / relative paths from `shell.cwd()`), and re-register
  `pwd` if it needs to normalise. Replace `commands/text.ts` (`grep head tail wc`) with the full versions: re-registering a
  name overrides it; delete the old file and its import in `commands/index.ts`. Their stdin contract (`ctx.stdin === null` ⇒ not piped) stays.
* Users and permissions: `os.users` / `os.groups` already exist with the passwords the login and `sudo`/`su` check; add
  `useradd/passwd/chmod/chown/...`, `/etc/sudoers` (see `isSudoer` in `state.ts`: today membership of group `sudo`), and
  make `FilesystemPort` calls honour `caller.user`. `ssh`/login home directories come from `LinuxUser.home`.
* `/etc/hosts`, `/etc/resolv.conf`, `/etc/network/interfaces`, `/etc/netplan` and `sysctl -p` can be generated from / applied to
  `DeviceConfig` (hosts, nameServers, interfaces) when the files exist; `sysctl -p` currently refuses.
* `nano` / `vi` / `less` / `cat`: use `ctx.io.openEditor`. `man` already uses it read-only.
* Keep `history`, `sudoTimestamps`, etc. in `LinuxOsState`; add your data as new optional fields (`fs`) with lazy defaults.

## Notes for the system-administration phase

* **systemd:** `commands/systemctl.ts` is backend based. Register a `UnitBackend` (`registerUnitBackend`) for generic units kept in
  `os.units` (`find/apply/list`); `systemctl`, `service` and `list-units` dispatch over every backend (first `find` that
  answers wins). The built-in backend maps ssh, nginx/apache2, bind9, isc-dhcp-server to `config.services`.
  `UnitRecord.enabled/activeSince` are per unit name. `journalctl` is not implemented.
* **Processes:** `ss -p`, `netstat -p` and `systemctl status` print fixed PIDs/process names (`collectListeners` in
  `commands/sockets.ts`, `NET_UNITS` in `systemctl.ts`); when `os.processes` exists, derive them from it. Add `ps/top/kill`.
* **Power:** `reboot/poweroff/shutdown` call `host.power()`; Linux keeps `config` (including `os`) across the cycle. Boot-time
  actions (start enabled units, `fsck`, RAID assembly) can hook into `LinuxSession`/`createHostSession` creation or a kernel
  module; today services follow `config.services`, not `units[].enabled`.
* **Packages, disks/RAID, cron:** reserved slots `os.packages`, `os.disks`, `os.cron`. `apt`/`dpkg` should flip the
  service availability (a service that is not installed has no unit), `lsblk/fdisk/mdadm` read `os.disks`.
* Use `ctx.shell.pushUser`/`execArgv` for `sudo -u`, `runuser`, `su -c`; the user stack is in `LinuxShell`.
* Root-only checks: use `needsRoot` or test `ctx.isRoot` and print the tool's own message; look at `ufw.ts`/`systemctl.ts`.

## Tests

`npx vitest run src/sim/linux`. Suites: `parser`, `shell` (language, sudo, history, completion, `runHostCommand`, state
serialisation), `net` (ip/ifconfig/route/arp/hostname/identity), `traffic` (ping/traceroute while advancing the clock, Ctrl+C),
`services` (ss/netstat, systemctl, ufw, sysctl, dhclient, DNS tools, curl/wget/nc), `remote` (ssh/telnet to Linux, to an IOS
stand-in, serial console). Tests drive sessions through `fakeIO` (scripted `readLine` answers: it throws when a command asks
for an answer you did not provide) and `exec(sim, session, line, io)`, which advances the virtual clock until the command
finishes. For `ssh`/`telnet`/`screen` the script includes the lines typed in the remote shell, in order.

/** dhclient: DHCP client (through sim.dhcpRenew / dhcpRelease). */
import { ifaceNames, listIfaces } from '../netutil';
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { badOption, parseOpts } from './util';

function xid(ctx: CommandContext, iface: string, salt: number): string {
  let h = salt + ctx.host.now();
  for (let i = 0; i < iface.length; i++) h = (Math.imul(h, 31) + iface.charCodeAt(i)) >>> 0;
  return `0x${(h >>> 0).toString(16).padStart(8, '0')}`;
}

function banner(ctx: CommandContext): void {
  ctx.stdout.print('Internet Systems Consortium DHCP Client 4.4.1');
  ctx.stdout.print('Copyright 2004-2018 Internet Systems Consortium.');
  ctx.stdout.print('All rights reserved.');
  ctx.stdout.print('For info, please visit https://www.isc.org/software/dhcp/');
  ctx.stdout.print('');
}

async function dhclientCmd(ctx: CommandContext): Promise<number> {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'rv1dqnx46', values: 'sp' });
  if (parsed.error) return badOption(ctx, parsed.error);
  const name = parsed.rest[0] ?? listIfaces(ctx.host).find((i) => !i.loopback && !i.parent)?.name;
  if (!name) {
    ctx.stderr.print('No broadcast interfaces found - exiting.');
    return 1;
  }
  const iface = listIfaces(ctx.host).find((i) => i.name === name && !i.loopback);
  if (!iface) {
    ctx.stderr.print(`Cannot find device "${name}"`);
    return 1;
  }
  const verbose = parsed.flags.has('v');
  const out = ctx.stdout;
  const id = xid(ctx, name, 1);
  if (parsed.flags.has('r')) {
    if (verbose) banner(ctx);
    const client = ctx.host.device().runtime.dhcpClients[name];
    if (client?.address) out.print(`DHCPRELEASE of ${client.address} on ${name} to ${client.server ?? '255.255.255.255'} port 67 (xid=${id})`);
    ctx.host.dhcpRelease(name);
    ctx.host.configure((cfg) => {
      const ifc = cfg.interfaces.find((i) => i.name === name);
      if (ifc) ifc.dhcpClient = true;
    });
    return 0;
  }
  const hadStatic = !iface.dynamic && iface.address !== undefined;
  const hadFlag = !!ctx.host.device().config.interfaces.find((i) => i.name === name)?.dhcpClient;
  ctx.host.configure((cfg) => {
    const ifc = cfg.interfaces.find((i) => i.name === name);
    if (ifc) ifc.dhcpClient = true;
  });
  if (verbose) {
    banner(ctx);
    out.print(`Listening on LPF/${name}/${iface.mac}`);
    out.print(`Sending on   LPF/${name}/${iface.mac}`);
    out.print('Sending on   Socket/fallback');
  }
  out.print(`DHCPDISCOVER on ${name} to 255.255.255.255 port 67 interval 3 (xid=${id})`);
  const task = ctx.host.dhcpRenew(name);
  const onAbort = (): void => task.cancel();
  ctx.signal.addEventListener('abort', onAbort);
  const res = await task.promise;
  ctx.signal.removeEventListener('abort', onAbort);
  if (res.ok && res.address) {
    const client = ctx.host.device().runtime.dhcpClients[name];
    const server = client?.server ?? '0.0.0.0';
    const lease = client?.leaseExpiresAt !== undefined ? Math.max(1, Math.round((client.leaseExpiresAt - ctx.host.now()) / 1000)) : 86400;
    out.print(`DHCPOFFER of ${res.address} from ${server}`);
    out.print(`DHCPREQUEST for ${res.address} on ${name} to 255.255.255.255 port 67 (xid=${id})`);
    out.print(`DHCPACK of ${res.address} from ${server} (xid=${id})`);
    out.print(`bound to ${res.address} -- renewal in ${Math.floor(lease / 2)} seconds.`);
    return 0;
  }
  out.print(`DHCPDISCOVER on ${name} to 255.255.255.255 port 67 interval 6 (xid=${id})`);
  out.print(`DHCPDISCOVER on ${name} to 255.255.255.255 port 67 interval 13 (xid=${id})`);
  out.print('No DHCPOFFERS received.');
  out.print('No working leases in persistent database - sleeping.');
  if (hadStatic && !hadFlag) {
    ctx.host.configure((cfg) => {
      const ifc = cfg.interfaces.find((i) => i.name === name);
      if (ifc) delete ifc.dhcpClient;
    });
  }
  return 2;
}

registerCommand({
  name: 'dhclient',
  summary: 'pide una dirección IP por DHCP (DISCOVER, OFFER, REQUEST, ACK) o la libera con -r',
  usage: 'dhclient [-v] [-r] [interfaz]',
  category: 'network',
  path: '/usr/sbin',
  needsRoot: { message: "dhclient: Can't create /var/run/dhclient.pid: Permission denied", exitCode: 1 },
  help: `Muestra el intercambio DHCP: DISCOVER (busco servidor), OFFER (me ofrece una IP), REQUEST (la pido) y
ACK (confirmado). Si nadie responde ("No DHCPOFFERS received") revisa el cable, la VLAN y el servidor DHCP
(o el relay en el router).

OPCIONES
  -v   verbose (añade datos del cliente)    -r   libera la concesión (lease) actual

EJEMPLOS
  sudo dhclient -v eth0
  sudo dhclient -r eth0`,
  run: dhclientCmd,
  complete: ({ host }) => ifaceNames(host).filter((n) => n !== 'lo'),
});

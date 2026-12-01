/** Access lists: `access-list N …`, `ip access-list standard|extended NAME` and the entries of named-ACL mode. */
import type { AclAddress, AclConfig, AclEntry, AclPortMatch, DeviceConfig } from '../../types';
import { int, ipv4, port, text, word } from '../argtypes';
import { arg, kw, type Node } from '../grammar';
import type { CliContext } from '../context';
import type { Args, Cli, Handler } from '../types';
import { maskedByWildcard } from './common';

function addressNodes(side: 'src' | 'dst', what: string, standalone: boolean, next: () => (Node | Handler)[]): Node[] {
  const parts = (): (Node | Handler)[] => next();
  return [
    kw('any', `Any ${what} host`, { set: { [`${side}Any`]: true } }, ...parts()),
    kw('host', `A single ${what} host`, arg(`${side}Host`, ipv4, `${what[0]!.toUpperCase()}${what.slice(1)} address`, ...parts())),
    arg(`${side}Addr`, ipv4, `${what[0]!.toUpperCase()}${what.slice(1)} address`, ...(standalone ? parts() : []), arg(`${side}Wild`, ipv4, `${what[0]!.toUpperCase()}${what.slice(1)} wildcard bits`, ...parts())),
  ];
}

function portNodes(side: 'src' | 'dst', protocol: 'tcp' | 'udp', next: () => (Node | Handler)[]): Node[] {
  const one = (op: AclPortMatch['op'], help: string): Node => kw(op, help, { set: { [`${side}Op`]: op } }, arg(`${side}P1`, port(protocol), 'Port number', ...next()));
  return [
    one('eq', 'Match only packets on a given port number'),
    one('gt', 'Match only packets with a greater port number'),
    one('lt', 'Match only packets with a lower port number'),
    one('neq', 'Match only packets not on a given port number'),
    kw('range', 'Match only packets in the range of port numbers', { set: { [`${side}Op`]: 'range' } }, arg(`${side}P1`, port(protocol), 'Port number', arg(`${side}P2`, port(protocol), 'Port number', ...next()))),
  ];
}

function address(a: Args, side: 'src' | 'dst'): AclAddress {
  if (a.has(`${side}Any`)) return { any: true };
  if (a.has(`${side}Host`)) return { address: a.str(`${side}Host`), wildcard: '0.0.0.0' };
  const wildcard = a.has(`${side}Wild`) ? a.str(`${side}Wild`) : '0.0.0.0';
  if (wildcard === '255.255.255.255') return { any: true };
  return { address: maskedByWildcard(a.str(`${side}Addr`), wildcard), wildcard };
}

function ports(a: Args, side: 'src' | 'dst'): AclPortMatch | undefined {
  if (!a.has(`${side}Op`)) return undefined;
  const op = a.get<AclPortMatch['op']>(`${side}Op`)!;
  const list = [a.num(`${side}P1`)];
  if (op === 'range') list.push(a.num(`${side}P2`));
  return { op, ports: list.sort((x, y) => x - y) };
}

function entryFrom(a: Args, type: AclConfig['type']): Omit<AclEntry, 'seq'> {
  const entry: Omit<AclEntry, 'seq'> = {
    action: a.get<'permit' | 'deny'>('action')!,
    protocol: type === 'standard' ? 'ip' : a.get<AclEntry['protocol']>('protocol')!,
    src: address(a, 'src'),
    dst: type === 'standard' ? { any: true } : address(a, 'dst'),
  };
  const sp = ports(a, 'src');
  const dp = ports(a, 'dst');
  if (sp) entry.srcPort = sp;
  if (dp) entry.dstPort = dp;
  if (a.has('established')) entry.established = true;
  return entry;
}

function sameRule(x: Omit<AclEntry, 'seq' | 'remark'>, y: Omit<AclEntry, 'seq' | 'remark'>): boolean {
  const strip = (e: Omit<AclEntry, 'seq' | 'remark'>): string => JSON.stringify({ a: e.action, p: e.protocol, s: e.src, sp: e.srcPort, d: e.dst, dp: e.dstPort, e: !!e.established });
  return strip(x) === strip(y);
}

function findAcl(cfg: DeviceConfig, name: string): AclConfig | undefined {
  return cfg.acls.find((x) => x.name === name);
}

/** Type of the ACL a command addresses, or an error message when the name is already taken by the other type. */
function ensureAcl(cfg: DeviceConfig, name: string, type: AclConfig['type']): AclConfig {
  let acl = findAcl(cfg, name);
  if (!acl) cfg.acls.push((acl = { name, type, entries: [] }));
  return acl;
}

function target(c: Cli, a: Args): { name: string; type: AclConfig['type'] } {
  if (c.mode.id === 'acl' && !a.has('number')) return { name: c.mode.name, type: c.mode.type };
  const n = a.num('number');
  return { name: String(n), type: n >= 100 ? 'extended' : 'standard' };
}

const addEntry: Handler = (c, a) => {
  const { name, type } = target(c, a);
  const existing = findAcl(c.device.config, name);
  if (existing && existing.type !== type) {
    c.error('% Access-list type conflicts with prior definition');
    return;
  }
  const entry = entryFrom(a, type);
  const pending = (c as CliContext).pendingRemarks;
  if (a.has('no')) {
    c.configure((cfg) => {
      const acl = findAcl(cfg, name);
      if (acl) acl.entries = acl.entries.filter((e) => !sameRule(e, entry));
    });
    return;
  }
  if (a.has('seq') && existing?.entries.some((e) => e.seq === a.num('seq'))) {
    c.error('% Duplicate sequence number');
    return;
  }
  if (existing?.entries.some((e) => sameRule(e, entry))) return;
  c.configure((cfg) => {
    const acl = ensureAcl(cfg, name, type);
    const last = acl.entries.reduce((m, e) => Math.max(m, e.seq), 0);
    const full: AclEntry = { seq: a.has('seq') ? a.num('seq') : last + 10, ...entry };
    const remarks = pending.get(name);
    if (remarks?.length) full.remark = remarks.join('\n');
    acl.entries.push(full);
    acl.entries.sort((x, y) => x.seq - y.seq);
  });
  pending.delete(name);
};

const addRemark: Handler = (c, a) => {
  const { name, type } = target(c, a);
  const pending = (c as CliContext).pendingRemarks;
  if (a.has('no')) {
    pending.delete(name);
    c.configure((cfg) => {
      for (const e of findAcl(cfg, name)?.entries ?? []) {
        if (!e.remark) continue;
        const kept = e.remark.split('\n').filter((r) => r !== a.str('remark'));
        if (kept.length) e.remark = kept.join('\n');
        else delete e.remark;
      }
    });
    return;
  }
  if (!findAcl(c.device.config, name)) c.configure((cfg) => void ensureAcl(cfg, name, type));
  pending.set(name, [...(pending.get(name) ?? []), a.str('remark').slice(0, 100)]);
};

const removeSeq: Handler = (c, a) => {
  if (c.mode.id !== 'acl') return;
  const name = c.mode.name;
  if (!findAcl(c.device.config, name)?.entries.some((e) => e.seq === a.num('seq'))) {
    c.error('% Entry does not exist');
    return;
  }
  c.configure((cfg) => {
    const acl = findAcl(cfg, name);
    if (acl) acl.entries = acl.entries.filter((e) => e.seq !== a.num('seq'));
  });
};

/** `permit …` / `deny …` of a standard list. */
export function standardEntries(): Node[] {
  const tail = (): (Node | Handler)[] => [addEntry];
  return (['permit', 'deny'] as const).map((action) => kw(action, action === 'permit' ? 'Specify packets to forward' : 'Specify packets to reject', { set: { action } }, addressNodes('src', 'source', true, tail)));
}

/** `permit|deny <protocol> <source> [ports] <destination> [ports] [established]` of an extended list. */
export function extendedEntries(): Node[] {
  const protocols: [AclEntry['protocol'], string][] = [
    ['ip', 'Any Internet Protocol'],
    ['icmp', 'Internet Control Message Protocol'],
    ['tcp', 'Transmission Control Protocol'],
    ['udp', 'User Datagram Protocol'],
  ];
  const forProtocol = (protocol: AclEntry['protocol']): Node[] => {
    const l4 = protocol === 'tcp' || protocol === 'udp' ? protocol : undefined;
    const end = (): (Node | Handler)[] => [addEntry, ...(protocol === 'tcp' ? [kw('established', 'Match established connections', addEntry)] : [])];
    const afterDst = (): (Node | Handler)[] => [...end(), ...(l4 ? portNodes('dst', l4, end) : [])];
    const dst = (): Node[] => addressNodes('dst', 'destination', false, afterDst);
    const afterSrc = (): (Node | Handler)[] => [...dst(), ...(l4 ? portNodes('src', l4, dst) : [])];
    return addressNodes('src', 'source', false, afterSrc);
  };
  return (['permit', 'deny'] as const).map((action) =>
    kw(action, action === 'permit' ? 'Specify packets to forward' : 'Specify packets to reject', { set: { action } }, ...protocols.map(([p, help]) => kw(p, help, { set: { protocol: p } }, forProtocol(p)))),
  );
}

const remark = (): Node => kw('remark', 'Access list entry comment', arg('remark', text('LINE'), 'Comment up to 100 characters', addRemark));

/** `access-list <1-99|100-199> …` (global configuration). */
export function numberedAclNode(no: boolean): Node {
  const removeList: Handler = (c, a) => {
    const name = String(a.num('number'));
    (c as CliContext).pendingRemarks.delete(name);
    c.configure((cfg) => {
      cfg.acls = cfg.acls.filter((x) => x.name !== name);
    });
  };
  return kw(
    'access-list',
    'Add an access list entry',
    arg('number', int(1, 99), 'IP standard access list', no ? removeList : undefined, standardEntries(), remark()),
    arg('number', int(100, 199), 'IP extended access list', no ? removeList : undefined, extendedEntries(), remark()),
  );
}

/** `ip access-list standard|extended NAME` (child of `ip`). */
export function namedAclNode(no: boolean): Node {
  const enter =
    (type: AclConfig['type']): Handler =>
    (c, a) => {
      const name = a.str('name');
      const existing = findAcl(c.device.config, name);
      if (no) {
        (c as CliContext).pendingRemarks.delete(name);
        c.configure((cfg) => {
          cfg.acls = cfg.acls.filter((x) => !(x.name === name && x.type === type));
        });
        return;
      }
      if (existing && existing.type !== type) {
        c.error('% Access-list type conflicts with prior definition');
        return;
      }
      if (/^\d+$/.test(name)) {
        const n = Number(name);
        const ok = type === 'standard' ? (n >= 1 && n <= 99) || (n >= 1300 && n <= 1999) : (n >= 100 && n <= 199) || (n >= 2000 && n <= 2699);
        if (!ok) {
          c.error(`% Invalid access list name.`);
          return;
        }
      }
      if (!existing) c.configure((cfg) => void ensureAcl(cfg, name, type));
      c.setMode({ id: 'acl', name, type });
    };
  return kw(
    'access-list',
    'Named access-list',
    kw('standard', 'Standard Access List', arg('name', word('WORD'), 'Access-list name', enter('standard'))),
    kw('extended', 'Extended Access List', arg('name', word('WORD'), 'Access-list name', enter('extended'))),
  );
}

/** Commands of `(config-std-nacl)#` / `(config-ext-nacl)#`. */
export function aclModeNodes(type: AclConfig['type']): Node[] {
  const entries = type === 'standard' ? standardEntries : extendedEntries;
  return [
    ...entries(),
    arg('seq', int(1, 2147483647), 'Sequence Number', entries()),
    remark(),
    kw('no', 'Negate a command or set its defaults', { set: { no: true } }, entries(), remark(), arg('seq', int(1, 2147483647), 'Sequence Number', removeSeq)),
  ];
}

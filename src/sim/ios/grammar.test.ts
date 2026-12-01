import { describe, expect, it } from 'vitest';
import { topology } from '@/sim';
import { int, ipv4, text, word } from './argtypes';
import { arg, completeLine, errorText, helpText, kw, parse, tokenize, type Node } from './grammar';
import { invalidAt, seat } from './testkit';
import type { Env, Handler } from './types';

const env = {} as Env;
const ran: string[] = [];
const mark =
  (name: string): Handler =>
  () => {
    ran.push(name);
  };

/** A small grammar with every construct: keywords sharing prefixes, typed arguments, optional tails, hidden words. */
const TREE: Node[] = [
  kw(
    'show',
    'Show running system information',
    kw('interfaces', 'Interface status and configuration', mark('interfaces'), arg('n', int(1, 48), 'Port number', mark('interfaces-n'))),
    kw('ip', 'IP information', kw('route', 'IP routing table', mark('route'), arg('address', ipv4, 'Network to display', mark('route-address'))), kw('arp', 'IP ARP table', mark('arp'))),
    kw('inventory', 'Hardware inventory', { hidden: true }, mark('inventory')),
  ),
  kw('shutdown', 'Shutdown', mark('shutdown')),
  kw('description', 'Description', arg('text', text('LINE'), 'Up to 240 characters', mark('description'))),
  kw('hostname', 'Set name', arg('name', word('WORD'), 'Network name', mark('hostname'))),
  kw('exit', 'Exit', mark('exit')),
];

describe('tokenizer', () => {
  it('keeps the position of every word', () => {
    expect(tokenize('  sh  ip route ')).toEqual([
      { text: 'sh', start: 2, end: 4 },
      { text: 'ip', start: 6, end: 8 },
      { text: 'route', start: 9, end: 14 },
    ]);
  });
});

describe('parser', () => {
  const ok = (line: string) => {
    const res = parse(TREE, line, env);
    if (!res.ok) throw new Error(`${line}: ${res.error} at ${res.position}`);
    ran.length = 0;
    void res.run(env as never, res.args);
    return { name: ran[0], args: res.args };
  };
  const err = (line: string) => {
    const res = parse(TREE, line, env);
    if (res.ok) throw new Error(`${line}: parsed`);
    return { error: res.error, position: res.position };
  };

  it('accepts full keywords and any unique prefix, in any letter case', () => {
    expect(ok('show ip route').name).toBe('route');
    expect(ok('sho ip ro').name).toBe('route');
    expect(ok('sho ip r').name).toBe('route');
    expect(ok('SHOW IP ARP').name).toBe('arp');
    expect(ok('shu').name).toBe('shutdown');
    expect(ok('ex').name).toBe('exit');
  });

  it('prefers an exact keyword over longer ones that start the same way', () => {
    const tree = [kw('ip', 'IP', mark('ip')), kw('ipv6', 'IPv6', mark('ipv6'))];
    const res = parse(tree, 'ip', env);
    expect(res.ok && res.path[0]!.name).toBe('ip');
  });

  it('parses typed arguments and stores their values', () => {
    expect(ok('show interfaces 12').args.num('n')).toBe(12);
    expect(ok('sho ip route 10.1.2.3').args.str('address')).toBe('10.1.2.3');
    expect(ok('hostname R1').args.str('name')).toBe('R1');
    expect(ok('desc  Link to   core  ').args.str('text')).toBe('Link to   core');
  });

  it('reports an ambiguous abbreviation', () => {
    expect(err('sh')).toEqual({ error: 'ambiguous', position: 0 });
    expect(err('show i')).toEqual({ error: 'ambiguous', position: 5 });
    expect(errorText({ error: 'ambiguous', position: 5 }, 'show i', 3)).toBe('% Ambiguous command:  "show i"');
  });

  it('reports an incomplete command', () => {
    expect(err('show')).toEqual({ error: 'incomplete', position: 4 });
    expect(err('show ip')).toEqual({ error: 'incomplete', position: 7 });
    expect(err('hostname')).toEqual({ error: 'incomplete', position: 8 });
    expect(errorText({ error: 'incomplete', position: 7 }, 'show ip', 3)).toBe('% Incomplete command.');
  });

  it('puts the caret under the first character that cannot be right', () => {
    // unknown first word
    expect(err('xyz ip')).toEqual({ error: 'invalid', position: 0 });
    // a word that starts like a keyword: the caret goes where it stops matching
    expect(err('shaw ip route')).toEqual({ error: 'invalid', position: 2 });
    expect(err('show ip rxute')).toEqual({ error: 'invalid', position: 9 });
    // extra token after a complete command
    expect(err('show ip arp now')).toEqual({ error: 'invalid', position: 12 });
    // number out of range / not a number
    expect(err('show interfaces 99')).toEqual({ error: 'invalid', position: 16 });
    expect(err('show interfaces 1x')).toEqual({ error: 'invalid', position: 17 });
    // malformed address: caret under the first character that is not part of a dotted address
    expect(err('show ip route 10.0.0.x')).toEqual({ error: 'invalid', position: 21 });
    expect(err('show ip route 10.0.0.300')).toEqual({ error: 'invalid', position: 14 });
    expect(errorText({ error: 'invalid', position: 9 }, 'show ip rxute', 3)).toBe("            ^\n% Invalid input detected at '^' marker.");
  });

  it('accepts hidden keywords although help never offers them', () => {
    expect(ok('show inventory').name).toBe('inventory');
    expect(helpText(TREE, 'show ', env)).not.toContain('inventory');
  });
});

describe('context help', () => {
  it('"word?" lists the words that complete the one being typed', () => {
    expect(helpText(TREE, 'sh', env)).toBe('show  shutdown');
    expect(helpText(TREE, 'sho', env)).toBe('show');
    expect(helpText(TREE, 'show i', env)).toBe('interfaces  ip');
    expect(helpText(TREE, 'show ip r', env)).toBe('route');
    expect(helpText(TREE, 'q', env)).toBe('% Unrecognized command');
  });

  it('"command ?" lists every next token with its description, arguments first and <cr> when complete', () => {
    expect(helpText(TREE, '', env)).toBe(
      ['  description  Description', '  exit         Exit', '  hostname     Set name', '  show         Show running system information', '  shutdown     Shutdown'].join('\n'),
    );
    expect(helpText(TREE, 'show ip ', env)).toBe(['  arp    IP ARP table', '  route  IP routing table'].join('\n'));
    expect(helpText(TREE, 'show ip route ', env)).toBe(['  A.B.C.D  Network to display', '  <cr>'].join('\n'));
    expect(helpText(TREE, 'show interfaces ', env)).toBe(['  <1-48>  Port number', '  <cr>'].join('\n'));
    expect(helpText(TREE, 'show ip arp ', env)).toBe('  <cr>');
    expect(helpText(TREE, 'description ', env)).toBe('  LINE  Up to 240 characters');
    expect(helpText(TREE, 'description some text ', env)).toBe(['  LINE  Up to 240 characters', '  <cr>'].join('\n'));
  });

  it('answers like IOS when the line so far is wrong', () => {
    expect(helpText(TREE, 'show i ', env)).toBe('% Ambiguous command:  "show i"');
    expect(helpText(TREE, 'bogus ', env)).toBe('% Unrecognized command');
    expect(helpText(TREE, 'show ip arp extra ', env)).toBe('% Unrecognized command');
  });
});

describe('tab completion', () => {
  it('completes the last word when exactly one keyword matches, keeping what was typed before', () => {
    expect(completeLine(TREE, 'sho', env)).toBe('show ');
    expect(completeLine(TREE, 'sho ip ro', env)).toBe('sho ip route ');
    expect(completeLine(TREE, 'ho', env)).toBe('hostname ');
  });

  it('does nothing when the word is ambiguous, unknown or already followed by a space', () => {
    expect(completeLine(TREE, 'sh', env)).toBeNull();
    expect(completeLine(TREE, 'show i', env)).toBeNull();
    expect(completeLine(TREE, 'zz', env)).toBeNull();
    expect(completeLine(TREE, 'show ', env)).toBeNull();
    expect(completeLine(TREE, 'show inv', env)).toBeNull();
  });
});

describe('the engine on a real device', () => {
  const net = () => topology().device('R1', 'router-4g').device('SW1', 'switch-24').link('R1:g0/0', 'SW1:g0/1').ip('R1:g0/0', '192.168.1.1/24').build();

  it('runs the classic abbreviations', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    expect(await r1.run('sh ip int br')).toContain('Interface                  IP-Address      OK? Method Status                Protocol');
    await r1.run('conf t');
    expect(r1.prompt()).toBe('R1(config)#');
    await r1.run('int g0/1');
    expect(r1.prompt()).toBe('R1(config-if)#');
    await r1.run('ip add 10.0.0.1 255.255.255.0', 'no shut');
    const cfg = r1.sim.findDevice('R1')!.config.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!;
    expect(cfg.ipv4).toEqual({ address: '10.0.0.1', mask: '255.255.255.0' });
    expect(cfg.shutdown).toBe(false);
  });

  it('prints the three parser errors with the caret under the prompt-shifted column', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    expect(await r1.run('sh i')).toBe('% Ambiguous command:  "sh i"\n');
    expect(await r1.run('show ip')).toBe('% Incomplete command.\n');
    expect(await r1.run('show ip rxute')).toBe(invalidAt('R1#', 9));
    expect(await r1.run('show ip interface brief now')).toBe(invalidAt('R1#', 24));
    await r1.run('configure terminal', 'interface g0/0');
    expect(await r1.run('ip address 10.0.0.300 255.255.255.0')).toBe(invalidAt('R1(config-if)#', 11));
    expect(await r1.run('ip address 10.0.0.1')).toBe('% Incomplete command.\n');
    expect(await r1.run('shutdwn')).toBe(invalidAt('R1(config-if)#', 5));
  });

  it('rejects privileged commands in user EXEC as unknown input', async () => {
    const r1 = await seat(net(), 'R1');
    expect(await r1.run('show running-config')).toBe(invalidAt('R1>', 5));
    expect(await r1.run('configure terminal')).toBe(invalidAt('R1>', 0));
    expect(r1.session.contextHelp!('show ')).not.toContain('running-config');
  });

  it('offers help in both forms, including interface names and output modifiers', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    const help = (line: string) => r1.session.contextHelp!(line);
    expect(help('sho')).toBe('show');
    expect(help('co')).toBe('configure  copy');
    expect(help('show ip interface ')).toBe('  brief  Brief summary of IP status and configuration');
    expect(help('show ip interface brief ')).toBe(['  |     Output modifiers', '  <cr>'].join('\n'));
    expect(help('show interfaces ')).toBe(
      ['  GigabitEthernet  GigabitEthernet IEEE 802.3z', '  Loopback         Loopback interface', '  description      Show interface description', '  |                Output modifiers', '  <cr>'].join('\n'),
    );
    expect(help('show interfaces gigabitEthernet ')).toBe('  <0-0>  GigabitEthernet interface number');
    expect(help('show running-config | ')).toBe(
      ['  begin    Begin with the line that matches', '  exclude  Exclude lines that match', '  include  Include lines that match', '  section  Filter a section of output'].join('\n'),
    );
    expect(help('show running-config | i')).toBe('include');
    expect(help('show xyz ')).toBe('% Unrecognized command');
    await r1.run('conf t');
    expect(help('host')).toBe('hostname');
    expect(help('hostname ')).toBe("  WORD  This system's network name");
    expect(help('do sh')).toBe('show');
    await r1.run('interface g0/0');
    expect(help('ip address ')).toBe(['  A.B.C.D  IP address', '  dhcp     IP Address negotiated via DHCP'].join('\n'));
    expect(help('ip address 10.0.0.1 ')).toBe('  A.B.C.D  IP subnet mask');
    expect(help('ip address 10.0.0.1 255.0.0.0 ')).toBe('  <cr>');
    // a global command typed in a submode is still recognised
    expect(help('hostn')).toBe('hostname');
  });

  it('completes with Tab in every mode', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    const tab = (line: string) => r1.session.complete!(line);
    expect(tab('sh ip int b')).toEqual({ line: 'sh ip int brief ', candidates: [] });
    expect(tab('conf')).toEqual({ line: 'configure ', candidates: [] });
    expect(tab('co')).toEqual({ candidates: [] });
    expect(tab('show run | inc')).toEqual({ line: 'show run | include ', candidates: [] });
    expect(tab('show interfaces gig')).toEqual({ line: 'show interfaces GigabitEthernet ', candidates: [] });
    await r1.run('conf t', 'int g0/0');
    expect(tab('desc')).toEqual({ line: 'description ', candidates: [] });
    expect(tab('do sh ip ro')).toEqual({ line: 'do sh ip route ', candidates: [] });
    expect(tab('hostn')).toEqual({ line: 'hostname ', candidates: [] });
  });

  it('offers only what the device type has', async () => {
    const sim = net();
    const r1 = await seat(sim, 'R1', { enable: true });
    const sw = await seat(sim, 'SW1', { enable: true });
    expect(r1.session.contextHelp!('show ')).not.toMatch(/^ {2}vlan /m);
    expect(sw.session.contextHelp!('show ')).toMatch(/^ {2}vlan +VTP VLAN status$/m);
    // "v" could still be "version": the caret goes under the first character that rules every keyword out
    expect(await r1.run('show vlan brief')).toBe(invalidAt('R1#', 6));
    expect(await r1.run('show mac address-table')).toBe(invalidAt('R1#', 5));
    await r1.run('conf t');
    await sw.run('conf t');
    expect(await r1.run('vlan 10')).toBe(invalidAt('R1(config)#', 1));
    expect(await sw.run('router ospf 1')).toBe(invalidAt('SW1(config)#', 0));
    expect(await sw.run('ip route 0.0.0.0 0.0.0.0 10.0.0.1')).toBe(invalidAt('SW1(config)#', 3));
    await r1.run('int g0/0');
    expect(await r1.run('switchport mode access')).toBe(invalidAt('R1(config-if)#', 1));
    await sw.run('int fa0/1');
    expect(await sw.run('ip address 10.0.0.1 255.0.0.0')).toBe(invalidAt('SW1(config-if)#', 4));
    expect(await sw.run('no switchport')).toBe('% Incomplete command.\n');
  });
});

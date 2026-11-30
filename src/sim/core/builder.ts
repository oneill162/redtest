/**
 * Topology builder for tests and lab authors: describe a network in a few chained calls and get a `Simulator`.
 *
 *   const sim = topology()
 *     .device('R1', 'router-4g').device('SW1', 'switch-24').device('PC1', 'pc')
 *     .link('R1:g0/0', 'SW1:g0/1').link('PC1:eth0', 'SW1:fa0/1')
 *     .ip('R1:g0/0', '192.168.1.1/24')
 *     .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
 *     .build();
 *
 * Ports are written "HOSTNAME:interface" with the usual abbreviations (g0/0, fa0/1, vlan 10, g0/0.10, eth0).
 * Every call goes through the public API (`addDevice`, `connect`, `configure`), so the result is exactly what a
 * learner could have built by hand. Mistakes (unknown host, port in use…) throw immediately.
 */
import { parseCidr } from '@/lib/ipv4';
import type { Simulator } from '../api';
import type { CableType, DeviceConfig, DeviceId, InterfaceConfig, LinkFault, PortRef, SimOptions, StaticRoute } from '../types';
import { getModel } from './catalog';
import { createSimulator, type KernelSetup } from './factory';
import { resolveInterfaceName, sviVlanId } from './names';

/** "R1:g0/0" → `{ deviceId, port: 'GigabitEthernet0/0' }`. Throws when the host or the interface does not exist. */
export function parsePortRef(sim: Simulator, text: string): PortRef {
  const at = text.indexOf(':');
  if (at <= 0) throw new Error(`Bad port reference "${text}" (expected "HOST:interface")`);
  const dev = sim.findDevice(text.slice(0, at));
  if (!dev) throw new Error(`Unknown device in "${text}"`);
  const raw = text.slice(at + 1).trim();
  const model = getModel(dev.modelId)!;
  const port = model.ports.find((p) => p.name.toLowerCase() === raw.toLowerCase())?.name ?? resolveInterfaceName(model, raw);
  if (!port) throw new Error(`Unknown interface in "${text}"`);
  return { deviceId: dev.id, port };
}

/**
 * Returns the interface called `name` (canonical) in a config, creating SVIs, subinterfaces and loopbacks on
 * demand (enabled, like `interface Vlan10` does on IOS). Physical ports are never created.
 */
export function ensureInterface(config: DeviceConfig, name: string): InterfaceConfig {
  const existing = config.interfaces.find((i) => i.name === name);
  if (existing) return existing;
  let kind: InterfaceConfig['kind'];
  if (sviVlanId(name) !== undefined) kind = 'svi';
  else if (/^(Loopback\d+|lo)$/.test(name)) kind = 'loopback';
  else if (name.includes('.')) kind = 'subinterface';
  else throw new Error(`Interface ${name} does not exist on ${config.hostname}`);
  const created: InterfaceConfig = { name, kind, shutdown: false, speed: 'auto', duplex: 'auto' };
  config.interfaces.push(created);
  return created;
}

function cidr(text: string): { address: string; mask: string } {
  const parsed = parseCidr(text);
  if (!parsed) throw new Error(`Bad address "${text}" (expected a.b.c.d/len)`);
  return { address: parsed.address, mask: parsed.mask };
}

export class TopologyBuilder {
  readonly sim: Simulator;

  constructor(options?: Partial<SimOptions> | Simulator, setup?: KernelSetup) {
    this.sim = options && 'addDevice' in options ? options : createSimulator(options, setup);
  }

  private id(host: string): DeviceId {
    const dev = this.sim.findDevice(host);
    if (!dev) throw new Error(`Unknown device "${host}"`);
    return dev.id;
  }

  device(hostname: string, modelId: string, opts: { id?: DeviceId; position?: { x: number; y: number }; powered?: boolean } = {}): this {
    if (this.sim.findDevice(hostname)) throw new Error(`Duplicate hostname "${hostname}"`);
    const count = Object.keys(this.sim.state.devices).length;
    const dev = this.sim.addDevice(modelId, { hostname, id: opts.id, position: opts.position ?? { x: 120 + (count % 4) * 180, y: 100 + Math.floor(count / 4) * 140 } });
    if (opts.powered === false) this.sim.setPower(dev.id, false);
    return this;
  }

  /** Plugs a cable. Without `cable` the right type for the two ports is chosen. */
  link(a: string, b: string, opts: { cable?: CableType; fault?: LinkFault } = {}): this {
    const res = this.sim.connect(parsePortRef(this.sim, a), parsePortRef(this.sim, b), opts.cable);
    if (!res.ok) throw new Error(`Cannot connect ${a} to ${b}: ${res.error}`);
    if (opts.fault) this.sim.setLinkFault(res.value.id, opts.fault);
    return this;
  }

  /** Raw access to a device's configuration. */
  configure(host: string, mutate: (config: DeviceConfig) => void): this {
    this.sim.configure(this.id(host), mutate);
    return this;
  }

  /** Edits one interface (created on demand for SVIs, subinterfaces and loopbacks). */
  iface(ref: string, mutate: (ifc: InterfaceConfig, config: DeviceConfig) => void): this {
    const { deviceId, port } = parsePortRef(this.sim, ref);
    this.sim.configure(deviceId, (cfg) => mutate(ensureInterface(cfg, port), cfg));
    return this;
  }

  /** Static address ("192.168.1.1/24") + `no shutdown`; `gateway` also sets the device's default gateway. */
  ip(ref: string, address: string, opts: { gateway?: string } = {}): this {
    const ipv4 = cidr(address);
    return this.iface(ref, (ifc, cfg) => {
      ifc.ipv4 = ipv4;
      ifc.shutdown = false;
      delete ifc.dhcpClient;
      if (opts.gateway) cfg.defaultGateway = opts.gateway;
    });
  }

  noShutdown(ref: string): this {
    return this.iface(ref, (ifc) => {
      ifc.shutdown = false;
    });
  }

  shutdown(ref: string): this {
    return this.iface(ref, (ifc) => {
      ifc.shutdown = true;
    });
  }

  gateway(host: string, address: string): this {
    return this.configure(host, (cfg) => {
      cfg.defaultGateway = address;
    });
  }

  /** Static route: `via` is a next-hop address or an exit interface ("g0/1"). `'default'` is 0.0.0.0/0. */
  route(host: string, destination: string, via: string, distance?: number): this {
    const dev = this.sim.getDevice(this.id(host))!;
    const net = destination === 'default' ? { address: '0.0.0.0', mask: '0.0.0.0' } : cidr(destination);
    const route: StaticRoute = { network: net.address, mask: net.mask };
    if (/^\d+\.\d+\.\d+\.\d+$/.test(via)) route.nextHop = via;
    else {
      const name = resolveInterfaceName(dev, via);
      if (!name) throw new Error(`Unknown exit interface "${via}" on ${host}`);
      route.exitInterface = name;
    }
    if (distance !== undefined) route.distance = distance;
    return this.configure(host, (cfg) => {
      cfg.staticRoutes.push(route);
    });
  }

  vlan(host: string, id: number, name?: string): this {
    return this.configure(host, (cfg) => {
      const existing = cfg.vlans.find((v) => v.id === id);
      if (existing) existing.name = name ?? existing.name;
      else cfg.vlans.push({ id, name: name ?? `VLAN${String(id).padStart(4, '0')}` });
    });
  }

  /** `switchport mode access` + `switchport access vlan <vlan>` (the VLAN is created if missing, as IOS does). */
  access(ref: string, vlan: number, opts: { createVlan?: boolean } = {}): this {
    return this.iface(ref, (ifc, cfg) => {
      if (!ifc.switchport) throw new Error(`${ref} is not a switch port`);
      ifc.switchport.mode = 'access';
      ifc.switchport.accessVlan = vlan;
      if (opts.createVlan !== false && !cfg.vlans.some((v) => v.id === vlan)) cfg.vlans.push({ id: vlan, name: `VLAN${String(vlan).padStart(4, '0')}` });
    });
  }

  trunk(ref: string, opts: { native?: number; allowed?: 'all' | number[] } = {}): this {
    return this.iface(ref, (ifc) => {
      if (!ifc.switchport) throw new Error(`${ref} is not a switch port`);
      ifc.switchport.mode = 'trunk';
      ifc.switchport.trunkNativeVlan = opts.native ?? 1;
      ifc.switchport.trunkAllowedVlans = opts.allowed ?? 'all';
    });
  }

  /** Router-on-a-stick: "R1:g0/0.10" with `encapsulation dot1Q <vlan> [native]`; the parent port is enabled too. */
  subinterface(ref: string, vlan: number, address?: string, opts: { native?: boolean } = {}): this {
    const ipv4 = address ? cidr(address) : undefined;
    return this.iface(ref, (ifc, cfg) => {
      ifc.dot1q = opts.native ? { vlan, native: true } : { vlan };
      if (ipv4) ifc.ipv4 = ipv4;
      const parent = cfg.interfaces.find((i) => i.name === ifc.name.slice(0, ifc.name.lastIndexOf('.')));
      if (parent) parent.shutdown = false;
    });
  }

  /** `interface Vlan<id>` with an address, `no shutdown`. */
  svi(host: string, vlan: number, address?: string): this {
    const ipv4 = address ? cidr(address) : undefined;
    return this.iface(`${host}:vlan ${vlan}`, (ifc) => {
      ifc.shutdown = false;
      if (ipv4) ifc.ipv4 = ipv4;
    });
  }

  loopback(host: string, index: number, address: string): this {
    const ipv4 = cidr(address);
    return this.iface(`${host}:lo${index}`, (ifc) => {
      ifc.ipv4 = ipv4;
    });
  }

  /**
   * Finishes the topology: saves the configuration of IOS devices as startup-config (so a reload keeps the lab)
   * and lets spanning tree converge. Pass `settleMs: 0` to observe the convergence yourself.
   */
  build(opts: { settleMs?: number; saveStartup?: boolean } = {}): Simulator {
    const sim = this.sim;
    if (opts.saveStartup !== false) {
      for (const dev of Object.values(sim.state.devices)) if (dev.config.ios) sim.saveStartupConfig(dev.id);
    }
    const o = sim.state.options;
    const settleMs = opts.settleMs ?? 2 * o.stpForwardDelayMs + o.stpRapidDelayMs + 100;
    if (settleMs > 0) sim.advance(settleMs);
    return sim;
  }
}

export function topology(options?: Partial<SimOptions> | Simulator, setup?: KernelSetup): TopologyBuilder {
  return new TopologyBuilder(options, setup);
}

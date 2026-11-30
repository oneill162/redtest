/**
 * Hardware catalog and factory-default configurations.
 * Names are generic on purpose (no vendor trademarks); descriptions are shown in the device palette (Spanish).
 */
import type { DeviceConfig, DeviceKind, DeviceModel, InterfaceConfig, PortSpec, SimOptions } from '../types';

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

function ports(prefix: string, ids: (number | string)[], media: PortSpec['media'], speedMbps: PortSpec['speedMbps']): PortSpec[] {
  return ids.map((id) => ({ name: `${prefix}${id}`, media, speedMbps }));
}

const IOS_CONSOLE: PortSpec = { name: 'console', media: 'console', speedMbps: 10 };
const HOST_SERIAL: PortSpec = { name: 'serial0', media: 'console', speedMbps: 10 };

export const DEVICE_MODELS: readonly DeviceModel[] = [
  {
    id: 'router-4g',
    kind: 'router',
    os: 'ios',
    label: 'Router 4G',
    description: 'Router de acceso con cuatro puertos Gigabit de cobre.',
    ports: [...ports('GigabitEthernet0/', range(0, 3), 'copper', 1000), IOS_CONSOLE],
    layer3: true,
    rackUnits: 1,
  },
  {
    id: 'router-edge',
    kind: 'router',
    os: 'ios',
    label: 'Router Edge',
    description: 'Router de borde con dos puertos Gigabit de cobre y dos uplinks de fibra.',
    ports: [...ports('GigabitEthernet0/', range(0, 1), 'copper', 1000), ...ports('GigabitEthernet0/', range(2, 3), 'fiber', 1000), IOS_CONSOLE],
    layer3: true,
    rackUnits: 1,
  },
  {
    id: 'switch-8',
    kind: 'switch',
    os: 'ios',
    label: 'Switch 8',
    description: 'Switch de acceso compacto: ocho puertos FastEthernet y un uplink Gigabit.',
    ports: [...ports('FastEthernet0/', range(1, 8), 'copper', 100), ...ports('GigabitEthernet0/', [1], 'copper', 1000), IOS_CONSOLE],
    layer3: false,
    rackUnits: 1,
  },
  {
    id: 'switch-24',
    kind: 'switch',
    os: 'ios',
    label: 'Switch 24',
    description: 'Switch de acceso de 24 puertos FastEthernet con dos uplinks Gigabit.',
    ports: [...ports('FastEthernet0/', range(1, 24), 'copper', 100), ...ports('GigabitEthernet0/', range(1, 2), 'copper', 1000), IOS_CONSOLE],
    layer3: false,
    rackUnits: 1,
  },
  {
    id: 'switch-l3-24',
    kind: 'switch',
    os: 'ios',
    label: 'Switch L3 24',
    description: 'Switch multicapa: 24 puertos Gigabit, dos uplinks de fibra 10G y routing entre VLAN.',
    ports: [...ports('GigabitEthernet1/0/', range(1, 24), 'copper', 1000), ...ports('TenGigabitEthernet1/1/', range(1, 2), 'fiber', 10000), IOS_CONSOLE],
    layer3: true,
    rackUnits: 1,
  },
  {
    id: 'pc',
    kind: 'pc',
    os: 'linux',
    label: 'PC',
    description: 'Estación de trabajo con una tarjeta de red y terminal Linux.',
    ports: [...ports('eth', [0], 'copper', 1000), HOST_SERIAL],
    layer3: false,
    rackUnits: 0,
  },
  {
    id: 'server-1u',
    kind: 'server',
    os: 'linux',
    label: 'Server 1U',
    description: 'Servidor de rack de 1U con dos tarjetas de red Gigabit.',
    ports: [...ports('eth', range(0, 1), 'copper', 1000), HOST_SERIAL],
    layer3: false,
    rackUnits: 1,
  },
  {
    id: 'server-2u',
    kind: 'server',
    os: 'linux',
    label: 'Server 2U',
    description: 'Servidor de rack de 2U con cuatro tarjetas de red Gigabit.',
    ports: [...ports('eth', range(0, 3), 'copper', 1000), HOST_SERIAL],
    layer3: false,
    rackUnits: 2,
  },
];

const MODEL_INDEX = new Map(DEVICE_MODELS.map((m) => [m.id, m]));

export function getModel(modelId: string): DeviceModel | undefined {
  return MODEL_INDEX.get(modelId);
}

export function listModels(): DeviceModel[] {
  return DEVICE_MODELS.map((m) => ({ ...m, ports: m.ports.map((p) => ({ ...p })) }));
}

/** Ports that carry Ethernet frames (everything but console/serial management ports). */
export function dataPorts(model: DeviceModel): PortSpec[] {
  return model.ports.filter((p) => p.media !== 'console');
}

export function portSpec(model: DeviceModel, port: string): PortSpec | undefined {
  return model.ports.find((p) => p.name === port);
}

/** Prefix used for friendly hostnames: R1, SW1, PC1, SRV1… */
export const HOSTNAME_PREFIX: Record<DeviceKind, string> = { router: 'R', switch: 'SW', pc: 'PC', server: 'SRV' };

export const DEFAULT_OPTIONS: SimOptions = {
  strictCabling: false,
  linkDelayMs: 1,
  stpForwardDelayMs: 2000,
  stpRapidDelayMs: 50,
  macAgingMs: 300_000,
  arpTimeoutMs: 14_400_000,
  intermittentPeriodMs: 10_000,
  stormHopBudget: 32,
};

function physical(name: string, shutdown: boolean, switchport: boolean): InterfaceConfig {
  const ifc: InterfaceConfig = { name, kind: 'physical', shutdown, speed: 'auto', duplex: 'auto' };
  if (switchport) ifc.switchport = { mode: 'access', accessVlan: 1, trunkNativeVlan: 1, trunkAllowedVlans: 'all' };
  return ifc;
}

/**
 * Factory-default running configuration of a model (what the device boots with when it has no startup-config).
 * Pure: every call returns a fresh object. Throws on an unknown model id.
 */
export function defaultConfig(modelId: string): DeviceConfig {
  const model = getModel(modelId);
  if (!model) throw new Error(`Unknown device model: ${modelId}`);
  const isIos = model.os === 'ios';
  const isSwitch = model.kind === 'switch';
  const isRouter = model.kind === 'router';
  const interfaces = dataPorts(model).map((p) => physical(p.name, isRouter, isSwitch));
  if (isSwitch) interfaces.push({ name: 'Vlan1', kind: 'svi', shutdown: true, speed: 'auto', duplex: 'auto' });

  const config: DeviceConfig = {
    hostname: isRouter ? 'Router' : isSwitch ? 'Switch' : model.kind === 'pc' ? 'pc' : 'server',
    interfaces,
    ipRouting: isRouter,
    staticRoutes: [],
    nameServers: [],
    hosts: [],
    vlans: isSwitch ? [{ id: 1, name: 'default' }] : [],
    staticMacs: [],
    stp: { enabled: isSwitch, mode: 'pvst', priority: {} },
    acls: [],
    nat: { staticEntries: [], portForwards: [], pools: [], dynamicRules: [] },
    dhcpServer: { enabled: isIos, excluded: [], pools: [] },
    services: {
      dns: { enabled: false, records: [], forwarders: [] },
      http: { enabled: false, port: 80, pages: {} },
      ssh: { enabled: model.kind === 'server', port: 22, permitRootLogin: false },
      tcpListeners: [],
    },
    firewall: { enabled: false, defaultIncoming: 'allow', defaultOutgoing: 'allow', rules: [] },
  };
  if (isIos) {
    config.ios = {
      users: [],
      lineConsole: { login: 'none', transportInput: [] },
      lineVty: { login: 'password', transportInput: ['telnet'] },
      servicePasswordEncryption: false,
      cdpEnabled: true,
      domainLookup: true,
    };
  }
  return config;
}

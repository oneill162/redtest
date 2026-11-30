/**
 * Spanish texts for machine codes of the simulator (connect errors, link-down reasons, drop reasons…).
 * Technical terms stay in English, as the product language rule asks.
 */
import type { DropReason, ProtocolLabel } from '@/sim/api';
import type { CableType, LinkDownReason, LinkFault, PortMedia, StpPortState } from '@/sim/types';
import type { CableChoice, InterfaceStatus, LinkVisualState } from './selectors';

export const CABLE_LABEL: Record<CableType, string> = {
  'copper-straight': 'Cobre straight-through',
  'copper-crossover': 'Cobre crossover',
  fiber: 'Fibra óptica',
  console: 'Consola (rollover)',
};

export const CABLE_SHORT: Record<CableType, string> = {
  'copper-straight': 'straight',
  'copper-crossover': 'crossover',
  fiber: 'fibra',
  console: 'consola',
};

export const CABLE_CHOICE_LABEL: Record<CableChoice, string> = {
  auto: 'Automático',
  ...CABLE_LABEL,
};

export const CABLE_HELP: Record<CableChoice, string> = {
  auto: 'RedLab elige el cable correcto para los dos puertos.',
  'copper-straight': 'Une equipos distintos: PC o router con switch.',
  'copper-crossover': 'Une equipos iguales: switch con switch, PC con PC o PC con router.',
  fiber: 'Solo para puertos de fibra (uplinks).',
  console: 'Del puerto serie de un PC al puerto console de un router o switch.',
};

export const MEDIA_LABEL: Record<PortMedia, string> = {
  copper: 'cobre RJ-45',
  fiber: 'fibra',
  console: 'consola',
};

export const LINK_STATE_LABEL: Record<LinkVisualState, string> = {
  up: 'up',
  down: 'down',
  blocked: 'bloqueado por STP',
  faulty: 'con fallas',
};

export const INTERFACE_STATUS_LABEL: Record<InterfaceStatus, string> = {
  up: 'up',
  down: 'down',
  'admin-down': 'shutdown',
  'err-disabled': 'err-disabled',
  off: 'apagado',
};

export const STP_STATE_LABEL: Record<StpPortState, string> = {
  forwarding: 'forwarding',
  blocking: 'blocking',
  listening: 'listening',
  learning: 'learning',
  disabled: 'disabled',
};

export const FAULT_LABEL: Record<LinkFault, string> = {
  cut: 'Cable cortado',
  intermittent: 'Cable intermitente (falso contacto)',
  degraded: 'Cable degradado (pierde tramas)',
};

/** Why `sim.connect` refused the cable. */
export function connectErrorText(error: string): string {
  switch (error) {
    case 'port-in-use':
      return 'Ese puerto ya tiene un cable. Desconéctalo primero o elige otro puerto.';
    case 'media-mismatch':
      return 'El conector no encaja: un cable de fibra solo entra en puertos de fibra, y uno de cobre o consola en puertos RJ-45.';
    case 'same-port':
      return 'Un cable necesita dos puertos distintos.';
    case 'unknown-device':
      return 'Uno de los equipos ya no existe.';
    case 'unknown-port':
      return 'Ese puerto no existe en el equipo.';
    default:
      return `No se pudo conectar el cable (${error}).`;
  }
}

/** Why a plugged cable has no carrier. */
export function downReasonText(reason: LinkDownReason | undefined): string {
  switch (reason) {
    case 'device-off':
      return 'Uno de los dos equipos está apagado.';
    case 'admin-down':
      return 'Uno de los puertos está en shutdown (administratively down). Actívalo con "no shutdown".';
    case 'err-disabled':
      return 'Un puerto quedó en err-disabled por una protección (port security o BPDU guard).';
    case 'cable-media':
      return 'El cable no corresponde al tipo de puerto (por ejemplo, un cable de consola en un puerto Ethernet).';
    case 'cable-type':
      return 'Cable de cobre equivocado: revisa si va straight-through o crossover.';
    case 'speed-mismatch':
      return 'Las velocidades fijadas en cada extremo no coinciden.';
    case 'cable-cut':
      return 'El cable está cortado.';
    case 'flapping':
      return 'El enlace es intermitente: sube y baja.';
    default:
      return 'No hay portadora en el enlace.';
  }
}

export const DROP_REASON_TEXT: Record<DropReason, string> = {
  'link-down': 'El enlace de salida está caído.',
  'port-blocked-stp': 'Spanning tree mantiene bloqueado ese puerto.',
  'vlan-mismatch': 'La trama llegó por una VLAN que no coincide con la del puerto.',
  'vlan-not-allowed': 'La VLAN no está permitida en el trunk.',
  'no-route': 'El equipo no tiene ruta hacia ese destino.',
  'ttl-expired': 'El TTL llegó a cero antes de alcanzar el destino.',
  'acl-denied': 'Una ACL denegó el paquete.',
  'firewall-denied': 'El firewall del host rechazó el paquete.',
  'arp-failed': 'Nadie respondió al ARP: no se conoce la MAC del siguiente salto.',
  'port-closed': 'No hay ningún servicio escuchando en ese puerto.',
  'port-security': 'Port security descartó la trama: MAC no autorizada.',
  'not-for-me': 'La trama no iba dirigida a este equipo, así que la ignora.',
  'device-off': 'El equipo está apagado.',
  'cable-fault': 'El cable está dañado y la trama se perdió.',
  'storm-control': 'Storm control descartó la trama para frenar una tormenta de broadcast.',
  'nat-failed': 'NAT no pudo traducir el paquete.',
  'duplex-mismatch': 'Colisión tardía: los extremos no coinciden en el duplex.',
};

/** Colour group of a protocol on the canvas (see the `data-proto` rules in Canvas.module.css). */
export const PROTOCOL_ORDER: ProtocolLabel[] = ['ARP', 'ICMP', 'DHCP', 'DNS', 'TCP', 'HTTP', 'SSH', 'TELNET', 'UDP', 'OSPF', 'STP', 'CDP'];

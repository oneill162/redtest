/**
 * Network simulation kernel — public entry point.
 * See README.md in this folder for internals and the module (hook) API.
 */
export { createSimulator, loadSimulator, simulatorFactory, type KernelSetup } from './factory';
export { DEFAULT_OPTIONS, DEVICE_MODELS, HOSTNAME_PREFIX, dataPorts, defaultConfig, getModel, listModels, portSpec } from './catalog';
export { parentInterfaceName, resolveInterfaceName, shortInterfaceName, sviVlanId } from './names';
export { TopologyBuilder, ensureInterface, parsePortRef, topology } from './builder';
export { collectEvents, pingFrom, runTask, settle, traceLines } from './testing';
export { formatLogLine } from './kernel';
export { properCopperCable, supportedSpeeds } from './l1';
export { stpPathCost } from './stp';
export { derivedTcpListeners } from './transport';
export type * from './hooks';
export type {
  AppPayload,
  ArpPacket,
  EthFrame,
  IcmpMessage,
  IcmpOriginal,
  IcmpType,
  IcmpUnreachableCode,
  IpPayload,
  IpProtocol,
  Ipv4Packet,
  RawPayload,
  TcpFlags,
  TcpSegment,
  UdpDatagram,
} from './packets';
export type { HttpRequestData, HttpResponseData } from './traffic';

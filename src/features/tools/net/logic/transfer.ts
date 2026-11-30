/**
 * Transfer time, required bandwidth and unit conversions.
 * The whole point of this tool is the classic pitfalls: bits (b) versus bytes (B), decimal (MB) versus
 * binary (MiB) prefixes, and nominal link rate versus real throughput.
 */
import { formatDuration, formatInteger, formatNumber } from './format';
import type { DurationText } from './format';
import { fail, ok } from './result';
import type { Result, SolutionStep } from './result';

export type UnitFamily = 'bit' | 'byte-decimal' | 'byte-binary';

export type RateUnit = 'bps' | 'kbps' | 'Mbps' | 'Gbps' | 'B/s' | 'kB/s' | 'MB/s' | 'GB/s' | 'KiB/s' | 'MiB/s' | 'GiB/s';
export type SizeUnit = 'bit' | 'kbit' | 'Mbit' | 'Gbit' | 'B' | 'kB' | 'MB' | 'GB' | 'TB' | 'KiB' | 'MiB' | 'GiB' | 'TiB';
export type TimeUnit = 's' | 'min' | 'h' | 'd';

export interface UnitInfo<Id extends string> {
  id: Id;
  /** Symbol to display (same as id; case matters: "Mb" is megabit, "MB" is megabyte). */
  symbol: string;
  /** Spanish name. */
  name: string;
  family: UnitFamily;
  /** Multiplier to the base unit: bits per second for rates, bits for sizes. */
  factor: number;
  /** "10^6 bits/s", "2^20 bytes = 8 388 608 bits"… */
  definition: string;
}

const K = 1000;
const KI = 1024;

/** Rate units for pickers, grouped by family. */
export const RATE_UNITS: readonly UnitInfo<RateUnit>[] = [
  { id: 'bps', symbol: 'bps', name: 'bits por segundo', family: 'bit', factor: 1, definition: '1 bit/s' },
  { id: 'kbps', symbol: 'kbps', name: 'kilobits por segundo', family: 'bit', factor: K, definition: '10^3 bits/s' },
  { id: 'Mbps', symbol: 'Mbps', name: 'megabits por segundo', family: 'bit', factor: K ** 2, definition: '10^6 bits/s' },
  { id: 'Gbps', symbol: 'Gbps', name: 'gigabits por segundo', family: 'bit', factor: K ** 3, definition: '10^9 bits/s' },
  { id: 'B/s', symbol: 'B/s', name: 'bytes por segundo', family: 'byte-decimal', factor: 8, definition: '8 bits/s' },
  { id: 'kB/s', symbol: 'kB/s', name: 'kilobytes por segundo', family: 'byte-decimal', factor: 8 * K, definition: '10^3 bytes/s = 8 000 bits/s' },
  { id: 'MB/s', symbol: 'MB/s', name: 'megabytes por segundo', family: 'byte-decimal', factor: 8 * K ** 2, definition: '10^6 bytes/s = 8 Mbps' },
  { id: 'GB/s', symbol: 'GB/s', name: 'gigabytes por segundo', family: 'byte-decimal', factor: 8 * K ** 3, definition: '10^9 bytes/s = 8 Gbps' },
  { id: 'KiB/s', symbol: 'KiB/s', name: 'kibibytes por segundo', family: 'byte-binary', factor: 8 * KI, definition: '2^10 bytes/s = 8 192 bits/s' },
  { id: 'MiB/s', symbol: 'MiB/s', name: 'mebibytes por segundo', family: 'byte-binary', factor: 8 * KI ** 2, definition: '2^20 bytes/s ≈ 8.39 Mbps' },
  { id: 'GiB/s', symbol: 'GiB/s', name: 'gibibytes por segundo', family: 'byte-binary', factor: 8 * KI ** 3, definition: '2^30 bytes/s ≈ 8.59 Gbps' },
];

/** Size units for pickers, grouped by family. */
export const SIZE_UNITS: readonly UnitInfo<SizeUnit>[] = [
  { id: 'bit', symbol: 'bit', name: 'bits', family: 'bit', factor: 1, definition: '1 bit' },
  { id: 'kbit', symbol: 'kbit', name: 'kilobits', family: 'bit', factor: K, definition: '10^3 bits' },
  { id: 'Mbit', symbol: 'Mbit', name: 'megabits', family: 'bit', factor: K ** 2, definition: '10^6 bits' },
  { id: 'Gbit', symbol: 'Gbit', name: 'gigabits', family: 'bit', factor: K ** 3, definition: '10^9 bits' },
  { id: 'B', symbol: 'B', name: 'bytes', family: 'byte-decimal', factor: 8, definition: '8 bits' },
  { id: 'kB', symbol: 'kB', name: 'kilobytes', family: 'byte-decimal', factor: 8 * K, definition: '10^3 bytes' },
  { id: 'MB', symbol: 'MB', name: 'megabytes', family: 'byte-decimal', factor: 8 * K ** 2, definition: '10^6 bytes' },
  { id: 'GB', symbol: 'GB', name: 'gigabytes', family: 'byte-decimal', factor: 8 * K ** 3, definition: '10^9 bytes' },
  { id: 'TB', symbol: 'TB', name: 'terabytes', family: 'byte-decimal', factor: 8 * K ** 4, definition: '10^12 bytes' },
  { id: 'KiB', symbol: 'KiB', name: 'kibibytes', family: 'byte-binary', factor: 8 * KI, definition: '2^10 = 1 024 bytes' },
  { id: 'MiB', symbol: 'MiB', name: 'mebibytes', family: 'byte-binary', factor: 8 * KI ** 2, definition: '2^20 = 1 048 576 bytes' },
  { id: 'GiB', symbol: 'GiB', name: 'gibibytes', family: 'byte-binary', factor: 8 * KI ** 3, definition: '2^30 = 1 073 741 824 bytes' },
  { id: 'TiB', symbol: 'TiB', name: 'tebibytes', family: 'byte-binary', factor: 8 * KI ** 4, definition: '2^40 = 1 099 511 627 776 bytes' },
];

export const TIME_UNITS: readonly { id: TimeUnit; name: string; seconds: number }[] = [
  { id: 's', name: 'segundos', seconds: 1 },
  { id: 'min', name: 'minutos', seconds: 60 },
  { id: 'h', name: 'horas', seconds: 3600 },
  { id: 'd', name: 'días', seconds: 86400 },
];

export const UNIT_FAMILY_LABELS: Record<UnitFamily, string> = {
  bit: 'Bits (velocidad de enlaces: Mbps, Gbps)',
  'byte-decimal': 'Bytes decimales (potencias de 1000: kB, MB, GB)',
  'byte-binary': 'Bytes binarios (potencias de 1024: KiB, MiB, GiB)',
};

export interface OverheadPreset {
  id: string;
  /** Spanish label. */
  label: string;
  /** Percentage of the link rate that does not carry user data. */
  percent: number;
  /** Spanish explanation; rules of thumb are flagged as such. */
  description: string;
  ruleOfThumb: boolean;
}

/**
 * Typical overhead values. Only the TCP/Ethernet figure is exact arithmetic; the others are rules of thumb.
 */
export const OVERHEAD_PRESETS: readonly OverheadPreset[] = [
  { id: 'none', label: 'Sin overhead (ideal)', percent: 0, description: 'Cálculo teórico: toda la capacidad del enlace lleva datos útiles.', ruleOfThumb: false },
  {
    id: 'tcp-ethernet',
    label: 'TCP/IP sobre Ethernet (≈ 5 %)',
    percent: 5,
    description:
      'Con MTU 1500, cada 1460 bytes de datos ocupan 1538 bytes en el cable (20 TCP + 20 IP + 14 de cabecera Ethernet + 4 de FCS + 8 de preámbulo + 12 de interframe gap): 1460 ÷ 1538 ≈ 94.9 % de eficiencia.',
    ruleOfThumb: false,
  },
  {
    id: 'vpn',
    label: 'A través de VPN o túnel (≈ 10 %)',
    percent: 10,
    description: 'Regla práctica: el encapsulado (IPsec, OpenVPN, WireGuard, GRE) añade cabeceras extra y reduce el MTU útil.',
    ruleOfThumb: true,
  },
  {
    id: 'wifi',
    label: 'Wi-Fi (≈ 50 %)',
    percent: 50,
    description:
      'Regla práctica: el throughput real de TCP en Wi-Fi suele rondar la mitad de la velocidad de enlace negociada, por el medio compartido, los ACK y las retransmisiones. Varía mucho con la señal y la interferencia.',
    ruleOfThumb: true,
  },
];

/** General pitfalls, shown as a reference list under the calculator. */
export const TRANSFER_PITFALLS: readonly string[] = [
  'Bits y bytes no son lo mismo: 1 byte (B) = 8 bits (b). Los enlaces se miden en bits por segundo (Mbps) y los archivos en bytes (MB), así que una conexión de 100 Mbps descarga como máximo 12.5 MB/s.',
  'MB no es MiB: 1 MB = 1 000 000 bytes y 1 MiB = 1 048 576 bytes (4.9 % más). Windows muestra "GB" pero cuenta en GiB; por eso un disco de 1 TB aparece como 931 GB.',
  'La velocidad nominal del enlace no es el throughput real: las cabeceras de los protocolos, las retransmisiones y el tráfico de otros usuarios reducen lo que de verdad llega.',
  'El enlace más lento del camino manda (bottleneck): de nada sirve un uplink de 10 Gbps si el disco o el Wi-Fi del destino no pasan de 50 MB/s.',
];

const RATE_BY_ID = new Map(RATE_UNITS.map((u) => [u.id as string, u]));
const SIZE_BY_ID = new Map(SIZE_UNITS.map((u) => [u.id as string, u]));
const TIME_BY_ID = new Map(TIME_UNITS.map((u) => [u.id as string, u]));

function positiveNumber(value: unknown, field: string, label: string, allowZero = false): Result<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fail('invalid-number', `${label}: escribe un número.`, { field });
  }
  if (value < 0 || (!allowZero && value === 0)) {
    return fail('out-of-range', `${label}: debe ser ${allowZero ? 'cero o mayor' : 'mayor que cero'}.`, { field });
  }
  return ok(value);
}

/** Bits per second → best bit-based text: 1500000 → "1.5 Mbps". */
export function formatBitRate(bps: number): string {
  if (bps >= K ** 3) return `${formatNumber(bps / K ** 3)} Gbps`;
  if (bps >= K ** 2) return `${formatNumber(bps / K ** 2)} Mbps`;
  if (bps >= K) return `${formatNumber(bps / K)} kbps`;
  return `${formatNumber(bps)} bps`;
}

/** Bits per second → best decimal byte text: 100000000 → "12.5 MB/s". */
export function formatByteRate(bps: number): string {
  const bytes = bps / 8;
  if (bytes >= K ** 3) return `${formatNumber(bytes / K ** 3)} GB/s`;
  if (bytes >= K ** 2) return `${formatNumber(bytes / K ** 2)} MB/s`;
  if (bytes >= K) return `${formatNumber(bytes / K)} kB/s`;
  return `${formatNumber(bytes)} B/s`;
}

/** Bits → best decimal byte text: 5600000000 → "700 MB". */
export function formatByteSize(bits: number): string {
  const bytes = bits / 8;
  if (bytes >= K ** 4) return `${formatNumber(bytes / K ** 4)} TB`;
  if (bytes >= K ** 3) return `${formatNumber(bytes / K ** 3)} GB`;
  if (bytes >= K ** 2) return `${formatNumber(bytes / K ** 2)} MB`;
  if (bytes >= K) return `${formatNumber(bytes / K)} kB`;
  return `${formatNumber(bytes)} B`;
}

export interface ConvertedValue<Id extends string> {
  unit: Id;
  family: UnitFamily;
  value: number;
  /** "12.5 MB/s" */
  text: string;
}

export interface UnitConversion<Id extends string> {
  input: { value: number; unit: Id; text: string };
  /** Value in the base unit: bits per second for rates, bits for sizes. */
  base: number;
  /** The same quantity in every unit. */
  table: ConvertedValue<Id>[];
  /** Lookup by unit id. */
  values: Record<Id, number>;
  /** Spanish remarks about the conversion (bits vs bytes, decimal vs binary). */
  notes: string[];
  steps: SolutionStep[];
}

function conversionTable<Id extends string>(base: number, units: readonly UnitInfo<Id>[]): { table: ConvertedValue<Id>[]; values: Record<Id, number> } {
  const table = units.map((u) => {
    const value = base / u.factor;
    return { unit: u.id, family: u.family, value, text: `${formatNumber(value, value < 10 ? 3 : 2)} ${u.symbol}` };
  });
  const values = Object.fromEntries(table.map((row) => [row.unit, row.value])) as Record<Id, number>;
  return { table, values };
}

/**
 * Converts a rate between Mbps, MB/s, MiB/s…
 * @example convertRate(100, 'Mbps') → values['MB/s'] = 12.5, values['MiB/s'] ≈ 11.92
 */
export function convertRate(value: number, unit: RateUnit): Result<UnitConversion<RateUnit>> {
  const info = RATE_BY_ID.get(unit);
  if (!info) return fail('invalid-unit', `Unidad de velocidad desconocida: "${String(unit)}".`, { field: 'unit' });
  const checked = positiveNumber(value, 'value', 'Velocidad', true);
  if (!checked.ok) return checked;
  const base = value * info.factor;
  const { table, values } = conversionTable(base, RATE_UNITS);
  const notes: string[] = [];
  if (info.family === 'bit') {
    notes.push(`Para pasar de bits a bytes se divide entre 8: ${formatNumber(value)} ${info.symbol} = ${formatByteRate(base)}.`);
  } else {
    notes.push(`Para pasar de bytes a bits se multiplica por 8: ${formatNumber(value)} ${info.symbol} = ${formatBitRate(base)}.`);
  }
  notes.push('MB/s usa potencias de 1000 y MiB/s potencias de 1024: muchos programas (y Windows) muestran "MB/s" aunque en realidad calculan MiB/s.');
  const steps: SolutionStep[] = [
    {
      id: 'to-base',
      title: 'Pasa todo a bits por segundo',
      text: `1 ${info.symbol} = ${info.definition}.`,
      math: `${formatNumber(value)} × ${formatInteger(info.factor)} = ${formatNumber(base)} bps`,
      result: formatBitRate(base),
    },
    {
      id: 'to-bytes',
      title: 'De bits a bytes',
      text: 'Divide entre 8 para obtener bytes por segundo; luego entre 1 000 000 para MB/s o entre 1 048 576 para MiB/s.',
      math: `${formatNumber(base)} ÷ 8 = ${formatNumber(base / 8)} B/s`,
      result: `${formatByteRate(base)} = ${formatNumber(values['MiB/s'], 3)} MiB/s`,
    },
  ];
  return ok({ input: { value, unit, text: `${formatNumber(value)} ${info.symbol}` }, base, table, values, notes, steps });
}

/**
 * Converts a data size between bits, MB, MiB, GB, GiB…
 * @example convertSize(1, 'TB') → values.GiB ≈ 931.32
 */
export function convertSize(value: number, unit: SizeUnit): Result<UnitConversion<SizeUnit>> {
  const info = SIZE_BY_ID.get(unit);
  if (!info) return fail('invalid-unit', `Unidad de tamaño desconocida: "${String(unit)}".`, { field: 'unit' });
  const checked = positiveNumber(value, 'value', 'Tamaño', true);
  if (!checked.ok) return checked;
  const base = value * info.factor;
  const { table, values } = conversionTable(base, SIZE_UNITS);
  const notes: string[] = [
    'Los prefijos decimales (kB, MB, GB) van de 1000 en 1000; los binarios (KiB, MiB, GiB) de 1024 en 1024. La diferencia crece con el tamaño: 2.4 % en kilo, 4.9 % en mega, 7.4 % en giga y 10 % en tera.',
  ];
  if (info.family === 'byte-decimal' && base >= 8 * K ** 3) {
    notes.push(`Un sistema que cuenta en binario (Windows, muchos BIOS) mostrará ${formatNumber(values.GiB)} "GB" para estos ${formatNumber(value)} ${info.symbol}.`);
  }
  const steps: SolutionStep[] = [
    {
      id: 'to-bytes',
      title: 'Pasa a bytes',
      text: `1 ${info.symbol} = ${info.definition}.`,
      math: `${formatNumber(value)} ${info.symbol} = ${formatNumber(base / 8)} bytes`,
      result: `${formatNumber(base / 8)} B`,
    },
    {
      id: 'to-target',
      title: 'Divide entre el tamaño de la unidad destino',
      text: 'Entre 1000 por cada salto decimal (kB → MB → GB) o entre 1024 por cada salto binario (KiB → MiB → GiB). Para bits, multiplica los bytes por 8.',
      result: `${formatByteSize(base)} = ${formatNumber(values.MiB, 3)} MiB = ${formatNumber(base)} bits`,
    },
  ];
  return ok({ input: { value, unit, text: `${formatNumber(value)} ${info.symbol}` }, base, table, values, notes, steps });
}

export interface TransferTimeInput {
  size: number;
  sizeUnit: SizeUnit;
  rate: number;
  rateUnit: RateUnit;
  /** Share of the rate lost to protocol overhead, 0 to under 100 (default 0). See `OVERHEAD_PRESETS`. */
  overheadPercent?: number;
  /** Share of the link available to this transfer, above 0 up to 100 (default 100). */
  utilizationPercent?: number;
}

export interface TransferTimeResult {
  sizeBits: number;
  sizeBytes: number;
  /** "700 MB" as typed. */
  sizeText: string;
  /** Nominal rate in bits per second. */
  rateBps: number;
  rateText: string;
  overheadPercent: number;
  utilizationPercent: number;
  /** Rate actually carrying data: rate × utilization × (1 − overhead). */
  effectiveBps: number;
  /** Effective rate in the three notations people mix up. */
  effectiveRate: { bits: string; bytes: string; mebibytes: string };
  seconds: number;
  duration: DurationText;
  /** Time with no overhead and the whole link (the "paper" figure). */
  idealSeconds: number;
  idealDuration: DurationText;
  /** Contextual warnings in Spanish (unit pitfalls that apply to this input). */
  warnings: string[];
  steps: SolutionStep[];
}

interface CommonFactors {
  overhead: number;
  utilization: number;
}

function parseFactors(overheadPercent: number | undefined, utilizationPercent: number | undefined): Result<CommonFactors> {
  const overhead = overheadPercent ?? 0;
  const utilization = utilizationPercent ?? 100;
  if (typeof overhead !== 'number' || !Number.isFinite(overhead) || overhead < 0 || overhead >= 100) {
    return fail('out-of-range', 'El overhead debe ser un porcentaje entre 0 y menos de 100.', { field: 'overheadPercent' });
  }
  if (typeof utilization !== 'number' || !Number.isFinite(utilization) || utilization <= 0 || utilization > 100) {
    return fail('out-of-range', 'El porcentaje del enlace disponible debe ser mayor que 0 y como máximo 100.', { field: 'utilizationPercent' });
  }
  return ok({ overhead, utilization });
}

function unitWarnings(size: UnitInfo<SizeUnit>, rate: UnitInfo<RateUnit> | null, rateBps: number | null): string[] {
  const warnings: string[] = [];
  if (rate && rateBps !== null && size.family !== 'bit' && rate.family === 'bit') {
    warnings.push(
      `Ojo con la "b": el tamaño está en bytes (${size.symbol}) y la velocidad en bits (${rate.symbol}). Como 1 byte = 8 bits, ${formatBitRate(rateBps)} equivalen a ${formatByteRate(rateBps)}, no a ${formatNumber(rateBps / rate.factor)} ${rate.symbol.replace('bps', 'B/s')}.`,
    );
  }
  if (rate && size.family === 'bit' && rate.family !== 'bit') {
    warnings.push(`El tamaño está en bits (${size.symbol}) y la velocidad en bytes (${rate.symbol}): se multiplicó la velocidad por 8 para compararlos.`);
  }
  if (size.family === 'byte-decimal') {
    warnings.push(`${size.symbol} es una unidad decimal (potencias de 1000). Si el tamaño lo leíste en Windows, probablemente esté en la unidad binaria (${size.symbol.replace('B', 'iB').replace('kiB', 'KiB')}) y el archivo sea algo más grande.`);
  }
  return warnings;
}

/**
 * Time needed to move `size` at `rate`.
 * @example transferTime({ size: 700, sizeUnit: 'MB', rate: 100, rateUnit: 'Mbps' }) → 56 s
 */
export function transferTime(input: TransferTimeInput): Result<TransferTimeResult> {
  const sizeInfo = SIZE_BY_ID.get(input?.sizeUnit);
  if (!sizeInfo) return fail('invalid-unit', `Unidad de tamaño desconocida: "${String(input?.sizeUnit)}".`, { field: 'sizeUnit' });
  const rateInfo = RATE_BY_ID.get(input.rateUnit);
  if (!rateInfo) return fail('invalid-unit', `Unidad de velocidad desconocida: "${String(input.rateUnit)}".`, { field: 'rateUnit' });
  const size = positiveNumber(input.size, 'size', 'Tamaño');
  if (!size.ok) return size;
  const rate = positiveNumber(input.rate, 'rate', 'Velocidad');
  if (!rate.ok) return rate;
  const factors = parseFactors(input.overheadPercent, input.utilizationPercent);
  if (!factors.ok) return factors;
  const { overhead, utilization } = factors.value;

  const sizeBits = input.size * sizeInfo.factor;
  const rateBps = input.rate * rateInfo.factor;
  const effectiveBps = rateBps * (utilization / 100) * (1 - overhead / 100);
  const seconds = sizeBits / effectiveBps;
  const idealSeconds = sizeBits / rateBps;
  const sizeText = `${formatNumber(input.size)} ${sizeInfo.symbol}`;
  const rateText = `${formatNumber(input.rate)} ${rateInfo.symbol}`;

  const steps: SolutionStep[] = [
    {
      id: 'size-bits',
      title: 'Pasa el tamaño a bits',
      text:
        sizeInfo.family === 'bit'
          ? `1 ${sizeInfo.symbol} = ${sizeInfo.definition}.`
          : `1 ${sizeInfo.symbol} = ${sizeInfo.definition}, y cada byte son 8 bits.`,
      math: `${formatNumber(input.size)} × ${formatInteger(sizeInfo.factor)} = ${formatNumber(sizeBits)} bits`,
      result: `${formatNumber(sizeBits)} bits`,
    },
    {
      id: 'rate-bps',
      title: 'Pasa la velocidad a bits por segundo',
      text: `1 ${rateInfo.symbol} = ${rateInfo.definition}.`,
      math: `${formatNumber(input.rate)} × ${formatInteger(rateInfo.factor)} = ${formatNumber(rateBps)} bps`,
      result: formatBitRate(rateBps),
    },
  ];
  if (overhead > 0 || utilization < 100) {
    steps.push({
      id: 'effective-rate',
      title: 'Calcula la velocidad útil',
      text: `Del enlace solo se usa el ${formatNumber(utilization)} % y de eso el ${formatNumber(overhead)} % se va en overhead (cabeceras, ACK, retransmisiones).`,
      math: `${formatBitRate(rateBps)} × ${formatNumber(utilization / 100, 4)} × ${formatNumber(1 - overhead / 100, 4)} = ${formatBitRate(effectiveBps)}`,
      result: `${formatBitRate(effectiveBps)} (${formatByteRate(effectiveBps)})`,
    });
  }
  steps.push({
    id: 'divide',
    title: 'Divide tamaño entre velocidad',
    text: 'Tiempo = bits a transferir ÷ bits por segundo. Con las dos cantidades en bits ya no hay trampa de unidades.',
    math: `${formatNumber(sizeBits)} ÷ ${formatNumber(effectiveBps)} = ${formatNumber(seconds)} s`,
    result: formatDuration(seconds).text,
  });

  return ok({
    sizeBits,
    sizeBytes: sizeBits / 8,
    sizeText,
    rateBps,
    rateText,
    overheadPercent: overhead,
    utilizationPercent: utilization,
    effectiveBps,
    effectiveRate: {
      bits: formatBitRate(effectiveBps),
      bytes: formatByteRate(effectiveBps),
      mebibytes: `${formatNumber(effectiveBps / (8 * KI ** 2), 3)} MiB/s`,
    },
    seconds,
    duration: formatDuration(seconds),
    idealSeconds,
    idealDuration: formatDuration(idealSeconds),
    warnings: unitWarnings(sizeInfo, rateInfo, rateBps),
    steps,
  });
}

export interface RequiredBandwidthInput {
  size: number;
  sizeUnit: SizeUnit;
  /** Time window in which the transfer must finish. */
  window: number;
  windowUnit: TimeUnit;
  /** Share of the rate lost to protocol overhead, 0 to under 100 (default 0). */
  overheadPercent?: number;
  /** Share of the link this transfer may use, above 0 up to 100 (default 100). */
  utilizationPercent?: number;
}

export interface LinkSpeed {
  /** "1 Gbps" */
  label: string;
  bps: number;
}

/** Standard Ethernet link speeds used to suggest a link. */
export const STANDARD_LINK_SPEEDS: readonly LinkSpeed[] = [
  { label: '10 Mbps', bps: 10e6 },
  { label: '100 Mbps', bps: 100e6 },
  { label: '1 Gbps', bps: 1e9 },
  { label: '2.5 Gbps', bps: 2.5e9 },
  { label: '5 Gbps', bps: 5e9 },
  { label: '10 Gbps', bps: 10e9 },
  { label: '25 Gbps', bps: 25e9 },
  { label: '40 Gbps', bps: 40e9 },
  { label: '100 Gbps', bps: 100e9 },
];

export interface RequiredBandwidthResult {
  sizeBits: number;
  sizeText: string;
  windowSeconds: number;
  windowText: string;
  overheadPercent: number;
  utilizationPercent: number;
  /** Data rate needed with no overhead: size ÷ window. */
  payloadBps: number;
  /** Link rate needed once overhead and available share are considered. */
  requiredBps: number;
  required: { bits: string; bytes: string; mebibytes: string };
  /** Smallest standard Ethernet speed that is enough, or null above 100 Gbps. */
  suggestedLink: LinkSpeed | null;
  /** requiredBps ÷ suggested link × 100 (how loaded that link would be), or null. */
  suggestedLinkLoadPercent: number | null;
  warnings: string[];
  steps: SolutionStep[];
}

/**
 * Bandwidth needed to move `size` within a time window (e.g. a nightly backup).
 * @example requiredBandwidth({ size: 500, sizeUnit: 'GB', window: 8, windowUnit: 'h' }) → ≈ 138.89 Mbps → 1 Gbps link
 */
export function requiredBandwidth(input: RequiredBandwidthInput): Result<RequiredBandwidthResult> {
  const sizeInfo = SIZE_BY_ID.get(input?.sizeUnit);
  if (!sizeInfo) return fail('invalid-unit', `Unidad de tamaño desconocida: "${String(input?.sizeUnit)}".`, { field: 'sizeUnit' });
  const timeInfo = TIME_BY_ID.get(input.windowUnit);
  if (!timeInfo) return fail('invalid-unit', `Unidad de tiempo desconocida: "${String(input.windowUnit)}".`, { field: 'windowUnit' });
  const size = positiveNumber(input.size, 'size', 'Tamaño');
  if (!size.ok) return size;
  const window = positiveNumber(input.window, 'window', 'Ventana de tiempo');
  if (!window.ok) return window;
  const factors = parseFactors(input.overheadPercent, input.utilizationPercent);
  if (!factors.ok) return factors;
  const { overhead, utilization } = factors.value;

  const sizeBits = input.size * sizeInfo.factor;
  const windowSeconds = input.window * timeInfo.seconds;
  const payloadBps = sizeBits / windowSeconds;
  const requiredBps = payloadBps / (1 - overhead / 100) / (utilization / 100);
  const suggestedLink = STANDARD_LINK_SPEEDS.find((link) => link.bps >= requiredBps) ?? null;
  const sizeText = `${formatNumber(input.size)} ${sizeInfo.symbol}`;
  const windowText = `${formatNumber(input.window)} ${input.windowUnit}`;

  const steps: SolutionStep[] = [
    {
      id: 'size-bits',
      title: 'Pasa el tamaño a bits',
      text: sizeInfo.family === 'bit' ? `1 ${sizeInfo.symbol} = ${sizeInfo.definition}.` : `1 ${sizeInfo.symbol} = ${sizeInfo.definition}, y cada byte son 8 bits.`,
      math: `${formatNumber(input.size)} × ${formatInteger(sizeInfo.factor)} = ${formatNumber(sizeBits)} bits`,
      result: `${formatNumber(sizeBits)} bits`,
    },
    {
      id: 'window-seconds',
      title: 'Pasa la ventana a segundos',
      text: `La ventana es el tiempo máximo que puede tardar la transferencia (${windowText}).`,
      math: `${formatNumber(input.window)} × ${formatInteger(timeInfo.seconds)} = ${formatNumber(windowSeconds)} s`,
      result: `${formatNumber(windowSeconds)} s`,
    },
    {
      id: 'divide',
      title: 'Divide bits entre segundos',
      text: 'Velocidad necesaria = bits a transferir ÷ segundos disponibles.',
      math: `${formatNumber(sizeBits)} ÷ ${formatNumber(windowSeconds)} = ${formatNumber(payloadBps)} bps`,
      result: formatBitRate(payloadBps),
    },
  ];
  if (overhead > 0 || utilization < 100) {
    steps.push({
      id: 'adjust',
      title: 'Compensa el overhead y el uso compartido',
      text: `Si el ${formatNumber(overhead)} % de la capacidad se pierde en overhead y solo puedes ocupar el ${formatNumber(utilization)} % del enlace, el enlace tiene que ser más rápido que la velocidad de datos.`,
      math: `${formatBitRate(payloadBps)} ÷ ${formatNumber(1 - overhead / 100, 4)} ÷ ${formatNumber(utilization / 100, 4)} = ${formatBitRate(requiredBps)}`,
      result: formatBitRate(requiredBps),
    });
  }
  steps.push({
    id: 'link',
    title: 'Elige el enlace',
    text: suggestedLink
      ? `La velocidad estándar de Ethernet más pequeña que alcanza es ${suggestedLink.label}. Deja margen: un enlace que trabaja cerca del 100 % no absorbe picos ni otro tráfico.`
      : 'Supera los 100 Gbps: haría falta agregar varios enlaces (LAG) o repartir la transferencia.',
    result: suggestedLink ? suggestedLink.label : 'Más de 100 Gbps',
  });

  return ok({
    sizeBits,
    sizeText,
    windowSeconds,
    windowText,
    overheadPercent: overhead,
    utilizationPercent: utilization,
    payloadBps,
    requiredBps,
    required: {
      bits: formatBitRate(requiredBps),
      bytes: formatByteRate(requiredBps),
      mebibytes: `${formatNumber(requiredBps / (8 * KI ** 2), 3)} MiB/s`,
    },
    suggestedLink,
    suggestedLinkLoadPercent: suggestedLink ? Math.round((requiredBps / suggestedLink.bps) * 1000) / 10 : null,
    warnings: unitWarnings(sizeInfo, null, null),
    steps,
  });
}

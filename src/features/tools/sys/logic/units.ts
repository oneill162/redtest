/**
 * Storage units: decimal (SI: kB, MB, GB, TB, PB = powers of 1000) versus binary (IEC: KiB, MiB, GiB, TiB, PiB =
 * powers of 1024), the classic "my 4 TB disk shows 3.64 TiB" explanation and a rule-of-thumb filesystem overhead.
 */
import { formatNumber, formatPercent } from './format';
import { fail, isFiniteNumber, ok } from './result';
import type { Result, Step } from './result';

export type DecimalUnit = 'kB' | 'MB' | 'GB' | 'TB' | 'PB';
export type BinaryUnit = 'KiB' | 'MiB' | 'GiB' | 'TiB' | 'PiB';
export type StorageUnit = 'B' | DecimalUnit | BinaryUnit;
export type UnitSystem = 'base' | 'decimal' | 'binary';

export interface StorageUnitInfo {
  unit: StorageUnit;
  system: UnitSystem;
  /** 1000 for decimal units, 1024 for binary units, 1 for the byte. */
  base: 1 | 1000 | 1024;
  exponent: number;
  /** Size of one unit in bytes. */
  bytes: number;
  /** English name as used on the job: "gigabyte", "gibibyte". */
  name: string;
  /** "1000³" or "1024³" (also "10⁹" / "2³⁰" in `powerText`). */
  factorText: string;
  powerText: string;
}

const SUPERSCRIPT = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
function sup(n: number): string {
  return String(n)
    .split('')
    .map((d) => SUPERSCRIPT[Number(d)])
    .join('');
}

function decimalUnit(unit: DecimalUnit, exponent: number, name: string): StorageUnitInfo {
  return { unit, system: 'decimal', base: 1000, exponent, bytes: 1000 ** exponent, name, factorText: `1000${sup(exponent)}`, powerText: `10${sup(exponent * 3)}` };
}
function binaryUnit(unit: BinaryUnit, exponent: number, name: string): StorageUnitInfo {
  return { unit, system: 'binary', base: 1024, exponent, bytes: 1024 ** exponent, name, factorText: `1024${sup(exponent)}`, powerText: `2${sup(exponent * 10)}` };
}

/** Every supported unit, smallest first inside each system. */
export const STORAGE_UNITS: readonly StorageUnitInfo[] = [
  { unit: 'B', system: 'base', base: 1, exponent: 0, bytes: 1, name: 'byte', factorText: '1', powerText: '1' },
  decimalUnit('kB', 1, 'kilobyte'),
  decimalUnit('MB', 2, 'megabyte'),
  decimalUnit('GB', 3, 'gigabyte'),
  decimalUnit('TB', 4, 'terabyte'),
  decimalUnit('PB', 5, 'petabyte'),
  binaryUnit('KiB', 1, 'kibibyte'),
  binaryUnit('MiB', 2, 'mebibyte'),
  binaryUnit('GiB', 3, 'gibibyte'),
  binaryUnit('TiB', 4, 'tebibyte'),
  binaryUnit('PiB', 5, 'pebibyte'),
];

export const DECIMAL_UNITS: readonly DecimalUnit[] = ['kB', 'MB', 'GB', 'TB', 'PB'];
export const BINARY_UNITS: readonly BinaryUnit[] = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

const UNIT_BY_NAME = new Map<string, StorageUnitInfo>(STORAGE_UNITS.map((u) => [u.unit, u]));
const UNIT_BY_LOWER = new Map<string, StorageUnitInfo>(STORAGE_UNITS.map((u) => [u.unit.toLowerCase(), u]));

export type UnitErrorCode = 'invalid-value' | 'negative-value' | 'unknown-unit' | 'unit-not-decimal' | 'unknown-filesystem' | 'invalid-text';

export function unitInfo(unit: StorageUnit): StorageUnitInfo {
  return UNIT_BY_NAME.get(unit) ?? STORAGE_UNITS[0];
}

/**
 * Recognises a unit typed by a person, ignoring case: "gb" → GB, "tib" → TiB, "KB" → kB, "bytes" → B.
 * Single letters as printed by `df -h` / `lsblk` ("G", "T") are NOT accepted because they are ambiguous on purpose.
 */
export function parseStorageUnit(text: string): StorageUnit | null {
  const t = text.trim().toLowerCase();
  if (t === 'b' || t === 'byte' || t === 'bytes') return 'B';
  return UNIT_BY_LOWER.get(t)?.unit ?? null;
}

/** The binary unit with the same prefix position: GB ↔ GiB, TB ↔ TiB… */
export function binaryCounterpart(unit: DecimalUnit): BinaryUnit {
  return BINARY_UNITS[DECIMAL_UNITS.indexOf(unit)];
}

export function decimalCounterpart(unit: BinaryUnit): DecimalUnit {
  return DECIMAL_UNITS[BINARY_UNITS.indexOf(unit)];
}

function validateValue(value: number, field = 'value'): Result<number, UnitErrorCode> {
  if (!isFiniteNumber(value)) return fail('invalid-value', 'Escribe un número válido para el tamaño.', field);
  if (value < 0) return fail('negative-value', 'El tamaño no puede ser negativo.', field);
  return ok(value);
}

function validateUnit(unit: string, field = 'unit'): Result<StorageUnitInfo, UnitErrorCode> {
  const info = UNIT_BY_NAME.get(unit);
  if (!info) return fail('unknown-unit', `No conozco la unidad "${unit}". Usa B, kB, MB, GB, TB, PB, KiB, MiB, GiB, TiB o PiB.`, field);
  return ok(info);
}

/** `toBytes(4, 'TB')` → 4 000 000 000 000. */
export function toBytes(value: number, unit: StorageUnit): Result<number, UnitErrorCode> {
  const v = validateValue(value);
  if (!v.ok) return v;
  const u = validateUnit(unit);
  if (!u.ok) return u;
  return ok(value * u.value.bytes);
}

/** `fromBytes(4e12, 'TiB')` → 3.637978807091713. */
export function fromBytes(bytes: number, unit: StorageUnit): Result<number, UnitErrorCode> {
  const v = validateValue(bytes, 'bytes');
  if (!v.ok) return v;
  const u = validateUnit(unit);
  if (!u.ok) return u;
  return ok(bytes / u.value.bytes);
}

export interface Quantity {
  value: number;
  unit: StorageUnit;
  /** "3.64 TiB" */
  text: string;
}

export function quantity(value: number, unit: StorageUnit, maxDecimals = 2): Quantity {
  return { value, unit, text: `${formatNumber(value, maxDecimals)} ${unit}` };
}

/**
 * Picks the largest unit of the given system in which the value is ≥ 1 ("auto-scale").
 * `formatBytes(4e12, 'binary')` → { value: 3.6379…, unit: 'TiB', text: '3.64 TiB' }.
 */
export function formatBytes(bytes: number, system: 'decimal' | 'binary' = 'decimal', maxDecimals = 2): Quantity {
  const units: readonly StorageUnit[] = system === 'decimal' ? DECIMAL_UNITS : BINARY_UNITS;
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let chosen: StorageUnit = 'B';
  for (const unit of units) {
    if (safe >= unitInfo(unit).bytes) chosen = unit;
  }
  return quantity(safe / unitInfo(chosen).bytes, chosen, chosen === 'B' ? 0 : maxDecimals);
}

/** A size seen both ways. `binary` is what Windows and most Linux tools print. */
export interface SizeView {
  bytes: number;
  decimal: Quantity;
  binary: Quantity;
}

export function sizeView(bytes: number, maxDecimals = 2): SizeView {
  return { bytes, decimal: formatBytes(bytes, 'decimal', maxDecimals), binary: formatBytes(bytes, 'binary', maxDecimals) };
}

export interface StorageConversionRow {
  unit: StorageUnit;
  system: UnitSystem;
  value: number;
  text: string;
}

export interface StorageConversion {
  input: Quantity;
  output: Quantity;
  bytes: number;
  /** Multiply the input value by this to get the output value. */
  factor: number;
  /** True when the conversion crosses from decimal to binary units or back (the confusing case). */
  crossesSystems: boolean;
  steps: Step[];
  /** The same amount in every supported unit, ready for a table. */
  table: StorageConversionRow[];
}

function tableFor(bytes: number, maxDecimals: number): StorageConversionRow[] {
  return STORAGE_UNITS.map((u) => {
    const value = bytes / u.bytes;
    return { unit: u.unit, system: u.system, value, text: `${formatNumber(value, u.unit === 'B' ? 0 : maxDecimals)} ${u.unit}` };
  });
}

/**
 * Converts between any two units and explains how.
 * `convertStorage(500, 'GB', 'GiB')` → 465.66 GiB with the two steps (× 1000³, ÷ 1024³).
 */
export function convertStorage(value: number, from: StorageUnit, to: StorageUnit, maxDecimals = 2): Result<StorageConversion, UnitErrorCode> {
  const v = validateValue(value);
  if (!v.ok) return v;
  const f = validateUnit(from, 'from');
  if (!f.ok) return f;
  const t = validateUnit(to, 'to');
  if (!t.ok) return t;
  const bytes = value * f.value.bytes;
  const outValue = bytes / t.value.bytes;
  const input = quantity(value, from, 6);
  const output = quantity(outValue, to, maxDecimals);
  const bytesText = `${formatNumber(bytes, 0)} B`;
  const steps: Step[] = [];
  if (from === 'B') {
    steps.push({ title: 'El valor ya está en bytes', detail: 'No hace falta ninguna conversión previa.', result: bytesText });
  } else {
    steps.push({
      title: 'Pasa el valor a bytes',
      detail: `1 ${from} (${f.value.name}) son ${f.value.factorText} = ${formatNumber(f.value.bytes, 0)} bytes, porque ${from} es una unidad ${f.value.system === 'decimal' ? 'decimal (potencias de 1000)' : 'binaria (potencias de 1024)'}.`,
      formula: `${formatNumber(value, 6)} × ${f.value.factorText}`,
      result: bytesText,
    });
  }
  if (to === 'B') {
    steps.push({ title: 'El resultado se pide en bytes', detail: 'El número de bytes ya es la respuesta.', result: bytesText });
  } else {
    steps.push({
      title: `Divide entre el tamaño de 1 ${to}`,
      detail: `1 ${to} (${t.value.name}) son ${t.value.factorText} = ${formatNumber(t.value.bytes, 0)} bytes, porque ${to} es una unidad ${t.value.system === 'decimal' ? 'decimal (potencias de 1000)' : 'binaria (potencias de 1024)'}.`,
      formula: `${formatNumber(bytes, 0)} ÷ ${t.value.factorText}`,
      result: output.text,
    });
  }
  const crossesSystems = f.value.system !== 'base' && t.value.system !== 'base' && f.value.system !== t.value.system;
  if (crossesSystems) {
    steps.push({
      title: 'Por qué el número cambia tanto',
      detail:
        'Pasas de un sistema a otro: las unidades decimales (kB, MB, GB, TB) crecen de 1000 en 1000 y las binarias (KiB, MiB, GiB, TiB) de 1024 en 1024. Son los mismos bytes contados con unidades de distinto tamaño.',
    });
  }
  return ok({ input, output, bytes, factor: f.value.bytes / t.value.bytes, crossesSystems, steps, table: tableFor(bytes, maxDecimals) });
}

/** The same amount in every unit: `convertToAll(1, 'TiB')`. */
export function convertToAll(value: number, from: StorageUnit, maxDecimals = 2): Result<StorageConversionRow[], UnitErrorCode> {
  const b = toBytes(value, from);
  if (!b.ok) return b;
  return ok(tableFor(b.value, maxDecimals));
}

/** Parses "4 TB", "3,64TiB" or "500gb" into a value and a unit. */
export function parseSize(text: string): Result<{ value: number; unit: StorageUnit; bytes: number }, UnitErrorCode> {
  const m = /^\s*([+-]?[\d.,\s ]*\d)\s*([a-zA-Z]+)\s*$/.exec(text);
  if (!m) return fail('invalid-text', 'Escribe un tamaño con su unidad, por ejemplo "4 TB" o "500 GiB".', 'text');
  const raw = m[1].replace(/[\s ]/g, '');
  const normalized = raw.includes(',') && !raw.includes('.') ? raw.replace(',', '.') : raw.replace(/,/g, '');
  const value = Number(normalized);
  const unit = parseStorageUnit(m[2]);
  if (!Number.isFinite(value)) return fail('invalid-value', 'Escribe un número válido para el tamaño.', 'text');
  if (value < 0) return fail('negative-value', 'El tamaño no puede ser negativo.', 'text');
  if (!unit) return fail('unknown-unit', `No conozco la unidad "${m[2]}". Usa B, kB, MB, GB, TB, PB, KiB, MiB, GiB, TiB o PiB.`, 'text');
  return ok({ value, unit, bytes: value * unitInfo(unit).bytes });
}

export interface OsDisplay {
  os: 'Windows' | 'Linux' | 'macOS';
  /** What the learner will read on screen, e.g. "3.64 TB". */
  shows: string;
  note: string;
}

export interface AdvertisedVsShown {
  /** What the label on the box says. */
  advertised: Quantity;
  bytes: number;
  /** The same bytes in the binary unit of the same rank (TB → TiB). */
  shown: Quantity;
  /** shown.value / advertised.value, e.g. 0.9095 for TB → TiB. */
  ratio: number;
  /** How much smaller the number looks, e.g. 9.05 (%) for TB → TiB. Nothing is actually lost. */
  differencePercent: number;
  /** advertised.value − shown.value, in "units" (e.g. 0.36 for a 4 TB disk). */
  apparentLoss: number;
  explanation: string;
  steps: Step[];
  byOs: OsDisplay[];
}

/**
 * "Why does my 4 TB disk show 3.64 TB?" — `explainAdvertisedCapacity(4, 'TB')`.
 * Manufacturers label disks in decimal units; Windows and most Linux tools divide by 1024.
 */
export function explainAdvertisedCapacity(value: number, unit: DecimalUnit = 'TB'): Result<AdvertisedVsShown, UnitErrorCode> {
  const v = validateValue(value);
  if (!v.ok) return v;
  if (!DECIMAL_UNITS.includes(unit)) {
    return fail('unit-not-decimal', 'Los fabricantes anuncian la capacidad en unidades decimales: elige kB, MB, GB, TB o PB.', 'unit');
  }
  const info = unitInfo(unit);
  const target = binaryCounterpart(unit);
  const targetInfo = unitInfo(target);
  const bytes = value * info.bytes;
  const shownValue = bytes / targetInfo.bytes;
  const ratio = info.bytes / targetInfo.bytes;
  const differencePercent = (1 - ratio) * 100;
  const advertised = quantity(value, unit, 6);
  const shown = quantity(shownValue, target, 2);
  const shownNumber = formatNumber(shownValue, 2);
  const steps: Step[] = [
    {
      title: 'Lo que vende el fabricante',
      detail: `El fabricante usa unidades decimales: 1 ${unit} = ${info.factorText} bytes (${info.powerText}).`,
      formula: `${formatNumber(value, 6)} × ${info.factorText}`,
      result: `${formatNumber(bytes, 0)} B`,
    },
    {
      title: 'Lo que cuenta el sistema operativo',
      detail: `Windows y la mayoría de las herramientas de Linux dividen entre potencias de 1024: 1 ${target} = ${targetInfo.factorText} = ${formatNumber(targetInfo.bytes, 0)} bytes (${targetInfo.powerText}).`,
      formula: `${formatNumber(bytes, 0)} ÷ ${targetInfo.factorText}`,
      result: shown.text,
    },
    {
      title: 'La diferencia es solo de unidades',
      detail: `Cada ${unit} es un ${formatPercent(differencePercent, 2)} más pequeño que un ${target}, así que el número baja de ${formatNumber(value, 6)} a ${shownNumber}. El disk tiene exactamente los mismos bytes: no se perdió nada.`,
      formula: `(1 − ${info.factorText} ÷ ${targetInfo.factorText}) × 100`,
      result: formatPercent(differencePercent, 2),
    },
  ];
  const byOs: OsDisplay[] = [
    { os: 'Windows', shows: `${shownNumber} ${unit}`, note: `Calcula en binario pero escribe "${unit}": en realidad son ${target}.` },
    {
      os: 'Linux',
      shows: `${shownNumber} ${target}`,
      note: `lsblk y df -h usan potencias de 1024 y abrevian la unidad con una letra (${target.charAt(0)}). Con df -H o lsblk --si verás unidades decimales (${formatNumber(value, 2)} ${unit}).`,
    },
    { os: 'macOS', shows: `${formatNumber(value, 2)} ${unit}`, note: 'Desde Mac OS X 10.6 muestra unidades decimales, igual que el fabricante.' },
  ];
  return ok({
    advertised,
    bytes,
    shown,
    ratio,
    differencePercent,
    apparentLoss: value - shownValue,
    explanation: `Un disk de ${advertised.text} tiene ${formatNumber(bytes, 0)} bytes. El fabricante los cuenta en unidades de 1000 y el sistema operativo en unidades de 1024, por eso ves ${shown.text} (que Windows rotula como "${shownNumber} ${unit}"). No falta espacio: son los mismos bytes con otra unidad.`,
    steps,
    byOs,
  });
}

export type FilesystemId = 'ext4' | 'xfs' | 'ntfs' | 'zfs';

export interface FilesystemProfile {
  id: FilesystemId;
  name: string;
  /** Share of the volume used by the filesystem's own structures (rule of thumb). */
  metadataPercent: number;
  /** Share kept back by default (not available to regular users). */
  reservedPercent: number;
  metadataNote: string;
  reservedNote: string;
}

/**
 * Rule-of-thumb figures, NOT exact values: the real overhead depends on the mkfs options, the volume size and how
 * many files are stored. Good enough to plan capacity; always confirm with `df` on the real system.
 */
export const FILESYSTEM_PROFILES: Readonly<Record<FilesystemId, FilesystemProfile>> = {
  ext4: {
    id: 'ext4',
    name: 'ext4',
    metadataPercent: 1.6,
    reservedPercent: 5,
    metadataNote:
      'Con las opciones por defecto de mkfs.ext4 se crea un inode de 256 bytes por cada 16 KiB (≈ 1.56 % del volumen), más el journal (hasta 1 GiB) y las tablas de grupos.',
    reservedNote: 'Por defecto se reserva el 5 % de los bloques para root (se cambia con tune2fs -m). En volúmenes de datos grandes se suele bajar a 1 % o 0 %.',
  },
  xfs: {
    id: 'xfs',
    name: 'XFS',
    metadataPercent: 1,
    reservedPercent: 0,
    metadataNote: 'XFS asigna los inodes de forma dinámica; el log interno (hasta 2 GiB) y los metadatos de cada allocation group suelen quedar por debajo del 1 %.',
    reservedNote: 'No reserva un porcentaje para root.',
  },
  ntfs: {
    id: 'ntfs',
    name: 'NTFS',
    metadataPercent: 0.5,
    reservedPercent: 0,
    metadataNote: 'Recién formateado ocupa muy poco ($MFT, $LogFile, $Bitmap); la $MFT crece aproximadamente 1 KiB por cada archivo. 0.5 % es una estimación conservadora.',
    reservedNote: 'La "MFT zone" (12.5 % por defecto) se reserva para que la $MFT crezca sin fragmentarse, pero se puede usar para datos cuando hace falta.',
  },
  zfs: {
    id: 'zfs',
    name: 'ZFS',
    metadataPercent: 1,
    reservedPercent: 3.125,
    metadataNote: 'Los metadatos dependen del recordsize y del número de archivos; alrededor del 1 % es habitual. No incluye la parity de RAID-Z.',
    reservedNote: 'OpenZFS reserva "slop space": 1/32 del pool (3.125 %; las versiones recientes lo limitan a 128 GiB). Además se recomienda no llenar el pool más del 80 %.',
  },
};

export interface FilesystemOverheadEstimate {
  filesystem: FilesystemProfile;
  /** Always true: remind the learner this is an estimate. */
  isRuleOfThumb: true;
  /** Spanish label to show next to the numbers. */
  label: string;
  raw: SizeView;
  metadata: SizeView;
  reserved: SizeView;
  /** Capacity of the formatted filesystem (raw − metadata): roughly the "Size" column of `df`. */
  formatted: SizeView;
  /** What regular users can actually fill (formatted − reserved): roughly "Avail" on an empty filesystem. */
  available: SizeView;
  availablePercent: number;
  steps: Step[];
  notes: string[];
}

/**
 * Estimates how much of a volume is left after formatting. `estimateFilesystemOverhead(4, 'TB', 'ext4')`.
 * Labelled rule of thumb — see `FILESYSTEM_PROFILES`.
 */
export function estimateFilesystemOverhead(value: number, unit: StorageUnit, filesystem: FilesystemId): Result<FilesystemOverheadEstimate, UnitErrorCode> {
  const b = toBytes(value, unit);
  if (!b.ok) return b;
  const profile = (FILESYSTEM_PROFILES as Record<string, FilesystemProfile | undefined>)[filesystem];
  if (!profile) return fail('unknown-filesystem', `No tengo datos del filesystem "${filesystem}". Elige ext4, XFS, NTFS o ZFS.`, 'filesystem');
  const rawBytes = b.value;
  const metadataBytes = (rawBytes * profile.metadataPercent) / 100;
  const formattedBytes = rawBytes - metadataBytes;
  // The reserved share is taken from the whole volume, as tune2fs -m and the ZFS slop space do.
  const reservedBytes = (rawBytes * profile.reservedPercent) / 100;
  const availableBytes = formattedBytes - reservedBytes;
  const raw = sizeView(rawBytes);
  const steps: Step[] = [
    {
      title: 'Estructuras del filesystem',
      detail: profile.metadataNote,
      formula: `${raw.binary.text} × ${formatNumber(profile.metadataPercent, 3)} %`,
      result: sizeView(metadataBytes).binary.text,
    },
    {
      title: 'Espacio reservado',
      detail: profile.reservedNote,
      formula: `${raw.binary.text} × ${formatNumber(profile.reservedPercent, 3)} %`,
      result: sizeView(reservedBytes).binary.text,
    },
    {
      title: 'Espacio disponible estimado',
      detail: 'Resta las estructuras y la reserva del tamaño del volumen. Es una estimación: confirma siempre con df en el sistema real.',
      formula: `${raw.binary.text} − ${sizeView(metadataBytes).binary.text} − ${sizeView(reservedBytes).binary.text}`,
      result: sizeView(availableBytes).binary.text,
    },
  ];
  return ok({
    filesystem: profile,
    isRuleOfThumb: true,
    label: 'Estimación (regla práctica, no un valor exacto)',
    raw,
    metadata: sizeView(metadataBytes),
    reserved: sizeView(reservedBytes),
    formatted: sizeView(formattedBytes),
    available: sizeView(availableBytes),
    availablePercent: rawBytes === 0 ? 0 : (availableBytes / rawBytes) * 100,
    steps,
    notes: [
      'El overhead real depende de las opciones de mkfs, del tamaño del volumen y de cuántos archivos guardes.',
      'Además del filesystem, deja margen libre: un volumen por encima del 80–90 % de uso rinde peor y es más difícil de mantener.',
    ],
  });
}

/** Percentage by which each decimal unit is smaller than its binary counterpart (kB 2.34 %, …, TB 9.05 %). */
export const DECIMAL_VS_BINARY_GAP: ReadonlyArray<{ decimal: DecimalUnit; binary: BinaryUnit; ratio: number; gapPercent: number }> = DECIMAL_UNITS.map((d) => {
  const b = binaryCounterpart(d);
  const ratio = unitInfo(d).bytes / unitInfo(b).bytes;
  return { decimal: d, binary: b, ratio, gapPercent: (1 - ratio) * 100 };
});

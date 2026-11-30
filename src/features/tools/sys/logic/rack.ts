/** Rack units (EIA-310): conversions, how many devices fit and reference data. */
import { formatNumber } from './format';
import { fail, ok } from './result';
import type { Result, Step } from './result';

export const MM_PER_U = 44.45;
export const INCHES_PER_U = 1.75;
export const MM_PER_INCH = 25.4;
/** Real devices are 0.79 mm (1/32 in) shorter than their nominal height so neighbours can slide in. */
export const DEVICE_CLEARANCE_MM = 0.79;

export type RackErrorCode = 'invalid-units' | 'invalid-length' | 'invalid-device' | 'invalid-rack';

export interface RackHeight {
  units: number;
  mm: number;
  inches: number;
  /** Real height of a device that occupies this many U (nominal minus clearance). */
  deviceMm: number;
  steps: Step[];
}

/** 42 U → 1866.9 mm = 73.5 in. */
export function unitsToLength(units: number): Result<RackHeight, RackErrorCode> {
  if (!Number.isFinite(units) || units <= 0 || !Number.isInteger(units * 2)) return fail('invalid-units', 'Las unidades de rack (U) deben ser un número positivo, entero o con .5 (por ejemplo 1, 2, 42).', 'units');
  const mm = units * MM_PER_U;
  const inches = units * INCHES_PER_U;
  return ok({
    units,
    mm,
    inches,
    deviceMm: mm - DEVICE_CLEARANCE_MM,
    steps: [
      { title: '1 U = 44.45 mm = 1.75 in', detail: 'La altura de rack se mide en "rack units" definidas por el estándar EIA-310.', formula: `${formatNumber(units, 1)} U × 44.45 mm`, result: `${formatNumber(mm, 2)} mm` },
      { title: 'En pulgadas', detail: 'Multiplica por 1.75 in por U.', formula: `${formatNumber(units, 1)} U × 1.75 in`, result: `${formatNumber(inches, 2)} in` },
    ],
  });
}

export interface LengthToUnits {
  mm: number;
  exactUnits: number;
  /** Whole U that fit completely. */
  wholeUnits: number;
  leftoverMm: number;
}

/** How many whole U fit in a length given in mm (or inches with `unit: 'in'`). */
export function lengthToUnits(length: number, unit: 'mm' | 'in' = 'mm'): Result<LengthToUnits, RackErrorCode> {
  if (!Number.isFinite(length) || length <= 0) return fail('invalid-length', 'La longitud debe ser un número mayor que 0.', 'length');
  const mm = unit === 'in' ? length * MM_PER_INCH : length;
  const exact = mm / MM_PER_U;
  const whole = Math.floor(exact + 1e-9);
  return ok({ mm, exactUnits: exact, wholeUnits: whole, leftoverMm: mm - whole * MM_PER_U });
}

export interface RackDevice {
  name: string;
  /** Height in U. */
  units: number;
  quantity?: number;
}

export interface FitPlacement {
  name: string;
  units: number;
  quantity: number;
  totalUnits: number;
  /** 1-based U of the bottom of the first unit (stacked in the given order from the bottom). */
  startU: number;
  endU: number;
  fits: boolean;
}

export interface FitResult {
  rackUnits: number;
  reservedUnits: number;
  usableUnits: number;
  usedUnits: number;
  freeUnits: number;
  allFit: boolean;
  /** How many U are missing when it does not fit. */
  missingUnits: number;
  placements: FitPlacement[];
  /** Largest device (in U) that still fits in the remaining space. */
  largestFreeBlock: number;
  utilizationPercent: number;
  notes: string[];
}

/** Stacks devices from the bottom (U1) in order. `reservedUnits` leaves room for cable management, PDUs in 1U, growth, etc. */
export function fitDevices(rackUnits: number, devices: readonly RackDevice[], reservedUnits = 0): Result<FitResult, RackErrorCode> {
  if (!Number.isInteger(rackUnits) || rackUnits < 1 || rackUnits > 100) return fail('invalid-rack', 'El rack debe tener entre 1 y 100 U (los comunes son 12, 22, 24, 42 y 48).', 'rackUnits');
  if (!Number.isInteger(reservedUnits) || reservedUnits < 0 || reservedUnits > rackUnits) return fail('invalid-rack', 'Las U reservadas deben ser un entero entre 0 y el tamaño del rack.', 'reservedUnits');
  const placements: FitPlacement[] = [];
  const usable = rackUnits - reservedUnits;
  let cursor = 1;
  for (const d of devices) {
    const quantity = d.quantity ?? 1;
    if (!Number.isFinite(d.units) || d.units <= 0 || !Number.isInteger(d.units) || !Number.isInteger(quantity) || quantity < 1) {
      return fail('invalid-device', `El equipo "${d.name}" necesita una altura entera en U (≥ 1) y una cantidad entera ≥ 1.`, 'devices');
    }
    const total = d.units * quantity;
    placements.push({ name: d.name, units: d.units, quantity, totalUnits: total, startU: cursor, endU: cursor + total - 1, fits: cursor + total - 1 <= usable });
    cursor += total;
  }
  const used = cursor - 1;
  const free = Math.max(0, usable - used);
  const allFit = used <= usable;
  const notes: string[] = [];
  if (!allFit) notes.push(`Faltan ${used - usable} U: hace falta un rack más grande o un segundo rack.`);
  if (allFit && usable > 0 && used / usable > 0.85) notes.push('El rack queda casi lleno: deja espacio para crecer, ventilación y cable management.');
  notes.push('Regla práctica: instala lo más pesado (UPS, servers) abajo para bajar el centro de gravedad.');
  return ok({ rackUnits, reservedUnits, usableUnits: usable, usedUnits: used, freeUnits: free, allFit, missingUnits: allFit ? 0 : used - usable, placements, largestFreeBlock: free, utilizationPercent: usable > 0 ? (used / usable) * 100 : 0, notes });
}

/** How many identical devices of `deviceUnits` fit in a rack. */
export function devicesThatFit(rackUnits: number, deviceUnits: number, reservedUnits = 0): Result<{ count: number; usedUnits: number; leftoverUnits: number }, RackErrorCode> {
  if (!Number.isInteger(rackUnits) || rackUnits < 1) return fail('invalid-rack', 'El rack debe tener al menos 1 U.', 'rackUnits');
  if (!Number.isInteger(deviceUnits) || deviceUnits < 1) return fail('invalid-device', 'La altura del equipo debe ser un entero de al menos 1 U.', 'deviceUnits');
  if (!Number.isInteger(reservedUnits) || reservedUnits < 0 || reservedUnits >= rackUnits) return fail('invalid-rack', 'Las U reservadas deben ser menores que el rack.', 'reservedUnits');
  const usable = rackUnits - reservedUnits;
  const count = Math.floor(usable / deviceUnits);
  return ok({ count, usedUnits: count * deviceUnits, leftoverUnits: usable - count * deviceUnits });
}

export interface RackReference {
  id: string;
  name: string;
  value: string;
  note: string;
}

export const RACK_WIDTHS: readonly RackReference[] = [
  { id: 'w19', name: 'Rack de 19 pulgadas', value: '482.6 mm (19 in) de panel; 450.9 mm (17.75 in) de apertura útil', note: 'El estándar universal de servers, switches y patch panels (EIA-310).' },
  { id: 'w23', name: 'Rack de 23 pulgadas', value: '584.2 mm (23 in) de panel', note: 'Telecomunicaciones y equipos antiguos; los equipos de 19 in usan adaptadores.' },
  { id: 'w21', name: 'Open Rack (OCP)', value: '537 mm de apertura (21 in), OU de 48 mm', note: 'Hyperscalers; no es compatible con equipos EIA de 19 in sin adaptar.' },
  { id: 'w10', name: 'Rack de 10 pulgadas', value: '254 mm (10 in) de panel', note: 'Homelab y redes pequeñas; equipos compactos específicos.' },
];

export const RACK_DEPTHS: readonly RackReference[] = [
  { id: 'd600', name: '600 mm', value: '600 mm', note: 'Switches y equipos de red cortos; no entran servers largos.' },
  { id: 'd800', name: '800 mm', value: '800 mm', note: 'Servers cortos y de red. Revisa que el equipo más los cables entren.' },
  { id: 'd1000', name: '1000 mm', value: '1000 mm', note: 'Servers estándar de 1U/2U (suelen medir 700-750 mm) con espacio para cables y PDU.' },
  { id: 'd1070', name: '1070 mm', value: '1070 mm', note: 'Servers profundos y almacenamiento.' },
  { id: 'd1200', name: '1200 mm', value: '1200 mm', note: 'Racks de datacenter para servers de hasta ~900 mm y mucho cableado.' },
];

export const COMMON_RACK_SIZES: readonly number[] = [4, 6, 9, 12, 15, 18, 22, 24, 27, 32, 37, 42, 45, 47, 48];

export const RACK_FACTS: readonly string[] = [
  '1 U = 44.45 mm = 1.75 in.',
  'Cada U tiene 3 agujeros de montaje con separación 15.875 mm, 15.875 mm y 12.7 mm (patrón 5/8 - 5/8 - 1/2 in).',
  'Un rack de 42 U mide 1866.9 mm de espacio útil (73.5 in); el rack completo es más alto por la base y el techo.',
  'Un equipo de "1U" mide 43.66 mm de alto reales (1.719 in) para dejar holgura.',
  'El flujo de aire normal es frente (cold aisle) a atrás (hot aisle); pon paneles ciegos (blanking panels) en U vacías.',
];

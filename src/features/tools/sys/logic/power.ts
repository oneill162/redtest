/**
 * Power and cooling for a rack or a small server room: W, VA, amps, BTU/h, tons of cooling, energy cost,
 * PDU/circuit check (80 % continuous-load rule), UPS sizing and a simplified UPS runtime estimate.
 *
 * Formulas (single phase):
 *   VA = W ÷ power factor          A = VA ÷ V
 *   BTU/h = W × 3.412              tons = BTU/h ÷ 12 000
 *   kWh = W × hours ÷ 1000
 */
import { formatDuration, formatNumber, formatPercent } from './format';
import { fail, isFiniteNumber, ok } from './result';
import type { Result, Step } from './result';

/** Power factor assumed when an item does not state one (typical of server PSUs with active PFC). Rule of thumb. */
export const DEFAULT_POWER_FACTOR = 0.95;
/** 1 W of electrical load becomes 3.412141633 BTU/h of heat. */
export const BTU_PER_HOUR_PER_WATT = 3.412141633;
/** 1 ton of refrigeration = 12 000 BTU/h (≈ 3.517 kW). */
export const BTU_PER_HOUR_PER_TON = 12000;
/** Average month: 8760 h ÷ 12. */
export const HOURS_PER_MONTH = 730;
/** Single-phase voltages shown by default. 208 V is line-to-line on a 120/208 V three-phase service. */
export const STANDARD_VOLTAGES: readonly number[] = [120, 208, 230];
/** Continuous loads (3 h or more) must stay at or below 80 % of the breaker rating (North American NEC practice). */
export const CONTINUOUS_LOAD_FACTOR = 0.8;

export type PowerErrorCode =
  | 'no-items'
  | 'invalid-name'
  | 'invalid-watts'
  | 'invalid-quantity'
  | 'invalid-power-factor'
  | 'invalid-tariff'
  | 'invalid-hours'
  | 'invalid-load-percent'
  | 'invalid-voltage'
  | 'invalid-breaker'
  | 'invalid-load'
  | 'invalid-factor'
  | 'va-less-than-watts'
  | 'invalid-growth'
  | 'invalid-battery'
  | 'invalid-efficiency'
  | 'invalid-exponent';

export interface EquipmentItem {
  name: string;
  /** Real power of ONE unit, in watts. */
  watts: number;
  /** Default 1. */
  quantity?: number;
  /** 0 < PF ≤ 1. Default `DEFAULT_POWER_FACTOR`. */
  powerFactor?: number;
}

export interface PowerInput {
  items: readonly EquipmentItem[];
  /** Price of one kWh. When omitted, costs are null. */
  tariffPerKwh?: number;
  /** Text to print next to costs, e.g. "USD" or "$". Default "". */
  currency?: string;
  /** Default 730 (average month). */
  hoursPerMonth?: number;
  /** Average load as a percentage of the listed watts, used ONLY for energy and cost. Default 100. */
  averageLoadPercent?: number;
  /** Default [120, 208, 230]. */
  voltages?: readonly number[];
}

export interface PowerItemResult {
  name: string;
  quantity: number;
  wattsEach: number;
  powerFactor: number;
  /** True when the item had no power factor and the default was used. */
  assumedPowerFactor: boolean;
  totalWatts: number;
  totalVa: number;
  /** Share of the total watts, 0–100. */
  sharePercent: number;
}

export interface AmpsAtVoltage {
  voltage: number;
  amps: number;
  /** "12.28 A a 120 V" */
  text: string;
}

export interface EnergyEstimate {
  /** Watts actually used for the energy figures (total × averageLoadPercent). */
  averageWatts: number;
  hoursPerMonth: number;
  kwhPerDay: number;
  kwhPerMonth: number;
  kwhPerYear: number;
  tariffPerKwh: number | null;
  currency: string;
  costPerMonth: number | null;
  costPerYear: number | null;
}

export interface PowerSummary {
  items: PowerItemResult[];
  totalWatts: number;
  totalVa: number;
  /** Overall power factor = total W ÷ total VA. */
  powerFactor: number;
  amps: AmpsAtVoltage[];
  btuPerHour: number;
  coolingTons: number;
  /** Cooling load in kW (equals the electrical load: every watt ends up as heat). */
  coolingKw: number;
  energy: EnergyEstimate;
  steps: Step[];
  notes: string[];
}

function validPowerFactor(pf: number): boolean {
  return isFiniteNumber(pf) && pf > 0 && pf <= 1;
}

/**
 * Totals for a list of equipment.
 * `calculatePower({ items: [{ name: 'Server', watts: 450, quantity: 3 }], tariffPerKwh: 0.15 })`.
 */
export function calculatePower(input: PowerInput): Result<PowerSummary, PowerErrorCode> {
  const { items } = input;
  if (!Array.isArray(items) || items.length === 0) return fail('no-items', 'Añade al menos un equipo a la lista.', 'items');
  const hoursPerMonth = input.hoursPerMonth ?? HOURS_PER_MONTH;
  if (!isFiniteNumber(hoursPerMonth) || hoursPerMonth <= 0 || hoursPerMonth > 744) {
    return fail('invalid-hours', 'Las horas de uso por mes deben estar entre 1 y 744 (31 días × 24 h).', 'hoursPerMonth');
  }
  const loadPercent = input.averageLoadPercent ?? 100;
  if (!isFiniteNumber(loadPercent) || loadPercent <= 0 || loadPercent > 100) {
    return fail('invalid-load-percent', 'La carga promedio debe ser un porcentaje mayor que 0 y hasta 100.', 'averageLoadPercent');
  }
  const tariff = input.tariffPerKwh;
  if (tariff !== undefined && (!isFiniteNumber(tariff) || tariff < 0)) {
    return fail('invalid-tariff', 'La tarifa por kWh debe ser un número igual o mayor que 0.', 'tariffPerKwh');
  }
  const voltages = input.voltages ?? STANDARD_VOLTAGES;
  for (const v of voltages) {
    if (!isFiniteNumber(v) || v <= 0) return fail('invalid-voltage', 'Cada voltaje debe ser un número mayor que 0.', 'voltages');
  }

  const rows: PowerItemResult[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const label = item.name?.trim() ? `"${item.name.trim()}"` : `n.º ${i + 1}`;
    if (!isFiniteNumber(item.watts) || item.watts <= 0) {
      return fail('invalid-watts', `El equipo ${label} necesita una potencia en watts mayor que 0.`, `items[${i}].watts`);
    }
    const quantity = item.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1) {
      return fail('invalid-quantity', `La cantidad del equipo ${label} debe ser un número entero igual o mayor que 1.`, `items[${i}].quantity`);
    }
    const assumed = item.powerFactor === undefined;
    const pf = item.powerFactor ?? DEFAULT_POWER_FACTOR;
    if (!validPowerFactor(pf)) {
      return fail('invalid-power-factor', `El power factor del equipo ${label} debe ser mayor que 0 y como máximo 1 (por ejemplo 0.95).`, `items[${i}].powerFactor`);
    }
    const totalWatts = item.watts * quantity;
    rows.push({
      name: item.name?.trim() || `Equipo ${i + 1}`,
      quantity,
      wattsEach: item.watts,
      powerFactor: pf,
      assumedPowerFactor: assumed,
      totalWatts,
      totalVa: totalWatts / pf,
      sharePercent: 0,
    });
  }
  const totalWatts = rows.reduce((a, r) => a + r.totalWatts, 0);
  const totalVa = rows.reduce((a, r) => a + r.totalVa, 0);
  for (const row of rows) row.sharePercent = (row.totalWatts / totalWatts) * 100;
  const amps: AmpsAtVoltage[] = voltages.map((voltage) => {
    const a = totalVa / voltage;
    return { voltage, amps: a, text: `${formatNumber(a, 2)} A a ${formatNumber(voltage, 0)} V` };
  });
  const btuPerHour = totalWatts * BTU_PER_HOUR_PER_WATT;
  const coolingTons = btuPerHour / BTU_PER_HOUR_PER_TON;
  const averageWatts = (totalWatts * loadPercent) / 100;
  const kwhPerMonth = (averageWatts * hoursPerMonth) / 1000;
  const kwhPerYear = kwhPerMonth * 12;
  const energy: EnergyEstimate = {
    averageWatts,
    hoursPerMonth,
    kwhPerDay: (kwhPerMonth * 12) / 365,
    kwhPerMonth,
    kwhPerYear,
    tariffPerKwh: tariff ?? null,
    currency: input.currency ?? '',
    costPerMonth: tariff === undefined ? null : kwhPerMonth * tariff,
    costPerYear: tariff === undefined ? null : kwhPerYear * tariff,
  };
  const money = (n: number) => `${formatNumber(n, 2, { minDecimals: 2 })}${energy.currency ? ` ${energy.currency}` : ''}`;
  const firstVoltage = amps[0];
  const steps: Step[] = [
    {
      title: 'Suma la potencia real (W)',
      detail: 'Multiplica los watts de cada equipo por su cantidad y suma todo. Los watts son la energía que realmente se consume y se convierte en calor.',
      formula: rows.map((r) => (r.quantity > 1 ? `${r.quantity} × ${formatNumber(r.wattsEach, 1)}` : formatNumber(r.wattsEach, 1))).join(' + '),
      result: `${formatNumber(totalWatts, 1)} W`,
    },
    {
      title: 'Calcula la potencia aparente (VA)',
      detail: 'Divide los watts de cada equipo entre su power factor y suma. Los VA son lo que deben soportar el UPS, el PDU y el circuito.',
      formula: rows.map((r) => `${formatNumber(r.totalWatts, 1)} ÷ ${formatNumber(r.powerFactor, 2)}`).join(' + '),
      result: `${formatNumber(totalVa, 1)} VA (power factor global ${formatNumber(totalWatts / totalVa, 2)})`,
    },
  ];
  if (firstVoltage) {
    steps.push({
      title: 'Corriente en el circuito (A)',
      detail: 'En monofásico la corriente es la potencia aparente dividida entre el voltaje. A mayor voltaje, menos amperios para la misma carga.',
      formula: `${formatNumber(totalVa, 1)} VA ÷ ${formatNumber(firstVoltage.voltage, 0)} V`,
      result: `${formatNumber(firstVoltage.amps, 2)} A`,
    });
  }
  steps.push(
    {
      title: 'Calor que hay que retirar (BTU/h)',
      detail: 'Prácticamente toda la electricidad que consume el equipo de TI termina como calor: 1 W equivale a 3.412 BTU/h.',
      formula: `${formatNumber(totalWatts, 1)} W × 3.412`,
      result: `${formatNumber(btuPerHour, 0)} BTU/h`,
    },
    {
      title: 'Toneladas de refrigeración',
      detail: 'Una tonelada de refrigeración retira 12 000 BTU/h.',
      formula: `${formatNumber(btuPerHour, 0)} ÷ 12 000`,
      result: `${formatNumber(coolingTons, 2)} toneladas`,
    },
    {
      title: 'Energía por mes (kWh)',
      detail: `Multiplica los watts promedio por las horas de uso y divide entre 1000.${loadPercent < 100 ? ` Se usa el ${formatPercent(loadPercent, 0)} de la potencia listada como carga promedio.` : ''}`,
      formula: `${formatNumber(averageWatts, 1)} W × ${formatNumber(hoursPerMonth, 0)} h ÷ 1000`,
      result: `${formatNumber(kwhPerMonth, 1)} kWh`,
    },
  );
  if (energy.costPerMonth !== null && tariff !== undefined) {
    steps.push({
      title: 'Costo por mes',
      detail: 'Multiplica los kWh del mes por la tarifa. No incluye el consumo del aire acondicionado ni cargos fijos de la factura.',
      formula: `${formatNumber(kwhPerMonth, 1)} kWh × ${formatNumber(tariff, 4)}`,
      result: money(energy.costPerMonth),
    });
  }
  const notes = [
    'W (potencia real) es lo que pagas y lo que se convierte en calor; VA (potencia aparente) es lo que deben soportar el UPS, el PDU y el breaker.',
    'La potencia de la placa de un power supply es su máximo. El consumo real suele ser bastante menor: mídelo con un PDU con medición o desde el BMC del server para afinar el cálculo.',
  ];
  if (rows.some((r) => r.assumedPowerFactor)) {
    notes.push(`En los equipos sin power factor indicado se asumió ${formatNumber(DEFAULT_POWER_FACTOR, 2)} (regla práctica para power supplies con PFC activo).`);
  }
  notes.push('El aire acondicionado debe cubrir además otras fuentes de calor de la sala: personas, iluminación, UPS y ganancia por paredes.');
  return ok({ items: rows, totalWatts, totalVa, powerFactor: totalWatts / totalVa, amps, btuPerHour, coolingTons, coolingKw: totalWatts / 1000, energy, steps, notes });
}

export type CircuitStatus = 'ok' | 'over-continuous-limit' | 'overload';

export interface CircuitCheckInput {
  /** Apparent power of the load in VA (use `PowerSummary.totalVa`). */
  loadVa: number;
  voltage: number;
  /** Rating of the breaker / PDU in amps (15, 20, 30…). */
  breakerAmps: number;
  /** Default 0.8. */
  continuousFactor?: number;
  /**
   * True when the equipment is fed by two PDUs (A + B) with redundant power supplies: each feed must be able to
   * carry the WHOLE load alone when the other one fails.
   */
  redundantFeeds?: boolean;
}

export interface CircuitCheck {
  voltage: number;
  breakerAmps: number;
  loadVa: number;
  /** Amps one feed must carry in the worst case (the whole load). */
  loadAmps: number;
  /** V × breaker amps. */
  breakerVa: number;
  continuousFactor: number;
  /** breaker amps × 0.8. */
  continuousLimitAmps: number;
  continuousLimitVa: number;
  /** loadAmps ÷ breakerAmps × 100. */
  utilizationPercent: number;
  /** continuousLimitAmps − loadAmps (negative when over the limit). */
  headroomAmps: number;
  headroomVa: number;
  status: CircuitStatus;
  /** Spanish verdict. */
  statusText: string;
  /** Present when `redundantFeeds` is true. */
  redundant: { normalAmpsPerFeed: number; normalUtilizationPercent: number; failoverAmps: number; note: string } | null;
  steps: Step[];
  notes: string[];
}

/**
 * Checks a load against a circuit or PDU using the 80 % rule for continuous loads.
 * `checkCircuit({ loadVa: 1800, voltage: 120, breakerAmps: 20 })` → 15 A of a 16 A limit: ok.
 */
export function checkCircuit(input: CircuitCheckInput): Result<CircuitCheck, PowerErrorCode> {
  const { loadVa, voltage, breakerAmps } = input;
  if (!isFiniteNumber(loadVa) || loadVa < 0) return fail('invalid-load', 'La carga en VA debe ser un número igual o mayor que 0.', 'loadVa');
  if (!isFiniteNumber(voltage) || voltage <= 0) return fail('invalid-voltage', 'El voltaje debe ser un número mayor que 0.', 'voltage');
  if (!isFiniteNumber(breakerAmps) || breakerAmps <= 0) return fail('invalid-breaker', 'La capacidad del breaker debe ser un número de amperios mayor que 0.', 'breakerAmps');
  const factor = input.continuousFactor ?? CONTINUOUS_LOAD_FACTOR;
  if (!isFiniteNumber(factor) || factor <= 0 || factor > 1) return fail('invalid-factor', 'El factor de carga continua debe ser mayor que 0 y como máximo 1 (lo normal es 0.8).', 'continuousFactor');

  const loadAmps = loadVa / voltage;
  const limitAmps = breakerAmps * factor;
  const utilization = (loadAmps / breakerAmps) * 100;
  // Tiny tolerance so that a load exactly at the limit is not flagged because of floating point.
  const eps = 1e-9;
  const status: CircuitStatus = loadAmps <= limitAmps + eps ? 'ok' : loadAmps <= breakerAmps + eps ? 'over-continuous-limit' : 'overload';
  const pct = formatPercent(factor * 100, 0);
  const loadText = `${formatNumber(loadAmps, 2)} A`;
  const statusText =
    status === 'ok'
      ? `Correcto: la carga (${loadText}) no supera el ${pct} del breaker de ${formatNumber(breakerAmps, 1)} A (${formatNumber(limitAmps, 2)} A). Quedan ${formatNumber(limitAmps - loadAmps, 2)} A de margen.`
      : status === 'over-continuous-limit'
        ? `Atención: la carga (${loadText}) cabe en el breaker de ${formatNumber(breakerAmps, 1)} A pero supera el ${pct} permitido para carga continua (${formatNumber(limitAmps, 2)} A). Reparte equipos en otro circuito.`
        : `Sobrecarga: la carga (${loadText}) supera la capacidad del breaker de ${formatNumber(breakerAmps, 1)} A. El breaker se disparará.`;
  const steps: Step[] = [
    {
      title: 'Corriente de la carga',
      detail: 'Divide la potencia aparente entre el voltaje del circuito.',
      formula: `${formatNumber(loadVa, 1)} VA ÷ ${formatNumber(voltage, 0)} V`,
      result: loadText,
    },
    {
      title: `Límite para carga continua (${pct})`,
      detail: 'Los equipos de TI funcionan 24/7, es decir, son carga continua: el circuito no debe pasar del 80 % de la capacidad del breaker.',
      formula: `${formatNumber(breakerAmps, 1)} A × ${formatNumber(factor, 2)}`,
      result: `${formatNumber(limitAmps, 2)} A (${formatNumber(limitAmps * voltage, 0)} VA)`,
    },
    {
      title: 'Compara',
      detail: 'La corriente de la carga debe ser igual o menor que el límite.',
      formula: `${loadText} ${loadAmps <= limitAmps + eps ? '≤' : '>'} ${formatNumber(limitAmps, 2)} A`,
      result: `uso del breaker: ${formatPercent(utilization, 1)}`,
    },
  ];
  let redundant: CircuitCheck['redundant'] = null;
  if (input.redundantFeeds) {
    redundant = {
      normalAmpsPerFeed: loadAmps / 2,
      normalUtilizationPercent: utilization / 2,
      failoverAmps: loadAmps,
      note: `Con feeds A + B cada PDU lleva en condiciones normales la mitad de la carga (${formatNumber(loadAmps / 2, 2)} A, ${formatPercent(utilization / 2, 1)} del breaker). Si un feed falla, el otro recibe toda la carga (${loadText}): por eso cada feed no debe pasar del ${formatPercent((factor * 100) / 2, 0)} en operación normal.`,
    };
    steps.push({
      title: 'Feeds redundantes A + B',
      detail: 'Cada feed se dimensiona para llevar TODA la carga él solo; en operación normal cada uno lleva la mitad.',
      formula: `${loadText} ÷ 2`,
      result: `${formatNumber(loadAmps / 2, 2)} A por feed en operación normal`,
    });
  }
  return ok({
    voltage,
    breakerAmps,
    loadVa,
    loadAmps,
    breakerVa: voltage * breakerAmps,
    continuousFactor: factor,
    continuousLimitAmps: limitAmps,
    continuousLimitVa: limitAmps * voltage,
    utilizationPercent: utilization,
    headroomAmps: limitAmps - loadAmps,
    headroomVa: (limitAmps - loadAmps) * voltage,
    status,
    statusText,
    redundant,
    steps,
    notes: [
      'La regla del 80 % viene de la práctica eléctrica norteamericana (NEC) para cargas continuas de 3 horas o más. En otros países consulta la normativa local; aun así, dejar ese margen es una buena práctica.',
      'Revisa también el límite del propio PDU y de cada conector (por ejemplo, un outlet C13 soporta menos corriente que un C19).',
    ],
  });
}

export interface CircuitReference {
  label: string;
  voltage: number;
  breakerAmps: number;
  /** Typical plug or connector. */
  connector: string;
  /** VA available at 80 %. */
  continuousVa: number;
}

/** Common single-phase circuits found in racks, with the VA available at 80 % continuous load. */
export const COMMON_CIRCUITS: readonly CircuitReference[] = [
  { label: '120 V / 15 A', voltage: 120, breakerAmps: 15, connector: 'NEMA 5-15', continuousVa: 1440 },
  { label: '120 V / 20 A', voltage: 120, breakerAmps: 20, connector: 'NEMA 5-20', continuousVa: 1920 },
  { label: '120 V / 30 A', voltage: 120, breakerAmps: 30, connector: 'NEMA L5-30', continuousVa: 2880 },
  { label: '208 V / 20 A', voltage: 208, breakerAmps: 20, connector: 'NEMA L6-20', continuousVa: 3328 },
  { label: '208 V / 30 A', voltage: 208, breakerAmps: 30, connector: 'NEMA L6-30', continuousVa: 4992 },
  { label: '230 V / 16 A', voltage: 230, breakerAmps: 16, connector: 'IEC 60309 16 A / C20', continuousVa: 2944 },
  { label: '230 V / 32 A', voltage: 230, breakerAmps: 32, connector: 'IEC 60309 32 A', continuousVa: 5888 },
];

/** UPS sizes commonly sold, in VA. */
export const STANDARD_UPS_VA: readonly number[] = [500, 750, 1000, 1500, 2000, 2200, 3000, 5000, 6000, 8000, 10000, 15000, 20000, 30000, 40000, 60000, 80000, 100000];

export interface UpsSizingInput {
  loadWatts: number;
  /** Apparent power of the load. Default: loadWatts ÷ `DEFAULT_POWER_FACTOR`. */
  loadVa?: number;
  /** Expected growth of the load, in percent. Default 20. */
  growthPercent?: number;
  /** Highest load you want on the UPS, in percent of its capacity (headroom). Default 80. */
  maxLoadPercent?: number;
  /** Output power factor of the UPS (W ÷ VA on its label). Default 0.9. */
  upsPowerFactor?: number;
}

export interface UpsSizing {
  loadWatts: number;
  loadVa: number;
  growthPercent: number;
  maxLoadPercent: number;
  upsPowerFactor: number;
  /** Load after growth. */
  designWatts: number;
  designVa: number;
  /** Capacity needed so that the design load is at most `maxLoadPercent` of the UPS. */
  requiredWatts: number;
  requiredVa: number;
  /** VA rating the UPS needs to satisfy BOTH limits: max(requiredVa, requiredWatts ÷ upsPowerFactor). */
  minimumUpsVa: number;
  /** Which of the two limits decides the size. */
  limitingFactor: 'watts' | 'va';
  /** Next standard size, or null when the load is beyond the list (use a modular or three-phase UPS). */
  recommended: { va: number; watts: number; loadPercentToday: number; loadPercentWithGrowth: number } | null;
  steps: Step[];
  notes: string[];
}

/**
 * Recommends a UPS size with room for growth and headroom.
 * `sizeUps({ loadWatts: 1350, loadVa: 1421 })` → needs ≥ 2250 VA → recommended 3000 VA.
 */
export function sizeUps(input: UpsSizingInput): Result<UpsSizing, PowerErrorCode> {
  const { loadWatts } = input;
  if (!isFiniteNumber(loadWatts) || loadWatts <= 0) return fail('invalid-load', 'La carga en watts debe ser un número mayor que 0.', 'loadWatts');
  const loadVa = input.loadVa ?? loadWatts / DEFAULT_POWER_FACTOR;
  if (!isFiniteNumber(loadVa) || loadVa <= 0) return fail('invalid-load', 'La carga en VA debe ser un número mayor que 0.', 'loadVa');
  if (loadVa < loadWatts - 1e-9) return fail('va-less-than-watts', 'Los VA nunca pueden ser menores que los watts (el power factor es como máximo 1). Revisa los valores.', 'loadVa');
  const growthPercent = input.growthPercent ?? 20;
  if (!isFiniteNumber(growthPercent) || growthPercent < 0 || growthPercent > 500) return fail('invalid-growth', 'El crecimiento debe ser un porcentaje entre 0 y 500.', 'growthPercent');
  const maxLoadPercent = input.maxLoadPercent ?? 80;
  if (!isFiniteNumber(maxLoadPercent) || maxLoadPercent <= 0 || maxLoadPercent > 100) return fail('invalid-load-percent', 'La carga máxima del UPS debe ser un porcentaje mayor que 0 y hasta 100.', 'maxLoadPercent');
  const upsPowerFactor = input.upsPowerFactor ?? 0.9;
  if (!validPowerFactor(upsPowerFactor)) return fail('invalid-power-factor', 'El power factor del UPS debe ser mayor que 0 y como máximo 1 (por ejemplo 0.9).', 'upsPowerFactor');

  const growth = 1 + growthPercent / 100;
  const designWatts = loadWatts * growth;
  const designVa = loadVa * growth;
  const requiredWatts = designWatts / (maxLoadPercent / 100);
  const requiredVa = designVa / (maxLoadPercent / 100);
  const vaFromWatts = requiredWatts / upsPowerFactor;
  const minimumUpsVa = Math.max(requiredVa, vaFromWatts);
  const limitingFactor: 'watts' | 'va' = vaFromWatts > requiredVa ? 'watts' : 'va';
  const size = STANDARD_UPS_VA.find((va) => va >= minimumUpsVa - 1e-9);
  const recommended =
    size === undefined
      ? null
      : {
          va: size,
          watts: size * upsPowerFactor,
          loadPercentToday: Math.max(loadWatts / (size * upsPowerFactor), loadVa / size) * 100,
          loadPercentWithGrowth: Math.max(designWatts / (size * upsPowerFactor), designVa / size) * 100,
        };
  const steps: Step[] = [
    {
      title: 'Añade el crecimiento previsto',
      detail: `Aumenta la carga actual un ${formatPercent(growthPercent, 0)} para los equipos que llegarán después.`,
      formula: `${formatNumber(loadWatts, 1)} W × ${formatNumber(growth, 2)}  ·  ${formatNumber(loadVa, 1)} VA × ${formatNumber(growth, 2)}`,
      result: `${formatNumber(designWatts, 1)} W  ·  ${formatNumber(designVa, 1)} VA`,
    },
    {
      title: 'Deja margen (headroom)',
      detail: `Un UPS no debe trabajar al 100 %: aquí se busca que la carga no pase del ${formatPercent(maxLoadPercent, 0)} de su capacidad.`,
      formula: `${formatNumber(designWatts, 1)} W ÷ ${formatNumber(maxLoadPercent / 100, 2)}  ·  ${formatNumber(designVa, 1)} VA ÷ ${formatNumber(maxLoadPercent / 100, 2)}`,
      result: `${formatNumber(requiredWatts, 1)} W  ·  ${formatNumber(requiredVa, 1)} VA`,
    },
    {
      title: 'Respeta los dos límites del UPS',
      detail: `Un UPS tiene un límite en VA y otro en W (W = VA × power factor del UPS, aquí ${formatNumber(upsPowerFactor, 2)}). Hay que cumplir los dos: toma el mayor entre los VA requeridos y los W requeridos divididos entre ese power factor.`,
      formula: `máx(${formatNumber(requiredVa, 1)} VA, ${formatNumber(requiredWatts, 1)} W ÷ ${formatNumber(upsPowerFactor, 2)} = ${formatNumber(vaFromWatts, 1)} VA)`,
      result: `${formatNumber(minimumUpsVa, 1)} VA (manda el límite en ${limitingFactor === 'watts' ? 'W' : 'VA'})`,
    },
    recommended
      ? {
          title: 'Elige el tamaño comercial siguiente',
          detail: 'Se toma el primer tamaño estándar igual o mayor que el mínimo calculado.',
          result: `UPS de ${formatNumber(recommended.va, 0)} VA / ${formatNumber(recommended.watts, 0)} W (hoy trabajaría al ${formatPercent(recommended.loadPercentToday, 0)})`,
        }
      : {
          title: 'Fuera de los tamaños monofásicos habituales',
          detail: 'La carga supera los tamaños estándar de la lista: se necesita un UPS modular o trifásico dimensionado por un especialista.',
          result: `más de ${formatNumber(STANDARD_UPS_VA[STANDARD_UPS_VA.length - 1], 0)} VA`,
        },
  ];
  return ok({
    loadWatts,
    loadVa,
    growthPercent,
    maxLoadPercent,
    upsPowerFactor,
    designWatts,
    designVa,
    requiredWatts,
    requiredVa,
    minimumUpsVa,
    limitingFactor,
    recommended,
    steps,
    notes: [
      'El tamaño en VA no dice cuánto tiempo aguanta el UPS: la autonomía (runtime) depende de las baterías. Revísala aparte.',
      'El power factor de salida varía según el modelo (0.6–0.7 en equipos antiguos o básicos, 0.9–1.0 en los online modernos): usa el de la ficha técnica.',
      'Para servers se recomienda topología online (doble conversión) o, como mínimo, line-interactive con salida sinusoidal.',
    ],
  });
}

export interface UpsRuntimeInput {
  /** Load connected to the UPS, in watts. */
  loadWatts: number;
  /** Nominal voltage of ONE battery (usually 12). */
  batteryVoltage: number;
  /** Capacity of ONE battery in Ah (at the 20-hour rate printed on the label). */
  batteryAh: number;
  /** Number of batteries (how they are wired does not change the stored energy). Default 1. */
  batteryCount?: number;
  /** Inverter efficiency, 0–1. Default 0.9. */
  inverterEfficiency?: number;
  /** Peukert exponent: ≈ 1.25 for VRLA/AGM lead-acid (default), ≈ 1.05 for lithium. 1 disables the correction. */
  peukertExponent?: number;
  /** Remaining battery capacity in percent of nominal (batteries are usually replaced at 80). Default 100. */
  batteryHealthPercent?: number;
}

export interface UpsRuntime {
  /** V × Ah × count: nominal energy on the label. */
  nominalWh: number;
  /** nominalWh × health × inverter efficiency: energy that can reach the load at a slow discharge. */
  deliverableWh: number;
  /** Upper bound: deliverableWh ÷ load. Only realistic for discharges of many hours. */
  idealMinutes: number;
  /** Estimate with the Peukert correction for fast discharges. This is the number to show. */
  estimatedMinutes: number;
  /** "8 min 43 s" */
  estimatedText: string;
  idealText: string;
  peukertExponent: number;
  /** Always true: it is an estimate. */
  isEstimate: true;
  model: { name: string; formula: string; assumptions: string[] };
  caveats: string[];
  steps: Step[];
}

const RATED_HOURS = 20;

/**
 * Simplified runtime model (documented, not a replacement for the manufacturer's runtime chart):
 *   E = V × Ah × count × health × inverter efficiency            (Wh that can reach the load)
 *   ideal time  = E ÷ P
 *   estimated   = H × (E ÷ (P × H))^k   when P discharges faster than the H = 20 h rating, else the ideal time
 * where k is the Peukert exponent: lead-acid batteries deliver less than their label when discharged in minutes.
 *
 * `estimateUpsRuntime({ loadWatts: 1000, batteryVoltage: 12, batteryAh: 18, batteryCount: 2 })` → ≈ 8.7 min.
 */
export function estimateUpsRuntime(input: UpsRuntimeInput): Result<UpsRuntime, PowerErrorCode> {
  const { loadWatts, batteryVoltage, batteryAh } = input;
  if (!isFiniteNumber(loadWatts) || loadWatts <= 0) return fail('invalid-load', 'La carga en watts debe ser un número mayor que 0.', 'loadWatts');
  if (!isFiniteNumber(batteryVoltage) || batteryVoltage <= 0) return fail('invalid-battery', 'El voltaje de la batería debe ser un número mayor que 0 (normalmente 12 V).', 'batteryVoltage');
  if (!isFiniteNumber(batteryAh) || batteryAh <= 0) return fail('invalid-battery', 'La capacidad de la batería en Ah debe ser un número mayor que 0.', 'batteryAh');
  const batteryCount = input.batteryCount ?? 1;
  if (!Number.isInteger(batteryCount) || batteryCount < 1) return fail('invalid-battery', 'La cantidad de baterías debe ser un número entero igual o mayor que 1.', 'batteryCount');
  const efficiency = input.inverterEfficiency ?? 0.9;
  if (!isFiniteNumber(efficiency) || efficiency <= 0 || efficiency > 1) return fail('invalid-efficiency', 'La eficiencia del inverter debe ser mayor que 0 y como máximo 1 (por ejemplo 0.9).', 'inverterEfficiency');
  const k = input.peukertExponent ?? 1.25;
  if (!isFiniteNumber(k) || k < 1 || k > 2) return fail('invalid-exponent', 'El exponente de Peukert debe estar entre 1 y 2 (≈ 1.25 en baterías de plomo-ácido, ≈ 1.05 en litio).', 'peukertExponent');
  const health = input.batteryHealthPercent ?? 100;
  if (!isFiniteNumber(health) || health <= 0 || health > 100) return fail('invalid-battery', 'El estado de la batería debe ser un porcentaje mayor que 0 y hasta 100.', 'batteryHealthPercent');

  const nominalWh = batteryVoltage * batteryAh * batteryCount;
  const deliverableWh = nominalWh * (health / 100) * efficiency;
  const idealHours = deliverableWh / loadWatts;
  const ratio = deliverableWh / (loadWatts * RATED_HOURS);
  const estimatedHours = ratio >= 1 ? idealHours : RATED_HOURS * ratio ** k;
  const estimatedMinutes = estimatedHours * 60;
  const idealMinutes = idealHours * 60;
  const steps: Step[] = [
    {
      title: 'Energía nominal de las baterías',
      detail: 'Multiplica voltaje × capacidad (Ah) × cantidad de baterías. Da igual si están en serie o en paralelo: la energía total es la misma.',
      formula: `${formatNumber(batteryVoltage, 1)} V × ${formatNumber(batteryAh, 1)} Ah × ${batteryCount}`,
      result: `${formatNumber(nominalWh, 1)} Wh`,
    },
    {
      title: 'Energía que llega a la carga',
      detail: `El inverter pierde parte de la energía (eficiencia ${formatPercent(efficiency * 100, 0)})${health < 100 ? ` y las baterías ya no tienen toda su capacidad (${formatPercent(health, 0)})` : ''}.`,
      formula: `${formatNumber(nominalWh, 1)} Wh × ${formatNumber(efficiency, 2)}${health < 100 ? ` × ${formatNumber(health / 100, 2)}` : ''}`,
      result: `${formatNumber(deliverableWh, 1)} Wh`,
    },
    {
      title: 'Tiempo ideal (límite superior)',
      detail: 'Si la batería entregara toda su energía sin importar la velocidad de descarga, el tiempo sería energía ÷ potencia.',
      formula: `${formatNumber(deliverableWh, 1)} Wh ÷ ${formatNumber(loadWatts, 1)} W × 60`,
      result: `${formatNumber(idealMinutes, 1)} min`,
    },
    ratio >= 1
      ? {
          title: 'Descarga lenta: no hace falta corrección',
          detail: 'La carga es tan baja que la batería se descarga en 20 horas o más, que es la condición en la que se mide su capacidad nominal.',
          result: `${formatNumber(estimatedMinutes, 1)} min`,
        }
      : {
          title: 'Corrección por descarga rápida (Peukert)',
          detail: `La capacidad en Ah se mide descargando en 20 horas. Un UPS descarga en minutos y la batería rinde menos: se aplica el exponente de Peukert k = ${formatNumber(k, 2)}.`,
          formula: `20 h × (${formatNumber(deliverableWh, 1)} ÷ (${formatNumber(loadWatts, 1)} × 20))^${formatNumber(k, 2)} × 60`,
          result: `${formatNumber(estimatedMinutes, 1)} min`,
        },
  ];
  return ok({
    nominalWh,
    deliverableWh,
    idealMinutes,
    estimatedMinutes,
    estimatedText: formatDuration(estimatedMinutes * 60, 2),
    idealText: formatDuration(idealMinutes * 60, 2),
    peukertExponent: k,
    isEstimate: true,
    model: {
      name: 'Modelo simplificado de energía con corrección de Peukert',
      formula: 't = 20 h × (E ÷ (P × 20 h))^k, con E = V × Ah × n × eficiencia × estado',
      assumptions: [
        'La carga es constante durante toda la descarga.',
        'La capacidad nominal (Ah) corresponde a una descarga de 20 horas.',
        'El exponente de Peukert es fijo (≈ 1.25 para plomo-ácido VRLA/AGM, ≈ 1.05 para litio).',
        'El UPS descarga las baterías hasta su voltaje de corte normal.',
      ],
    },
    caveats: [
      'Es una estimación: la referencia válida es la tabla de runtime del fabricante para tu modelo y tu carga.',
      'Las baterías pierden capacidad con la edad; lo habitual es reemplazarlas cuando bajan al 80 % (cada 3–5 años en VRLA).',
      'La temperatura importa: por encima de 25 °C la vida útil de una batería VRLA se acorta mucho (regla práctica: la mitad por cada 10 °C extra) y con frío entrega menos capacidad.',
      'Con cargas muy altas el error del modelo crece; deja siempre margen sobre el tiempo que necesitas para apagar los equipos de forma ordenada.',
    ],
    steps,
  });
}

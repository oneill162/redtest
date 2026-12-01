/** Fiber link loss budget engine. Finding ids: 'fiber' | 'connectors' | 'splices' | 'transceiver'. */
import type { Finding } from './types';
import { round2 } from './types';
import { FIBER_TYPES, LOSS_ALLOWANCES, TRANSCEIVERS, type FiberTypeId, type SpeedId } from './reference';

export interface FiberBudgetInput {
  fiber: FiberTypeId;
  wavelengthNm: number;
  lengthM: number;
  /** Mated connector pairs in the path (each patch panel adaptor is one pair; the two transceiver ends count too). */
  connectorPairs: number;
  fusionSplices?: number;
  mechanicalSplices?: number;
  /** 'standard' = maximum allowances for design, 'typical' = realistic estimate. */
  allowance?: 'standard' | 'typical';
  /** Transceiver id from the catalogue, or give `powerBudgetDb` directly. */
  transceiver?: string;
  powerBudgetDb?: number;
  minLossDb?: number;
  /** Design margin required. Default: 3 dB when budget >= 6 dB, otherwise 1 dB (rule of thumb). */
  marginTargetDb?: number;
}

export type FiberVerdict = 'pass' | 'marginal' | 'fail' | 'overload';

export interface FiberBudgetResult {
  fiberLossDb: number;
  connectorLossDb: number;
  spliceLossDb: number;
  totalLossDb: number;
  powerBudgetDb: number | null;
  marginDb: number | null;
  marginTargetDb: number | null;
  attenuationDbPerKm: number | null;
  verdict: FiberVerdict;
  findings: Finding[];
}

export function attenuationFor(fiber: FiberTypeId, wavelengthNm: number): number | null {
  const t = FIBER_TYPES[fiber];
  const w = t.mode === 'multimode' ? (wavelengthNm === 1310 ? 1300 : wavelengthNm) : wavelengthNm;
  return (t.attenuationDbPerKm as Record<number, number | undefined>)[w] ?? null;
}

export function computeFiberBudget(input: FiberBudgetInput): FiberBudgetResult {
  const findings: Finding[] = [];
  const t = FIBER_TYPES[input.fiber];
  const al = LOSS_ALLOWANCES[input.allowance ?? 'standard'];
  const att = attenuationFor(input.fiber, input.wavelengthNm);
  if (att === null)
    findings.push({ code: 'wavelength', severity: 'error', message: `${t.label} no se usa a ${input.wavelengthNm} nm (${t.mode === 'multimode' ? 'multimode: 850 o 1300 nm' : 'single-mode: 1310 o 1550 nm'}).`, ids: ['fiber'] });
  const fiberLossDb = round2(((att ?? 0) * input.lengthM) / 1000);
  const connectorLossDb = round2(input.connectorPairs * al.connectorPair);
  const spliceLossDb = round2((input.fusionSplices ?? 0) * al.fusionSplice + (input.mechanicalSplices ?? 0) * al.mechanicalSplice);
  const totalLossDb = round2(fiberLossDb + connectorLossDb + spliceLossDb);

  const trx = input.transceiver ? TRANSCEIVERS[input.transceiver] : undefined;
  const powerBudgetDb = input.powerBudgetDb ?? trx?.powerBudgetDb ?? null;
  const minLossDb = input.minLossDb ?? trx?.minLossDb ?? 0;
  if (trx) {
    const reach = trx.reachM[input.fiber];
    if (reach === undefined)
      findings.push({ code: 'transceiver-fiber', severity: 'error', message: `${trx.label} no funciona sobre ${t.label}.`, ids: ['transceiver', 'fiber'] });
    else if (input.lengthM > reach)
      findings.push({ code: 'reach', severity: 'error', message: `${trx.label} sobre ${t.label} llega a ${reach} m (límite por ancho de banda modal o dispersión, no por pérdida) y el enlace mide ${input.lengthM} m.`, ids: ['transceiver', 'fiber'] });
    if (trx.wavelengthNm && trx.wavelengthNm !== input.wavelengthNm)
      findings.push({ code: 'wavelength-mismatch', severity: 'warning', message: `${trx.label} trabaja a ${trx.wavelengthNm} nm, no a ${input.wavelengthNm} nm.`, ids: ['transceiver'] });
  }
  const marginDb = powerBudgetDb === null ? null : round2(powerBudgetDb - totalLossDb);
  const marginTargetDb = powerBudgetDb === null ? null : (input.marginTargetDb ?? (powerBudgetDb >= 6 ? 3 : 1));
  let verdict: FiberVerdict = 'pass';
  if (marginDb !== null && marginTargetDb !== null) {
    if (marginDb < 0) {
      verdict = 'fail';
      findings.push({ code: 'over-budget', severity: 'error', message: `La pérdida total (${totalLossDb} dB) supera el presupuesto del transceiver (${powerBudgetDb} dB).`, ids: ['fiber', 'connectors', 'splices'] });
    } else if (marginDb < marginTargetDb) {
      verdict = 'marginal';
      findings.push({ code: 'low-margin', severity: 'warning', message: `Margen de ${marginDb} dB, menor que los ${marginTargetDb} dB recomendados: conectores sucios, reparaciones o envejecimiento pueden romper el enlace.`, ids: ['connectors', 'splices'] });
    }
    if (totalLossDb < minLossDb) {
      verdict = 'overload';
      findings.push({ code: 'rx-overload', severity: 'error', message: `Con solo ${totalLossDb} dB de pérdida el receptor recibe demasiada potencia (mínimo ${minLossDb} dB): hace falta un atenuador óptico.`, ids: ['transceiver'] });
    }
  }
  if (findings.some((x) => x.severity === 'error' && (x.code === 'reach' || x.code === 'transceiver-fiber' || x.code === 'wavelength')) && verdict !== 'overload') verdict = 'fail';
  return { fiberLossDb, connectorLossDb, spliceLossDb, totalLossDb, powerBudgetDb, marginDb, marginTargetDb, attenuationDbPerKm: att, verdict, findings };
}

export type { SpeedId };

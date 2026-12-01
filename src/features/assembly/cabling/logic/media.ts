/**
 * chooseMedia engine: evaluates a cable + connector + transceiver combination against a scenario and finds the best option.
 * Finding ids: 'medium' | 'connector' | 'transceiver' | 'jacket' | 'port'.
 */
import type { Finding } from './types';
import {
  CONNECTOR_TERMINATION_COST, JACKET_COST_FACTOR, MEDIA, PORT_ACCEPTS, SPEED_MBPS, TRANSCEIVERS,
  type ConnectorId, type Jacket, type MediumId, type PortId, type SpeedId, type Transceiver,
} from './reference';

export interface MediaScenario {
  distanceM: number;
  requiredSpeed: SpeedId;
  environment: { emi: boolean; outdoor: boolean; betweenBuildings: boolean; plenum: boolean };
  /** Port type on both ends. */
  ports: PortId;
  /** Maximum cost in relative units (see cost model in README). */
  budgetUnits: number;
  /** Device needs Power over Ethernet through this link. */
  poe?: boolean;
  /** Link goes through conduit and patch panels (rules out DAC/AOC). */
  structured?: boolean;
}

export interface MediaChoice {
  medium: MediumId;
  connector: ConnectorId;
  transceiver: string;
  jacket: Jacket;
}

export type MediaVerdict = 'correct' | 'acceptable' | 'wrong';

export interface MediaEvaluation {
  verdict: MediaVerdict;
  findings: Finding[];
  costUnits: number;
  /** Cheapest valid option for the scenario (null if none exists). */
  best: MediaChoice | null;
  bestCostUnits: number | null;
  /** Set when the learner's choice is not already the (near-)best one. */
  better: MediaChoice | null;
}

export function requiredJacket(env: MediaScenario['environment']): Jacket {
  if (env.outdoor || env.betweenBuildings) return 'outdoor';
  if (env.plenum) return 'plenum';
  return 'riser';
}

export function costOf(choice: MediaChoice, s: MediaScenario): number {
  const m = MEDIA[choice.medium];
  const t = TRANSCEIVERS[choice.transceiver];
  if (!m || !t) return 0;
  if (m.preTerminated) return Math.round((t.cost + m.costPerM * s.distanceM) * 100) / 100;
  const cable = m.costPerM * s.distanceM * JACKET_COST_FACTOR[choice.jacket];
  return Math.round((cable + 2 * CONNECTOR_TERMINATION_COST[choice.connector] + 2 * t.cost) * 100) / 100;
}

const f = (code: string, severity: Finding['severity'], message: string, ids: string[]): Finding => ({ code, severity, message, ids });

/** Hard rules: findings with severity 'error' make the choice invalid. */
export function checkChoice(choice: MediaChoice, s: MediaScenario): Finding[] {
  const out: Finding[] = [];
  const m = MEDIA[choice.medium];
  const t: Transceiver | undefined = TRANSCEIVERS[choice.transceiver];
  if (!m || !t) {
    return [f('unknown-item', 'error', 'Elige un cable, un conector y un transceiver válidos.', ['medium'])];
  }
  if (!m.connectors.includes(choice.connector))
    out.push(f('medium-connector', 'error', `${m.label} no se termina con ese conector. ${m.family === 'copper' ? 'El par trenzado usa RJ45.' : m.family === 'fiber' ? 'La fibra usa LC, SC, ST o MPO.' : 'DAC/AOC traen su conector integrado.'}`, ['medium', 'connector']));
  const reach = t.reachM[choice.medium];
  if (reach === undefined)
    out.push(f('transceiver-medium', 'error', `${t.label} no funciona sobre ${m.label}: ${t.notes}`, ['transceiver', 'medium']));
  if (t.connector !== choice.connector)
    out.push(f('transceiver-connector', 'error', `${t.label} usa conector ${t.connector.toUpperCase()}, no ${choice.connector.toUpperCase()}.`, ['transceiver', 'connector']));
  if (!PORT_ACCEPTS[s.ports].includes(t.form))
    out.push(f('port-mismatch', 'error', `Los puertos del equipo son ${s.ports} y ${t.label} es de formato ${t.form}: no entra o no es compatible.`, ['transceiver', 'port']));
  else if (t.form !== s.ports)
    out.push(f('port-compat', 'info', `${t.form} en un puerto ${s.ports} suele funcionar, pero verifica la compatibilidad del fabricante y que el puerto negocie esa velocidad.`, ['transceiver', 'port']));
  if (reach !== undefined && reach < s.distanceM)
    out.push(f('reach', 'error', `${t.label} sobre ${m.label} llega a ${reach} m y el enlace mide ${s.distanceM} m.`, ['medium', 'transceiver']));
  const have = SPEED_MBPS[t.speed];
  const need = SPEED_MBPS[s.requiredSpeed];
  if (have < need) out.push(f('speed-short', 'error', `${t.label} da ${t.speed} y hacen falta ${s.requiredSpeed}.`, ['transceiver']));
  else if (have > need) out.push(f('speed-over', 'info', `${t.label} (${t.speed}) supera lo pedido (${s.requiredSpeed}): funciona, pero pagas por velocidad que no usas.`, ['transceiver']));

  const env = s.environment;
  if (env.betweenBuildings && m.family === 'copper')
    out.push(f('copper-between-buildings', 'error', 'El cobre entre edificios arrastra diferencias de tierra y sobretensiones por rayos. Entre edificios se usa fibra óptica (dieléctrica).', ['medium']));
  if (env.emi && m.family === 'copper' && !m.shielded)
    out.push(f('emi-unshielded', 'error', 'Con mucho ruido electromagnético (motores, soldadura, variadores) el cobre sin apantallar recoge interferencias. Usa cobre apantallado y bien aterrizado, o fibra.', ['medium']));
  else if (env.emi && m.family === 'copper' && m.shielded)
    out.push(f('emi-shield-grounding', 'info', 'El apantallado solo sirve si se aterriza bien en ambos extremos con conectores y patch panels apantallados; la fibra es inmune por naturaleza.', ['medium']));
  const wantJacket = requiredJacket(env);
  if (!m.jackets.includes(choice.jacket))
    out.push(f('jacket-unavailable', 'error', `${m.label} no existe con chaqueta ${choice.jacket}.`, ['jacket']));
  else if (!m.preTerminated && wantJacket === 'plenum' && choice.jacket !== 'plenum')
    out.push(f('jacket-plenum', 'error', 'Un espacio plenum (cielo falso que mueve aire) exige cable con chaqueta plenum (CMP / baja emisión de humo), no riser.', ['jacket']));
  else if (!m.preTerminated && wantJacket === 'outdoor' && choice.jacket !== 'outdoor')
    out.push(f('jacket-outdoor', 'error', 'A la intemperie o entre edificios hace falta chaqueta outdoor (resistente a UV y humedad, a menudo con gel o bloqueo de agua).', ['jacket']));
  else if (!m.preTerminated && wantJacket === 'riser' && choice.jacket !== 'riser')
    out.push(f('jacket-overkill', 'info', `La chaqueta ${choice.jacket} no hace falta aquí y cuesta más.`, ['jacket']));
  if (s.poe && m.family !== 'copper')
    out.push(f('poe-needs-copper', 'error', 'PoE solo viaja por cobre de par trenzado: la fibra no lleva energía.', ['medium']));
  if (s.structured && m.preTerminated)
    out.push(f('structured-preterminated', 'error', 'DAC y AOC son cables de longitud fija con los módulos integrados: no pasan por conduit ni por un patch panel. En cableado estructurado se usa cable con conectores de campo + transceivers.', ['medium']));
  if (m.legacy)
    out.push(f('legacy-media', 'warning', `${m.label} es heredada: no se recomienda en instalaciones nuevas (OM3 o OM4 cuestan poco más y rinden mucho más).`, ['medium']));
  if (costOf(choice, s) > s.budgetUnits)
    out.push(f('over-budget', 'error', `Cuesta ${costOf(choice, s)} unidades y el presupuesto es ${s.budgetUnits}.`, ['medium', 'transceiver']));
  return out;
}

const NEAR_BEST = 1.25;

/** Enumerate every valid combination for the scenario (no errors), cheapest first. */
export function candidateChoices(s: MediaScenario): Array<{ choice: MediaChoice; costUnits: number }> {
  const jacket = requiredJacket(s.environment);
  const out: Array<{ choice: MediaChoice; costUnits: number }> = [];
  for (const t of Object.values(TRANSCEIVERS)) {
    if (SPEED_MBPS[t.speed] !== SPEED_MBPS[s.requiredSpeed]) continue;
    for (const mid of Object.keys(t.reachM) as MediumId[]) {
      const m = MEDIA[mid];
      if (m.legacy) continue;
      const choice: MediaChoice = { medium: mid, connector: t.connector, transceiver: t.id, jacket: m.preTerminated ? 'riser' : jacket };
      if (checkChoice(choice, s).some((x) => x.severity === 'error')) continue;
      out.push({ choice, costUnits: costOf(choice, s) });
    }
  }
  return out.sort((a, b) => a.costUnits - b.costUnits);
}

export function evaluateChoice(choice: MediaChoice, s: MediaScenario): MediaEvaluation {
  const findings = checkChoice(choice, s);
  const cost = costOf(choice, s);
  const cands = candidateChoices(s);
  const best = cands[0] ?? null;
  const hasError = findings.some((x) => x.severity === 'error');
  const hasWarning = findings.some((x) => x.severity === 'warning');
  let verdict: MediaVerdict;
  if (hasError) verdict = 'wrong';
  else if (hasWarning || (best !== null && cost > best.costUnits * NEAR_BEST)) {
    verdict = 'acceptable';
    if (best && cost > best.costUnits * NEAR_BEST)
      findings.push(f('costly', 'warning', `Funciona, pero hay una opción válida bastante más barata (${best.costUnits} frente a ${cost} unidades).`, ['medium', 'transceiver']));
  } else verdict = 'correct';
  const better = verdict === 'correct' ? null : best?.choice ?? null;
  return { verdict, findings, costUnits: cost, best: best?.choice ?? null, bestCostUnits: best?.costUnits ?? null, better };
}

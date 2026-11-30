/**
 * Route summarization (supernetting) and overlap detection for lists of IPv4 networks.
 */
import { formatIpv4 } from '@/lib/ipv4';
import { formatInteger, formatNumber } from './format';
import { blockSize, describeBlock, dottedBits, networkOf, parseIpv4Network, rangeToBlocks, toBits32 } from './ipv4-core';
import type { SubnetSummary } from './ipv4-core';
import { fail, ok } from './result';
import type { Result, SolutionStep } from './result';

export const NETWORK_LIST_MAX = 512;

export interface ListedNetwork extends SubnetSummary {
  /** Position in the list as typed (0-based; blank lines keep their index). */
  inputIndex: number;
  /** Text as typed. */
  input: string;
  /** True when the typed address had host bits set and was aligned to its network address. */
  normalized: boolean;
}

/** Parses a list of networks ("10.0.0.0/24", "10.0.1.0 255.255.255.0"…). Blank entries are skipped. */
export function parseNetworkList(networks: readonly string[], field = 'networks'): Result<ListedNetwork[]> {
  if (!Array.isArray(networks)) {
    return fail('not-enough-items', 'Escribe una red por línea, por ejemplo 192.168.0.0/24.', { field });
  }
  const parsed: ListedNetwork[] = [];
  for (let i = 0; i < networks.length; i++) {
    const text = typeof networks[i] === 'string' ? networks[i].trim() : '';
    if (text === '') continue;
    const result = parseIpv4Network(text, {}, `${field}[${i}]`);
    if (!result.ok) {
      return {
        ok: false,
        error: {
          ...result.error,
          message: `Línea ${i + 1}: ${result.error.message}`,
          field: `${field}[${i}]`,
          details: { ...(result.error.details ?? {}), index: i },
        },
      };
    }
    const summary = describeBlock(result.value.addressValue, result.value.prefix);
    parsed.push({
      ...summary,
      inputIndex: i,
      input: text,
      normalized: summary.networkValue !== result.value.addressValue,
    });
  }
  if (parsed.length > NETWORK_LIST_MAX) {
    return fail('too-many-items', `La lista acepta hasta ${NETWORK_LIST_MAX} redes.`, { field, details: { max: NETWORK_LIST_MAX } });
  }
  return ok(parsed);
}

interface Range {
  start: number;
  end: number;
}

/** Merges overlapping or adjacent ranges; input need not be sorted. */
function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Range[] = [];
  for (const range of sorted) {
    const lastRange = merged[merged.length - 1];
    if (lastRange && range.start <= lastRange.end + 1) lastRange.end = Math.max(lastRange.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

export interface RouteSummary {
  /** Networks as understood (aligned to their network address), in input order. */
  networks: ListedNetwork[];
  /** The single smallest block that covers every network: the summary route. */
  summary: SubnetSummary;
  /** Number of leading bits shared by all the networks (= summary prefix). */
  commonBits: number;
  /** True when the summary covers exactly the listed networks and nothing else. */
  exact: boolean;
  /** Addresses inside the summary that belong to none of the listed networks. */
  extraAddresses: number;
  /** The extra space as CIDR blocks (at most `EXTRA_BLOCKS_MAX`; see `extraBlocksTruncated`). */
  extraBlocks: SubnetSummary[];
  extraBlocksTruncated: boolean;
  /** Addresses covered by the listed networks (overlaps counted once). */
  coveredAddresses: number;
  /**
   * The shortest list of CIDR blocks that covers exactly the listed networks, with no extra space.
   * A single entry equal to `summary` when `exact` is true.
   */
  exactAggregates: SubnetSummary[];
  /** Binary view for the UI: each network with the bits shared by all (first `commonBits` bits). */
  binary: Array<{ cidr: string; bits: string; dotted: string; commonPart: string; restPart: string }>;
  /** Spanish remarks (extra space warning, normalised entries, duplicates). */
  notes: string[];
  steps: SolutionStep[];
}

export const EXTRA_BLOCKS_MAX = 32;

/**
 * Summarizes a list of networks into one route (supernet).
 * @example summarizeRoutes(['192.168.0.0/24', '192.168.1.0/24', '192.168.2.0/24', '192.168.3.0/24']) → 192.168.0.0/22 (exact)
 */
export function summarizeRoutes(networks: readonly string[]): Result<RouteSummary> {
  const parsed = parseNetworkList(networks);
  if (!parsed.ok) return parsed;
  const list = parsed.value;
  if (list.length === 0) {
    return fail('not-enough-items', 'Escribe al menos una red para resumir, una por línea (por ejemplo 192.168.0.0/24).', {
      field: 'networks',
    });
  }

  const minStart = Math.min(...list.map((n) => n.networkValue));
  const maxEnd = Math.max(...list.map((n) => n.networkValue + n.totalAddresses - 1));
  let commonBits = 32;
  while (commonBits > 0 && networkOf(minStart, commonBits) !== networkOf(maxEnd, commonBits)) commonBits--;
  const summary = describeBlock(minStart, commonBits);

  const merged = mergeRanges(list.map((n) => ({ start: n.networkValue, end: n.networkValue + n.totalAddresses - 1 })));
  const covered = merged.reduce((sum, r) => sum + (r.end - r.start + 1), 0);
  const extraAddresses = summary.totalAddresses - covered;
  const exact = extraAddresses === 0;

  const extraBlocksAll: SubnetSummary[] = [];
  let cursor = summary.networkValue;
  const summaryEnd = summary.networkValue + summary.totalAddresses - 1;
  for (const range of merged) {
    if (range.start > cursor) {
      for (const b of rangeToBlocks(cursor, range.start - 1)) extraBlocksAll.push(describeBlock(b.network, b.prefix));
    }
    cursor = range.end + 1;
  }
  if (cursor <= summaryEnd) {
    for (const b of rangeToBlocks(cursor, summaryEnd)) extraBlocksAll.push(describeBlock(b.network, b.prefix));
  }

  const exactAggregates = merged.flatMap((r) => rangeToBlocks(r.start, r.end).map((b) => describeBlock(b.network, b.prefix)));

  const notes: string[] = [];
  const normalized = list.filter((n) => n.normalized);
  if (normalized.length > 0) {
    notes.push(
      `Se ajustaron a su network address: ${normalized.map((n) => `${n.input} → ${n.cidr}`).join(', ')}.`,
    );
  }
  const rawTotal = list.reduce((sum, n) => sum + n.totalAddresses, 0);
  if (rawTotal > covered) {
    notes.push('Algunas redes de la lista se solapan o están repetidas; cada dirección se contó una sola vez.');
  }
  if (list.length === 1) {
    notes.push('Con una sola red no hay nada que resumir: el resumen es la misma red.');
  } else if (exact) {
    notes.push(`${summary.cidr} cubre exactamente las redes de la lista: puedes anunciarla como una sola ruta sin efectos secundarios.`);
  } else {
    const percent = (extraAddresses / summary.totalAddresses) * 100;
    notes.push(
      `Cuidado: ${summary.cidr} también cubre ${formatInteger(extraAddresses)} direcciones que no están en tu lista (${formatNumber(percent, 1)} % del resumen). Si anuncias esta ruta atraerás tráfico hacia redes que quizá no tienes; si eso es un problema, anuncia las ${exactAggregates.length} rutas exactas.`,
    );
  }

  const binary = list.map((n) => {
    const bits = toBits32(n.networkValue);
    return {
      cidr: n.cidr,
      bits,
      dotted: dottedBits(n.networkValue),
      commonPart: bits.slice(0, commonBits),
      restPart: bits.slice(commonBits),
    };
  });

  const steps: SolutionStep[] = [
    {
      id: 'binary',
      title: 'Escribe las redes en binario',
      text: 'Coloca las network address una debajo de otra. Basta con comparar la primera y la última del rango, porque todas las demás quedan en medio.',
      rows: [
        ...list.slice(0, 16).map((n) => ({ label: n.cidr, value: dottedBits(n.networkValue) })),
        ...(list.length > 16 ? [{ label: '…', value: `(${list.length - 16} redes más)` }] : []),
      ],
    },
    {
      id: 'common-bits',
      title: 'Cuenta los bits iguales desde la izquierda',
      text: `Compara la dirección más baja (${formatIpv4(minStart)}) con la más alta del rango (${formatIpv4(maxEnd)}). Coinciden en los primeros ${commonBits} bits; a partir de ahí cambian. Ese conteo es el prefix del resumen.`,
      rows: [
        { label: 'Más baja', value: dottedBits(minStart), note: formatIpv4(minStart) },
        { label: 'Más alta', value: dottedBits(maxEnd), note: formatIpv4(maxEnd) },
      ],
      result: `/${commonBits}`,
    },
    {
      id: 'summary',
      title: 'Arma la ruta resumen',
      text: `Conserva los ${commonBits} bits comunes y pon en 0 el resto: esa es la network address del resumen.`,
      result: `${summary.cidr} (${summary.mask})`,
    },
    {
      id: 'verify',
      title: 'Verifica qué cubre',
      text: exact
        ? `El resumen tiene ${formatInteger(summary.totalAddresses)} direcciones, las mismas que suman tus redes: es un resumen exacto.`
        : `El resumen tiene ${formatInteger(summary.totalAddresses)} direcciones, pero tus redes solo suman ${formatInteger(covered)}. Sobran ${formatInteger(extraAddresses)} que no son tuyas.`,
      math: `${formatInteger(summary.totalAddresses)} − ${formatInteger(covered)} = ${formatInteger(extraAddresses)}`,
      result: exact ? 'Resumen exacto' : `Cubre ${formatInteger(extraAddresses)} direcciones de más`,
    },
  ];

  return ok({
    networks: list,
    summary,
    commonBits,
    exact,
    extraAddresses,
    extraBlocks: extraBlocksAll.slice(0, EXTRA_BLOCKS_MAX),
    extraBlocksTruncated: extraBlocksAll.length > EXTRA_BLOCKS_MAX,
    coveredAddresses: covered,
    exactAggregates,
    binary,
    notes,
    steps,
  });
}

export type OverlapRelation = 'identical' | 'first-contains-second' | 'second-contains-first';

export interface OverlapConflict {
  /** Indexes into `OverlapReport.networks`. */
  first: number;
  second: number;
  relation: OverlapRelation;
  /** The shared space (always the smaller of the two blocks, because CIDR blocks either nest or are disjoint). */
  overlap: SubnetSummary;
  /** Spanish sentence describing the conflict. */
  text: string;
}

export interface OverlapReport {
  networks: ListedNetwork[];
  hasOverlap: boolean;
  conflicts: OverlapConflict[];
  /** For each network (same order as `networks`), the indexes of the networks it conflicts with. */
  conflictsByNetwork: number[][];
  /** Networks sorted by address then size: handy for an address-plan table. */
  sorted: ListedNetwork[];
  /** Spanish one-line verdict. */
  summaryText: string;
  notes: string[];
}

/**
 * Checks a list of subnets for overlaps (duplicated or nested blocks).
 * @example checkOverlaps(['10.0.0.0/24', '10.0.0.128/25', '10.0.1.0/24']) → one conflict (first contains second)
 */
export function checkOverlaps(subnets: readonly string[]): Result<OverlapReport> {
  const parsed = parseNetworkList(subnets, 'subnets');
  if (!parsed.ok) return parsed;
  const list = parsed.value;
  if (list.length < 2) {
    return fail('not-enough-items', 'Escribe al menos dos subnets para comparar, una por línea.', { field: 'subnets' });
  }

  const conflicts: OverlapConflict[] = [];
  const conflictsByNetwork: number[][] = list.map(() => []);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const aEnd = a.networkValue + a.totalAddresses - 1;
      const bEnd = b.networkValue + b.totalAddresses - 1;
      if (a.networkValue > bEnd || b.networkValue > aEnd) continue;
      let relation: OverlapRelation;
      let text: string;
      let overlap: SubnetSummary;
      if (a.prefix === b.prefix) {
        relation = 'identical';
        overlap = describeBlock(a.networkValue, a.prefix);
        text = `${a.cidr} está repetida (líneas ${a.inputIndex + 1} y ${b.inputIndex + 1}).`;
      } else if (a.prefix < b.prefix) {
        relation = 'first-contains-second';
        overlap = describeBlock(b.networkValue, b.prefix);
        text = `${a.cidr} contiene a ${b.cidr}: las ${formatInteger(b.totalAddresses)} direcciones de ${b.firstAddress} a ${b.lastAddress} están en las dos.`;
      } else {
        relation = 'second-contains-first';
        overlap = describeBlock(a.networkValue, a.prefix);
        text = `${b.cidr} contiene a ${a.cidr}: las ${formatInteger(a.totalAddresses)} direcciones de ${a.firstAddress} a ${a.lastAddress} están en las dos.`;
      }
      conflicts.push({ first: i, second: j, relation, overlap, text });
      conflictsByNetwork[i].push(j);
      conflictsByNetwork[j].push(i);
    }
  }

  const notes: string[] = [];
  const normalized = list.filter((n) => n.normalized);
  if (normalized.length > 0) {
    notes.push(`Se ajustaron a su network address: ${normalized.map((n) => `${n.input} → ${n.cidr}`).join(', ')}.`);
  }
  if (conflicts.length > 0) {
    notes.push(
      'Dos subnets solapadas en interfaces distintas de un router son rechazadas por el equipo ("overlaps with…"), y en un plan de direccionamiento provocan IPs duplicadas y rutas ambiguas.',
    );
  }

  const sorted = [...list].sort((a, b) => a.networkValue - b.networkValue || a.prefix - b.prefix);
  return ok({
    networks: list,
    hasOverlap: conflicts.length > 0,
    conflicts,
    conflictsByNetwork,
    sorted,
    summaryText:
      conflicts.length === 0
        ? `Sin solapamientos: las ${list.length} subnets son independientes.`
        : `${conflicts.length === 1 ? 'Hay 1 solapamiento' : `Hay ${conflicts.length} solapamientos`} entre las ${list.length} subnets.`,
    notes,
  });
}

/** Total addresses of a block, exported for UIs that render proportional bars. */
export function addressesIn(prefix: number): number {
  return blockSize(prefix);
}

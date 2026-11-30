/**
 * Subnet planning: VLSM (different sizes, largest first) and fixed-length subnetting (FLSM).
 */
import { formatIpv4, prefixToMask, usableHosts } from '@/lib/ipv4';
import { formatInteger, formatNumber } from './format';
import { blockSize, ceilLog2, describeBlock, parseIpv4Network, rangeToBlocks } from './ipv4-core';
import type { Ipv4NetworkInput, SubnetSummary } from './ipv4-core';
import { fail, forward, ok } from './result';
import type { Result, SolutionStep } from './result';
import { hostFormula, splitSubnet } from './subnet';
import type { SplitOptions, SubnetSplit } from './subnet';

export interface HostRequirement {
  /** Label of the segment ("LAN Ventas", "Enlace R1–R2"). Blank names become "Subnet N". */
  name: string;
  /** Number of host addresses the segment needs (interfaces that get an IP, including the router/gateway). */
  hosts: number;
}

export interface VlsmOptions {
  /** Give 2-host requirements a /31 (RFC 3021 point-to-point) instead of a /30. Default false. */
  pointToPoint31?: boolean;
}

export interface VlsmAllocation extends SubnetSummary {
  name: string;
  /** Position in the original requirement list (0-based). */
  inputIndex: number;
  /** Position in allocation order (0 = largest, allocated first). */
  order: number;
  hostsNeeded: number;
  hostsAvailable: number;
  /** hostsAvailable − hostsNeeded. */
  waste: number;
  /** hostsNeeded ÷ hostsAvailable × 100, rounded to one decimal. */
  usagePercent: number;
  /** "192.168.1.1 – 192.168.1.62" */
  hostRangeText: string;
}

export interface VlsmPlan {
  base: SubnetSummary;
  /** True when the base was typed with host bits set and had to be aligned to its network address. */
  baseNormalized: boolean;
  /** Allocations in allocation order (largest first). Use `inputIndex` to restore the original order. */
  allocations: VlsmAllocation[];
  /** Unused space left in the base network, as the minimal list of CIDR blocks. */
  freeBlocks: SubnetSummary[];
  totals: {
    addressesAvailable: number;
    addressesAllocated: number;
    addressesFree: number;
    /** addressesAllocated ÷ addressesAvailable × 100, one decimal. */
    allocatedPercent: number;
    hostsRequested: number;
    hostsAvailable: number;
    /** Sum of waste across allocations. */
    hostsWasted: number;
  };
  notes: string[];
  steps: SolutionStep[];
}

export const VLSM_MAX_REQUIREMENTS = 256;

/** Smallest prefix whose subnet offers at least `hosts` usable addresses. */
export function prefixForHosts(hosts: number, pointToPoint31 = false): number {
  if (pointToPoint31 && hosts <= 2) return 31;
  return 32 - ceilLog2(hosts + 2);
}

function hostBitsText(hosts: number, prefix: number): { text: string; math: string } {
  if (prefix === 31) {
    return {
      text: `Para ${hosts === 1 ? '1 host' : '2 hosts'} en un enlace punto a punto basta un /31 (RFC 3021), que usa sus 2 direcciones como hosts.`,
      math: '2^1 = 2',
    };
  }
  const bits = 32 - prefix;
  return {
    text: `Necesita ${formatInteger(hosts)} ${hosts === 1 ? 'host' : 'hosts'} + 2 (network y broadcast) = ${formatInteger(hosts + 2)} direcciones. La potencia de 2 más pequeña que alcanza es 2^${bits} = ${formatInteger(2 ** bits)}, o sea ${bits} bits de host: 32 − ${bits} = /${prefix}.`,
    math: `2^${bits} − 2 = ${formatInteger(2 ** bits - 2)} ≥ ${formatInteger(hosts)}`,
  };
}

/**
 * VLSM plan: sorts the requirements from largest to smallest and gives each the smallest subnet that fits,
 * packing them one after another from the start of the base network.
 * @example planVlsm('192.168.1.0/24', [{ name: 'Ventas', hosts: 100 }, { name: 'IT', hosts: 50 }, { name: 'WAN', hosts: 2 }])
 */
export function planVlsm(
  base: string | Ipv4NetworkInput,
  requirements: readonly HostRequirement[],
  options: VlsmOptions = {},
): Result<VlsmPlan> {
  const baseResult = parseIpv4Network(base, {}, 'base');
  if (!baseResult.ok) return forward(baseResult);
  const basePrefix = baseResult.value.prefix;
  const baseSummary = describeBlock(baseResult.value.addressValue, basePrefix);
  const baseNormalized = baseSummary.networkValue !== baseResult.value.addressValue;

  if (!Array.isArray(requirements) || requirements.length === 0) {
    return fail('not-enough-items', 'Agrega al menos una subnet con la cantidad de hosts que necesita.', { field: 'requirements' });
  }
  if (requirements.length > VLSM_MAX_REQUIREMENTS) {
    return fail('too-many-items', `El planificador acepta hasta ${VLSM_MAX_REQUIREMENTS} subnets por plan.`, {
      field: 'requirements',
      details: { max: VLSM_MAX_REQUIREMENTS },
    });
  }

  const pointToPoint31 = options.pointToPoint31 === true;
  const items: Array<{ name: string; hosts: number; inputIndex: number; prefix: number }> = [];
  for (let i = 0; i < requirements.length; i++) {
    const req = requirements[i];
    const name = (req?.name ?? '').trim() || `Subnet ${i + 1}`;
    const hosts = req?.hosts;
    if (typeof hosts !== 'number' || !Number.isInteger(hosts) || hosts < 1) {
      return fail('invalid-number', `"${name}": la cantidad de hosts debe ser un número entero mayor o igual a 1.`, {
        field: `requirements[${i}].hosts`,
        details: { index: i },
      });
    }
    if (hosts > 2 ** 32 - 2) {
      return fail('out-of-range', `"${name}": ${formatInteger(hosts)} hosts no caben en ninguna red IPv4.`, {
        field: `requirements[${i}].hosts`,
        details: { index: i },
      });
    }
    items.push({ name, hosts, inputIndex: i, prefix: prefixForHosts(hosts, pointToPoint31) });
  }

  // Largest first; ties keep the original order (Array.prototype.sort is stable).
  const sorted = [...items].sort((a, b) => b.hosts - a.hosts);
  const available = blockSize(basePrefix);
  const required = sorted.reduce((sum, item) => sum + blockSize(item.prefix), 0);

  if (required > available) {
    const suggested = 32 - ceilLog2(required);
    let cursorCheck = 0;
    const firstMissing = sorted.find((item) => {
      cursorCheck += blockSize(item.prefix);
      return cursorCheck > available;
    });
    return fail(
      'does-not-fit',
      `No cabe: las subnets pedidas ocupan ${formatInteger(required)} direcciones y ${baseSummary.cidr} solo tiene ${formatInteger(available)}.` +
        (firstMissing ? ` La primera que se queda sin espacio es "${firstMissing.name}" (${formatInteger(firstMissing.hosts)} hosts → /${firstMissing.prefix}).` : ''),
      {
        field: 'requirements',
        hint:
          suggested >= 0
            ? `Necesitas al menos un /${suggested} como red base (${formatInteger(blockSize(suggested))} direcciones), o reducir los hosts pedidos.`
            : 'Ni todo el espacio IPv4 alcanza: reduce los hosts pedidos.',
        details: {
          requiredAddresses: required,
          availableAddresses: available,
          suggestedPrefix: suggested >= 0 ? suggested : null,
          firstUnallocated: firstMissing?.name ?? null,
          firstUnallocatedIndex: firstMissing?.inputIndex ?? null,
        },
      },
    );
  }

  const allocations: VlsmAllocation[] = [];
  const steps: SolutionStep[] = [
    {
      id: 'sort',
      title: 'Ordena de mayor a menor',
      text: 'En VLSM siempre se asigna primero la subnet más grande. Así cada bloque queda alineado a su tamaño y no se parte el espacio libre en pedazos inservibles.',
      result: sorted.map((item) => `${item.name} (${formatInteger(item.hosts)})`).join(' → '),
    },
  ];

  let cursor = baseSummary.networkValue;
  sorted.forEach((item, order) => {
    const summary = describeBlock(cursor, item.prefix);
    const hostsAvailable = usableHosts(item.prefix);
    const allocation: VlsmAllocation = {
      ...summary,
      name: item.name,
      inputIndex: item.inputIndex,
      order,
      hostsNeeded: item.hosts,
      hostsAvailable,
      waste: hostsAvailable - item.hosts,
      usagePercent: Math.round((item.hosts / hostsAvailable) * 1000) / 10,
      hostRangeText: `${summary.firstHost} – ${summary.lastHost}`,
    };
    allocations.push(allocation);
    const sizing = hostBitsText(item.hosts, item.prefix);
    steps.push({
      id: `allocate-${order}`,
      title: `${order + 1}. ${item.name}: ${formatInteger(item.hosts)} ${item.hosts === 1 ? 'host' : 'hosts'}`,
      text: `${sizing.text} Se asigna el siguiente bloque libre, que empieza en ${summary.network}${summary.broadcast ? ` y termina en ${summary.broadcast}` : ''}.`,
      math: sizing.math,
      result: `${summary.cidr} (${prefixToMask(item.prefix)})`,
    });
    cursor += blockSize(item.prefix);
  });

  const baseEnd = baseSummary.networkValue + available - 1;
  const freeBlocks = cursor <= baseEnd ? rangeToBlocks(cursor, baseEnd).map((b) => describeBlock(b.network, b.prefix)) : [];
  const hostsRequested = items.reduce((sum, item) => sum + item.hosts, 0);
  const hostsAvailable = allocations.reduce((sum, a) => sum + a.hostsAvailable, 0);

  steps.push({
    id: 'free-space',
    title: 'Espacio libre',
    text:
      freeBlocks.length === 0
        ? 'Las subnets ocupan la red base completa: no queda espacio libre para crecer.'
        : `Después de la última subnet quedan ${formatInteger(available - required)} direcciones sin asignar, disponibles para subnets futuras.`,
    result: freeBlocks.length === 0 ? 'Sin espacio libre' : freeBlocks.map((b) => b.cidr).join(', '),
  });

  const notes: string[] = [];
  if (baseNormalized) {
    notes.push(
      `${baseResult.value.address}/${basePrefix} no es una network address; se usó ${baseSummary.cidr}, que es la red a la que pertenece.`,
    );
  }
  if (!pointToPoint31 && items.some((item) => item.hosts <= 2)) {
    notes.push('Los enlaces de 2 hosts se planificaron como /30. Si tus equipos soportan RFC 3021 puedes usar /31 y ahorrar la mitad de las direcciones.');
  }
  notes.push('Recuerda contar la interfaz del router (default gateway) como un host más en cada subnet.');

  return ok({
    base: baseSummary,
    baseNormalized,
    allocations,
    freeBlocks,
    totals: {
      addressesAvailable: available,
      addressesAllocated: required,
      addressesFree: available - required,
      allocatedPercent: Math.round((required / available) * 1000) / 10,
      hostsRequested,
      hostsAvailable,
      hostsWasted: hostsAvailable - hostsRequested,
    },
    notes,
    steps,
  });
}

export type FixedSubnettingGoal =
  /** "I need at least N subnets." */
  | { subnets: number }
  /** "I need at least N hosts in every subnet." */
  | { hostsPerSubnet: number };

export interface FixedSubnetPlan extends SubnetSplit {
  mode: 'by-subnets' | 'by-hosts';
  /** What was asked for (subnets or hosts per subnet). */
  requested: number;
  /** Subnets created beyond the requested amount (by-subnets) — spare subnets for growth. */
  spareSubnets: number;
  /** Usable hosts per subnet beyond the requested amount (by-hosts). */
  spareHostsPerSubnet: number;
  /** Planning steps (formula for the new prefix) followed by the listing steps of the split. */
  steps: SolutionStep[];
  notes: string[];
}

/**
 * Fixed-length subnetting (FLSM): every subnet gets the same mask.
 * @example planFixedSubnets('172.16.0.0/16', { subnets: 6 })        → /19, 8 subnets
 * @example planFixedSubnets('192.168.10.0/24', { hostsPerSubnet: 25 }) → /27, 8 subnets of 30 hosts
 */
export function planFixedSubnets(
  base: string | Ipv4NetworkInput,
  goal: FixedSubnettingGoal,
  options: SplitOptions = {},
): Result<FixedSubnetPlan> {
  const baseResult = parseIpv4Network(base, {}, 'base');
  if (!baseResult.ok) return forward(baseResult);
  const basePrefix = baseResult.value.prefix;
  const baseSummary = describeBlock(baseResult.value.addressValue, basePrefix);
  const notes: string[] = [];
  if (baseSummary.networkValue !== baseResult.value.addressValue) {
    notes.push(`${baseResult.value.address}/${basePrefix} no es una network address; se usó ${baseSummary.cidr}.`);
  }

  const bySubnets = 'subnets' in goal;
  const requested = bySubnets ? goal.subnets : goal.hostsPerSubnet;
  const field = bySubnets ? 'subnets' : 'hostsPerSubnet';
  if (typeof requested !== 'number' || !Number.isInteger(requested) || requested < 1) {
    return fail(
      'invalid-number',
      bySubnets
        ? 'La cantidad de subnets debe ser un número entero mayor o igual a 1.'
        : 'La cantidad de hosts por subnet debe ser un número entero mayor o igual a 1.',
      { field },
    );
  }

  let newPrefix: number;
  let planStep: SolutionStep;
  if (bySubnets) {
    const borrowed = ceilLog2(requested);
    newPrefix = basePrefix + borrowed;
    if (newPrefix > 32) {
      return fail(
        'does-not-fit',
        `No cabe: ${formatInteger(requested)} subnets necesitan ${borrowed} bits prestados y ${baseSummary.cidr} solo tiene ${32 - basePrefix} bits de host.`,
        {
          field,
          hint: `Lo máximo que da ${baseSummary.cidr} son ${formatInteger(2 ** (32 - basePrefix))} subnets /32, o ${formatInteger(2 ** Math.max(0, 30 - basePrefix))} subnets /30 con 2 hosts cada una.`,
          details: { maxSubnets: 2 ** (32 - basePrefix), bitsNeeded: borrowed, bitsAvailable: 32 - basePrefix },
        },
      );
    }
    planStep = {
      id: 'bits-for-subnets',
      title: 'Bits prestados para las subnets',
      text: `Busca la potencia de 2 más pequeña que alcance para ${formatInteger(requested)} ${requested === 1 ? 'subnet' : 'subnets'}: con s bits prestados se obtienen 2^s subnets. Se necesitan ${borrowed} bits, así que el nuevo prefix es /${basePrefix} + ${borrowed} = /${newPrefix}.`,
      math: `2^${borrowed} = ${formatInteger(2 ** borrowed)} ≥ ${formatInteger(requested)}`,
      result: `/${newPrefix} (${prefixToMask(newPrefix)})`,
    };
    if (newPrefix > 30) {
      notes.push(
        newPrefix === 31
          ? 'Las subnets resultantes son /31: solo sirven para enlaces punto a punto (RFC 3021).'
          : 'Las subnets resultantes son /32: cada una es una sola dirección, sin espacio para hosts.',
      );
    }
  } else {
    if (requested > 2 ** 32 - 2) {
      return fail('out-of-range', `${formatInteger(requested)} hosts no caben en ninguna red IPv4.`, { field });
    }
    newPrefix = prefixForHosts(requested);
    const hostBits = 32 - newPrefix;
    if (newPrefix < basePrefix) {
      return fail(
        'does-not-fit',
        `No cabe: ${formatInteger(requested)} hosts necesitan un /${newPrefix} (${formatInteger(usableHosts(newPrefix))} hosts) y la red base ${baseSummary.cidr} solo tiene ${formatInteger(usableHosts(basePrefix))} hosts utilizables.`,
        {
          field,
          hint: `Usa una red base /${newPrefix} o más grande, o pide menos hosts por subnet.`,
          details: { neededPrefix: newPrefix, basePrefix, maxHosts: usableHosts(basePrefix) },
        },
      );
    }
    planStep = {
      id: 'bits-for-hosts',
      title: 'Bits de host necesarios',
      text: `Cada subnet necesita ${formatInteger(requested)} ${requested === 1 ? 'host' : 'hosts'} + 2 (network y broadcast). La potencia de 2 más pequeña que alcanza es 2^${hostBits} = ${formatInteger(2 ** hostBits)}: se dejan ${hostBits} bits de host y el prefix es 32 − ${hostBits} = /${newPrefix}.`,
      math: `${hostFormula(newPrefix)} ≥ ${formatInteger(requested)}`,
      result: `/${newPrefix} (${prefixToMask(newPrefix)})`,
    };
  }

  const mode = bySubnets ? 'by-subnets' : 'by-hosts';

  if (newPrefix === basePrefix) {
    // Nothing to split: the base network itself is the single subnet.
    const hosts = usableHosts(basePrefix);
    notes.push(
      bySubnets
        ? 'Con una sola subnet no hace falta dividir: se usa la red base completa.'
        : `La red base completa es la única subnet que alcanza para ${formatInteger(requested)} hosts.`,
    );
    return ok({
      parent: baseSummary,
      newPrefix,
      newMask: prefixToMask(newPrefix),
      borrowedBits: 0,
      subnetCount: 1,
      hostsPerSubnet: hosts,
      addressesPerSubnet: blockSize(basePrefix),
      blockSize: 256 - Number(prefixToMask(newPrefix).split('.')[Math.max(0, Math.ceil(newPrefix / 8) - 1)]),
      interestingOctet: Math.max(1, Math.ceil(newPrefix / 8)) as 1 | 2 | 3 | 4,
      offset: 0,
      limit: 1,
      subnets: [{ ...baseSummary, index: 0 }],
      truncated: false,
      highlightIndex: null,
      mode,
      requested,
      spareSubnets: 0,
      spareHostsPerSubnet: bySubnets ? 0 : hosts - requested,
      steps: [planStep],
      notes,
    });
  }

  const split = splitSubnet(baseSummary.cidr, newPrefix, options);
  if (!split.ok) return forward(split);
  const plan = split.value;
  if (bySubnets && plan.subnetCount > requested) {
    notes.push(
      `Pediste ${formatInteger(requested)} subnets pero salen ${formatInteger(plan.subnetCount)}, porque la cantidad siempre es una potencia de 2. Las ${formatInteger(plan.subnetCount - requested)} que sobran quedan libres para crecer.`,
    );
  }
  if (!bySubnets) {
    notes.push(
      `Con /${newPrefix} cada subnet ofrece ${formatInteger(plan.hostsPerSubnet)} hosts (pediste ${formatInteger(requested)}) y la red base se divide en ${formatInteger(plan.subnetCount)} ${plan.subnetCount === 1 ? 'subnet' : 'subnets'}. Aprovechamiento: ${formatNumber((requested / plan.hostsPerSubnet) * 100, 1)} %.`,
    );
  }

  return ok({
    ...plan,
    mode,
    requested,
    spareSubnets: bySubnets ? plan.subnetCount - requested : 0,
    spareHostsPerSubnet: bySubnets ? 0 : plan.hostsPerSubnet - requested,
    steps: [planStep, ...plan.steps],
    notes,
  });
}

/** Convenience for tables: free space of a plan as one text line. */
export function describeFreeSpace(plan: VlsmPlan): string {
  if (plan.freeBlocks.length === 0) return 'Sin espacio libre';
  return `${formatInteger(plan.totals.addressesFree)} direcciones libres: ${plan.freeBlocks.map((b) => `${b.cidr} (${formatIpv4(b.networkValue)} – ${b.lastAddress})`).join(', ')}`;
}

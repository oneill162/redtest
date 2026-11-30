/**
 * Interface-name helpers: turn what a person types ("g0/0", "gig 0/0", "fa0/1", "vl10", "g0/0.10", "eth0")
 * into the canonical name used in config/runtime, and back to the short form IOS prints (Gi0/0, Fa0/1…).
 */
import type { Device, DeviceModel } from '../types';
import { getModel } from './catalog';

interface TypeDef {
  canonical: string;
  short: string;
  /** Shortest accepted abbreviation (IOS accepts any unambiguous prefix; these mimic the usual ones). */
  minPrefix: string;
}

const IOS_TYPES: TypeDef[] = [
  { canonical: 'GigabitEthernet', short: 'Gi', minPrefix: 'g' },
  { canonical: 'FastEthernet', short: 'Fa', minPrefix: 'f' },
  { canonical: 'TenGigabitEthernet', short: 'Te', minPrefix: 't' },
  { canonical: 'Vlan', short: 'Vl', minPrefix: 'v' },
  { canonical: 'Loopback', short: 'Lo', minPrefix: 'l' },
];

function matchIosType(word: string): TypeDef | undefined {
  const w = word.toLowerCase();
  if (!w) return undefined;
  const hits = IOS_TYPES.filter((t) => t.canonical.toLowerCase().startsWith(w) && w.length >= t.minPrefix.length);
  return hits.length === 1 ? hits[0] : undefined;
}

function toModel(target: DeviceModel | Device | string): DeviceModel | undefined {
  if (typeof target === 'string') return getModel(target);
  if ('modelId' in target) return getModel(target.modelId);
  return target;
}

/**
 * Canonical interface name for `userText` on the given model/device, or null when the text does not name an
 * interface that can exist there.
 *
 *  - physical ports must exist in the model ("g0/9" on a 4-port router ⇒ null);
 *  - "g0/0.10" names a subinterface of an existing routed-capable port (routers and Linux hosts: "eth0.10");
 *  - "vlan 10" / "vl10" names an SVI (switches only, 1-4094);
 *  - "lo0" / "loopback 0" names a loopback (IOS devices), plain "lo" is the Linux loopback.
 */
export function resolveInterfaceName(target: DeviceModel | Device | string, userText: string): string | null {
  const model = toModel(target);
  if (!model) return null;
  const text = userText.trim();
  if (!text) return null;

  // Exact (case-insensitive) hit on a model port or its subinterface: also covers Linux names.
  const lower = text.toLowerCase().replace(/\s+/g, '');
  for (const p of model.ports) {
    if (p.media === 'console') continue;
    const name = p.name.toLowerCase();
    if (lower === name) return p.name;
    if (lower.startsWith(name + '.')) {
      const sub = lower.slice(name.length + 1);
      if (/^\d{1,10}$/.test(sub) && model.kind !== 'switch') return `${p.name}.${Number(sub)}`;
    }
  }
  if (model.os === 'linux') return lower === 'lo' ? 'lo' : null;

  const m = /^([a-z]+)\s*(\d+(?:\/\d+)*)(?:\.(\d+))?$/i.exec(text.replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const type = matchIosType(m[1]);
  if (!type) return null;
  const unit = m[2];
  const sub = m[3];

  if (type.canonical === 'Vlan') {
    if (sub !== undefined || unit.includes('/')) return null;
    const id = Number(unit);
    if (model.kind !== 'switch' || id < 1 || id > 4094) return null;
    return `Vlan${id}`;
  }
  if (type.canonical === 'Loopback') {
    if (sub !== undefined || unit.includes('/')) return null;
    return `Loopback${Number(unit)}`;
  }
  const base = `${type.canonical}${unit}`;
  const port = model.ports.find((p) => p.name === base);
  if (!port) return null;
  if (sub === undefined) return base;
  // Subinterfaces only make sense on routed ports; switches in this catalog do not offer them.
  if (model.kind === 'switch') return null;
  return `${base}.${Number(sub)}`;
}

/** "GigabitEthernet0/0" → "Gi0/0", "Vlan10" → "Vl10", "Loopback0" → "Lo0". Unknown shapes are returned unchanged. */
export function shortInterfaceName(name: string): string {
  for (const t of IOS_TYPES) {
    if (name.startsWith(t.canonical) && /^[\d]/.test(name.slice(t.canonical.length))) {
      return t.short + name.slice(t.canonical.length);
    }
  }
  return name;
}

/** Parent physical port of a subinterface name ("GigabitEthernet0/0.10" → "GigabitEthernet0/0"), else undefined. */
export function parentInterfaceName(name: string): string | undefined {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : undefined;
}

/** VLAN id of an SVI name ("Vlan10" → 10), else undefined. */
export function sviVlanId(name: string): number | undefined {
  const m = /^Vlan(\d+)$/.exec(name);
  return m ? Number(m[1]) : undefined;
}

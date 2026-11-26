/** MAC address helpers. Canonical internal form: lowercase colon-separated "aa:bb:cc:dd:ee:ff". */

export const BROADCAST_MAC = 'ff:ff:ff:ff:ff:ff';

/** Accepts aa:bb:cc:dd:ee:ff, AA-BB-CC-DD-EE-FF, aabb.ccdd.eeff or aabbccddeeff. Returns canonical form or null. */
export function normalizeMac(text: string): string | null {
  const hex = text.trim().toLowerCase().replace(/[:.\-\s]/g, '');
  if (!/^[0-9a-f]{12}$/.test(hex)) return null;
  return hex.match(/.{2}/g)!.join(':');
}

/** Cisco style: "aabb.ccdd.eeff". */
export function formatMacCisco(mac: string): string {
  const hex = mac.replace(/:/g, '');
  return `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8, 12)}`;
}

export function isBroadcastMac(mac: string): boolean {
  return mac === BROADCAST_MAC;
}

/** Group bit set (multicast or broadcast). */
export function isMulticastMac(mac: string): boolean {
  return (parseInt(mac.slice(0, 2), 16) & 1) === 1;
}

/** Deterministic MAC: 6-hex-digit OUI prefix + 24-bit index. */
export function macFromIndex(index: number, oui = '02ab00'): string {
  const hex = oui + (index >>> 0).toString(16).padStart(6, '0').slice(-6);
  return hex.match(/.{2}/g)!.join(':');
}

/** Adds an offset to a MAC (used to derive per-port MACs from a device base MAC). */
export function offsetMac(mac: string, offset: number): string {
  const value = BigInt('0x' + mac.replace(/:/g, '')) + BigInt(offset);
  const hex = (value & 0xffffffffffffn).toString(16).padStart(12, '0');
  return hex.match(/.{2}/g)!.join(':');
}

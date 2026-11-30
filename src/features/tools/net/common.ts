import type { Result } from './logic';

/** Joins an address and a mask/prefix text typed in two fields into one string the logic understands. */
export function joinNet(ip: string, mask: string): string {
  const a = ip.trim();
  const m = mask.trim().replace(/^\//, '');
  if (!m) return a;
  if (/^\d+$/.test(m)) return `${a}/${m}`;
  return `${a} ${m}`;
}

/** Error message to show next to a field (null when the text is empty or fine). */
export function errorOf<T>(r: Result<T> | null, field?: string): string | null {
  if (!r || r.ok) return null;
  if (field && r.error.field && r.error.field !== field) return null;
  return r.error.hint ? `${r.error.message} ${r.error.hint}` : r.error.message;
}

export function toNum(text: string): number | null {
  const t = text.trim();
  if (t === '' || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

import type { SimEvent } from '@/sim/api';

/** One-line description of what a step did, for the step banner. */
export function describeStep(events: readonly SimEvent[], hostname: (deviceId: string) => string): string {
  const sent = events.filter((e): e is Extract<SimEvent, { type: 'frame-tx' }> => e.type === 'frame-tx');
  const drops = events.filter((e): e is Extract<SimEvent, { type: 'frame-drop' }> => e.type === 'frame-drop');
  const parts: string[] = [];
  if (sent.length > 0) {
    const first = sent[0]!;
    const sameFrame = sent.every((e) => e.frame.info === first.frame.info && e.from.deviceId === first.from.deviceId);
    if (sameFrame) {
      const targets = [...new Set(sent.map((e) => hostname(e.to.deviceId)))];
      const shown = targets.slice(0, 3).join(', ') + (targets.length > 3 ? ` y ${targets.length - 3} más` : '');
      parts.push(`${first.frame.protocol} · ${first.frame.info} — ${hostname(first.from.deviceId)} → ${shown}`);
    } else {
      const protocols = [...new Set(sent.map((e) => e.frame.protocol))].join(', ');
      parts.push(`${sent.length} tramas en vuelo (${protocols})`);
    }
  }
  if (drops.length > 0) {
    const where = [...new Set(drops.map((e) => hostname(e.deviceId)))].slice(0, 3).join(', ');
    parts.push(drops.length === 1 ? `1 trama descartada en ${where}` : `${drops.length} tramas descartadas en ${where}`);
  }
  if (parts.length === 0) {
    const links = events.filter((e) => e.type === 'link-state' || e.type === 'port-state').length;
    return links > 0 ? 'Cambió el estado de un enlace o puerto.' : 'Sin tramas en este paso.';
  }
  return parts.join(' · ');
}

/** Spanish help text of a command (`--help` and `man`). */
import type { LinuxCommand } from './types';

export function commandHelpText(c: LinuxCommand): string {
  return [`Uso: ${c.usage}`, '', `${c.name} — ${c.summary}`, '', c.help.trimEnd()].join('\n');
}

export function manPageText(c: LinuxCommand): string {
  const lines = [`${c.name.toUpperCase()}(1)`.padEnd(30) + 'Manual de RedLab Linux', '', 'NOMBRE', `       ${c.name} - ${c.summary}`, '', 'SINOPSIS', `       ${c.usage}`, '', 'DESCRIPCIÓN'];
  for (const l of c.help.trimEnd().split('\n')) lines.push(l === '' ? '' : `       ${l}`);
  return lines.join('\n');
}

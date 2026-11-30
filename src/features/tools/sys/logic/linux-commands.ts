/** Linux command reference: dataset plus a Spanish/English search. */
import { LINUX_COMMANDS_A } from './linux-commands-a';
import { LINUX_COMMANDS_B } from './linux-commands-b';
import { LINUX_COMMANDS_C } from './linux-commands-c';
import type { LinuxCategory, LinuxCommand } from './linux-types';

export type { LinuxCategory, LinuxCommand, LinuxExample, LinuxFlag } from './linux-types';

export const LINUX_COMMANDS: readonly LinuxCommand[] = [...LINUX_COMMANDS_A, ...LINUX_COMMANDS_B, ...LINUX_COMMANDS_C];

export const LINUX_CATEGORIES: ReadonlyArray<{ id: LinuxCategory; label: string }> = [
  { id: 'files', label: 'Archivos y directorios' },
  { id: 'text', label: 'Texto' },
  { id: 'permissions', label: 'Permisos' },
  { id: 'users', label: 'Usuarios y grupos' },
  { id: 'processes', label: 'Procesos y rendimiento' },
  { id: 'services', label: 'Servicios y tareas' },
  { id: 'packages', label: 'Paquetes' },
  { id: 'storage', label: 'Almacenamiento' },
  { id: 'networking', label: 'Red' },
  { id: 'logs', label: 'Logs' },
  { id: 'archives', label: 'Compresión y copias' },
  { id: 'ssh', label: 'SSH' },
  { id: 'system', label: 'Sistema' },
];

const byName = new Map(LINUX_COMMANDS.map((c) => [c.name, c]));

/** Exact lookup by command name. */
export function getLinuxCommand(name: string): LinuxCommand | undefined {
  return byName.get(name.trim().toLowerCase());
}

export function linuxCommandsByCategory(category: LinuxCategory): LinuxCommand[] {
  return LINUX_COMMANDS.filter((c) => c.category === category);
}

const STOPWORDS = new Set(['de', 'del', 'el', 'la', 'los', 'las', 'en', 'un', 'una', 'y', 'o', 'a', 'para', 'por', 'con', 'que', 'se', 'the', 'of', 'to', 'in', 'a', 'an', 'and', 'how', 'como', 'cómo']);

/** Lowercase, no accents, no punctuation. */
export function normalizeSearch(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9+\-./ ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function tokens(text: string): string[] {
  return normalizeSearch(text).split(' ').filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

export interface LinuxSearchResult {
  command: LinuxCommand;
  score: number;
}

export interface LinuxSearchOptions {
  category?: LinuxCategory;
  limit?: number;
}

/**
 * Searches by command name, keywords, purpose, flags and examples, in Spanish or English.
 * `searchLinuxCommands('espacio en disco')` → df, du, ncdu… An empty query returns nothing.
 */
export function searchLinuxCommands(query: string, options: LinuxSearchOptions = {}): LinuxSearchResult[] {
  const q = normalizeSearch(query);
  if (q === '') return [];
  const qTokens = tokens(query);
  const results: LinuxSearchResult[] = [];
  for (const c of LINUX_COMMANDS) {
    if (options.category && c.category !== options.category) continue;
    let score = 0;
    if (c.name === q) score += 100;
    else if (c.name.startsWith(q)) score += 60;
    else if (c.name.includes(q)) score += 30;
    const kwText = c.keywords.map(normalizeSearch);
    if (kwText.some((k) => k === q)) score += 80;
    else if (kwText.some((k) => k.includes(q) || (q.length > 3 && q.includes(k) && k.length > 3))) score += 50;
    const purpose = normalizeSearch(c.purpose);
    const flagsText = normalizeSearch(c.flags.map((f) => `${f.flag} ${f.description}`).join(' '));
    const examplesText = normalizeSearch(c.examples.map((e) => `${e.command} ${e.explanation}`).join(' '));
    if (purpose.includes(q)) score += 40;
    let matched = 0;
    for (const t of qTokens) {
      let s = 0;
      if (c.name === t) s = 40;
      else if (kwText.some((k) => k.split(' ').includes(t))) s = 15;
      else if (purpose.split(' ').includes(t)) s = 10;
      else if (kwText.some((k) => k.includes(t)) || purpose.includes(t)) s = 6;
      else if (flagsText.includes(t)) s = 3;
      else if (examplesText.includes(t)) s = 2;
      if (s > 0) matched++;
      score += s;
    }
    // Multi-word queries must be mostly covered, otherwise they are noise.
    if (qTokens.length > 1 && matched < Math.ceil(qTokens.length / 2) && score < 50) continue;
    if (score > 0) results.push({ command: c, score });
  }
  results.sort((a, b) => b.score - a.score || a.command.name.localeCompare(b.command.name));
  return results.slice(0, options.limit ?? 20);
}

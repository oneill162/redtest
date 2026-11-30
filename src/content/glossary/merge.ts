import type { GlossaryEntry } from './types';

/** Normalises text for searching: lower case, no accents. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Flattens the `terms` arrays of every glossary file; the first entry for an id wins (sorted by file name). */
export function mergeTerms(modules: Record<string, { terms?: GlossaryEntry[] }>): GlossaryEntry[] {
  const seen = new Map<string, GlossaryEntry>();
  for (const path of Object.keys(modules).sort()) {
    for (const entry of modules[path]?.terms ?? []) {
      if (!seen.has(entry.id)) seen.set(entry.id, entry);
    }
  }
  return [...seen.values()].sort((a, b) => a.term.localeCompare(b.term, 'en'));
}

/** Ranks entries against the query: id/term match > aka > definition. Empty query returns everything. */
export function searchEntries(entries: readonly GlossaryEntry[], text: string): GlossaryEntry[] {
  const q = normalize(text.trim());
  if (!q) return [...entries];
  const scored: Array<{ entry: GlossaryEntry; score: number }> = [];
  for (const entry of entries) {
    const term = normalize(entry.term);
    const id = entry.id.replace(/-/g, ' ');
    const aka = (entry.aka ?? []).map(normalize);
    let score = 0;
    if (term === q || id === q) score = 100;
    else if (term.startsWith(q) || id.startsWith(q)) score = 80;
    else if (term.includes(q) || id.includes(q)) score = 60;
    else if (aka.some((a) => a === q)) score = 70;
    else if (aka.some((a) => a.includes(q))) score = 50;
    else if (normalize(entry.definition).includes(q)) score = 20;
    if (score) scored.push({ entry, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.entry.term.localeCompare(b.entry.term, 'en')).map((s) => s.entry);
}

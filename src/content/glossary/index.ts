/**
 * Glossary. Every sibling file `./*.ts` that exports `terms: GlossaryEntry[]` is merged here, so content
 * teams add files without touching this one.
 */
import { mergeTerms, searchEntries } from './merge';
import type { GlossaryEntry } from './types';

export type { GlossaryEntry, GlossaryCategory } from './types';
export { GLOSSARY_CATEGORIES } from './types';

const modules = import.meta.glob<{ terms?: GlossaryEntry[] }>(['./*.ts', '!./index.ts', '!./types.ts', '!./merge.ts', '!./*.test.ts'], {
  eager: true,
});

export const GLOSSARY: GlossaryEntry[] = mergeTerms(modules);

const BY_ID = new Map(GLOSSARY.map((entry) => [entry.id, entry]));

export function getTerm(id: string): GlossaryEntry | undefined {
  return BY_ID.get(id);
}

export function searchTerms(text: string): GlossaryEntry[] {
  return searchEntries(GLOSSARY, text);
}

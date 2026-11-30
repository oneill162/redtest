export type GlossaryCategory =
  | 'redes'
  | 'switching'
  | 'routing'
  | 'servicios'
  | 'hardware'
  | 'linux'
  | 'almacenamiento'
  | 'seguridad'
  | 'cableado'
  | 'mantenimiento';

export const GLOSSARY_CATEGORIES: readonly GlossaryCategory[] = [
  'redes',
  'switching',
  'routing',
  'servicios',
  'hardware',
  'linux',
  'almacenamiento',
  'seguridad',
  'cableado',
  'mantenimiento',
];

export interface GlossaryEntry {
  /** kebab-case of the English term, e.g. "default-gateway". */
  id: string;
  /** The term as used on the job (English). */
  term: string;
  /** One or two plain Spanish sentences a beginner understands. */
  definition: string;
  category: GlossaryCategory;
  /** Spanish equivalent and abbreviations; searchable. */
  aka?: string[];
  /** Ids of related entries. */
  related?: string[];
}

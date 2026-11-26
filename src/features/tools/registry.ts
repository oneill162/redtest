/**
 * Tool registry contract (CONTRACT, owned by the scaffold).
 * Each tool family (`net/`, `sys/`) exports `tools: ToolDef[]`; the hub in `index.tsx` lists and routes them:
 *   #/herramientas            → hub (search + categories)
 *   #/herramientas/<tool id>  → the tool, deep-linkable through query params (e.g. ?ip=10.0.0.1&prefix=24)
 */
import type { ComponentType, LazyExoticComponent } from 'react';

export interface ToolProps {
  /** Query params of the current URL so tools can be deep-linked from lessons and labs. */
  query: Record<string, string>;
}

export type ToolCategory =
  | 'direccionamiento'
  | 'conversion'
  | 'referencia'
  | 'practica'
  | 'servidores'
  | 'almacenamiento'
  | 'energia'
  | 'linux';

export interface ToolDef {
  /** URL segment, kebab-case. */
  id: string;
  /** Spanish title; technical terms stay in English ("Calculadora de subnets"). */
  title: string;
  /** One Spanish sentence. */
  description: string;
  category: ToolCategory;
  /** lucide-react icon name. */
  icon: string;
  /** Extra search words (Spanish and English). */
  keywords: string[];
  component: LazyExoticComponent<ComponentType<ToolProps>>;
}

export const CATEGORY_LABELS: Record<ToolCategory, string> = {
  direccionamiento: 'Direccionamiento IP',
  conversion: 'Conversión',
  referencia: 'Referencia',
  practica: 'Práctica',
  servidores: 'Servidores',
  almacenamiento: 'Almacenamiento',
  energia: 'Energía y rack',
  linux: 'Linux',
};

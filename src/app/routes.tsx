import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/** Props every feature page receives. `path` = hash segments AFTER the feature's base segment. */
export interface FeatureProps {
  path: string[];
  query: Record<string, string>;
}

export interface RouteDef {
  id: string;
  /** First hash segment ('' = home). */
  base: string;
  /** Spanish label for navigation. */
  label: string;
  /** Short Spanish description (home cards, tooltips). */
  description: string;
  /** lucide-react icon name. */
  icon: string;
  /** Shown in the mobile bottom bar (the first 4 flagged); the rest go under "Más". */
  primary: boolean;
  component: LazyExoticComponent<ComponentType<FeatureProps>>;
}

export const ROUTES: RouteDef[] = [
  {
    id: 'home',
    base: '',
    label: 'Inicio',
    description: 'Tu panel: continúa donde lo dejaste.',
    icon: 'House',
    primary: true,
    component: lazy(() => import('@/features/home')),
  },
  {
    id: 'learn',
    base: 'aprender',
    label: 'Aprender',
    description: 'Lecciones cortas, quizzes y glosario.',
    icon: 'BookOpen',
    primary: true,
    component: lazy(() => import('@/features/learn')),
  },
  {
    id: 'labs',
    base: 'labs',
    label: 'Labs guiados',
    description: 'Prácticas paso a paso con validación automática.',
    icon: 'FlaskConical',
    primary: true,
    component: lazy(() => import('@/features/labs')),
  },
  {
    id: 'sandbox',
    base: 'sandbox',
    label: 'Laboratorio libre',
    description: 'Arma tu propia red y configúrala por CLI.',
    icon: 'Network',
    primary: true,
    component: lazy(() => import('@/features/sandbox')),
  },
  {
    id: 'assembly',
    base: 'ensamblaje',
    label: 'Ensamblaje',
    description: 'Arma servidores, monta el rack y prepara el cableado.',
    icon: 'Wrench',
    primary: false,
    component: lazy(() => import('@/features/assembly')),
  },
  {
    id: 'maintenance',
    base: 'mantenimiento',
    label: 'Mantenimiento',
    description: 'Monitorea, diagnostica y resuelve incidentes.',
    icon: 'Activity',
    primary: false,
    component: lazy(() => import('@/features/maintenance')),
  },
  {
    id: 'tools',
    base: 'herramientas',
    label: 'Herramientas',
    description: 'Calculadoras y referencias para el día a día.',
    icon: 'Calculator',
    primary: false,
    component: lazy(() => import('@/features/tools')),
  },
  {
    id: 'progress',
    base: 'progreso',
    label: 'Progreso',
    description: 'Tu avance, logros y ajustes.',
    icon: 'Trophy',
    primary: false,
    component: lazy(() => import('@/features/progress')),
  },
];

/** Routes reachable by URL but not listed in navigation (living UI reference). */
export const HIDDEN_ROUTES: RouteDef[] = [
  {
    id: 'ui-kit',
    base: '_ui',
    label: 'UI kit',
    description: 'Referencia viva de todos los componentes.',
    icon: 'LayoutGrid',
    primary: false,
    component: lazy(() => import('./kitchen')),
  },
];

export function matchRoute(segments: string[]): { route: RouteDef; path: string[] } {
  const base = segments[0] ?? '';
  const route = [...ROUTES, ...HIDDEN_ROUTES].find((r) => r.base === base) ?? ROUTES[0];
  return { route, path: route.base === '' ? segments : segments.slice(1) };
}

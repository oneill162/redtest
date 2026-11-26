/**
 * Tiny hash router. Hash routing works on any static host and inside sandboxed previews.
 *   #/herramientas/subnet?ip=10.0.0.1  →  segments ['herramientas','subnet'], query { ip: '10.0.0.1' }
 */
import { useMemo, useSyncExternalStore, type AnchorHTMLAttributes } from 'react';

export interface Location {
  segments: string[];
  query: Record<string, string>;
}

function readHash(): string {
  return typeof window === 'undefined' ? '' : window.location.hash;
}

function subscribe(callback: () => void): () => void {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

export function parseHash(hash: string): Location {
  const raw = hash.replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const segments = pathPart
    .split('/')
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));
  const query: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(queryPart)) query[key] = value;
  return { segments, query };
}

/** Builds an href for a path like "labs/vlan-basico" (leading slash optional). */
export function href(to: string, query?: Record<string, string | number | undefined>): string {
  const path = to.replace(/^#?\/*/, '');
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) params.set(key, String(value));
  const qs = params.toString();
  return `#/${path}${qs ? `?${qs}` : ''}`;
}

export function navigate(to: string, opts?: { replace?: boolean; query?: Record<string, string | number | undefined> }): void {
  const target = href(to, opts?.query);
  if (opts?.replace) {
    window.history.replaceState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = target;
  }
}

export function useLocation(): Location {
  const hash = useSyncExternalStore(subscribe, readHash, () => '');
  return useMemo(() => parseHash(hash), [hash]);
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
  query?: Record<string, string | number | undefined>;
}

export function Link({ to, query, ...rest }: LinkProps) {
  return <a href={href(to, query)} {...rest} />;
}

/**
 * Safe persistent storage. localStorage can be missing or throw (private mode, sandboxed previews),
 * so everything goes through here and silently falls back to memory.
 */
const PREFIX = 'redlab:';
const memory = new Map<string, string>();

function backend(): Storage | null {
  try {
    const ls = globalThis.localStorage;
    const probe = `${PREFIX}__probe`;
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return null;
  }
}

let cached: Storage | null | undefined;
function store(): Storage | null {
  if (cached === undefined) cached = backend();
  return cached;
}

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = store()?.getItem(PREFIX + key) ?? memory.get(key) ?? null;
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): void {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try {
    store()?.setItem(PREFIX + key, raw);
  } catch {
    /* quota or blocked: memory copy still works for this session */
  }
}

export function removeKey(key: string): void {
  memory.delete(key);
  try {
    store()?.removeItem(PREFIX + key);
  } catch {
    /* ignore */
  }
}

/** Keys (without prefix) that start with `prefix`. */
export function listKeys(prefix = ''): string[] {
  const keys = new Set<string>([...memory.keys()].filter((k) => k.startsWith(prefix)));
  try {
    const ls = store();
    if (ls) {
      for (let i = 0; i < ls.length; i++) {
        const full = ls.key(i);
        if (full?.startsWith(PREFIX + prefix)) keys.add(full.slice(PREFIX.length));
      }
    }
  } catch {
    /* ignore */
  }
  return [...keys].sort();
}

/** zustand `persist` storage adapter backed by the helpers above. */
export const zustandStorage = {
  getItem: (name: string) => loadJSON<unknown>(name, null) as never,
  setItem: (name: string, value: unknown) => saveJSON(name, value),
  removeItem: (name: string) => removeKey(name),
};

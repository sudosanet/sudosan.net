/**
 * Tiny persisted preference store (localStorage; UI preferences only — never location).
 * `sanitize` turns any stored/patched value into a valid settings object.
 */
export interface Prefs<T> {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(fn: (v: T) => void): () => void;
  sanitize(v: unknown): T;
}

export function createPrefs<T extends object>(key: string, sanitize: (v: unknown) => T): Prefs<T> {
  let current: T;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    current = sanitize(raw ? JSON.parse(raw) : null);
  } catch {
    current = sanitize(null);
  }
  const listeners = new Set<(v: T) => void>();
  return {
    get: () => current,
    set(patch) {
      current = sanitize({ ...current, ...patch });
      try {
        globalThis.localStorage?.setItem(key, JSON.stringify(current));
      } catch {}
      for (const l of listeners) l(current);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    sanitize,
  };
}

/** Helpers for sanitizers. */
export const prefBool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
export const prefNum = (v: unknown, d: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, typeof v === "number" && Number.isFinite(v) ? v : d));

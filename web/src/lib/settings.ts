import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** A localStorage value that every component sees update; null removes it. */
export function useStored(key: string): [string | null, (v: string | null) => void] {
  const storageKey = `baby-plotter:${key}`;
  const value = useSyncExternalStore(subscribe, () => localStorage.getItem(storageKey));
  const set = useCallback(
    (v: string | null) => {
      if (v === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, v);
      for (const fn of listeners) fn();
    },
    [storageKey],
  );
  return [value, set];
}

/** A stored preference with a fixed set of values. */
export function useSetting<T extends string>(key: string, fallback: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [raw, set] = useStored(key);
  const value = raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
  return [value, set];
}

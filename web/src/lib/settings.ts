import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** A small localStorage-backed preference that every component sees update. */
export function useSetting<T extends string>(key: string, fallback: T, allowed: readonly T[]): [T, (v: T) => void] {
  const storageKey = `baby-plotter:${key}`;
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(storageKey));
  const value = raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
  const set = useCallback(
    (v: T) => {
      localStorage.setItem(storageKey, v);
      for (const fn of listeners) fn();
    },
    [storageKey],
  );
  return [value, set];
}

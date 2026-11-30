import type { SkyMode } from "./layers/types";
import type { ResolvedObserver } from "./observer";
import type { Tier } from "./quality";
import type { SimClock } from "./time";

/** Tiny shared store for the sky engine (SPEC §3 state.ts). */
export interface SkyState {
  observer: ResolvedObserver;
  clock: SimClock;
  mode: SkyMode;
  tier: Tier;
}

type Listener = (s: SkyState, changed: keyof SkyState) => void;

export function createState(init: SkyState) {
  const state = { ...init };
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set<K extends keyof SkyState>(key: K, value: SkyState[K]) {
      state[key] = value;
      for (const l of listeners) l(state, key);
    },
    subscribe(l: Listener) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
export type SkyStore = ReturnType<typeof createState>;

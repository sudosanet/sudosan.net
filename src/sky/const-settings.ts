/**
 * Constellation figure display settings (user decision 2026-12-01, replaces SPEC §1 "constellation
 * lines/art: out of scope"). The background uses BACKGROUND_CONST; explore mode the visitor's.
 *   mode "cycle": one random constellation in view fades in with its name, holds `holdSec`,
 *                 fades out, and another one appears; "all": every figure at once; "off".
 */
import { createPrefs, prefNum } from "./prefs";

export type ConstMode = "cycle" | "all" | "off";

export interface ConstSettings {
  mode: ConstMode;
  /** Seconds a figure stays fully visible in "cycle" mode. */
  holdSec: number;
}

export const HOLD_MIN = 8;
export const HOLD_MAX = 60;
export const BACKGROUND_CONST: ConstSettings = { mode: "cycle", holdSec: 20 };

export const constSettings = createPrefs<ConstSettings>("sky.const.v1", (v) => {
  const d = BACKGROUND_CONST;
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const mode = o.mode === "cycle" || o.mode === "all" || o.mode === "off" ? o.mode : d.mode;
  return { mode, holdSec: prefNum(o.holdSec, d.holdSec, HOLD_MIN, HOLD_MAX) };
});

/** Quality tiers (SPEC §5.1). */
export type Tier = "high" | "mid" | "low";

export interface TierSettings {
  dprCap: number;
  bloom: boolean;
  starLimitMag: number;
  starlinkInBackground: boolean;
}

export const TIERS: Record<Tier, TierSettings> = {
  // Photographic look: high/mid also draw the faint HYG backdrop (stars-faint.v1.bin).
  high: { dprCap: 2, bloom: true, starLimitMag: 8.0, starlinkInBackground: true },
  mid: { dprCap: 1.5, bloom: false, starLimitMag: 7.5, starlinkInBackground: true },
  low: { dprCap: 1, bloom: false, starLimitMag: 5.0, starlinkInBackground: false },
};

export interface CapabilityHints {
  backend: "webgpu" | "webgl2";
  mobile: boolean;
  deviceMemory?: number;
}

export function initialTier(h: CapabilityHints): Tier {
  if (h.deviceMemory !== undefined && h.deviceMemory <= 4) return "low";
  if (h.backend === "webgpu" && !h.mobile) return "high";
  return "mid";
}

export function downgrade(t: Tier): Tier {
  return t === "high" ? "mid" : "low";
}

/** Rolling frame-time monitor: >20 ms average over 60 frames → downgrade. */
export class FrameMonitor {
  private samples: number[] = [];
  constructor(
    private readonly onSlow: () => void,
    private readonly thresholdMs = 20,
    private readonly window = 60,
  ) {}
  push(dtMs: number): void {
    // Ignore throttled / backgrounded gaps.
    if (dtMs > 250) return;
    this.samples.push(dtMs);
    if (this.samples.length < this.window) return;
    const avg = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.samples = [];
    if (avg > this.thresholdMs) this.onSlow();
  }
  reset(): void {
    this.samples = [];
  }
}

export function isMobile(): boolean {
  return matchMedia("(pointer: coarse)").matches || /Mobi|Android/i.test(navigator.userAgent);
}

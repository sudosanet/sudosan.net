/**
 * Quality tiers (SPEC §5.1, amended 2026-12-02): any WebGPU device starts at `high`, phones
 * included, and `high` renders at the display's native density up to DPR 3 (iPhone). The frame
 * monitor below is the safety net for devices that can't keep up.
 */
export type Tier = "high" | "mid" | "low";

export interface TierSettings {
  dprCap: number;
  bloom: boolean;
  starLimitMag: number;
  starlinkInBackground: boolean;
}

export const TIERS: Record<Tier, TierSettings> = {
  // Photographic look: high/mid also draw the faint HYG backdrop (stars-faint.v1.bin).
  high: { dprCap: 3, bloom: true, starLimitMag: 8.0, starlinkInBackground: true },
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
  if (h.backend === "webgpu") return "high";
  return "mid";
}

export function downgrade(t: Tier): Tier {
  return t === "high" ? "mid" : "low";
}

export function upgrade(t: Tier): Tier {
  return t === "low" ? "mid" : "high";
}

const RANK: Record<Tier, number> = { low: 0, mid: 1, high: 2 };
export const tierRank = (t: Tier): number => RANK[t];

/**
 * Rolling frame-time monitor. A window of `window` frames averaging over `thresholdMs` counts
 * as slow; `slowWindows` slow windows in a row → onSlow (downgrade). One stutter (tab switch,
 * GC, texture upload) no longer costs resolution for the rest of the visit.
 *
 * A window locked steadily at 30 fps (iOS Low Power Mode throttles requestAnimationFrame to
 * 30 Hz) is not slow: the GPU isn't the limit and a lower tier wouldn't draw any faster.
 */
export class FrameMonitor {
  private samples: number[] = [];
  private slowRun = 0;
  constructor(
    private readonly onSlow: () => void,
    private readonly thresholdMs = 24,
    private readonly window = 90,
    private readonly slowWindows = 2,
  ) {}
  push(dtMs: number): void {
    // Ignore throttled / backgrounded gaps.
    if (dtMs > 250) return;
    this.samples.push(dtMs);
    if (this.samples.length < this.window) return;
    const avg = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    const locked30 =
      this.samples.filter((d) => d >= 30 && d <= 37).length >= this.samples.length * 0.9;
    this.samples = [];
    this.slowRun = avg > this.thresholdMs && !locked30 ? this.slowRun + 1 : 0;
    if (this.slowRun >= this.slowWindows) {
      this.slowRun = 0;
      this.onSlow();
    }
  }
  reset(): void {
    this.samples = [];
    this.slowRun = 0;
  }
}

/**
 * After a downgrade, try the higher tier again later (frame time can't show headroom at the
 * display's refresh cap, so we probe instead). A probe that is slow again doubles the wait.
 */
export class TierProbe {
  private delayMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private probing = false;
  constructor(
    private readonly tryUp: () => boolean,
    initialDelayMs = 45_000,
    private readonly maxDelayMs = 8 * 60_000,
  ) {
    this.delayMs = initialDelayMs;
  }
  /** Call after every downgrade. */
  downgraded(): void {
    if (this.probing) this.delayMs = Math.min(this.maxDelayMs, this.delayMs * 2);
    this.probing = false;
    this.schedule();
  }
  /** A probe survived long enough: forget it was a probe. */
  settle(): void {
    this.probing = false;
  }
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.probing = this.tryUp();
      if (this.probing) setTimeout(() => this.settle(), 30_000);
    }, this.delayMs);
  }
  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}

export function isMobile(): boolean {
  return matchMedia("(pointer: coarse)").matches || /Mobi|Android/i.test(navigator.userAgent);
}

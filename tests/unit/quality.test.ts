import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FrameMonitor,
  initialTier,
  TIERS,
  TierProbe,
  tierRank,
  upgrade,
} from "../../src/sky/quality";

describe("FrameMonitor", () => {
  it("needs two slow windows in a row to downgrade", () => {
    const onSlow = vi.fn();
    const m = new FrameMonitor(onSlow, 24, 10, 2);
    for (let i = 0; i < 10; i++) m.push(40); // slow window 1
    expect(onSlow).not.toHaveBeenCalled();
    for (let i = 0; i < 10; i++) m.push(16); // fast window resets the run
    for (let i = 0; i < 10; i++) m.push(40);
    expect(onSlow).not.toHaveBeenCalled();
    for (let i = 0; i < 10; i++) m.push(40);
    expect(onSlow).toHaveBeenCalledTimes(1);
  });
  it("does not treat a steady 30 fps lock (iOS Low Power Mode) as slow", () => {
    const onSlow = vi.fn();
    const m = new FrameMonitor(onSlow, 24, 20, 2);
    for (let i = 0; i < 60; i++) m.push(i % 7 === 0 ? 34.8 : 33.3);
    expect(onSlow).not.toHaveBeenCalled();
    // A jittery ~33 ms average (really GPU-bound) still downgrades.
    for (let i = 0; i < 40; i++) m.push(i % 2 ? 50 : 17);
    expect(onSlow).toHaveBeenCalledTimes(1);
  });
  it("ignores backgrounded gaps", () => {
    const onSlow = vi.fn();
    const m = new FrameMonitor(onSlow, 24, 4, 1);
    for (let i = 0; i < 8; i++) m.push(1000);
    expect(onSlow).not.toHaveBeenCalled();
  });
});

describe("initialTier", () => {
  it("starts every WebGPU device at high, phones included, at native density", () => {
    expect(initialTier({ backend: "webgpu", mobile: true })).toBe("high");
    expect(initialTier({ backend: "webgpu", mobile: false })).toBe("high");
    expect(initialTier({ backend: "webgl2", mobile: false })).toBe("mid");
    expect(initialTier({ backend: "webgpu", mobile: true, deviceMemory: 4 })).toBe("low");
    expect(TIERS.high.dprCap).toBe(3);
  });
});

describe("TierProbe", () => {
  afterEach(() => vi.useRealTimers());
  it("probes up after a delay and backs off when the probe fails", () => {
    vi.useFakeTimers();
    const tryUp = vi.fn(() => true);
    const p = new TierProbe(tryUp, 1000, 10_000);
    p.downgraded();
    vi.advanceTimersByTime(999);
    expect(tryUp).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(tryUp).toHaveBeenCalledTimes(1);
    p.downgraded(); // the probe was slow → wait doubles
    vi.advanceTimersByTime(1999);
    expect(tryUp).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(tryUp).toHaveBeenCalledTimes(2);
    p.dispose();
  });
  it("tier helpers", () => {
    expect(upgrade("low")).toBe("mid");
    expect(upgrade("mid")).toBe("high");
    expect(tierRank("high")).toBeGreaterThan(tierRank("mid"));
  });
});

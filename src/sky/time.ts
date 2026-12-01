/**
 * Sim clock (SPEC §5.2): live | jump (runs at 1× from an event time) | scrub (explore only,
 * ±12 h). Scrubbing is relative to the current anchor: "now" when live, the event time after a
 * jump — so the explore slider works around a jumped-to event as well.
 */
export type TimeMode = "live" | "jump" | "scrub";

export class SimClock {
  mode: TimeMode = "live";
  /** sim = wall + offset (ms) */
  private offsetMs = 0;
  /** Offset the scrub slider is centred on (0 = now; set by jumpTo). */
  private anchorMs = 0;
  private listeners = new Set<(c: SimClock) => void>();
  constructor(private readonly wall: () => number = () => Date.now()) {}

  now(): Date {
    return new Date(this.wall() + this.offsetMs);
  }
  get isLive(): boolean {
    return this.mode === "live";
  }
  /** Current scrub position relative to the anchor, hours. */
  get scrubHours(): number {
    return (this.offsetMs - this.anchorMs) / 3_600_000;
  }
  live(): void {
    this.mode = "live";
    this.offsetMs = 0;
    this.anchorMs = 0;
    this.emit();
  }
  jumpTo(t: Date): void {
    this.mode = "jump";
    this.offsetMs = t.getTime() - this.wall();
    this.anchorMs = this.offsetMs;
    this.emit();
  }
  /** Offset from the anchor (now, or the jumped-to time) in hours, clamped to ±12 h. */
  scrub(hours: number): void {
    const h = Math.max(-12, Math.min(12, hours));
    this.offsetMs = this.anchorMs + h * 3_600_000;
    this.mode = h !== 0 ? "scrub" : this.anchorMs === 0 ? "live" : "jump";
    this.emit();
  }
  onChange(fn: (c: SimClock) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn(this);
  }
}

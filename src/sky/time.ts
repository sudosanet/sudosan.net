/** Sim clock (SPEC §5.2): live | jump (runs at 1× from an event time) | scrub (explore only, ±12 h). */
export type TimeMode = "live" | "jump" | "scrub";

export class SimClock {
  mode: TimeMode = "live";
  /** sim = wall + offset (ms) */
  private offsetMs = 0;
  private listeners = new Set<(c: SimClock) => void>();
  constructor(private readonly wall: () => number = () => Date.now()) {}

  now(): Date {
    return new Date(this.wall() + this.offsetMs);
  }
  get isLive(): boolean {
    return this.mode === "live";
  }
  live(): void {
    this.mode = "live";
    this.offsetMs = 0;
    this.emit();
  }
  jumpTo(t: Date): void {
    this.mode = "jump";
    this.offsetMs = t.getTime() - this.wall();
    this.emit();
  }
  /** Offset from now in hours, clamped to ±12 h. */
  scrub(hours: number): void {
    const h = Math.max(-12, Math.min(12, hours));
    this.mode = h === 0 ? "live" : "scrub";
    this.offsetMs = h * 3_600_000;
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

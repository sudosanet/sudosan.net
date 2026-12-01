/**
 * Lightweight sidereal time for the HUD before the sky engine (and astronomy-engine) loads.
 * IAU 1982 GMST polynomial; accurate to well under 0.1 s for the HUD's 1 s display.
 * The sky engine uses astronomy-engine's SiderealTime once loaded.
 */
export function gmstHours(date: Date): number {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545.0) / 36525;
  const deg =
    280.46061837 +
    360.98564736629 * (jd - 2451545.0) +
    0.000387933 * t * t -
    (t * t * t) / 38710000;
  return (((deg % 360) + 360) % 360) / 15;
}

export function lstHours(date: Date, lonDeg: number): number {
  return (((gmstHours(date) + lonDeg / 15) % 24) + 24) % 24;
}

export function formatHms(hours: number): string {
  const total = Math.floor(hours * 3600) % 86400;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

export function formatUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

export function formatObs(city: string, lat: number, lon: number): string {
  const ns = `${Math.abs(lat).toFixed(2)}${lat >= 0 ? "N" : "S"}`;
  const ew = `${Math.abs(lon).toFixed(2)}${lon >= 0 ? "E" : "W"}`;
  return `${city.toUpperCase()} ${ns} ${ew}`;
}

/**
 * Local wall-clock time in `timeZone` with its UTC offset, e.g. "15:04:05 UTC+9".
 * Falls back to UTC for an unknown zone.
 */
export function formatLocal(date: Date, timeZone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    }).formatToParts(date);
  } catch {
    return `${formatUtc(date).slice(11)} UTC`;
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(get("timeZoneName"));
  let off = "UTC";
  if (m && !(Number(m[2]) === 0 && (m[3] ?? "00") === "00")) {
    const h = String(Number(m[2]));
    off = `UTC${m[1]}${h}${m[3] && m[3] !== "00" ? `:${m[3]}` : ""}`;
  }
  return `${get("hour")}:${get("minute")}:${get("second")} ${off}`;
}

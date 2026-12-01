/**
 * Bright-star list for the occultation finder, derived from public/data/stars.v1.bin
 * (decodeStars), public/data/starnames.v1.json (same order as the bin) and
 * src/sky/data/names-ja.json (HIP → Japanese name).
 */
import type { DecodedStars, StarNameEntry } from "../data/stars-format";
import type { BrightStar } from "./types";

export const OCCULTATION_STAR_MAG = 3.5;
const MAS_TO_DEG = 1 / 3.6e6;
const RAD = 180 / Math.PI;

/** Bayer/Flamsteed "16Alp Boo" → "α Boo". */
const GREEK: Record<string, string> = {
  Alp: "α",
  Bet: "β",
  Gam: "γ",
  Del: "δ",
  Eps: "ε",
  Zet: "ζ",
  Eta: "η",
  The: "θ",
  Iot: "ι",
  Kap: "κ",
  Lam: "λ",
  Mu: "μ",
  Nu: "ν",
  Xi: "ξ",
  Omi: "ο",
  Pi: "π",
  Rho: "ρ",
  Sig: "σ",
  Tau: "τ",
  Ups: "υ",
  Phi: "φ",
  Chi: "χ",
  Psi: "ψ",
  Ome: "ω",
};

export function bayerLabel(bf: string): string {
  const m = /^(\d*)([A-Z][a-z]{1,2})(\d?)\s*([A-Z][A-Za-z]{2})$/.exec(bf.trim());
  if (!m) return bf.trim();
  const g = GREEK[m[2]];
  if (!g) return bf.trim();
  return `${g}${m[3] ? m[3] : ""} ${m[4]}`;
}

/**
 * Stars with mag ≤ `maxMag`, J2000 RA/Dec in degrees with linear proper motion applied to
 * `epoch` (occultation geometry is sensitive at the arcminute level; Arcturus moves 1′ in 30 yr).
 */
export function brightStarsFromCatalog(
  stars: DecodedStars,
  names: readonly StarNameEntry[],
  namesJa: Readonly<Record<string, string>>,
  epoch: Date,
  maxMag = OCCULTATION_STAR_MAG,
): BrightStar[] {
  const years = (epoch.getTime() - Date.UTC(2000, 0, 1, 12)) / (365.25 * 86_400_000);
  const out: BrightStar[] = [];
  for (let i = 0; i < stars.count; i++) {
    const mag = stars.mag[i];
    if (mag > maxMag) continue; // sorted by mag, but don't rely on it
    const x = stars.positions[i * 3];
    const y = stars.positions[i * 3 + 1];
    const z = stars.positions[i * 3 + 2];
    const dec0 = Math.asin(Math.max(-1, Math.min(1, z))) * RAD;
    const ra0 = Math.atan2(y, x) * RAD;
    const cosd = Math.cos(dec0 / RAD);
    const dec = dec0 + stars.pmDec[i] * MAS_TO_DEG * years;
    let ra = ra0 + (cosd > 1e-6 ? (stars.pmRa[i] * MAS_TO_DEG * years) / cosd : 0);
    ra = ((ra % 360) + 360) % 360;
    const n = names[i] ?? {};
    const en = n.proper ?? (n.bf ? bayerLabel(n.bf) : n.hip ? `HIP ${n.hip}` : `#${i}`);
    const ja = (n.hip !== undefined && namesJa[String(n.hip)]) || en;
    out.push({ name: { ja, en }, ra, dec, mag });
  }
  return out;
}

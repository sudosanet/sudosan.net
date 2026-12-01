/**
 * Gaia photometry → what the shared point-source material wants (SPEC §5.7). Pure.
 *
 * G → V: Riello et al. (2021), A&A 649, A3, Table C.2 (= Gaia EDR3/DR3 documentation §5.5.1,
 *   Johnson–Cousins relationships), σ = 0.030 mag, valid −0.5 < BP−RP < 5.0:
 *     G − V = −0.02704 + 0.01424·C − 0.2156·C² + 0.01426·C³,   C = BP − RP
 * BP−RP → Teff: Mucciarelli, Bellazzini & Massari (2021), A&A 653, A90, Table 1, dwarfs,
 *   [Fe/H] = 0:   θ = 5040/Teff = 0.4929 + 0.5092·C − 0.0353·C²   (σ 61 K, fitted 0.39–1.50).
 *   Outside the fitted range the quadratic is extrapolated (C −0.3 → ≈15 000 K, C 3 → ≈3 000 K),
 *   which is good enough for a colour tint; no reddening correction (field stars look redder,
 *   as they do in a telescope).
 */

/** Colour assumed when BP−RP is missing (median of faint Gaia field stars ≈ 1.0). */
export const DEFAULT_BP_RP = 1.0;

const clampC = (c: number, lo: number, hi: number) =>
  Number.isFinite(c) ? Math.min(hi, Math.max(lo, c)) : DEFAULT_BP_RP;

/** G − V from BP − RP (Riello et al. 2021, Table C.2). */
export function gMinusV(bpRp: number): number {
  const c = clampC(bpRp, -0.5, 5.0);
  return -0.02704 + c * (0.01424 + c * (-0.2156 + c * 0.01426));
}

/** Approximate Johnson V from Gaia G and BP−RP. */
export function gToV(g: number, bpRp: number): number {
  return g - gMinusV(bpRp);
}

/** Effective temperature (K) from BP−RP (Mucciarelli, Bellazzini & Massari 2021, dwarfs). */
export function bpRpToTeff(bpRp: number): number {
  const c = clampC(bpRp, -0.5, 4.5);
  return 5040 / (0.4929 + c * (0.5092 - 0.0353 * c));
}

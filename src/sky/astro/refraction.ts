/** Bennett (1982) refraction for an APPARENT altitude (deg) → degrees (0 below −1°). */
export function bennettRefractionDeg(altDeg: number): number {
  if (altDeg < -1) return 0;
  const h = Math.max(altDeg, -1);
  return 1 / Math.tan(((h + 7.31 / (h + 4.4)) * Math.PI) / 180) / 60;
}

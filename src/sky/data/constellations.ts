/** public/data/constellations.v1.json (scripts/build-constellations.ts). Degrees, J2000. */
export interface ConstellationFigure {
  /** IAU abbreviation. */
  id: string;
  en: string;
  ja: string;
  /** Label anchor [ra, dec]. */
  label: [number, number];
  /** Polylines of [ra, dec] (RA 0–360). */
  lines: [number, number][][];
}
export interface ConstellationFile {
  v: 1;
  constellations: ConstellationFigure[];
}

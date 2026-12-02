/** public/data/constellations.v2.json (scripts/build-constellations.ts). Degrees, J2000. */
export interface ConstellationFigure {
  /** IAU abbreviation. */
  id: string;
  en: string;
  ja: string;
  /** IAU (Latin) name: the label on English pages, the second line on Japanese ones. */
  la: string;
  /** Label anchor [ra, dec]. */
  label: [number, number];
  /** Polylines of [ra, dec] (RA 0–360). */
  lines: [number, number][][];
}
export interface ConstellationFile {
  v: 2;
  constellations: ConstellationFigure[];
}

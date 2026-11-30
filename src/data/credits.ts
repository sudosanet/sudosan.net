/** Single source for on-page credits and docs/DATA_SOURCES.md (SPEC §8). */
export interface Credit {
  data: string;
  source: string;
  url: string;
  licence: string;
  licenceUrl?: string;
  note?: string;
}

export const credits: Credit[] = [
  {
    data: "Bright stars",
    source: "HYG Database v4 (David Nash / astronexus)",
    url: "https://github.com/astronexus/HYG-Database",
    licence: "CC BY-SA 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    note: "Derived file public/data/stars.v1.bin is shared under the same licence.",
  },
  {
    data: "Milky Way",
    source: "ESA/Gaia/DPAC",
    url: "https://www.cosmos.esa.int/web/gaia",
    licence: "CC BY-SA 3.0 IGO",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/igo/",
  },
  {
    data: "Deep-zoom stars (explore mode)",
    source: "Gaia DR3 HiPS catalogue via CDS, Strasbourg",
    url: "https://cds.unistra.fr/",
    licence: "CDS / ESA terms",
  },
  {
    data: "Moon texture",
    source: "NASA Scientific Visualization Studio — CGI Moon Kit",
    url: "https://svs.gsfc.nasa.gov/4720",
    licence: "Public domain (NASA)",
  },
  {
    data: "Ephemerides",
    source: "Astronomy Engine (Don Cross)",
    url: "https://github.com/cosinekitty/astronomy",
    licence: "MIT",
  },
  {
    data: "Satellite orbits",
    source: "CelesTrak GP data (Dr. T.S. Kelso)",
    url: "https://celestrak.org/",
    licence: "CelesTrak terms of use",
  },
  {
    data: "Comet orbital elements",
    source: "IAU Minor Planet Center",
    url: "https://www.minorplanetcenter.net/",
    licence: "MPC terms of use",
  },
  {
    data: "Meteor showers",
    source: "International Meteor Organization — Meteor Shower Calendar",
    url: "https://www.imo.net/",
    licence: "Cited with attribution",
  },
  {
    data: "Time zone coordinates",
    source: "IANA tz database (zone1970.tab)",
    url: "https://www.iana.org/time-zones",
    licence: "Public domain",
  },
];

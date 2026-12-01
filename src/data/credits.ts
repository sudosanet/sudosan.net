/** Single source for on-page credits and docs/DATA_SOURCES.md (SPEC §8). */
export interface Credit {
  data: string;
  source: string;
  url: string;
  licence: string;
  licenceUrl?: string;
  note?: string;
  /** Shown on the page in its own wording instead (SkyFooter.astro): docs only. */
  docsOnly?: boolean;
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
    source: "ESA/Gaia/DPAC — Gaia DR3 density & colour HiPS maps by CDS, Strasbourg",
    url: "https://www.cosmos.esa.int/web/gaia",
    licence: "Gaia data: CC BY-NC 3.0 IGO; HiPS maps (CNRS/Unistra): ODbL-1.0",
    licenceUrl: "https://creativecommons.org/licenses/by-nc/3.0/igo/",
    note: "This work has made use of data from the European Space Agency (ESA) mission Gaia (https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing and Analysis Consortium (DPAC, https://www.cosmos.esa.int/web/gaia/dpac/consortium). Funding for the DPAC has been provided by national institutions, in particular the institutions participating in the Gaia Multilateral Agreement. Built from the CDS HiPS https://alasky.cds.unistra.fr/ancillary/GaiaDR3/density-map/ and …/color-Rp-G-Bp-flux-map/ (doi:10.5270/esa-qa4lep3); derived textures public/data/milkyway*.v2.* are shared under ODbL-1.0 / CC BY-NC 3.0 IGO.",
  },
  {
    data: "Planet surfaces",
    source: "Solar System Scope textures (INOVE, based on NASA imagery)",
    url: "https://www.solarsystemscope.com/textures/",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    note: "Resized to public/data/planets/*.v1.webp (scripts/build-planets.ts).",
  },
  {
    data: "Deep-sky catalogue",
    source: "OpenNGC (Mattia Verga)",
    url: "https://github.com/mattiaverga/OpenNGC",
    licence: "CC BY-SA 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    note: "Derived file public/data/dso.v1.json is shared under the same licence.",
  },
  {
    data: "Deep-sky images",
    source: "Digitized Sky Survey (STScI/NASA), colour HiPS by CDS; cut out with CDS hips2fits",
    url: "https://archive.stsci.edu/dss/",
    licence: "CC BY-NC-SA 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
    note: "The Digitized Sky Surveys were produced at the Space Telescope Science Institute under U.S. Government grant NAG W-2166, based on photographic data obtained using the Oschin Schmidt Telescope on Palomar Mountain and the UK Schmidt Telescope. This research made use of hips2fits, a service provided by CDS. Derived starless images public/data/dso/*.v1.webp are shared under CC BY-NC-SA 4.0.",
  },
  {
    data: "Deep-zoom stars (explore mode)",
    source: "Gaia DR3 HiPS catalogue via CDS, Strasbourg",
    url: "https://cds.unistra.fr/",
    licence: "CDS / ESA terms",
  },
  {
    data: "Moon texture",
    source: "NASA's Scientific Visualization Studio — CGI Moon Kit (LROC WAC / LOLA)",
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
    data: "Character (work covers)",
    docsOnly: true,
    source: "Tsukuyomi-chan つくよみちゃん (© Rei Yumesaki) — つくよみちゃん公式3Dモデル タイプA",
    url: "https://tyc.rei-yumesaki.net/",
    licence: "つくよみちゃんキャラクターライセンス / 3D model terms",
    licenceUrl: "https://tyc.rei-yumesaki.net/material/avatar/3d-a/",
    note: "フリー素材キャラクター「つくよみちゃん」（© Rei Yumesaki）を使用しています。3D Character by Rei Yumesaki. Shown as RingoMate's mascot; the model is not offered for download here.",
  },
  {
    data: "Constellation figures & names",
    source: "d3-celestial (Olaf Frohn)",
    url: "https://github.com/ofrohn/d3-celestial",
    licence: "BSD-3-Clause",
    licenceUrl: "https://github.com/ofrohn/d3-celestial/blob/master/LICENSE",
    note: "Copyright (c) 2015, Olaf Frohn. All rights reserved. Redistributed in derived form as public/data/constellations.v1.json under the BSD 3-Clause licence.",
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

/** Open-source software shipped to the browser (exact versions: docs/VERSIONS.md). */
export interface SoftwareCredit {
  name: string;
  licence: string;
  url: string;
}

export const software: SoftwareCredit[] = [
  { name: "three.js", licence: "MIT", url: "https://github.com/mrdoob/three.js" },
  { name: "@pixiv/three-vrm", licence: "MIT", url: "https://github.com/pixiv/three-vrm" },
  { name: "Astro", licence: "MIT", url: "https://github.com/withastro/astro" },
  { name: "Astronomy Engine", licence: "MIT", url: "https://github.com/cosinekitty/astronomy" },
  { name: "satellite.js", licence: "MIT", url: "https://github.com/shashwatak/satellite-js" },
  { name: "camera-controls", licence: "MIT", url: "https://github.com/yomotsu/camera-controls" },
  { name: "Comlink", licence: "Apache-2.0", url: "https://github.com/GoogleChromeLabs/comlink" },
  { name: "@hscmap/healpix", licence: "MIT", url: "https://github.com/michitaro/healpix" },
  {
    name: "GSAP",
    licence: 'Standard "no charge" license',
    url: "https://gsap.com/standard-license",
  },
  {
    name: "RingoMate mascot motion (ringomate-site poses.ts)",
    licence: "Apache-2.0",
    url: "https://github.com/sudosanet/ringomate-site",
  },
  { name: "Simple Icons (skill icons)", licence: "CC0-1.0", url: "https://simpleicons.org" },
  { name: "JetBrains Mono", licence: "OFL-1.1", url: "https://github.com/JetBrains/JetBrainsMono" },
  {
    name: "Noto Sans JP (OGP image)",
    licence: "OFL-1.1",
    url: "https://fonts.google.com/noto/specimen/Noto+Sans+JP",
  },
  {
    name: "Share Tech Mono",
    licence: "OFL-1.1",
    url: "https://fonts.google.com/specimen/Share+Tech+Mono",
  },
];

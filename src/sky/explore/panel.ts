/**
 * Object info panel (SPEC §5.6): DOM, not WebGL. Builds rows for a PickHit:
 * name (ja/en: IAU proper name, else Bayer/Flamsteed, else catalogue id), type, magnitude,
 * distance, spectral class (stars), RA/Dec (J2000 + apparent), Alt/Az, rise/transit/set today
 * (astronomy-engine), and for satellites name, NORAD id, altitude, sunlit, next pass.
 */
import * as Astronomy from "astronomy-engine";
import { type Lang, type StringKey, t } from "../../i18n";
import type { CometsResponse } from "../../lib/feeds/types";
import { toAeObserver } from "../astro/bodies";
import { cometState } from "../astro/comets";
import { compassPoint, MOON_PHASES, moonPhaseIndex, PLANET_NAMES } from "../astro/summary";
import type { Observer, SkyFrame } from "../astro/types";
import type { DecodedStars, StarNameEntry } from "../data/stars-format";
import { bayerLabel } from "../events/stars";
import type { DsoEntry } from "../layers/deep-sky";
import type { PickHit } from "../layers/types";
import type { SatDescription } from "../workers/sgp4.worker";

const DEG = 180 / Math.PI;
const AU_KM = 149_597_870.7;
const LY_PER_PC = 3.26156;

export interface PanelContent {
  type: string;
  title: string;
  rows: [string, string][];
  /** Satellites get the "cyber" display font for their designation. */
  cyber?: boolean;
}

export interface PanelDeps {
  lang: Lang;
  observer: () => Observer;
  stars: DecodedStars;
  /** Lazy loaders (fetched on first use). */
  starNames: () => Promise<StarNameEntry[]>;
  namesJa: () => Promise<Record<string, string>>;
  comets: () => Promise<CometsResponse | null>;
  describeSat: (norad: number, timeMs: number) => Promise<SatDescription | null>;
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, "0");

export function formatRa(hours: number): string {
  let h = ((hours % 24) + 24) % 24;
  let m = (h % 1) * 60;
  let s = Math.round((m % 1) * 60);
  h = Math.floor(h);
  m = Math.floor(m);
  if (s === 60) {
    s = 0;
    m++;
  }
  if (m === 60) {
    m = 0;
    h = (h + 1) % 24;
  }
  return `${pad(h)}h ${pad(m)}m ${pad(s)}s`;
}

export function formatDec(deg: number): string {
  const sign = deg < 0 ? "−" : "+";
  let a = Math.abs(deg);
  let d = Math.floor(a);
  a = (a - d) * 60;
  let m = Math.floor(a);
  let s = Math.round((a - m) * 60);
  if (s === 60) {
    s = 0;
    m++;
  }
  if (m === 60) {
    m = 0;
    d++;
  }
  return `${sign}${pad(d)}° ${pad(m)}′ ${pad(s)}″`;
}

const fmtMag = (m: number) => `${m < 0 ? "−" : ""}${Math.abs(m).toFixed(1)}`;

function fmtDistanceAu(au: number, lang: Lang): string {
  if (au < 0.01) return `${Math.round(au * AU_KM).toLocaleString(lang)} km`;
  return `${au.toFixed(au < 10 ? 3 : 1)} au`;
}

/** UTC midnight of the visitor's local calendar day containing `date`. */
function localDayStart(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function timeOf(d: Date | null | undefined, lang: Lang): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function riseTransitSet(
  body: Astronomy.Body,
  date: Date,
  obs: Observer,
  lang: Lang,
  altNow: number,
): [string, string][] {
  const o = toAeObserver(obs);
  const start = localDayStart(date);
  const tr = (k: StringKey) => t(lang, k);
  try {
    const rise = Astronomy.SearchRiseSet(body, o, +1, start, 1);
    const set = Astronomy.SearchRiseSet(body, o, -1, start, 1);
    const transit = Astronomy.SearchHourAngle(body, o, 0, start, +1);
    if (!rise && !set) {
      const always = altNow > 0 ? tr("panel.circumpolar") : tr("panel.neverRises");
      return [[`${tr("panel.rise")} / ${tr("panel.set")}`, always]];
    }
    return [
      [tr("panel.rise"), timeOf(rise?.date, lang)],
      [
        tr("panel.transit"),
        `${timeOf(transit.time.date, lang)} (${Math.round(transit.hor.altitude)}°)`,
      ],
      [tr("panel.set"), timeOf(set?.date, lang)],
    ];
  } catch {
    return [];
  }
}

function altAzRow(alt: number, az: number, lang: Lang): [string, string] {
  const c = compassPoint(az, 16)[lang];
  return [t(lang, "panel.altaz"), `${alt.toFixed(1)}° / ${az.toFixed(1)}° (${c})`];
}

function horOf(dir: readonly [number, number, number]): { alt: number; az: number } {
  const alt = Math.asin(Math.max(-1, Math.min(1, dir[1]))) * DEG;
  const az = (((Math.atan2(dir[0], -dir[2]) * DEG) % 360) + 360) % 360;
  return { alt, az };
}

/** Apparent RA/Dec of date for a body/defined star. */
function apparentRadec(body: Astronomy.Body, date: Date, obs: Observer) {
  return Astronomy.Equator(body, date, toAeObserver(obs), true, true);
}

export async function describePick(
  hit: PickHit,
  frame: SkyFrame,
  deps: PanelDeps,
): Promise<PanelContent> {
  const { lang } = deps;
  const tr = (k: StringKey) => t(lang, k);
  const date = frame.date;
  const obs = deps.observer();
  const { alt, az } = horOf(hit.dir);
  const rows: [string, string][] = [];

  switch (hit.kind) {
    case "star": {
      const i = hit.key as number;
      const [names, ja] = await Promise.all([deps.starNames(), deps.namesJa()]);
      const n = names[i];
      const bayer = n?.bf ? bayerLabel(n.bf) : "";
      const en = n?.proper || bayer || (n?.hip ? `HIP ${n.hip}` : `#${i}`);
      const title =
        lang === "ja" && n?.hip && ja[String(n.hip)] ? `${ja[String(n.hip)]} (${en})` : en;
      const x = deps.stars.positions[i * 3];
      const y = deps.stars.positions[i * 3 + 1];
      const z = deps.stars.positions[i * 3 + 2];
      const raH = ((((Math.atan2(y, x) * DEG) / 15) % 24) + 24) % 24;
      const dec = Math.asin(z) * DEG;
      const ly = n?.ly && n.ly > 0 && n.ly < 1e5 ? n.ly : null;
      Astronomy.DefineStar(Astronomy.Body.Star1, raH, dec, ly ?? 1000);
      const app = apparentRadec(Astronomy.Body.Star1, date, obs);
      if (bayer && n?.proper) rows.push(["Bayer", bayer]);
      if (n?.hip) rows.push(["HIP", String(n.hip)]);
      rows.push([tr("panel.mag"), fmtMag(deps.stars.mag[i])]);
      if (ly) rows.push([tr("panel.distance"), `${ly < 100 ? ly.toFixed(1) : Math.round(ly)} ly`]);
      if (n?.spect) rows.push([tr("panel.spectral"), n.spect]);
      rows.push([tr("panel.constellation"), Astronomy.Constellation(raH, dec).name]);
      rows.push([tr("panel.radecJ2000"), `${formatRa(raH)} ${formatDec(dec)}`]);
      rows.push([tr("panel.radecApparent"), `${formatRa(app.ra)} ${formatDec(app.dec)}`]);
      rows.push(altAzRow(alt, az, lang));
      rows.push(...riseTransitSet(Astronomy.Body.Star1, date, obs, lang, alt));
      return { type: tr("panel.type.star"), title, rows };
    }
    case "gaia": {
      const d = (hit.data ?? {}) as {
        sourceId?: string;
        ra?: number;
        dec?: number;
        g?: number;
        bpRp?: number;
        parallax?: number;
      };
      rows.push([tr("panel.sourceId"), String(d.sourceId ?? hit.key)]);
      if (hit.mag !== undefined) rows.push([tr("panel.mag"), `V ≈ ${fmtMag(hit.mag)}`]);
      if (d.g !== undefined) rows.push(["G", d.g.toFixed(2)]);
      if (d.bpRp !== undefined) rows.push([tr("panel.color"), d.bpRp.toFixed(2)]);
      if (d.parallax && d.parallax > 0) {
        const pc = 1000 / d.parallax;
        rows.push([
          tr("panel.distance"),
          `≈ ${Math.round(pc * LY_PER_PC).toLocaleString(lang)} ly`,
        ]);
      }
      if (d.ra !== undefined && d.dec !== undefined) {
        rows.push([tr("panel.constellation"), Astronomy.Constellation(d.ra / 15, d.dec).name]);
        rows.push([tr("panel.radecJ2000"), `${formatRa(d.ra / 15)} ${formatDec(d.dec)}`]);
      }
      rows.push(altAzRow(alt, az, lang));
      return { type: tr("panel.type.gaia"), title: `Gaia DR3 ${d.sourceId ?? hit.key}`, rows };
    }
    case "sun":
    case "moon":
    case "planet": {
      const id = hit.key as string;
      const body = Astronomy.Body[id as keyof typeof Astronomy.Body];
      const title =
        id === "Sun"
          ? lang === "ja"
            ? "太陽"
            : "Sun"
          : id === "Moon"
            ? lang === "ja"
              ? "月"
              : "Moon"
            : PLANET_NAMES[id as keyof typeof PLANET_NAMES][lang];
      const state =
        id === "Sun"
          ? frame.sun
          : id === "Moon"
            ? frame.moon
            : frame.planets.find((p) => p.id === id);
      if (state) {
        rows.push([tr("panel.mag"), fmtMag(state.mag)]);
        rows.push([tr("panel.distance"), fmtDistanceAu(state.distanceAu, lang)]);
      }
      if (id === "Moon") {
        rows.push([tr("panel.phase"), MOON_PHASES[moonPhaseIndex(frame.moon.phase)][lang]]);
        rows.push([tr("panel.illumination"), `${Math.round(frame.moon.illumination * 100)}%`]);
      }
      const eqj = Astronomy.Equator(body, date, toAeObserver(obs), false, true);
      const app = apparentRadec(body, date, obs);
      rows.push([tr("panel.constellation"), Astronomy.Constellation(eqj.ra, eqj.dec).name]);
      rows.push([tr("panel.radecJ2000"), `${formatRa(eqj.ra)} ${formatDec(eqj.dec)}`]);
      rows.push([tr("panel.radecApparent"), `${formatRa(app.ra)} ${formatDec(app.dec)}`]);
      rows.push(altAzRow(alt, az, lang));
      rows.push(...riseTransitSet(body, date, obs, lang, alt));
      const type =
        hit.kind === "sun"
          ? "panel.type.sun"
          : hit.kind === "moon"
            ? "panel.type.moon"
            : "panel.type.planet";
      return { type: tr(type), title, rows };
    }
    case "satellite": {
      const norad = hit.key as number;
      const name = String((hit.data as { name?: string } | undefined)?.name ?? norad);
      const d = await deps.describeSat(norad, date.getTime());
      rows.push([tr("panel.norad"), String(norad)]);
      if (d) {
        if (d.mag !== null) rows.push([tr("panel.mag"), fmtMag(d.mag)]);
        rows.push([tr("panel.height"), `${Math.round(d.heightKm).toLocaleString(lang)} km`]);
        rows.push([tr("panel.range"), `${Math.round(d.rangeKm).toLocaleString(lang)} km`]);
        rows.push([tr("panel.sunlit"), d.sunlit ? tr("panel.yes") : tr("panel.no")]);
        rows.push(altAzRow(d.alt, d.az, lang));
        rows.push([
          tr("panel.nextPass"),
          d.nextPass
            ? `${new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(d.nextPass.time))} (${Math.round(d.nextPass.maxAlt)}°)`
            : tr("panel.none"),
        ]);
      } else rows.push(altAzRow(alt, az, lang));
      return { type: tr("panel.type.satellite"), title: name, rows, cyber: true };
    }
    case "comet": {
      const name = String((hit.data as { name?: string } | undefined)?.name ?? hit.key);
      const c = (await deps.comets())?.comets.find((x) => x.designation === hit.key);
      if (c) {
        const s = cometState(c, date, obs);
        rows.push([tr("panel.mag"), `≈ ${fmtMag(s.mag)}`]);
        rows.push([tr("panel.distance"), fmtDistanceAu(s.delta, lang)]);
        rows.push([tr("panel.helio"), fmtDistanceAu(s.r, lang)]);
        rows.push([tr("panel.constellation"), Astronomy.Constellation(s.ra, s.dec).name]);
        rows.push([tr("panel.radecJ2000"), `${formatRa(s.ra)} ${formatDec(s.dec)}`]);
      }
      rows.push(altAzRow(alt, az, lang));
      return { type: tr("panel.type.comet"), title: name, rows };
    }
    case "dso": {
      const e = hit.data as unknown as DsoEntry;
      const typeKey = `dso.${DSO_TYPE[e.type] ?? "other"}` as StringKey;
      if (e.mag !== undefined) rows.push([tr("panel.mag"), fmtMag(e.mag)]);
      rows.push([
        tr("panel.size"),
        e.min && e.min !== e.maj ? `${fmtArcmin(e.maj)} × ${fmtArcmin(e.min)}` : fmtArcmin(e.maj),
      ]);
      rows.push([tr("panel.catalog"), e.ngc.replace(/^(NGC|IC)0*/, "$1 ")]);
      rows.push([tr("panel.constellation"), Astronomy.Constellation(e.ra / 15, e.dec).name]);
      rows.push([tr("panel.radecJ2000"), `${formatRa(e.ra / 15)} ${formatDec(e.dec)}`]);
      rows.push(altAzRow(alt, az, lang));
      const title = e.m ? `M${e.m}` : e.id.replace(/^(NGC|IC)/, "$1 ");
      return { type: tr(typeKey), title: e.name ? `${title} · ${e.name}` : title, rows };
    }
  }
}

/** OpenNGC type code → string key suffix (dso.*). */
const DSO_TYPE: Record<string, string> = {
  G: "galaxy",
  GPair: "galaxies",
  GTrpl: "galaxies",
  GGroup: "galaxies",
  GCl: "globular",
  PN: "planetary",
  HII: "emission",
  EmN: "emission",
  Neb: "nebula",
  RfN: "reflection",
  SNR: "snr",
  "Cl+N": "clusterNebula",
};

const fmtArcmin = (a: number) =>
  a < 1 ? `${Math.round(a * 60)}″` : `${a < 10 ? a.toFixed(1) : Math.round(a)}′`;

/** Fill the panel DOM. */
export function renderPanel(root: HTMLElement, c: PanelContent): void {
  const type = root.querySelector<HTMLElement>("[data-panel-type]");
  const title = root.querySelector<HTMLElement>("[data-panel-title]");
  const rows = root.querySelector<HTMLElement>("[data-panel-rows]");
  if (type) type.textContent = c.type;
  if (title) {
    title.textContent = c.title;
    title.classList.toggle("cyber", !!c.cyber);
  }
  if (rows) {
    rows.replaceChildren();
    for (const [k, v] of c.rows) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      rows.appendChild(dt);
      rows.appendChild(dd);
    }
  }
  root.hidden = false;
}

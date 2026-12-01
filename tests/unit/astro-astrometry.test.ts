import { readFileSync } from "node:fs";
import * as Astronomy from "astronomy-engine";
import { describe, expect, it } from "vitest";
import {
  aberrationBeta,
  altAzToWorld,
  applyMat4,
  computeSkyFrame,
  computeStarTransform,
  eqjToHorMatrix,
  localSiderealHours,
  starApparent,
  type Vec3,
  worldToAltAz,
} from "../../src/sky/astro/index.ts";
import { refractionDeg } from "../../src/sky/astro/refraction.ts";
import type { BodyState } from "../../src/sky/astro/types.ts";
import { decodeStars } from "../../src/sky/data/stars-format.ts";

interface FixtureObject {
  type: "star" | "body";
  name: string;
  index?: number;
  alt: number;
  az: number;
  altGeometric: number;
  azGeometric: number;
}
interface Fixture {
  id: string;
  lat: number;
  lon: number;
  utc: string;
  objects: FixtureObject[];
}

const fixtures = JSON.parse(
  readFileSync(new URL("../fixtures/astrometry.json", import.meta.url), "utf8"),
) as { provenance: Record<string, string>; fixtures: Fixture[] };
const bin = readFileSync(new URL("../../public/data/stars.v1.bin", import.meta.url));
const stars = decodeStars(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

const ARCMIN = 1 / 60;
const ARCSEC = 1 / 3600;
const DEG = Math.PI / 180;

/** Great-circle separation between two alt/az positions, degrees. */
function sep(alt1: number, az1: number, alt2: number, az2: number): number {
  const a = altAzToWorld(alt1, az1);
  const b = altAzToWorld(alt2, az2);
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.acos(Math.min(1, c)) / DEG;
}

describe("astrometry vs Astropy fixtures (SPEC §11)", () => {
  it("has 5 fixtures × (10 stars + Moon + Jupiter) with provenance", () => {
    expect(fixtures.fixtures).toHaveLength(5);
    for (const f of fixtures.fixtures) {
      expect(f.objects.filter((o) => o.type === "star")).toHaveLength(10);
      expect(f.objects.map((o) => o.name)).toEqual(expect.arrayContaining(["Moon", "Jupiter"]));
    }
    expect(fixtures.provenance.astropy).toBeTruthy();
  });

  const max = { starGeo: 0, starApp: 0, bodyGeo: 0, bodyApp: 0 };

  for (const f of fixtures.fixtures) {
    it(`${f.id} ${f.utc}: apparent alt/az within 1′`, () => {
      const frame = computeSkyFrame(new Date(f.utc), { lat: f.lat, lon: f.lon, elevation: 0 });
      for (const o of f.objects) {
        let r: { alt: number; az: number; altGeometric: number };
        if (o.type === "star") {
          const i = o.index as number;
          const u0: Vec3 = [
            stars.positions[3 * i],
            stars.positions[3 * i + 1],
            stars.positions[3 * i + 2],
          ];
          r = starApparent(u0, stars.pmRa[i], stars.pmDec[i], frame);
        } else {
          r = (
            o.name === "Moon" ? frame.moon : frame.planets.find((p) => p.id === o.name)
          ) as BodyState;
        }
        const geo = sep(r.altGeometric, r.az, o.altGeometric, o.azGeometric);
        const app = sep(r.alt, r.az, o.alt, o.az);
        const k = o.type === "star" ? "star" : "body";
        max[`${k}Geo`] = Math.max(max[`${k}Geo`], geo);
        max[`${k}App`] = Math.max(max[`${k}App`], app);
        // SPEC target
        expect(app, `${o.name} apparent`).toBeLessThan(ARCMIN);
        expect(geo, `${o.name} geometric`).toBeLessThan(ARCMIN);
        // Regression guards (achieved accuracy is much better than the spec)
        expect(geo, `${o.name} geometric guard`).toBeLessThan(
          o.type === "star" ? 2 * ARCSEC : 10 * ARCSEC,
        );
        expect(app, `${o.name} apparent guard`).toBeLessThan(15 * ARCSEC);
      }
    });
  }

  it("reports max errors", () => {
    const s = Object.fromEntries(
      Object.entries(max).map(([k, v]) => [k, `${(v * 3600).toFixed(2)}″`]),
    );
    console.info("max astrometric error vs Astropy:", s);
    expect(max.starApp).toBeGreaterThan(0);
  });
});

describe("frame conventions", () => {
  const date = new Date("2026-12-20T14:00:00Z");
  const obs = { lat: 35.86, lon: 139.65, elevation: 0 };

  it("EQJ→WORLD matrix agrees with astronomy-engine Horizon() for a fixed direction", () => {
    const m = eqjToHorMatrix(date, obs);
    const t = Astronomy.MakeTime(date);
    const o = new Astronomy.Observer(obs.lat, obs.lon, 0);
    for (const [ra, dec] of [
      [6.75, -16.7],
      [5.27, 46.0],
      [0.5, 89.3],
      [14.2, -60.8],
    ]) {
      const v = Astronomy.VectorFromSphere(new Astronomy.Spherical(dec, ra * 15, 1), t);
      const ofDate = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(t), v);
      const eqd = Astronomy.EquatorFromVector(ofDate);
      const ref = Astronomy.Horizon(t, o, eqd.ra, eqd.dec);
      const w = worldToAltAz(applyMat4(m, [v.x, v.y, v.z]));
      expect(sep(w.alt, w.az, ref.altitude, ref.azimuth)).toBeLessThan(0.05 * ARCSEC);
    }
  });

  it("maps HOR axes to the world frame (+X east, +Y zenith, +Z south)", () => {
    expect(altAzToWorld(0, 90)[0]).toBeCloseTo(1); // east
    expect(altAzToWorld(90, 0)[1]).toBeCloseTo(1); // zenith
    expect(altAzToWorld(0, 180)[2]).toBeCloseTo(1); // south
    expect(altAzToWorld(0, 0)[2]).toBeCloseTo(-1); // north
    // The celestial pole sits at alt ≈ latitude, az ≈ 0 (north)
    const m = eqjToHorMatrix(date, obs);
    const pole = worldToAltAz(applyMat4(m, [0, 0, 1]));
    expect(pole.alt).toBeCloseTo(obs.lat, 0);
    expect(Math.min(pole.az, 360 - pole.az)).toBeLessThan(0.5);
  });

  it("aberration β is ~1e-4 and perpendicular-ish to the Sun direction", () => {
    const b = aberrationBeta(date);
    const mag = Math.hypot(...b);
    expect(mag).toBeGreaterThan(0.97e-4);
    expect(mag).toBeLessThan(1.02e-4);
    const sun = Astronomy.GeoVector(Astronomy.Body.Sun, date, false);
    const sl = Math.hypot(sun.x, sun.y, sun.z);
    const cos = (b[0] * sun.x + b[1] * sun.y + b[2] * sun.z) / (mag * sl);
    expect(Math.abs(cos)).toBeLessThan(0.03);
  });

  it("LST and star transform subset", () => {
    const st = computeStarTransform(date, obs);
    const lst = localSiderealHours(date, obs.lon);
    expect(st.lstHours).toBe(lst);
    expect(lst).toBeGreaterThanOrEqual(0);
    expect(lst).toBeLessThan(24);
    expect(st.yearsSinceJ2000).toBeCloseTo(26.97, 2);
    expect(st.eqjToHor).toHaveLength(16);
    expect(st.eqjToHor[15]).toBe(1);
  });

  it("Bennett refraction matches astronomy-engine Refraction('normal')", () => {
    for (let h = -90; h <= 90; h += 0.5) {
      expect(refractionDeg(h)).toBeCloseTo(Astronomy.Refraction("normal", h), 12);
    }
    expect(refractionDeg(0) * 60).toBeCloseTo(28.9, 0);
    expect(Math.abs(refractionDeg(90))).toBeLessThan(0.2 * ARCSEC);
  });
});

describe("Moon geometry", () => {
  const obs = { lat: 35.86, lon: 139.65, elevation: 0 };

  it("sunDirFromMoon is consistent with the phase angle", () => {
    const f = computeSkyFrame(new Date("2027-03-16T10:00:00Z"), obs);
    const toEarth: Vec3 = [-f.moon.dir[0], -f.moon.dir[1], -f.moon.dir[2]];
    const s = f.moon.sunDirFromMoon;
    const ang = Math.acos(s[0] * toEarth[0] + s[1] * toEarth[1] + s[2] * toEarth[2]) / DEG;
    // Topocentric vs geocentric phase angle differ by up to ~1°.
    expect(Math.abs(ang - f.moon.phaseAngle)).toBeLessThan(1.2);
    expect(f.moon.illumination).toBeCloseTo((1 + Math.cos(f.moon.phaseAngle * DEG)) / 2, 2);
  });

  it("brightLimbAngle = χ − q (Meeus ch. 48 position angle minus parallactic angle)", () => {
    for (const utc of ["2026-12-20T14:00:00Z", "2027-01-15T23:00:00Z", "2027-04-12T10:00:00Z"]) {
      const date = new Date(utc);
      const f = computeSkyFrame(date, obs);
      const o = new Astronomy.Observer(obs.lat, obs.lon, 0);
      const m = Astronomy.Equator(Astronomy.Body.Moon, date, o, true, true);
      const s = Astronomy.Equator(Astronomy.Body.Sun, date, o, true, true);
      const a0 = s.ra * 15 * DEG;
      const d0 = s.dec * DEG;
      const a = m.ra * 15 * DEG;
      const d = m.dec * DEG;
      const chi = Math.atan2(
        Math.cos(d0) * Math.sin(a0 - a),
        Math.sin(d0) * Math.cos(d) - Math.cos(d0) * Math.sin(d) * Math.cos(a0 - a),
      );
      const H = (f.lstHours - m.ra) * 15 * DEG;
      const phi = obs.lat * DEG;
      const q = Math.atan2(Math.sin(H), Math.tan(phi) * Math.cos(d) - Math.sin(d) * Math.cos(H));
      const expected = ((((chi - q) / DEG) % 360) + 360) % 360;
      let diff = Math.abs(f.moon.brightLimbAngle - expected);
      diff = Math.min(diff, 360 - diff);
      expect(diff, utc).toBeLessThan(0.5);
    }
  });

  it("waxing crescent at evening dusk: bright limb faces the set Sun (lower right, west)", () => {
    // 2027-04-09 ~ 3 days after new moon; Saitama ~19:00 JST
    const f = computeSkyFrame(new Date("2027-04-09T10:00:00Z"), obs);
    expect(f.moon.phase).toBeLessThan(90);
    expect(f.moon.az).toBeGreaterThan(180); // western sky
    expect(f.moon.brightLimbAngle).toBeGreaterThan(180); // right side / below
    expect(f.moon.ageDays).toBeGreaterThan(1);
    expect(f.moon.ageDays).toBeLessThan(5);
  });
});

"""
Generate tests/fixtures/astrometry.json — reference apparent alt/az for the
astrometry unit tests (SPEC §11). Astropy is a REFERENCE TOOL ONLY (not a
runtime dependency of the site). Run once, commit the JSON:

  docker run --rm -v "$PWD":/work -w /work python:3.12-slim sh -c \
    "pip install -q astropy==8.0.3 numpy==2.5.5 pyerfa==2.0.1.5 jplephem==2.24 && python scripts/fixtures/gen_astrometry.py"

Network is needed inside the container for pip and for the DE440s ephemeris
(~32 MB, used for Moon/Jupiter). IERS auto-download is disabled on purpose:

* UT1−UTC is forced to 0. astronomy-engine treats the JS Date (UTC) as UT1,
  so this isolates model differences. Real |UT1−UTC| < 0.9 s, i.e. ≤ 13.5″
  of Earth rotation — the site accepts that error at runtime.
* Polar motion falls back to zero / bundled IERS-B (≤ 0.5″ effect).

Star inputs are read from public/data/stars.v1.bin (float32, exactly what the
browser uses): J2000 unit vector → RA/Dec, pmRA = μα·cosδ, pmDec (mas/yr).
Proper motion is applied rigorously by astropy (apply_space_motion with a
dummy 1 Mpc distance and zero radial velocity; parallax therefore ≈ 0).

Two altitudes are written per object:
  * geometric: AltAz with pressure = 0 (no refraction)
  * refracted: AltAz with pressure 1010 hPa, 10 °C, RH 0, λ = 0.574 µm —
    the conditions the Saemundsson/Bennett formula is normalised to.
    ERFA's refraction model (A·tan z + B·tan³ z) and Bennett differ by a few
    arcseconds above 15° altitude; all selected objects are ≥ 15° up.
"""

import datetime
import json
import platform
import struct

import astropy
import astropy.units as u
import erfa
import jplephem
import numpy as np
from astropy.coordinates import AltAz, EarthLocation, SkyCoord, get_body, solar_system_ephemeris
from astropy.time import Time
from astropy.utils import iers

iers.conf.auto_download = False
iers.conf.iers_degraded_accuracy = "warn"

MIN_ALT = 15.0
STARS_PER_FIXTURE = 10

FIXTURES = [
    {"id": "saitama", "lat": 35.86, "lon": 139.65, "utc": "2026-12-20T14:00:00Z"},
    {"id": "reykjavik", "lat": 64.15, "lon": -21.94, "utc": "2027-01-15T23:00:00Z"},
    {"id": "sydney", "lat": -33.87, "lon": 151.21, "utc": "2027-03-16T10:00:00Z"},
    {"id": "quito", "lat": -0.18, "lon": -78.47, "utc": "2027-04-20T01:00:00Z"},
    {"id": "tromso", "lat": 69.65, "lon": 18.96, "utc": "2027-11-14T04:30:00Z"},
]

names = json.load(open("public/data/starnames.v1.json"))
raw = open("public/data/stars.v1.bin", "rb").read()
magic, count, stride = struct.unpack("<4sII", raw[:12])
assert magic == b"STR1" and count == len(names)


def record(i):
    x, y, z, mag, bv, pmra, pmdec = struct.unpack("<7f", raw[12 + i * stride : 12 + i * stride + 28])
    return x, y, z, mag, pmra, pmdec


# Candidates: named stars brighter than mag 2.1 (brightest first) + Polaris.
candidates = []
for i, e in enumerate(names):
    if "proper" in e and "hip" in e and (record(i)[3] < 2.1 or e["proper"] == "Polaris"):
        candidates.append(i)

solar_system_ephemeris.set("de440s")

out_fixtures = []
for f in FIXTURES:
    t = Time(f["utc"].replace("Z", ""), scale="utc")
    t.delta_ut1_utc = 0.0
    loc = EarthLocation.from_geodetic(lon=f["lon"] * u.deg, lat=f["lat"] * u.deg, height=0 * u.m)
    geo = AltAz(obstime=t, location=loc, pressure=0 * u.hPa)
    refr = AltAz(
        obstime=t,
        location=loc,
        pressure=1010 * u.hPa,
        temperature=10 * u.deg_C,
        relative_humidity=0.0,
        obswl=0.574 * u.micron,
    )

    objects = []
    for i in candidates:
        if len([o for o in objects if o["type"] == "star"]) >= STARS_PER_FIXTURE:
            break
        x, y, z, mag, pmra, pmdec = record(i)
        ra = np.degrees(np.arctan2(y, x)) % 360.0
        dec = np.degrees(np.arcsin(z / np.sqrt(x * x + y * y + z * z)))
        c = SkyCoord(
            ra=ra * u.deg,
            dec=dec * u.deg,
            pm_ra_cosdec=float(pmra) * u.mas / u.yr,
            pm_dec=float(pmdec) * u.mas / u.yr,
            distance=1e6 * u.pc,
            radial_velocity=0 * u.km / u.s,
            obstime=Time("J2000", scale="tt"),
            frame="icrs",
        ).apply_space_motion(new_obstime=t)
        g = c.transform_to(geo)
        if g.alt.deg < MIN_ALT:
            continue
        r = c.transform_to(refr)
        objects.append(
            {
                "type": "star",
                "name": names[i]["proper"],
                "hip": names[i]["hip"],
                "index": i,
                "altGeometric": g.alt.deg,
                "azGeometric": g.az.deg,
                "alt": r.alt.deg,
                "az": r.az.deg,
            }
        )

    for body, bid in (("moon", "Moon"), ("jupiter", "Jupiter")):
        b = get_body(body, t, loc)
        g = b.transform_to(geo)
        r = b.transform_to(refr)
        assert g.alt.deg >= MIN_ALT, (f["id"], body, g.alt.deg)
        objects.append(
            {
                "type": "body",
                "name": bid,
                "altGeometric": g.alt.deg,
                "azGeometric": g.az.deg,
                "alt": r.alt.deg,
                "az": r.az.deg,
            }
        )
    assert len([o for o in objects if o["type"] == "star"]) == STARS_PER_FIXTURE, f["id"]
    out_fixtures.append({**f, "objects": objects})

out = {
    "provenance": {
        "generator": "scripts/fixtures/gen_astrometry.py",
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "python": platform.python_version(),
        "astropy": astropy.__version__,
        "numpy": np.__version__,
        "pyerfa": erfa.__version__,
        "jplephem": jplephem.__version__,
        "ephemeris": "de440s (JPL, via jplephem) for Moon/Jupiter",
        "starInputs": "public/data/stars.v1.bin float32 records (HYG v4, J2000, pm mas/yr), "
        "proper motion via SkyCoord.apply_space_motion (distance 1 Mpc dummy, rv 0)",
        "time": "UTC; delta_ut1_utc forced to 0 (astronomy-engine treats UTC as UT1); "
        "IERS auto_download disabled",
        "elevation": "0 m (WGS84 geodetic)",
        "geometric": "AltAz pressure=0",
        "refracted": "AltAz pressure=1010 hPa, temperature=10 C, RH=0, obswl=0.574 um (ERFA refco)",
        "selection": f"stars: first {STARS_PER_FIXTURE} named stars (mag<2.1 + Polaris, brightest first) "
        f"with geometric alt >= {MIN_ALT} deg; Moon and Jupiter asserted >= {MIN_ALT} deg",
        "units": "degrees; az from North through East",
    },
    "fixtures": out_fixtures,
}

with open("tests/fixtures/astrometry.json", "w") as fh:
    json.dump(out, fh, indent=2)
    fh.write("\n")
print("wrote tests/fixtures/astrometry.json")

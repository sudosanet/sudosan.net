# Pinned versions

Checked with `npm view <pkg> version` on 2026-12-01; re-checked with `pnpm outdated` on 2026-12-02 (everything latest except TypeScript, see below). All versions are exact (no `^`).
three.js upgrades are deliberate, separate commits (WebGPURenderer/TSL APIs move between releases).

## Runtime / toolchain

| Tool | Version | Note |
|---|---|---|
| Node.js | 26.13.1 (`.node-version`, read by Workers Builds and CI) | scripts run `.ts` directly (type stripping) |
| pnpm | 12.25.1 | `packageManager` + `devEngines` (onFail: download), as in ringomate-site |

## Deviations from SPEC

- **Astro 7.4.13 instead of Astro 6** (user decision, 2026-12-01). SPEC §1 says "Astro 6 + Vite 8", but
  Astro 6.4.8 (last 6.x) bundles Vite 7; Vite 8 ships with Astro 7. Adapter `@astrojs/cloudflare` 14.x
  requires Astro ^7.4.
- **TypeScript 6.0.3**, not 7.x: `@astrojs/check` 0.9.12 peers `typescript ^5 || ^6`.
- Content collection config lives at `src/content.config.ts` (Content Layer API; the legacy
  `src/content/config.ts` location is gone in Astro 6+).

- **Milky Way texture is WebP, not KTX2** (SPEC §5.4/§8 say `milkyway.v1.ktx2`). three's Basis
  Universal transcoder is Embind-generated and calls `new Function`, which needs CSP
  `'unsafe-eval'`; the site CSP stays strict. 4096×2048 (explore) and 2048×1024 (background)
  sRGB WebP, same values as the KTX2 would carry.

- **Photographic sky look** (user decision 2026-12-01, "季節関係なく写真寄りにする"), deviating from
  SPEC §5.1/§5.4's naked-eye model: tier star limits 8.0 / 7.5 / 5.0 (SPEC: 6.5 / 6.0 / 5.0) using
  an extra `public/data/stars-faint.v1.bin` (HYG 6.5 < V ≤ 8.0, 32 567 stars, 158 KiB gz; star data
  total ≈ 354 KiB gz, within the 400 KiB budget); a long-exposure gain of +1.5 mag on the point-source
  limit scaled by sky darkness (`PHOTO_BOOST`, psf.ts); brighter, more saturated Milky Way. Positions
  and timing stay physically accurate; only brightness/colour rendering is stylised.

- **Phones at full resolution** (user decision 2026-12-02, after iPhone 17 Safari looked soft at
  `mid`), deviating from SPEC §5.1 "mid (… or mobile WebGPU)" and DPR caps 2 / 1.5 / 1: every
  WebGPU device starts at `high`, whose DPR cap is now 3 (native iPhone density); caps 3 / 1.5 / 1.
  The frame monitor still downgrades, but a steady 30 fps lock (iOS Low Power Mode) no longer
  counts as slow. Same day: the canvas is 100lvh tall and ignores toolbar-only resizes, the phone
  HUD is three thin rows, and explore mode on phones folds its controls behind ⋯ (`viewport-fit=cover`
  + safe-area insets). Portrait background camera looks at alt 40° (SPEC §5.4: 35°) so its 80° FOV
  ends on the horizon instead of showing 5° of ground.
- **Sky boot timing** (user decision 2026-12-03, plans S0–S4; SPEC §5.1 lazy boot). Measured on
  an iPhone (iOS 27.2): Safari has no `requestIdleCallback`, so the boot always waited the full
  1500 ms fallback, ≈ 1.4 s of idle time after `load`. Now (`SkyBoot.astro`): without
  `requestIdleCallback` the engine boots at `load`; once the GPU check passes (no-GPU devices still
  fetch nothing), three.js and the first frame's data (`src/sky/prefetch.ts`: stars, Moon, the
  starting tier's Milky Way map, constellations, showers) start downloading at once and the
  loaders take those responses over; only `boot()` waits for idle. Star binaries are served as
  `.bin.gz` copies decompressed with `DecompressionStream` (the CDN does not compress
  application/octet-stream; plain `.bin` fallback). The three Latin font files are preloaded.
  Nothing drawn changes.
- **First-screen motion** (user decision 2026-12-02, mock "F1-C2"; `src/lib/first-screen.ts`):
  CSS-only entrance ~1 s after load (HUD readouts wipe in, then the sky line rises); scrolling
  finishes it and fades the HUD + sky line out (`--fs-fade`) so they never slide over the fixed
  sky; panels below "lock on" (corner brackets, then frame + content) and section labels decode
  as they scroll into view. Nothing is hidden without JS; reduced motion disables all of it.
- **Explore-mode UI** (user decisions 2026-12-02, mocks "X1" + "L1"): the explore HUD is the
  same borderless line as the front page plus NEXT (next event) after LST; `[ESC] EXIT` as text at
  its right end; the operating hint shows for 4.5 s. Bottom: one instrument line — time ruler
  (hour ticks), LIVE, − FOV +, AZ / ALT readout, LAYERS — replacing the boxed bar and arrow pads
  (turning: drag / arrow keys / pinch). LAYERS opens a bracketed sheet with text switches and ruler
  sliders. Planets and the Moon are labelled on the sky itself (`src/sky/body-tags.ts`; ring,
  leader, name + direction · altitude · magnitude) in background and explore mode.
- **Font roles** (user decision 2026-12-02, plan "B2"; no Japanese web fonts): JetBrains Mono for
  text, buttons, titles and the sky line's values; Share Tech Mono (already self-hosted) for sky
  labels, satellite tags, every instrument key (`.instr-key`: OBS / UTC / PLANETS / RENDER / STACK …)
  and the HUD readouts. Japanese inside monospace text falls back to the OS Hiragino / Noto / Yu
  Gothic via `local()` at a lighter weight and 92% size ("JP Mono Fallback"; nothing downloaded).
- **First-screen layout** (user decisions 2026-12-02): the HUD is one borderless line of
  instruments floating over the hero — OBS · UTC · LOCAL · LST, then NEXT (next event) at the far
  end, truncating with "…" (phones: OBS + LOCAL, NEXT below). The hero is exactly the first screen
  with the name centred; "01 / ABOUT" starts below the fold. The PLANETS / MOON / NEXT line was
  removed: planets and the Moon are labelled on the sky itself (`src/sky/body-tags.ts`). Section
  links moved out of the HUD into a rail in the right gutter (`SectionRail.astro`, mock "A1":
  00 TOP / 01 ABOUT / 02 WORKS / 03 LINKS, crosshair on the current section, reading progress,
  draw-in entrance; ≥ 1240 px, narrower screens get a progress hairline). The language switch is
  a JA | EN selector in the footer, whose layout is a terminal sign-off ("> logout_", key/value
  readouts, ©).
- **Airless daytime sky** (user decision 2026-12-01, option "C"), replacing SPEC §1 "Daytime
  visitors: render the actual daytime sky": while the Sun is up the sky is drawn as if Earth had no
  atmosphere (black sky, bare white Sun with lens glare, stars/Milky Way/planets/satellites visible,
  no meteors). Twilight stays real; the view switches just after sunset / before sunrise (Sun
  altitude −1°) with a 1.5 s crossfade. A blend over a range of altitudes, or any switch with the
  Sun still up, left a dull, starless grey-blue sky with day panels. The real sky now only appears
  when it is already dark, so the daytime veil and text panels (`html.sky-day`) were removed
  (`src/sky/astro/airless.ts`). The HUD note that said so was removed (user, 2026-12-02: not needed).

- **Telescopic zoom** (user request 2026-12-02): explore FOV down to 6′ (was 1°). Planets become
  discs of their true size (`src/sky/layers/planet-discs.ts`): IAU pole/prime meridian, phase from
  the true Sun direction, Saturn's rings with mutual shadows, Jupiter's Galilean moons (occulted /
  eclipsed) and their shadows; maps from Solar System Scope (CC BY 4.0, `pnpm data:planets`,
  ≈ 150 KiB, loaded on first zoom). Deep-sky objects (`src/sky/layers/deep-sky.ts`): 111 Messier +
  showpiece NGC/IC from OpenNGC (CC BY-SA 4.0) with starless DSS2 colour cutouts (CC BY-NC-SA 4.0,
  user accepted like Gaia; `pnpm data:dso`, 736 KiB, per-object lazy load).

- **OS Japanese fonts** (user decision 2026-12-02), deviating from SPEC §2's self-hosted Noto Sans
  JP: body text uses system-ui → Hiragino / Noto Sans CJK / Yu Gothic / Meiryo. Saves the 63 KiB gz
  of render-blocking @font-face rules (CSS 72 → 9 KiB gz) and ≈ 250 KiB of font subsets per first
  view. The OGP image (`pnpm data:og`) uses only JetBrains Mono + Share Tech Mono; Noto Sans JP was
  removed entirely (2026-12-02).

- **Constellation figures** (user decision 2026-12-01), replacing SPEC §1 "constellation lines/art:
  out of scope": while their stars are drawn (limiting magnitude 3 → 4.5, i.e. from Sun ≈ −6.5°
  in twilight; tied to the stars, not to sky darkness — 2026-12-02), a random constellation in view traces in with its name,
  holds ~20 s, fades, and another appears (`src/sky/layers/constellations.ts`). Explore-mode
  LAYERS panel: CYCLE / ALL / OFF and hold time. Lines only (no art). Data: d3-celestial
  (BSD-3-Clause) → `public/data/constellations.v2.json` (`pnpm data:constellations`, 8.2 KiB gz).
  Labels (user decision 2026-12-03): English pages show the IAU Latin name only (MONOCEROS);
  Japanese pages the Japanese name over the Latin name (いっかくじゅう座 / MONOCEROS). English
  common names ("Unicorn") and the IAU code are no longer shown: in English the Latin name is the name.

- **Sharpness pass** (user request 2026-12-01): star PSF core sized in device px (σ ≈ 0.62
  device px for faint stars, peak raised to keep their total light; halos only on bright stars);
  tighter bloom (threshold 3.0, radius 0.18); quality tiers drop only after two slow 90-frame
  windows (> 24 ms) and are probed back up later, current tier shown in the footer; Milky Way
  rebuilt from HiPS order 2 at 8192×4096 (`milkyway-hi.v2.webp`, 752 KiB, streamed ~4 s after
  start on the high tier and in explore; GPU ≥ 8192 textures only) with 4096/2048 versions from
  the same pass (`milkyway*.v2.webp`).

- **Sporadic meteors** (user request 2026-12-01): besides active showers, rare sporadic meteors
  at the real diurnal rate (≈ 3/h evening … 10/h pre-dawn whole-sky, from the apex altitude),
  with physically derived angular speed (v·sin ε / D), luminous-path duration, a light curve
  peaking ≈ 60 % along the path, speed-dependent colour (slow Na-orange, fast Mg/O green-blue),
  extinction/distance dimming and persistent trains for meteors brighter than −1
  (`src/sky/layers/meteors.ts`). Dev hook `?skymeteors=N` multiplies the rates.

- **Tagline** (user decision 2026-12-01), replacing the SPEC §6.1 copy on the page: English in
  both languages, "Freelance engineer // compute where you are.", typed once as terminal output
  (CSS only). The previous descriptive sentences remain as the meta/OG description.
- **Avatar**: `public/icon.png` is the GitHub avatar of `sudosanet`, fetched at build time
  (`scripts/build-avatar.ts`, `--soft` before every `pnpm build`; self-hosted, so visitors never
  request GitHub).

- **Work covers with the RingoMate mascot** (user decision 2026-12-01): the RingoMate and
  pic2meas covers render Tsukuyomi-chan (つくよみちゃん公式3Dモデル タイプA, © Rei Yumesaki) with
  three-vrm over their SVG art (`src/covers/vrm-cover.ts`): she dances and talks for RingoMate,
  and is measured from her own skeleton for pic2meas (height, shoulder, arm, leg — neutral
  measurements only). The model is fetched at build time from the RingoMate site
  (`scripts/fetch-tsukuyomi.ts`) and never committed (its terms restrict redistributing the data);
  credit and terms link under the works grid and in the data credits. CSP `connect-src` gains
  `blob:` (GLTFLoader's embedded textures).

- **Background direction** (user request 2026-12-01; SPEC §5.3 fixed south/north view): on the
  first frame the background camera faces the most interesting azimuth for the place and time
  (bright stars, Milky Way weighted toward the galactic centre, planets, Moon —
  `src/sky/best-view.ts`). On phones/tablets where the visitor granted precise location, it
  follows the device compass instead (`src/sky/compass.ts`; iOS permission asked in the same click;
  nothing stored).
- **Satellite tags at night**: if fewer than 5 satellites in view pass the brightness limit, the
  brightest remaining ones fill up to 5 — including ones in Earth's shadow (tracked, not drawn;
  dimmer tags). The SGP4 worker now reports shadowed satellites above the horizon with
  magnitude 60 + standard magnitude, which the sprite never draws.
- **Moon apparent size in wide views** (user decision 2026-12-02; SPEC §5.4 true angular size):
  the textured disc is drawn at radius √(r² + 5²) CSS px (true r ≈ 2.9 px at FOV 70° → ≈ 5.8 px;
  within 3 % of true size once r ≥ 20 px, i.e. zoomed in), so it reads clearly larger than a
  planet without blowing out the maria. The photographic halo and the aureole fall off with the
  distance from the lit region (limb arc + terminator), with widths capped relative to the disc,
  so a half or crescent Moon glows only from its bright side. The glare lies over the unlit
  part exactly as over the sky beside it, so the dark side blends into the sky instead of
  reading as a black hemisphere.

- **Meteor rate exaggerated for display** (user decision 2026-12-02): meteors use the same
  photographic limit as the stars (naked-eye + 1.5 mag × darkness), twilight/Moon act only through
  that limit, and the rate in view is × 5 (capped at 1200/h). Dark moonless evening ≈ 1 clearly
  visible meteor per minute; Geminids peak ≈ 18/min; twilight with the Moon ≈ 3/h
  (`src/sky/layers/meteors.ts`). The natural rate (≈ 0.5/h clearly visible) was never seen in a visit.
- **Diffraction spikes on bright stars** (user decision 2026-12-02; SPEC §5.4 says no cross
  spikes): part of the photographic look (`src/sky/layers/psf.ts`). Keep them.
- **Custom code outside SPEC §9, kept on purpose** (review 2026-12-02):
  - `src/lib/sidereal.ts` (IAU 1982 GMST): the HUD's LST ticks before the sky engine loads, and
    astronomy-engine (~40 KB gz) would break the ≤ 30 KB gz initial-JS budget (SPEC §11). The
    engine uses astronomy-engine's own sidereal time once loaded.
  - `src/sky/astro/refraction.ts`: the CPU refraction formula is identical to
    `Astronomy.Refraction("normal")` (unit-tested for parity) but stays in-house so the SGP4
    worker does not pull in astronomy-engine.
  - Client language toggle (`src/lib/hud-client.ts`): duplicates the no-JS `/?lang=` redirect,
    but reloads in place so the visitor keeps their scroll position.
  - `?skytime` / `?skydebug` / `?skymeteors` URL hooks stay in production builds:
    `scripts/dev/sky-shots.ts` drives the production build through them. They only read the URL.
 (user decision 2026-12-02; SPEC §8 VERIFY): the Cron Triggers
  (`0 */2 * * *` satellites, `17 3 * * *` comets) run in the site Worker's `scheduled` handler
  (`src/worker.ts` → `src/lib/feeds/refresh.ts`). KV `SKYDATA` is declared without an id; wrangler
  auto-provisions `sudosan-net-skydata` on the first deploy. Upstream fetches time out after 30 s
  and retry once after 10 s on 5xx/429/network errors (never on 301/403/404, per CelesTrak's
  guidance); a failed source keeps its last good value and the invocation is reported as failed.

## Dependencies

| Package | Version |
|---|---|
| astro | 7.4.13 |
| @astrojs/cloudflare | 14.4.9 |
| three | 0.187.0 |
| camera-controls | 3.1.2 |
| astronomy-engine | 2.1.19 |
| satellite.js | 7.2.0 |
| gsap | 3.15.1 |
| comlink | 4.4.2 |
| simple-icons | 16.39.0 (skill icons in About.astro; CC0, SVG paths inlined at render time) |
| @fontsource/jetbrains-mono | 5.3.0 |
| @fontsource/share-tech-mono | 5.3.0 |
| @pixiv/three-vrm | 3.6.0 (patched for three r187: `patches/@pixiv__three-vrm@3.6.0.patch`, rebased unchanged from 3.5.5 — 3.6.0 still imports the removed TSL names, pixiv/three-vrm#1890 and #1909, as in ringomate-site; drop once a release includes them) |
| @hscmap/healpix | 1.4.12 (runtime: Gaia HiPS tile selection `query_disc_inclusive_nest`/`pix2vec_nest`, §5.7; also `ang2pix_nest` in the Milky Way pipeline) |

## Dev dependencies

| Package | Version | Purpose |
|---|---|---|
| tailwindcss / @tailwindcss/vite | 4.3.5 | styling |
| @biomejs/biome | 2.6.9 | lint/format |
| vitest | 5.1.2 | unit tests |
| @playwright/test | 1.65.1 | e2e |
| wrangler | 4.169.1 | Cloudflare tooling |
| @astrojs/check | 0.9.12 | typecheck |
| typescript | 6.0.3 | |
| @types/three | 0.187.0 | |
| sharp | 0.35.6 | build-time image encoding (fallback sky, OGP) |
| fontkit / @types/fontkit | 3.0.0 / 2.0.9 | text → paths for OGP (fontkit 3 ships no types; the 2.x typings still match the `create`/`Font`/`Glyph` API used; output byte-identical to 2.0.4) |
| csv-parse | 7.0.3 | HYG CSV parsing |
| tar | 8.0.4 | tzdata extraction |

## Deploy

Cloudflare Workers Builds, connected to `sudosanet/sudosan.net` (same setup as ringomate-site): every push to
`main` runs build command `pnpm build` and deploy command `pnpm exec wrangler deploy` (`npx` stops on
`devEngines`). Build variables: `STRICT=1`, `PUBLIC_CF_BEACON_TOKEN`. Custom domains `sudosan.net` and
`www.sudosan.net` come from `wrangler.jsonc` routes; KV `SKYDATA` is auto-provisioned on the first deploy.

## CI (GitHub Actions)

Tests only (no deploy job).

| Action | Version | Note |
|---|---|---|
| actions/checkout | v7 | |
| pnpm/action-setup | v6 | v6.1+ is the first line that supports pnpm 12 |
| actions/setup-node | v7 | `cache: pnpm` set explicitly (v6+ only auto-caches npm) |
| actions/upload-artifact | v7 | |

## External tools (build-time, via Docker)

| Tool | Version | Use |
|---|---|---|
| KTX-Software (`ktx create`) | v4.4.2, official Linux release in `debian:bookworm-slim` | optional `--ktx` experiments only (not shipped) |
| Astropy / numpy / pyerfa / jplephem | 8.0.3 / 2.5.5 / 2.0.1.5 / 2.24 in `python:3.12-slim` (pinned in the `pip install` of `scripts/fixtures/gen_astrometry.py`) | astrometry reference fixtures only (not a runtime dep) |

`zod` is used via `astro/zod` (zod 4, bundled with Astro) rather than as a direct dependency.

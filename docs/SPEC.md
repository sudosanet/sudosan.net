# sudosan.net — Implementation Spec (for Claude Code)

Status: FINAL. All product decisions below are locked. Do not re-ask or re-litigate them. Where something is marked `VERIFY`, check it at implementation time (versions/APIs move) and adapt without changing intent. Where something is marked `USER`, stop and ask the user — it needs an asset or credential you do not have.

Spec date: 2026-12-01. Language of this doc: English. Site copy: Japanese (primary) + English.

---

## 0. One-paragraph summary

A personal site for `sudosan` (freelance engineer, Saitama). Main purpose: self-introduction and showcase of personal works. Visual identity: an instrument-panel ("計器パネル") UI over a **physically accurate, real-time sky for the visitor's location and current time**, rendered with three.js (WebGPU, WebGL2 fallback). Content is plain, fast, crawlable HTML; the sky is a progressively-enhanced background with an optional full-screen "explore mode". No blog. No user-to-user features. No in-browser AI in this version.

---

## 1. Locked decisions

| Area | Decision |
|---|---|
| Display name | `sudosan` |
| Tagline (ja) | フリーランスのエンジニア。趣味でオンデバイスなものを作っています。 |
| Tagline (en) | Freelance engineer, building on-device things for fun. |
| Languages | ja + en. Auto-select by browser language. See §6.3 for mechanics. |
| Design | Variant **B2 "計器パネル＋豊かな星空"** (mock: https://claude.ai/artifact/9JYe5B7UHzzJCXxbQJg25e#artboard-Instrument2). Tokens in §7. |
| Framework | **Astro 6** (`@astrojs/cloudflare`), deployed to **Cloudflare Workers** (Static Assets). Vite 8 (bundled by Astro). TypeScript strict. |
| 3D | **three.js** via `three/webgpu` (`WebGPURenderer` + TSL). Auto-fallback to WebGL2 (built into WebGPURenderer). If neither works → static sky image. |
| Library policy | Prefer popular, maintained libraries over custom code. Custom code only where §9 says so. |
| Works data | Files in repo (Astro Content Collections). No CMS. |
| Contact | X DM only (link to https://x.com/sudosan). No email, no form. |
| Links | GitHub https://github.com/sudosanet , X https://x.com/sudosan |
| Location | Opt-in precise (Geolocation API button) > Cloudflare `request.cf` lat/lon > IANA timezone → representative city. Never persisted server-side. |
| Daytime visitors | Render the actual daytime sky (atmospheric scattering) with correct sun position; stars fade out per physics. |
| Opening | "Dark adaptation" intro on **every** visit, **short** (≤2.5 s), skippable. |
| Explore mode | Yes (full-screen sky, look around, zoom, click objects). |
| Satellites | ISS + Tiangong; bright satellites ("visual" group); Starlink (incl. fresh trains); Himawari + QZSS (Michibiki) **only in explore mode** (not naked-eye visible). |
| Astronomical events | Meteor showers, lunar eclipses, solar eclipses, planetary conjunctions, lunar occultations, ISS bright passes, comets. Footer shows next events; clicking one time-jumps the sky to it. |
| Non-supported devices | three.js WebGL2 fallback first; static image last. |
| Old blog | Back up Contentful export (private), then 301-redirect all old blog URLs to `/`. Contentful account left as-is (free plan). |
| OGP | Fixed image. |
| Analytics | Cloudflare Web Analytics. |
| Privacy notice | None (user decision). Still: never store or log precise location. |
| Repo | Public on GitHub. |
| Deadline | None. Ship Phase 1 as soon as it meets acceptance criteria. |

### Out of scope (do NOT build; may be future work)
Blog/CMS, music/generative audio, drive theme, ±100k-year time travel, user-to-user realtime (Durable Objects presence, pointing, shared constellations), async participation (wishes/meteors, guestbook, citizen-science reports), in-browser AI (Prompt API, WebLLM, WebNN, ONNX), camera/AR/plate-solving, light-pollution & live cloud layers, WebXR, video export, dynamic OGP, constellation lines/art, PWA/offline, push notifications, contact form.

Design the code so these can be added later (clear module boundaries), but write none of it now.

---

## 2. Tech stack

`VERIFY` latest stable versions with `npm view <pkg> version` at start; pin exact versions in `package.json` (no `^`). Record chosen versions in `docs/VERSIONS.md`.

| Purpose | Package |
|---|---|
| Site framework | `astro` (v6.x), `@astrojs/cloudflare` |
| Styling | `tailwindcss` v4 (`@tailwindcss/vite`) |
| Fonts | `@fontsource/jetbrains-mono`, `@fontsource/noto-sans-jp` (self-hosted, subset; no Google Fonts at runtime) |
| 3D | `three` (pin exact; WebGPURenderer/TSL APIs change between releases — upgrade deliberately only) |
| Camera | `camera-controls` (with three) |
| Ephemerides | `astronomy-engine` (sun, moon, planets, eclipses, occultation geometry, refraction, precession/nutation/aberration) |
| Satellites | `satellite.js` (SGP4/SDP4 from OMM/TLE) |
| UI motion | `gsap` |
| Validation | `zod` (via Astro content collections) |
| Lint/format | `@biomejs/biome` |
| Tests | `vitest`, `@playwright/test` |
| CF tooling | `wrangler` |
| Worker off-main-thread | native Web Workers + `comlink` |

Package manager: `pnpm`. Node: current LTS (`VERIFY`).

---

## 3. Repository layout

```
/
├─ CLAUDE.md                     # short pointer to this spec + commands
├─ docs/
│  ├─ SPEC.md                    # this file
│  ├─ VERSIONS.md
│  └─ DATA_SOURCES.md            # licenses + attributions (generated from §8 table)
├─ astro.config.mjs
├─ wrangler.jsonc                # site worker
├─ public/
│  ├─ og.png                     # fixed OGP image (1200x630)
│  ├─ sky-fallback.webp          # static sky image for no-GPU devices
│  ├─ icon.png                   # USER: X avatar
│  └─ data/                      # build-time generated, versioned by hash
│     ├─ stars.v1.bin            # packed bright-star catalog
│     ├─ starnames.v1.json
│     ├─ milkyway.v1.ktx2        # precomputed Milky Way texture (equatorial, equirect)
│     ├─ meteor-showers.json
│     └─ city-by-tz.json
├─ src/
│  ├─ content/
│  │  ├─ config.ts               # collections + zod schemas
│  │  └─ works/{ringomate,web-scouter,pic2meas}.md
│  ├─ i18n/{ja,en}.ts            # all UI strings
│  ├─ layouts/Base.astro
│  ├─ pages/
│  │  ├─ index.astro             # the only page
│  │  └─ api/
│  │     ├─ sats.json.ts         # serves cached satellite OMM from KV
│  │     └─ comets.json.ts       # serves cached comet elements from KV
│  ├─ components/                # Hud.astro, Hero.astro, About.astro, Works.astro, WorkCard.astro, Links.astro, SkyFooter.astro, ExploreButton.astro
│  ├─ middleware.ts              # language negotiation + location injection
│  └─ sky/                       # client-only sky engine (TS, no Astro imports)
│     ├─ index.ts                # boot(): capability detect, lazy-load, mount
│     ├─ state.ts                # observer, time, mode, quality tier (tiny store)
│     ├─ observer.ts             # location resolution chain
│     ├─ time.ts                 # sim clock (now / jump-to-event / scrub)
│     ├─ renderer.ts             # WebGPURenderer setup, RenderPipeline, tonemapping, bloom
│     ├─ layers/
│     │  ├─ stars.ts             # bright stars (points + TSL PSF/blackbody)
│     │  ├─ gaia.ts              # explore-mode HiPS tiles
│     │  ├─ milkyway.ts
│     │  ├─ atmosphere.ts        # SkyMesh-based scattering + twilight + extinction
│     │  ├─ solarsystem.ts       # sun, moon (phase + earthshine), planets
│     │  ├─ satellites.ts        # points; positions from worker
│     │  ├─ meteors.ts           # shower meteors during active showers
│     │  ├─ comets.ts
│     │  └─ horizon.ts           # simple dark ground below 0° alt
│     ├─ workers/
│     │  ├─ sgp4.worker.ts       # satellite.js propagation
│     │  └─ events.worker.ts     # event search (eclipses, conjunctions, occultations, ISS passes)
│     ├─ explore/
│     │  ├─ controls.ts          # camera-controls config
│     │  ├─ picking.ts           # click → object
│     │  └─ panel.ts             # object info panel (DOM, not WebGL)
│     ├─ intro.ts                # dark-adaptation opening (gsap)
│     └─ quality.ts              # tiering + DPR cap + pause on hidden
├─ workers/
│  └─ data-cron/                 # separate Worker with Cron Triggers → KV
│     ├─ src/index.ts
│     └─ wrangler.jsonc
├─ scripts/                      # build-time data pipeline (Node, run manually / in CI)
│  ├─ build-stars.ts
│  ├─ build-milkyway.ts
│  ├─ build-city-by-tz.ts
│  └─ contentful-backup.ts
└─ tests/
   ├─ unit/                      # vitest: astro math, location chain, i18n
   └─ e2e/                       # playwright
```

`VERIFY`: whether Astro 6 + `@astrojs/cloudflare` lets the site Worker also export a `scheduled` handler. If yes, you MAY merge `workers/data-cron` into the site Worker; otherwise keep it separate. Both bind the same KV namespace `SKYDATA`.

> **Resolved 2026-12-02 (user decision): merged.** `@astrojs/cloudflare` 14 exports `handle`, so the site Worker entry `src/worker.ts` serves Astro (`fetch`) and runs the Cron Triggers (`scheduled` → `src/lib/feeds/refresh.ts`). `workers/data-cron` no longer exists; wherever this spec says `data-cron`, read “the site Worker's cron”. See docs/VERSIONS.md.

---

## 4. Page structure (single page `/`)

Content renders server-side as static HTML and must be fully readable with JS disabled. Sky is a fixed `<canvas>` behind content (`position: fixed; inset: 0; z-index: 0`), content `z-index: 1`.

Order and contents (match mock B2):

1. **HUD bar** (top, 4-column grid, mono 12px):
   - `OBS` — `{CITY_UPPER} {lat}N {lon}E` (2 decimals; city from location chain; shows `≈` prefix when source is not precise geolocation). Clicking it opens a small popover with "正確な位置で見る / Use precise location" (triggers Geolocation API).
   - `UTC` — live clock `YYYY-MM-DD HH:MM:SS` (updates 1 Hz). When sim time ≠ now, show sim time and a `LIVE` button to return.
   - `LST` — local sidereal time `HH:MM:SS` computed for observer.
   - Nav: `ABOUT` `WORKS` `LINKS` and language toggle (`EN`/`JA`).
2. **Hero**: `> whoami` (accent), `h1` "sudosan" + blinking `_` (respect reduced-motion: no blink), tagline, buttons `[ GITHUB ]`, `[ X ]`, primary `EXPLORE SKY`.
3. **About panel** (3 columns, bordered):
   - Col 1: avatar (USER: X icon) + `ID sudosan` / `LOC 埼玉県 (Saitama, JP)` / `ROLE freelance engineer`.
   - Col 2: `01 / ABOUT` + body text (§6.1).
   - Col 3: `02 / SKILLS` tags: TypeScript, C#, WebGPU, Core AI, Local LLM.
4. **Works**: heading `03 / WORKS — {n} OBJECTS TRACKED`; 3-col grid of cards (1 col < 768px). Card: demo video (autoplay muted loop playsinline, poster, lazy), `OBJ-00n`, name, one-line description, `STACK`, `ENV`, link to the work's URL (whole card title is the link; also a GitHub link if `repo` set).
5. **Links**: `04 / LINKS` → `github.com/sudosanet`, `x.com/sudosan — DM open`.
6. **Sky footer** (4 columns): `PLANETS` (planets above horizon now, or "tonight" if daytime: names + direction), `MOON` (phase name + illumination % + age days), `NEXT EVENT` (top 1, plus "more" expanding to next 5; each clickable → time-jump), right column `RENDERER {WebGPU|WebGL2|STATIC}` + `© sudosan`.
   - Footer also contains the data attribution link → `/credits` section anchor (a collapsible list at page bottom; required by CC BY-SA sources, see §8).

Responsive: < 768px → HUD collapses to 2 rows (OBS+UTC, nav); About columns stack; works 1 column. Touch targets ≥ 44px.

---

## 5. Sky engine requirements

### 5.1 Boot & capability
- `src/sky/index.ts` is loaded with `client:idle`-equivalent behaviour (dynamic `import()` after `requestIdleCallback` or 1500 ms, whichever first). Content must never wait on it.
- Detect: `navigator.gpu` → WebGPU; else WebGL2 (WebGPURenderer falls back automatically; `VERIFY` the flag name, e.g. `forceWebGL`). If renderer init fails → show `/sky-fallback.webp` (CSS background) and set footer `RENDERER STATIC`.
- Before init, the canvas area shows solid `#020409` (no layout shift).
- Quality tiers (`quality.ts`): `high` (desktop WebGPU), `mid` (WebGL2 or mobile WebGPU), `low` (low-memory/`navigator.deviceMemory` ≤ 4 or measured frame time > 20 ms for 60 frames → downgrade). Tier controls: DPR cap (2 / 1.5 / 1), bloom on/off, star limit (mag ≤ 6.5 / 6.0 / 5.0), Starlink on/off in background mode (on/on/off).
- Pause rendering when `document.hidden`, when canvas is fully covered (IntersectionObserver not needed since fixed: instead throttle to 10 fps while user is scrolled past hero in background mode), and when `prefers-reduced-motion` and not in explore mode (render one frame per minute).

### 5.2 Observer & time
- Location chain (`observer.ts`): 1) precise geolocation if user clicked the button this session (keep in memory only; may store a rounded 0.1° value in `sessionStorage`); 2) server-injected `request.cf.latitude/longitude/city/timezone` via `<script type="application/json" id="obs">` written by middleware; 3) `Intl.DateTimeFormat().resolvedOptions().timeZone` → `city-by-tz.json` lookup; 4) final default: Tokyo (35.68, 139.77).
- Elevation: assume 0 m.
- Sim clock (`time.ts`): modes `live` | `jump` (to an event time; clock runs at 1× from there) | `scrub` (explore mode only: drag a time slider ±12 h). `LIVE` returns to now.

### 5.3 Astrometry (accuracy target)
- Use `astronomy-engine` for everything it covers. Star apparent positions: J2000 catalog RA/Dec → apply precession, nutation, annual aberration (use astronomy-engine's `Rotation_EQJ_EQD` and aberration handling; `VERIFY` exact API) → horizontal coordinates for observer → atmospheric refraction (`Refraction`) → render.
- Proper motion: apply from catalog epoch to sim date (linear; fine for ±decades).
- Target: bright-star apparent alt/az within 1 arcminute of Stellarium for the same observer/time (see tests §11).
- Recompute star transform matrix (EQJ→horizontal) per frame on CPU as a single 4×4; do NOT per-star CPU transforms. Refraction applied in the vertex shader (Bennett formula) using altitude.

### 5.4 Rendering & look
- Renderer: `WebGPURenderer`, HDR float target, `RenderPipeline` (`VERIFY` name; formerly `PostProcessing`) with TSL bloom on `high`, tone mapping **AgX**, output sRGB.
- **Stars** (`layers/stars.ts`): one `Points`/instanced sprite draw. Attributes: unit vector (EQJ), magnitude, B−V. TSL node:
  - colour: B−V → effective temperature (Ballesteros 2012 formula) → blackbody → linear sRGB (precompute a 1D LUT texture over 1000–40000 K at build time or init).
  - flux: `10^(-0.4·(m − m_ref))`, exposure-controlled; sprite size from flux with a Gaussian/Moffat PSF core + faint halo; brightest (m < 1) get a subtle diffraction-free halo via bloom only (no cross spikes).
  - atmospheric extinction: airmass (Kasten–Young) × k (0.2 mag/airmass) dims and reddens near horizon.
  - scintillation: tiny per-star flicker amplitude scaled by airmass; disabled under reduced-motion.
- **Milky Way** (`layers/milkyway.ts`): sky sphere textured with `milkyway.v1.ktx2` (built offline, §8) in EQJ frame, rotated with the same matrix as stars; brightness tied to sky darkness so it vanishes in twilight/daylight.
- **Atmosphere** (`layers/atmosphere.ts`): use three.js `SkyMesh` (TSL version in `three/addons`) for day/twilight scattering driven by real sun alt/az. Blend to night sky as sun altitude goes −6° → −18° (civil→astronomical twilight). Sky background luminance determines star visibility: compute a limiting-magnitude curve vs sun altitude and fade stars accordingly (no hard cut).
- **Solar system** (`layers/solarsystem.ts`): Sun (disc + bloom; never above physical brightness clamp), Moon (textured sphere, correct phase from sun–moon geometry, earthshine term on dark limb, correct position angle of bright limb), Mercury–Neptune as point sources with astronomy-engine visual magnitudes and fixed colours.
- **Horizon** (`layers/horizon.ts`): flat dark ground plane below 0° (no terrain). Slight horizon glow from the atmosphere layer.
- **Satellites** (`layers/satellites.ts`): points; brightness = sunlit ? estimated magnitude : invisible (except explore-mode markers for GEO/QZSS). Positions from `sgp4.worker.ts` every 1 s, interpolated on GPU between samples. Starlink count can be thousands: worker returns Float32Array (transferable).
- **Meteors** (`layers/meteors.ts`): only while a shower in `meteor-showers.json` is active for sim date; spawn rate proportional to ZHR × sin(radiant alt) × darkness; streaks radiate from the radiant; short lifetime. Off under reduced-motion.
- **Comets** (`layers/comets.ts`): from `/api/comets.json`; background mode shows comets with estimated total magnitude ≤ 6 (naked-eye); explore mode shows ≤ 10. Head as point + simple anti-solar tail sprite.
- Background mode camera: fixed, looking at alt 35°, azimuth **south** (180°) in the northern hemisphere, **north** in the southern; FOV 70° (desktop) / 80° (portrait). Very slow drift is natural (sidereal motion only).
- When the user scrolls past the hero, dim sky to 55% via a CSS overlay (gsap ScrollTrigger), not via re-render.

### 5.5 Opening (intro.ts)
- Every page load. Total ≤ 2.5 s. Sequence: black → HUD values type in (0.3 s) → exposure ramps from −4 EV to 0 over ~2 s so stars appear brightest-first, Milky Way last.
- Skip on any click/keypress/scroll. Skipped automatically under `prefers-reduced-motion`.
- Content text is visible immediately (do not hide content behind the intro); the intro only affects the sky.

### 5.6 Explore mode (explore/)
- Enter: `EXPLORE SKY` button or `#sky` hash. Content fades out (gsap 300 ms) and becomes `inert`; a minimal HUD remains (OBS/UTC/LST + `EXIT` + time slider ±12 h + `LIVE`). Exit: `EXIT`, `Esc`, browser back (push `#sky`).
- `camera-controls`: rotate (drag / one finger), zoom (wheel / pinch) FOV 120° → 1°, damping on. Constrain to sphere-look (camera at origin; rotate only).
- Layers enabled only in explore: Gaia tiles (§5.7), high-res Milky Way mip, GEO/QZSS markers, comets ≤ 10 mag, satellite labels.
- Picking: click/tap → nearest object within 12 px (stars by screen-space search over a spatial grid; planets/moon/satellites by direct test). Info panel (DOM): name (ja/en; IAU proper name if any, else Bayer/Flamsteed, else catalog id), type, magnitude, distance (ly/au/km), spectral class (stars), RA/Dec (J2000 + apparent), Alt/Az, rise/transit/set today (astronomy-engine), for satellites: name, NORAD id, altitude km, sunlit, next pass.
- Keyboard: arrows rotate, `+`/`-` zoom, `Esc` exit. All controls are real buttons with labels.

### 5.7 Gaia deep zoom (layers/gaia.ts) — custom, keep thin
- Source: HiPS **catalogue** tiles of Gaia DR3 served by CDS (`VERIFY` endpoint + `properties` file; e.g. the CDS HiPS catalogue for `I/355/gaiadr3`). If CORS or terms block direct browser use, proxy through an Astro endpoint with caching in R2 (`SKYTILES` bucket), respecting the provider's terms.
- Only when FOV < 20° in explore mode. Determine visible HEALPix tiles at order = f(FOV), fetch, parse (TSV), keep an LRU of 200 tiles, render as an additional Points layer with the same star material (G mag → approximate V via BP−RP; colour from BP−RP).
- Use a small, popular HEALPix helper if one exists (`VERIFY`, e.g. `healpix-ts`/`@hscmap/healpix`); otherwise implement only `ang2pix`/`query_disc` for nested scheme.

### 5.8 Events (workers/events.worker.ts)
Compute in a worker at boot for the window [now, now+365 d] for the current observer; cache in `sessionStorage` keyed by rounded lat/lon + date.

| Type | Method | Include if |
|---|---|---|
| Meteor showers | `meteor-showers.json` (name ja/en, radiant RA/Dec, peak date (solar longitude), ZHR, active range) | peak in window; ZHR ≥ 10 |
| Lunar eclipse | `Astronomy.SearchLunarEclipse` / `NextLunarEclipse` | any kind; visible if moon above horizon at mid-eclipse |
| Solar eclipse | `SearchLocalSolarEclipse` for observer; also `SearchGlobalSolarEclipse` shown as "not visible here" | local visibility preferred |
| Conjunctions | sample daily angular separation between Moon/planets pairs; refine minima | separation < 2° and both ≥ 10° above horizon at some dark time |
| Lunar occultations | Moon vs stars mag ≤ 3.5 and planets; check angular separation < moon radius at observer | visible (moon up, sky not daylight unless planet/very bright star) |
| ISS/Tiangong passes | satellite.js propagation 1 s steps, next 10 days | max alt ≥ 20°, satellite sunlit, observer sun alt ≤ −6° |
| Comets | `/api/comets.json` | est. peak mag ≤ 8 in window |

Footer: next event first; "more" lists 5. Click → explore mode at event time (jump), camera turns to the event's location, label shown. Event names in both languages.

---

## 6. Content & i18n

### 6.1 Copy (put all strings in `src/i18n/{ja,en}.ts`; translate faithfully, keep tone dry and technical)

| key | ja | en |
|---|---|---|
| tagline | フリーランスのエンジニア。趣味でオンデバイスなものを作っています。 | Freelance engineer, building on-device things for fun. |
| about.body | 埼玉県在住のフリーランスのエンジニアです。ブラウザやMacの中だけで完結する道具や遊びを作っています。好きなものは音楽。 | A freelance engineer based in Saitama, Japan. I build tools and toys that run entirely inside your browser or Mac. I love music. |
| about.loc | 埼玉県 | Saitama, JP |
| about.role | freelance engineer | freelance engineer |
| links.x | x.com/sudosan — DMはこちら | x.com/sudosan — DMs open |
| explore | EXPLORE SKY | EXPLORE SKY |
| precise | 正確な位置で見る | Use precise location |
| live | LIVE | LIVE |
| exit | EXIT | EXIT |

HUD/section labels stay English mono in both languages (`OBS`, `UTC`, `LST`, `01 / ABOUT`, …) — this is part of the design.

### 6.2 Works (content collection `works`)
Schema (zod): `id` (OBJ-00n), `order`, `name` {ja,en}, `desc` {ja,en}, `stack` string[], `env` string[], `url`, `repo?`, `video` (path or R2 URL), `poster`, `published?` date.

Initial entries:

| id | name | url | desc ja | desc en | stack | env |
|---|---|---|---|---|---|---|
| OBJ-001 | RingoMate | https://ringomate.sudosan.net | Apple silicon Mac向けの3Dデスクトップマスコット。音楽に合わせて踊り、オンデバイスAIと会話できる。 | A 3D desktop mascot for Apple silicon Macs. Dances to your music and talks with on-device AI. | On-device AI, 3D (VRM/PMX/GLB) | macOS, Apple silicon |
| OBJ-002 | 端末格付けチェック (en: Device Rank Check) | https://web-scouter.sudosan.net | ブラウザだけで約20秒、CPUとGPUの「戦闘力」を測るベンチマーク。 | A browser-only CPU/GPU benchmark that gives your device a "power level" in about 20 seconds. | WebAssembly, WebGPU | Browser |
| OBJ-003 | pic2meas | https://pic2meas.sudosan.net | 画像1枚から寸法を推定するツール。処理はすべてブラウザ内。 | Estimates measurements from a single image. Everything runs in your browser. | In-browser ML | Browser |

`USER`: demo videos/posters for each work, and repo URLs if public. Until provided, render the card with a bordered `▶ DEMO` placeholder (as in mock) — do not invent media.

Videos: H.264 MP4 + WebM/AV1, ≤ 6 s loop, ≤ 1.5 MB each, 1280×800, no audio track. Host in R2 bucket `SITEMEDIA` behind a custom domain or Worker route with long cache. Respect `prefers-reduced-motion` (show poster, no autoplay) and `Save-Data` (poster only).

### 6.3 Language mechanics (user chose "auto by browser language")
- Single URL `/` for both languages. Middleware picks language: cookie `lang` (set by toggle) > `Accept-Language` (ja* → ja, else en). Respond with `Content-Language` and `Vary: Accept-Language, Cookie`. `<html lang>` set accordingly.
- Cache: HTML must not be cached at the edge across languages incorrectly — either bypass edge cache for HTML or use cache key including resolved language (`VERIFY` approach on Workers; prefer simplest correct one).
- Toggle in HUD sets cookie and reloads.
- Note for future (do not implement now): if SEO for English matters later, add `/en/` with hreflang.

---

## 7. Design tokens (from mock B2 — match exactly)

```css
--bg:        #020409;   /* page + pre-sky canvas */
--panel:     rgba(2,10,10,0.75);
--line:      rgba(127,227,196,0.25);
--line-soft: rgba(127,227,196,0.15);
--accent:    #7fe3c4;   /* labels, links, primary button bg */
--accent-hi: #b8f5e2;   /* link hover */
--on-accent: #02140f;
--text:      #cfe7df;
--text-hi:   #eafff8;   /* h1, card titles */
--text-2:    #b5cfc7;   /* body secondary */
--muted:     #6f8f86;   /* HUD keys, meta */
```
Fonts: mono = JetBrains Mono 400/500 (labels, HUD, headings, buttons); sans = Noto Sans JP 400/500 (body). Sizes: h1 104px desktop / 56px mobile, letter-spacing −0.02em; body 14–20px; labels 11–13px. Borders 1px, square corners (radius 0). Buttons: outlined `[ LABEL ]` style; one solid accent primary (`EXPLORE SKY`). No gradients in UI, no glassmorphism, no pills, no drop shadows, no emoji. Faint crosshair lines (meridian/horizon guides) in hero at 8–12% accent opacity.

Contrast: verify all text ≥ 4.5:1 on `--bg` and on `--panel` over the brightest expected sky (daytime!). In daytime, raise panel opacity to 0.9 automatically (CSS variable driven by sun altitude).

---

## 8. Data sources & build-time pipeline

All third-party data goes through `scripts/` at build time or `workers/data-cron` at runtime. Record licence + attribution in `docs/DATA_SOURCES.md` and the on-page credits list.

| Data | Source (`VERIFY` URLs/terms) | Licence | Pipeline |
|---|---|---|---|
| Bright stars | HYG Database v4.x (github.com/astronexus/HYG-Database) | CC BY-SA 4.0 | `build-stars.ts`: filter mag ≤ 6.5 (≈9k), output binary: Float32 x,y,z (EQJ unit), mag, B−V, pmRA, pmDec (mas/yr); + `starnames.v1.json` (proper names, Bayer/Flamsteed, HIP, spectral, distance). Target ≤ 400 KB gz. |
| Star names ja | IAU WGSN names (in HYG `proper`); Japanese names for ~top 100 bright stars: hand-curated table in repo (`src/sky/data/names-ja.json`) — `USER` may refine later | — | — |
| Milky Way | Gaia DR3-based all-sky density/colour map (e.g. ESA Gaia EDR3/DR3 sky map) or render from Gaia source counts | ESA: CC BY-SA 3.0 IGO (`VERIFY`) | `build-milkyway.ts`: produce 4096×2048 equirect in EQJ, linear HDR → KTX2 (UASTC/BasisU via `ktx` CLI or `@gltf-transform`/basis encoder). Must NOT include the bright individual stars already in HYG (subtract or use star-free map) to avoid double-drawing. |
| Gaia deep stars | CDS HiPS catalogue Gaia DR3 | per CDS/ESA terms | runtime fetch (§5.7) |
| Moon texture | NASA SVS CGI Moon Kit | public domain (NASA) | 2k colour (+ optional normal) as KTX2 |
| Ephemerides | astronomy-engine (computed) | MIT | — |
| Satellites | CelesTrak GP data, OMM JSON: groups `stations`, `visual`, `starlink`, `geo` (filter Himawari), `gnss` or `qzss` (`VERIFY` group names) | CelesTrak terms | `data-cron`: fetch each group **no more often than every 2 h** (respect their usage guidance), store in KV `SKYDATA` key `sats:{group}` with fetchedAt; site `/api/sats.json?groups=…` returns merged, `Cache-Control: public, max-age=3600`. |
| Comets | MPC `CometEls.txt` (minorplanetcenter.net/iau/MPCORB/CometEls.txt) | MPC terms | `data-cron` daily → parse to JSON (orbital elements + H, K) → KV `comets`; magnitude estimate m = H + 5log10(Δ) + 2.5K·log10(r). |
| Meteor showers | IMO Meteor Shower Calendar (yearly) | cite IMO | hand-maintained `public/data/meteor-showers.json` for the current + next year; add a CI check that fails when the file has no entries beyond today+180 d. |
| City by timezone | IANA tz zone1970.tab coordinates (tzdata) | public domain | `build-city-by-tz.ts` → `{ "Asia/Tokyo": {name, lat, lon}, … }` |

Data files are content-hashed (`*.v{n}.*` or hash in name) and served with `Cache-Control: public, max-age=31536000, immutable`. Workers Static Assets per-file limit applies (`VERIFY`, ~25 MiB); anything larger goes to R2.

---

## 9. Custom-code budget (everything else must use a library)

Allowed custom implementations: star PSF/blackbody/extinction TSL nodes; EQJ→horizontal matrix assembly from astronomy-engine outputs; HiPS tile selection/loading (thin); event search glue (conjunction/occultation sampling, pass finder loop around satellite.js); picking spatial grid; location chain; middleware. Do not write your own SGP4, ephemeris, camera controller, tweening, post-processing, or HEALPix beyond `ang2pix`/`query_disc` if no library fits.

---

## 10. Cloudflare setup

- Site Worker (Astro): bindings `SKYDATA` (KV, read), `SITEMEDIA` (R2, read), `SKYTILES` (R2, read/write; only if Gaia proxy needed). Route `sudosan.net/*` and `www.sudosan.net/*` (www → apex 301).
- `workers/data-cron`: Cron Triggers `0 */2 * * *` (satellites) and `17 3 * * *` (comets); binding `SKYDATA` (write). Handle fetch failures by keeping last good value; log with Workers Logs.
- Middleware: read `context.locals.runtime.cf` (`VERIFY` exact path for Astro 6 adapter) → inject `{lat, lon, city, country, timezone, source:"cf"}` JSON into the page. Do not log these values.
- Redirects (301 → `/`): `/blog/*`, `/tags/*`, `/category/*`, and any other path present in the old Gatsby sitemap (`scripts/contentful-backup.ts` should also dump the old URL list to `docs/old-urls.txt` for verification). Implement via Astro `redirects` or Workers Static Assets `_redirects` (`VERIFY` which works with the adapter).
- Cloudflare Web Analytics: add the beacon snippet (or enable automatic injection if the zone is proxied) — `USER` provides token if snippet mode.
- Security headers: CSP allowing self, R2 media domain, CelesTrak/CDS only if fetched client-side (prefer server-side), Web Analytics beacon; `Permissions-Policy: geolocation=(self)`; `Referrer-Policy: strict-origin-when-cross-origin`.
- Workers plan: free plan is expected to suffice; nothing in this spec requires paid features. If Gaia proxy traffic is high, revisit.

---

## 11. Testing & acceptance

### Unit (vitest)
- Location chain precedence and fallbacks (mock inputs).
- `Accept-Language`/cookie negotiation.
- Astrometry: for 5 fixtures (observer, UTC) × 10 bright stars + Moon + Jupiter, apparent alt/az within 1′ of reference values. `USER`/`VERIFY`: generate reference values once from JPL Horizons (bodies) and Stellarium or Astropy (stars; note: astropy is a reference tool only, not a runtime dep) and commit as fixtures with their provenance.
- Blackbody LUT: B−V 0.65 → ~5800 K → near-white; B−V −0.3 → bluish; B−V 1.6 → orange.
- Event finder: known 2027 eclipses from astronomy-engine match expected dates (`VERIFY` against NASA eclipse pages).

### E2E (playwright)
- Page renders all content with JS disabled.
- With GPU disabled (`--disable-gpu`, no WebGL): footer shows `RENDERER STATIC`, fallback image visible, no console errors.
- Language: `Accept-Language: en-US` → English copy; `ja-JP` → Japanese; toggle persists.
- Explore mode: enter via button and `#sky`, `Esc` exits, focus returns to button.
- Old URLs: sample of `docs/old-urls.txt` all 301 → `/`.

### Performance budgets (mobile, Lighthouse, Slow 4G profile)
- LCP ≤ 2.0 s (content, not sky). CLS ≤ 0.02. TBT ≤ 150 ms.
- Initial JS before sky load ≤ 30 KB gz. Sky bundle (three + engine) loaded lazily; star data ≤ 400 KB gz.
- Sky ≥ 55 fps on M1 MacBook Air WebGPU; ≥ 30 fps on mid-range Android WebGL2 at tier `mid`.

### Accessibility
- All interactive elements keyboard reachable; visible focus ring (accent outline 2px).
- Canvas `aria-hidden="true"` in background mode; explore mode has a live text summary region ("南の空、高度35°。見えている明るい天体: …").
- `prefers-reduced-motion`: no intro, no scintillation, no meteors, no cursor blink, minimal re-render.

---

## 12. Phases (implement in order; each phase ends deployable)

**Phase 0 — Scaffold & safety**
- Run `scripts/contentful-backup.ts` (`USER`: Contentful space ID + CMA token, via env, never committed) → export JSON + assets → convert entries to Markdown → push to a **private** repo `USER`-specified. Produce `docs/old-urls.txt`.
- Astro 6 + Cloudflare adapter + Tailwind v4 + fonts + Biome + Vitest + Playwright + wrangler. CI (GitHub Actions): lint, typecheck, unit, e2e (static build), deploy on `main`.
- Accept: `pnpm build` and `wrangler deploy --dry-run` pass.

**Phase 1 — Content site (no sky)**
- §4 page with §6 copy, §7 tokens, works collection, language negotiation, redirects, OGP, Web Analytics, static fallback sky image as background.
- Accept: E2E content/i18n/redirect tests pass; Lighthouse budgets pass. Ship to production.

**Phase 2 — Real sky core**
- Renderer, observer chain, sim clock, HUD live values (UTC, LST, OBS), stars (HYG, blackbody, PSF, extinction, scintillation), solar system (sun, moon phase/earthshine, planets), atmosphere (SkyMesh day/twilight + night blend), horizon, Milky Way, quality tiers, intro, scroll dimming, footer PLANETS/MOON.
- Accept: astrometry fixtures pass; visual check vs Stellarium for Saitama at 3 times (day, twilight, night) — `USER` eyeball sign-off.

**Phase 3 — Satellites & events**
- data-cron Worker, `/api/sats.json`, sgp4 worker, satellite layer (ISS, Tiangong, visual, Starlink), events worker (all §5.8 types), comets API/layer, meteors, footer NEXT EVENT + time-jump.
- Accept: ISS pass predictions match Heavens-Above/NASA Spot the Station within ±1 min for one location (`VERIFY` manually); event list non-empty and correct for 2027 known events.

**Phase 4 — Explore mode**
- camera-controls, picking, info panel, time slider, GEO/QZSS markers, Gaia HiPS deep zoom, hi-res Milky Way, keyboard/a11y.
- Accept: E2E explore tests; Gaia tiles load when zoomed < 20° FOV; memory stays < 400 MB after 5 min of zooming (desktop).

**Phase 5 — SEO & agent readiness** (§14)
- robots.txt, sitemap.xml, llms.txt / llms-full.txt, Markdown negotiation on `/`, Link headers, Agent Skills index, JSON-LD, meta polish, real 404.
- Accept: E2E `seo.spec.ts` passes; after cutover, isitagentready.com scan reports level ≥ 4.

---

## 13. Open items needing the user (`USER`)
1. Avatar image (current X icon) → `public/icon.png` (and OGP composition).
2. Demo videos + posters for RingoMate, 端末格付けチェック, pic2meas; repo URLs if public.
3. Contentful space ID + CMA token (env only) and target private repo for backup.
4. Cloudflare account: zone for sudosan.net, KV/R2 creation permission, Web Analytics token.
5. Optional: Japanese star-name table review.

Ask for these only when the phase that needs them begins; build everything else first.

---

## 14. SEO & agent readiness

Decided 2026-12-02 (user). Single URL `/` and no hreflang stay as in §6.3.

- **Target**: isitagentready.com level 4 (Agent-Integrated) through an Agent Skills index. No fake auth/OAuth/Web Bot Auth/MCP to chase level 5.
- **Content Signals**: `search=yes, ai-input=yes, ai-train=yes` (robots.txt and the Markdown response header). Explicit `User-agent` groups for AI search and training crawlers, all allowed. `/api/` disallowed.
- **Files** (prerendered endpoints, one source of truth `src/data/profile.ts` + i18n + works collection, built by `src/lib/agent-markdown.ts`): `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/llms-full.txt`, `/.well-known/agent-skills/index.json` + `/.well-known/agent-skills/sudosan-profile/SKILL.md` (digest = sha256 of the served SKILL.md).
- **Markdown negotiation**: `GET /` with `Accept: text/markdown` → the page as Markdown in the negotiated language (`Content-Type: text/markdown`, `x-markdown-tokens`, `Vary: Accept, Accept-Language, Cookie`). Implemented in middleware (works on the Free plan).
- **Link header** on `/`: llms.txt, the agent-skills index, the sitemap.
- **Head**: descriptive title, description = current tagline copy, `og:locale` (+ alternate), `og:image:alt`, `twitter:creator`, apple-touch-icon, JSON-LD `@graph` (WebSite, ProfilePage, Person with `sameAs` = rel=me links and `knowsAbout` = skills, one SoftwareApplication per work).
- **404**: `src/pages/404.astro`, status 404, `noindex`. `/sitemap.xml` is no longer an old-URL redirect; `/sitemap-index.xml` and `/rss.xml` still 301 to `/`.
- **Copy**: `meta.title` = "sudosan — Freelance engineer" / "sudosan — フリーランスエンジニア"; `meta.description` describes the current About copy (supersedes the §6.1 "on-device" line, which no longer matches the About text).

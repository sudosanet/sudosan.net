# CLAUDE.md

Personal site sudosan.net. The full, locked spec is `docs/SPEC.md` — read it before any work and follow it. Do not re-open decisions in SPEC §1; out-of-scope items (§1) must not be built.

## Working rules
- Implement phases in SPEC §12 order. Finish a phase's acceptance criteria before starting the next.
- Items marked `VERIFY` in the spec: check current docs/versions and adapt without changing intent. Items marked `USER`: ask only when that phase begins; build everything else first.
- Prefer popular maintained libraries (SPEC §2). Custom code only within SPEC §9.
- Pin exact dependency versions; log them in `docs/VERSIONS.md`. three.js upgrades are deliberate, separate commits.
- Never commit secrets (Contentful token, Cloudflare tokens). Use env / `wrangler secret`.
- Never log or persist precise visitor location.
- Content must render without JS; the sky is progressive enhancement.

## Commands (create these in Phase 0)
- `pnpm dev` — Astro dev (workerd runtime)
- `pnpm build` — production build
- `pnpm check` — biome + astro check (typecheck)
- `pnpm test` — vitest
- `pnpm e2e` — playwright
- `pnpm data:stars | data:milkyway | data:tz` — build-time data pipeline
- Deploy: push to `main` → Cloudflare Workers Builds (connected to the GitHub repo; build `pnpm build`, deploy `pnpm exec wrangler deploy`). By hand: `pnpm deploy:site` (not `pnpm deploy`, which is pnpm's built-in workspace command).

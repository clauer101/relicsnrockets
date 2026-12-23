# CLAUDE.md — web frontend

3D app (three.js) bundled with Vite. **Any JS/CSS change requires `npm run build`
before deploy** — dev and prod both serve `web/dist/`, not raw source. Full build
and asset rules: `.claude/rules/frontend.md`.

## Layout

- `index.html` → `js/world/main.js` — the app; `js/world/` holds scene, controllers, state and
  the HUD (`ui/`, dock panels in `ui/overlays/`)
- `js/landing/` — signed-out landing page (login, sign-up, password reset) with its own router
- `js/rest.js` (HTTP) + `js/lib/battle_ws.js` (battle WebSocket) — all server communication
- `js/lib/` — shared utilities; all formatting goes through `js/lib/format.js`
- `photobooth/` — public scene editor at `/photobooth/` (self-contained; data generators in `photobooth/pipeline/`, see its README)
- `tools/` — developer tools (`status.html`, `database.html`, balance tuner, replay viewer)
- `scripts/` — Node build scripts, documented in `scripts/AGENTS.md`
- `e2e/` — Playwright tests (dev environment only; teardown via `globalTeardown.js`)

The backend computes all game values — never derive them in the frontend
(see root `CLAUDE.md`, Frontend Data Principle).

<p align="center"><img src="web/public/crest.svg" alt="Relics & Rockets logo" width="200"></p>

# Relics & Rockets

[![CI](https://github.com/clauer101/empire1/actions/workflows/ci.yml/badge.svg)](https://github.com/clauer101/empire1/actions/workflows/ci.yml)

A multiplayer tower-defense / empire-building game, live at
[relicsnrockets.io](https://relicsnrockets.io). Solo full-stack project: an
asyncio game server driving real-time base building, army composition, and
tower-defense combat across nine eras from the Stone Age to the Future, with a
3D browser client built on three.js and a Docker-based dual-environment
deployment pipeline.

This project was also built with Claude Code as a primary development
collaborator. The rules, skills, and permissions that make that collaboration
safe on a live production service — not just "I used an AI" — are documented
in [docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md).

![A battle between towers and attacking units](web/assets/media/landing/still_battle.webp)

▶ [Watch the trailer](web/assets/media/landing/trailer.mp4) (1:30, with sound)

## The game

- **Build and research** — grow your settlement and work through a tech tree
  spanning nine eras.
- **Defend** — lay out a hex map with towers and walls to stop every wave before
  it reaches your castle.
- **Attack** — compose armies and send them against other players.
- **Specialize** — choose a ruler, pick between exclusive epic buildings, and
  compete for artifacts.

<table>
<tr>
<td width="50%"><img src="web/assets/media/landing/still_small_base.webp" alt="Every empire starts small"><br><sub>Every empire starts small</sub></td>
<td width="50%"><img src="web/assets/media/landing/still_city_walls.webp" alt="… and grows into a walled fortress"><br><sub>… and grows into a walled fortress</sub></td>
</tr>
<tr>
<td width="50%"><img src="web/assets/media/landing/still_defense_plan.webp" alt="Tower placement along a winding path"><br><sub>Tower placement along a winding path</sub></td>
<td width="50%"><img src="web/assets/media/landing/still_topdown.webp" alt="The whole maze from above"><br><sub>The whole maze from above</sub></td>
</tr>
<tr>
<td width="50%"><img src="web/assets/media/landing/still_siege_tank.webp" alt="An army advancing through enemy towers"><br><sub>An army advancing through enemy towers</sub></td>
<td width="50%"><img src="web/assets/media/landing/still_techtree.webp" alt="The in-game tech tree"><br><sub>The in-game tech tree</sub></td>
</tr>
</table>

## Architecture

```
                        ┌────────────────────┐
   Internet ──HTTPS──>  │       nginx        │
                        │(prod: 443, dev:80) │
                        └─────────┬──────────┘
                    ┌─────────────┼─────────────┐
              /api, /ws                    everything else
                    ▼                             ▼
          ┌───────────────────┐        ┌──────────────────────┐
          │     gameserver    │        │       webserver      │
          │ asyncio + FastAPI │        │  FastAPI static host │
          │ WebSocket + REST  │        │  serves Vite build   │
          │ 1000ms game tick  │        │  (web/dist/)         │
          └────────┬──────────┘        └──────────────────────┘
                   │
          ┌────────┴───────────┐
          │ SQLite (aiosqlite) │
          │ + YAML state       │
          │ + Alembic          │
          └────────────────────┘
```

Prod and dev are two independent stacks (separate Docker Compose projects,
ports, `.env` files, and data directories), built from one Dockerfile.
`ai_players/` contains autonomous bots that play through the public REST API for
gameplay testing; their Compose services are currently disabled.

## Tech stack

- **Backend**: Python 3.12, `asyncio`, FastAPI (WebSocket + REST), Pydantic,
  aiosqlite, Alembic migrations, `structlog`
- **Frontend**: vanilla JavaScript + three.js, Vite 6 build
- **Infra**: Docker Compose, nginx, deployed behind Let's Encrypt TLS
- **Quality**: pytest + pytest-asyncio, ruff, mypy (strict), pre-commit,
  Playwright, GitHub Actions

## Engineering highlights

- **Slot-based wave spawning** — waves have a slot capacity rather than a flat
  unit count, so multi-slot critters properly consume capacity instead of
  being counted 1:1. See `battle_service._step_wave()`.
- **Effects as data** — tower effects (burn, slow, splash) live in a uniform
  `effects.*` dict in both config and models, so towers are tuned and combined
  in YAML.
- **Two clocks** — a 1000ms tick in `game_loop.py` drives the empire simulation,
  while every battle runs its own async loop whose `tick(battle, dt_ms)` takes
  the elapsed time explicitly, so tests can step combat deterministically.
- **Battle-aware deployment** — `deploy.sh` checks for in-progress battles via
  the admin API before stopping a server, so a routine deploy can't cut off a
  live fight (with explicit `-f`/`-w` overrides for when that's intentional).

## Testing & quality

```bash
.venv/bin/ruff check python_server/src/     # lint
./run_tests.sh                              # ruff + mypy + pytest
.venv/bin/pre-commit run --all-files        # ruff + mypy --strict + detect-secrets
```

- `run_tests.sh` runs Ruff, mypy, and pytest; use `--match=PATTERN`, a test
  path, `--quick`, `--cov`, `--failfast`, or `--no-lint` to narrow local runs.
- Coverage gate enforced in CI: `pytest --cov=gameserver --cov-fail-under=66`.
- mypy runs in `strict` mode across `python_server/src`.
- Playwright end-to-end smoke tests run against dev only. Teardown removes the
  fixed smoke-test user only when admin credentials are configured.
- GitHub Actions runs lint, mypy, the backend tests with coverage, and the
  frontend unit tests on every push/PR to `main` (see
  `.github/workflows/ci.yml`). Playwright and `ai_players` tests are not part of
  that workflow.

Frontend unit tests run with `cd web && npm run test:unit`. The autonomous bot suite is separate:
`cd ai_players && python -m pytest tests/`. Full test architecture, suite
boundaries, and safety limitations are documented in
[docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md).

## Deployment

Two independent Docker Compose stacks (prod/dev) sit behind one nginx config
that whitelists REST API path prefixes and forwards everything else to the
static frontend host. `deploy.sh` handles both environments:

```bash
./deploy.sh dev             # build frontend + deploy dev stack
./deploy.sh prod            # build frontend + deploy prod stack (only from main)
./deploy.sh dev stop        # save state and stop dev
./attach.sh dev             # follow dev gameserver logs
```

Every deploy tries to save the in-memory game state before stopping a
container. A prod deploy additionally archives the production data and commits
that backup to git before touching the running stack.

## AI-assisted development

`CLAUDE.md` plus scoped rules in `.claude/rules/`, four codified workflows in
`.claude/skills/`, and a layered tool-permission model form the actual
guardrails this project runs on when an AI agent is driving changes against a
service with real users and real data — including the
third-party CLI [RTK — Rust Token Killer](https://github.com/rtk-ai/rtk), which
cuts the token cost of routine shell/git operations. Full writeup:
[docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md).

## Getting started

Requires Docker, Node 20+ (via nvm), `.env.dev` (see `.env.example`), and for
the tests a Python 3.12 virtualenv in `.venv/`.

```bash
cd web && npm ci && cd ..   # once
./deploy.sh dev             # build frontend + deploy the dev stack
./attach.sh dev             # follow dev gameserver logs
./run_tests.sh              # backend lint, type check, tests
```

Both environments serve the built `web/dist/`, never raw source, so run
`./deploy.sh dev` again after any JS/CSS change.

## Repository layout

- `python_server/` — game server (engine, persistence, network, YAML configs)
- `web/` — 3D client, photobooth scene editor (`web/photobooth/`), developer
  tools (`web/tools/`), unit and Playwright tests
- `ai_players/` — autonomous bot players (dev only)
- `docs/` — project documentation, indexed in [docs/README.md](docs/README.md)
- `scripts/` — balance/analysis utilities
- `data/{prod,dev}/` — persisted state and SQLite DB per environment

## Documentation

- Full doc index: [docs/README.md](docs/README.md)
- AI-assisted workflow: [docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md)
- Claude Code guidance: [CLAUDE.md](CLAUDE.md)

## License

Proprietary. This repository is shared publicly for portfolio and code-review
purposes only — no license is granted for reuse, modification, or
redistribution.

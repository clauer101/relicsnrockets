#!/usr/bin/env python3
"""
FastAPI server for serving the E3 web client.

Serves static files with proper cache control headers for development.
Much faster and more robust than SimpleHTTPServer.

Usage:
    python3 fastapi_server.py [--port 8000] [--host 0.0.0.0] [--no-cache]
"""

import argparse
import asyncio
import json
import logging
import logging.handlers
import mimetypes
import os
import re
import sys
from pathlib import Path

import yaml
from fastapi import FastAPI, Request, Body
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse, HTMLResponse, RedirectResponse
from starlette.datastructures import MutableHeaders
import uvicorn

# The slim container image has no system mime.types entry for 3D models.
mimetypes.add_type("model/gltf-binary", ".glb")

# Site config — env-driven, defaults to localhost for dev
_SITE_URL = os.environ.get("SITE_URL", "http://localhost:8000").rstrip("/")
_SITE_NAME = os.environ.get("SITE_NAME", "Relics & Rockets")

def _config_dir() -> Path:
    # Local dev: repo/web/ → repo/python_server/config/
    local = Path(__file__).parent.parent / "python_server" / "config"
    if local.is_dir():
        return local
    # Docker: /app/web/ → /app/config/
    return Path(__file__).parent.parent / "config"

_CONFIG_DIR = _config_dir()

AI_WAVES_PATH    = _CONFIG_DIR / "ai_waves.yaml"
GAME_CONFIG_PATH = _CONFIG_DIR / "game.yaml"
BUILDINGS_PATH   = _CONFIG_DIR / "buildings.yaml"
KNOWLEDGE_PATH   = _CONFIG_DIR / "knowledge.yaml"
CRITTERS_PATH    = _CONFIG_DIR / "critters.yaml"
STRUCTURES_PATH  = _CONFIG_DIR / "structures.yaml"

_ITEM_IID_RE = re.compile(r'^([A-Z][A-Z0-9_]+):')

# ERA_PATTERNS kept only for ai_waves.yaml which has no per-entry era fields
_ERA_PATTERNS = [
    ("stone",        re.compile(r'#\s+STONE_AGE')),
    ("neolithic",    re.compile(r'#\s+NEOLITHIC')),
    ("bronze",       re.compile(r'#\s+BRONZE_AGE')),
    ("iron",         re.compile(r'#\s+IRON_AGE')),
    ("medieval",     re.compile(r'#\s+MEDIEVAL')),
    ("renaissance",  re.compile(r'#\s+RENAISSANCE')),
    ("industrial",   re.compile(r'#\s+INDUSTRIAL')),
    ("modern",       re.compile(r'#\s+MODERN')),
    ("future",       re.compile(r'#\s+FUTURE')),
]

_ERA_INFO = {
    "stone":        "Effort 20 – 1.500",
    "neolithic":    "Effort 800 – 7.500",
    "bronze":       "Effort 2.500 – 8.000",
    "iron":         "Effort 8.000 – 30.000",
    "medieval":     "Effort 28.000 – 130.000",
    "renaissance":  "Effort 100.000 – 500.000",
    "industrial":   "Effort 500.000 – 2.000.000",
    "modern":       "Effort 2.000.000 – 5.300.000",
    "future":       "Effort 40.000.000 – 100.000.000",
}

_ERA_ORDER = list(_ERA_INFO.keys())


def _parse_ai_waves():
    """Read ai_waves.yaml, annotate each wave with its era."""
    raw = AI_WAVES_PATH.read_text(encoding="utf-8")
    data = yaml.safe_load(raw)
    waves = data.get("armies", [])

    current_era = "stone"
    wave_eras: list[str] = []
    for line in raw.split("\n"):
        for era_name, pattern in _ERA_PATTERNS:
            if pattern.search(line):
                current_era = era_name
                break
        if line.strip().startswith("- name:"):
            wave_eras.append(current_era)

    result = []
    for i, wave in enumerate(waves):
        era = wave_eras[i] if i < len(wave_eras) else "stone"
        result.append({**wave, "era": era})
    return result


def _parse_yaml_era_groups(path: Path) -> dict[str, list[str]]:
    """Build {era_name: [iid, ...]} from explicit era: fields in a YAML file."""
    result: dict[str, list[str]] = {era: [] for era in _ERA_ORDER}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    for iid, item in data.items():
        if not isinstance(item, dict):
            continue
        era = item.get("era", _ERA_ORDER[0])
        if era in result:
            result[era].append(iid)
    return result


def _parse_era_items() -> dict:
    """Return {era_name: [iid, ...]} from buildings.yaml + knowledge.yaml."""
    result: dict[str, list[str]] = {era: [] for era in _ERA_ORDER}
    for path in (BUILDINGS_PATH, KNOWLEDGE_PATH):
        for era, iids in _parse_yaml_era_groups(path).items():
            result[era].extend(iids)
    return result


def _build_era_map_static() -> dict:
    """Return the static parts of the era map (no async required)."""
    critters_by_era = _parse_yaml_era_groups(CRITTERS_PATH)
    structures_by_era = _parse_yaml_era_groups(STRUCTURES_PATH)
    bk: dict[str, list[str]] = {era: [] for era in _ERA_ORDER}
    for path in (BUILDINGS_PATH, KNOWLEDGE_PATH):
        for era, iids in _parse_yaml_era_groups(path).items():
            bk[era].extend(iids)
    return {
        "eras": _ERA_ORDER,
        "info": _ERA_INFO,
        "critters": critters_by_era,
        "structures": structures_by_era,
        "buildings_knowledge": bk,
    }


def _write_ai_waves(waves_with_era: list[dict]) -> str:
    """Serialize waves back to YAML preserving era comment headers."""
    header = (
        "# ============================================================\n"
        "# AI Hardcoded Wave Definitions\n"
        "# ============================================================\n"
        "# Each entry defines an army the AI will send when the\n"
        "# defender matches ALL trigger conditions.\n"
        "#\n"
        "# Entries are evaluated IN ORDER.  The LAST matching entry\n"
        "# wins  (most-specific entries should go last).\n"
        "# If no entry matches, the adaptive heuristic is used.\n"
        "#\n"
        "# ── Trigger fields (all optional, default = always true) ────\n"
        "#   items:    list of building/knowledge IIDs that must ALL be\n"
        "#             completed by the defender (remaining_effort == 0)\n"
        "#   citizen:  defender must have at least this many citizens\n"
        "#\n"
        "# ── Wave fields ─────────────────────────────────────────────\n"
        "#   critter:  critter IID (matched case-insensitively)\n"
        "#   slots:    number of critters in this wave\n"
        "#\n"
        "# ── Optional top-level fields ───────────────────────────────\n"
        "#   travel_time: travel duration in seconds before the attack\n"
        "#                arrives (overrides ai_travel_seconds from\n"
        "#                game.yaml).  Omit to use the default.\n"
        "#\n"
        "# ── Progression overview ────────────────────────────────────\n"
        "#   Stone Age      →  SLAVE / WARRIOR / SCOUT\n"
        "#   Neolithic      →  CLUBMAN / SCOUT / WARRIOR\n"
        "#   Bronze Age     →  BOWMAN / SWORDMAN / CHARIOT\n"
        "#   Iron Age       →  PIKENEER / HORSEMAN_FAST / LEGIONARY\n"
        "#   Medieval       →  CRUSADER / KNIGHT / SAMURAI / SIEGE_RAM\n"
        "#   Renaissance    →  NINJA / MUSKETEER / DRAGOONER\n"
        "#   Industrial     →  SOLDIER / MOTORBIKE / SMALL_TANK / SIEGE_TANK\n"
        "#   Modern         →  SPECOPS / HELI\n"
        "#   Future         →  MECH_WARRIOR\n"
        "# ============================================================\n"
        "\n"
        "armies:\n"
    )

    # Group by era, preserving insertion order
    groups: dict[str, list] = {}
    for w in waves_with_era:
        era = w.get("era", "stone")
        groups.setdefault(era, []).append(w)

    # Map lowercase English era keys → YAML comment markers used in ai_waves.yaml
    _ERA_COMMENT_KEY = {
        "stone": "STONE_AGE", "neolithic": "NEOLITHIC", "bronze": "BRONZE_AGE",
        "iron": "IRON_AGE", "medieval": "MEDIEVAL", "renaissance": "RENAISSANCE",
        "industrial": "INDUSTRIAL", "modern": "MODERN", "future": "FUTURE",
    }

    lines = [header]
    for era in _ERA_ORDER:
        if era not in groups:
            continue
        info = _ERA_INFO.get(era, "")
        comment_key = _ERA_COMMENT_KEY.get(era, era.upper())
        lines.append(f"  # {'─' * 58}")
        lines.append(f"  #   {comment_key}  ({info})")
        lines.append(f"  # {'─' * 58}")
        lines.append("")
        for w in groups[era]:
            lines.append(f"  - name: {json.dumps(w['name'], ensure_ascii=False)}")
            if "travel_time" in w:
                lines.append(f"    travel_time: {int(w['travel_time'])}")
            if "trigger" in w:
                trig = w["trigger"]
                lines.append("    trigger:")
                if "items" in trig:
                    items_str = ", ".join(trig["items"])
                    lines.append(f"      items: [{items_str}]")
                if "citizen" in trig:
                    lines.append(f"      citizen: {trig['citizen']}")
            lines.append("    waves:")
            for unit in w.get("waves", []):
                lines.append(f"      - critter: {unit['critter']}")
                lines.append(f"        slots: {unit['slots']}")
            lines.append("")
    return "\n".join(lines)

# Setup logging — rotating file + stdout
_web_fmt = logging.Formatter('%(asctime)s [%(levelname)s] %(message)s', datefmt='%H:%M:%S')
_web_root = logging.getLogger()
_web_root.setLevel(logging.INFO)
_web_file = logging.handlers.TimedRotatingFileHandler(
    "webserver.log", when="midnight", backupCount=14, utc=True, encoding="utf-8"
)
_web_file.setFormatter(_web_fmt)
_web_root.addHandler(_web_file)
_web_stream = logging.StreamHandler()
_web_stream.setFormatter(_web_fmt)
_web_root.addHandler(_web_stream)
log = logging.getLogger(__name__)

# Determine the web directory (where this script is located)
WEB_DIR = Path(__file__).parent.resolve()

# In BUILD_MODE=production, serve the Vite-bundled dist/ instead of raw sources.
# Dev mode (default) serves raw files so hot-reload works without a build step.
_BUILD_MODE = os.environ.get("BUILD_MODE", "dev")
_SERVE_DIR = WEB_DIR / "dist" if _BUILD_MODE == "production" else WEB_DIR

# Which app `/` serves. "world" = new 3D app at `/`, classic app at `/classic`
# (dev only, see tasks/3D_MAP_MIGRATION.md). Default "classic": `/` is the classic
# app and the 3D app is not reachable at all.
_APP_SHELL = os.environ.get("APP_SHELL", "classic")

# Global flag for cache control (set by main() before app starts)
NO_CACHE = False


_IMAGE_EXTS = frozenset({".webp", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".avif"})
_MODEL_PATH_PREFIXES = ("/assets/3d_high/", "/assets/3d_low/", "/assets/3d_far/", "/assets/3d_meta/")


class SmartCacheASGIMiddleware:
    """Images get long-lived caching; HTML/JS/CSS are always revalidated."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        ext = os.path.splitext(path)[1].lower()
        is_image = ext in _IMAGE_EXTS
        # 3D models (glb/gltf/bin/ktx2) are large and rarely change: cache them
        # in the browser so reloads don't re-download them.
        is_model = path.startswith(_MODEL_PATH_PREFIXES)

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if message["status"] >= 400:
                    # Never cache errors: a model that is missing for a moment would stay
                    # missing in the browser for a week.
                    headers["Cache-Control"] = "no-store"
                elif is_model:
                    # Long browser cache; ETag/Last-Modified stay so a later revalidation still works.
                    headers["Cache-Control"] = "public, max-age=604800"
                    for h in ("pragma", "expires"):
                        if h in headers:
                            del headers[h]
                elif is_image:
                    # Images rarely change — cache for one week.
                    headers["Cache-Control"] = "public, max-age=604800"
                elif ext in (".html", "") or not ext:
                    # HTML and directory responses: never cache — always fetch fresh.
                    headers["Cache-Control"] = "no-store"
                    for h in ("pragma", "expires", "etag", "last-modified"):
                        if h in headers:
                            del headers[h]
                else:
                    # JS / CSS: revalidate via ETag (hashed filenames mean 304 is fast).
                    headers["Cache-Control"] = "no-cache"
                    for h in ("pragma", "expires"):
                        if h in headers:
                            del headers[h]

            await send(message)

        await self.app(scope, receive, send_wrapper)


class NoCacheStaticFiles(StaticFiles):
    """StaticFiles subclass — caching is handled by SmartCacheASGIMiddleware."""
    pass


# Create FastAPI app
app = FastAPI(title="E3 Web Client", version="1.0.0")


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {"status": "ok", "service": "E3 Web Client"}



@app.get("/api/effect-keys")
async def get_effect_keys():
    """Return all known empire effect keys with icon, label, and description."""
    from gameserver.engine.effect_keys import EMPIRE_EFFECT_KEYS
    return JSONResponse({"effect_keys": [
        {"key": k, "icon": icon, "label": label, "description": desc}
        for k, icon, label, desc in EMPIRE_EFFECT_KEYS
    ]})


@app.get("/api/ai-waves")
async def get_ai_waves():
    """Return all AI wave definitions annotated with era."""
    try:
        waves = _parse_ai_waves()
        return JSONResponse({"waves": waves})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.get("/api/era-items")
async def get_era_items():
    """Return all building/knowledge IIDs grouped by era."""
    try:
        return JSONResponse({"eras": _parse_era_items()})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.get("/api/era-map")
async def get_era_map():
    """Return era order + item IIDs per era for all YAML categories."""
    try:
        return JSONResponse(_build_era_map_static())
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/ai-waves")
async def save_ai_waves(request: Request):
    """Save updated AI wave definitions back to the YAML file."""
    try:
        body = await request.json()
        waves = body.get("waves", [])
        yaml_text = _write_ai_waves(waves)
        AI_WAVES_PATH.write_text(yaml_text, encoding="utf-8")
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.get("/api/prices")
async def get_prices():
    """Return the prices section from game.yaml."""
    try:
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        return JSONResponse(raw.get("prices", {}))
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/prices")
async def save_prices(request: Request):
    """Update the prices section in game.yaml (patch only the prices block)."""
    try:
        prices = await request.json()
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        raw["prices"] = prices
        # Dump back preserving order — use yaml.dump with default_flow_style=False
        GAME_CONFIG_PATH.write_text(
            yaml.dump(raw, default_flow_style=False, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.get("/api/ruler-level-curve")
async def get_ruler_level_curve():
    """Return the ruler_level_curve section from game.yaml."""
    try:
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        return JSONResponse(raw.get("ruler_level_curve", {}))
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/ruler-level-curve")
async def save_ruler_level_curve(request: Request):
    """Update the ruler_level_curve section in game.yaml (patch only that block)."""
    try:
        curve = await request.json()
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        raw["ruler_level_curve"] = curve
        GAME_CONFIG_PATH.write_text(
            yaml.dump(raw, default_flow_style=False, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.get("/api/ai-generator")
async def get_ai_generator():
    """Return the ai_generator section from game.yaml, keyed by lowercase English era keys."""
    try:
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        return JSONResponse(raw.get("ai_generator", {}))
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/ai-generator")
async def save_ai_generator(request: Request):
    """Update the ai_generator section in game.yaml."""
    try:
        data = await request.json()
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        raw["ai_generator"] = data
        GAME_CONFIG_PATH.write_text(
            yaml.dump(raw, default_flow_style=False, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.get("/api/barbarians-aggressiveness")
async def get_barbarians_aggressiveness():
    try:
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        return JSONResponse(raw.get("barbarians_aggressiveness", {}))
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/barbarians-aggressiveness")
async def save_barbarians_aggressiveness(request: Request):
    try:
        data = await request.json()
        raw = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
        raw["barbarians_aggressiveness"] = data
        GAME_CONFIG_PATH.write_text(
            yaml.dump(raw, default_flow_style=False, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


# ── Army generation ───────────────────────────────────────────────────────────

import sys as _sys
_sys.path.insert(0, str(Path(__file__).parent.parent / "python_server" / "src"))
from gameserver.util.army_generator import (
    generate_army as _gen_army,
    parse_critter_era_groups as _parse_critter_era_groups,
    parse_slot_by_iid as _parse_slot_by_iid,
    parse_boss_iids as _parse_boss_iids,
)


def _generate_army(era: str, seed: int) -> dict:
    """Generate an AI army for *era* (lowercase English era key) using the shared generator."""
    raw_cfg = yaml.safe_load(GAME_CONFIG_PATH.read_text(encoding="utf-8")) or {}
    ai_generator_cfg = raw_cfg.get("ai_generator", {})
    critter_era_groups = _parse_critter_era_groups(CRITTERS_PATH)
    slot_by_iid = _parse_slot_by_iid(CRITTERS_PATH)
    result = _gen_army(
        era_internal=era,
        ai_generator_cfg=ai_generator_cfg,
        critter_era_groups=critter_era_groups,
        slot_by_iid=slot_by_iid,
        seed=seed,
        boss_iids=_parse_boss_iids(CRITTERS_PATH),
    )
    return {"era": era, "seed": seed, "name": result["name"], "waves": result["waves"]}


@app.get("/api/ai-generator/generate")
async def generate_ai_army(era: str, seed: int):
    """Generate an AI army for the given era and seed."""
    try:
        return JSONResponse(_generate_army(era, seed))
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


def _parse_items_full(path: Path) -> list[dict]:
    """Parse buildings/knowledge YAML → list of items annotated with era."""
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    result = []
    for iid, item in data.items():
        if not isinstance(item, dict):
            continue
        result.append({
            "iid": iid,
            "era": item.get("era", "stone"),
            "name": item.get("name", iid),
            "effort": item.get("effort", 0),
            "costs": item.get("costs", {}),
            "requirements": item.get("requirements", []),
            "effects": item.get("effects", {}),
        })
    return result


def _save_efforts(path: Path, updates: dict) -> None:
    """Patch effort values in a YAML file, preserving all comments."""
    lines = path.read_text(encoding="utf-8").split("\n")
    result = []
    current_iid = None
    effort_done = False
    for line in lines:
        m = _ITEM_IID_RE.match(line)
        if m:
            current_iid = m.group(1)
            effort_done = False
            result.append(line)
            continue
        if current_iid in updates and not effort_done:
            em = re.match(r'^(\s+effort:\s*)\d+(.*)', line)
            if em:
                line = f"{em.group(1)}{int(updates[current_iid])}{em.group(2)}"
                effort_done = True
        result.append(line)
    path.write_text("\n".join(result), encoding="utf-8")


@app.get("/api/buildings")
async def get_buildings():
    return JSONResponse(_parse_items_full(BUILDINGS_PATH))


@app.get("/api/knowledge")
async def get_knowledge():
    return JSONResponse(_parse_items_full(KNOWLEDGE_PATH))


@app.post("/api/buildings")
async def save_buildings(request: Request):
    try:
        updates = await request.json()  # {iid: effort, ...}
        _save_efforts(BUILDINGS_PATH, updates)
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/knowledge")
async def save_knowledge(request: Request):
    try:
        updates = await request.json()
        _save_efforts(KNOWLEDGE_PATH, updates)
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


def _save_gold_costs(path: Path, updates: dict) -> None:
    """Patch gold cost values in a YAML file, preserving all comments.
    updates: {iid: gold_value, ...}
    Handles both inline `costs: {gold: N}` and block-style costs sections.
    """
    lines = path.read_text(encoding="utf-8").split("\n")
    result = []
    current_iid = None
    in_costs = False
    for line in lines:
        m = _ITEM_IID_RE.match(line)
        if m:
            current_iid = m.group(1)
            in_costs = False
            result.append(line)
            continue
        if current_iid in updates:
            # Inline: costs: {gold: 123}
            im = re.match(r'^(\s+costs:\s*\{(?:[^}]*,\s*)?gold:\s*)\d+(\s*(?:,\s*[^}]*)?\}.*)', line)
            if im:
                line = f"{im.group(1)}{int(updates[current_iid])}{im.group(2)}"
                result.append(line)
                continue
            # Inline costs with only gold: costs: {gold: 123}
            im2 = re.match(r'^(\s+costs:\s*\{gold:\s*)\d+(\}.*)', line)
            if im2:
                line = f"{im2.group(1)}{int(updates[current_iid])}{im2.group(2)}"
                result.append(line)
                continue
            # Block-style: detect `costs:` line
            if re.match(r'^\s+costs:\s*$', line):
                in_costs = True
                result.append(line)
                continue
            # Block-style gold line inside costs block
            if in_costs:
                gm = re.match(r'^(\s+gold:\s*)\d+(.*)', line)
                if gm:
                    line = f"{gm.group(1)}{int(updates[current_iid])}{gm.group(2)}"
                    in_costs = False
                    result.append(line)
                    continue
                # leaving costs block if indent drops
                if re.match(r'^\s{0,4}\S', line):
                    in_costs = False
        result.append(line)
    path.write_text("\n".join(result), encoding="utf-8")


@app.post("/api/buildings-gold")
async def save_buildings_gold(request: Request):
    try:
        updates = await request.json()  # {iid: gold, ...}
        _save_gold_costs(BUILDINGS_PATH, updates)
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/knowledge-gold")
async def save_knowledge_gold(request: Request):
    try:
        updates = await request.json()  # {iid: gold, ...}
        _save_gold_costs(KNOWLEDGE_PATH, updates)
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/structure-gold")
async def save_structure_gold(request: Request):
    try:
        updates = await request.json()  # {iid: gold, ...}
        _save_gold_costs(STRUCTURES_PATH, updates)
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


_SPRITE_EXTS = [".png", ".webp", ".jpg"]


def _resolve_sprite(animation: str) -> str:
    """Given an animation folder path, find the actual sprite file with extension."""
    if not animation:
        return ""
    folder = animation.lstrip("/")
    name = folder.split("/")[-1]
    for ext in _SPRITE_EXTS:
        candidate = WEB_DIR / folder / (name + ext)
        if candidate.exists():
            return f"{folder}/{name}{ext}"
    return f"{folder}/{name}.png"  # fallback


def _parse_critters(path: Path) -> list[dict]:
    """Parse critters.yaml → list of critter stats annotated with era."""
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    result = []
    for iid, item in data.items():
        if not isinstance(item, dict):
            continue
        animation = item.get("animation", "")
        result.append({
            "iid": iid, "era": item.get("era", "stone"),
            "name": item.get("name", iid),
            "speed": item.get("speed", 0), "health": item.get("health", 1),
            "value": item.get("value", 0), "damage": item.get("damage", 1),
            "armour": item.get("armour", 0), "slots": item.get("slots", 1),
            "time_between": item.get("time_between", 2000),
            "is_boss": item.get("is_boss", False),
            "scale": item.get("scale_factor", 1),
            "requirements": item.get("requirements", []),
            "animation": animation,
            "sprite": _resolve_sprite(animation),
            "spawn_on_death": item.get("spawn_on_death") or {},
            "critter_type": item.get("critter_type", ""),
        })
    return result


def _parse_structures(path: Path) -> list[dict]:
    """Parse structures.yaml → list of tower stats annotated with era."""
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    result = []
    for iid, item in data.items():
        if not isinstance(item, dict):
            continue
        result.append({
            "iid": iid, "era": item.get("era", "stone"),
            "name": item.get("name", iid),
            "damage": item.get("damage", 0), "range": item.get("range", 1),
            "reload_time": item.get("reload_time", 2000),
            "shot_speed": item.get("shot_speed", 1),
            "shot_type": item.get("shot_type", "normal"),
            "effects": item.get("effects") or {},
            "sprite": item.get("sprite", ""),
            "costs": item.get("costs", {}),
            "requirements": item.get("requirements", []),
            "tower_type": item.get("tower_type", ""),
        })
    return result


@app.get("/api/critter-stats")
async def get_critter_stats():
    return JSONResponse(_parse_critters(CRITTERS_PATH))


def _patch_yaml_inplace(path: Path, changes: dict) -> None:
    """Update YAML scalar values in-place, preserving comments and formatting.

    changes = { TOP_LEVEL_KEY: { field: new_value, ... } }
    Dot-notation supported for nested fields (e.g. 'costs.gold').
    Only the value portion of matching lines is replaced; all other content
    (comments, blank lines, era blocks) is left untouched.
    """
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)

    # Locate top-level key start lines (e.g. "SLAVE:", "BASIC_TOWER:")
    key_re = re.compile(r'^([A-Z][A-Z0-9_]*):\s*(?:#.*)?$')
    key_positions: dict[str, int] = {}
    for i, line in enumerate(lines):
        m = key_re.match(line.rstrip("\r\n"))
        if m:
            key_positions[m.group(1)] = i

    sorted_positions = sorted(key_positions.values())

    def block_end(start: int) -> int:
        for pos in sorted_positions:
            if pos > start:
                return pos
        return len(lines)

    def fmt(v) -> str:
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, int):
            return str(v)
        if isinstance(v, float):
            return str(int(v)) if v == int(v) else f"{v:.10g}"
        return str(v)

    for iid, fields in changes.items():
        if iid not in key_positions:
            continue
        start = key_positions[iid]
        end   = block_end(start)

        for field, value in fields.items():
            if '.' in field:
                # Dot-notation: update a key inside an inline dict on one line
                # e.g. "effects.burn_dps" → matches "  effects: {...burn_dps: OLD...}"
                parent, child = field.split('.', 1)
                dot_re = re.compile(
                    r'^(\s+' + re.escape(parent) + r':\s*\{[^}]*\b'
                    + re.escape(child) + r':\s*)([^,}]+)(.*)$'
                )
                for j in range(start + 1, end):
                    m = dot_re.match(lines[j].rstrip("\r\n"))
                    if m:
                        eol = "\n" if lines[j].endswith("\n") else ""
                        lines[j] = m.group(1) + fmt(value) + m.group(3) + eol
                        break
                continue
            field_re = re.compile(
                r'^(\s+' + re.escape(field) + r':\s*).*$'
            )
            for j in range(start + 1, end):
                m = field_re.match(lines[j].rstrip("\r\n"))
                if m:
                    eol = "\n" if lines[j].endswith("\n") else ""
                    lines[j] = m.group(1) + fmt(value) + eol
                    break

    path.write_text("".join(lines), encoding="utf-8")


@app.patch("/api/critter-stats")
async def patch_critter_stats(changes: dict = Body(...)):
    """Update critters.yaml in-place. Body: { IID: { field: value } }"""
    _patch_yaml_inplace(CRITTERS_PATH, changes)
    return {"ok": True}


def _set_era_field_in_yaml(path: Path, iid: str, era: str) -> None:
    """Add or update the `era:` field for a critter entry in YAML.

    If the field already exists in the block, replaces it.
    Otherwise inserts it as the first indented field after the IID: line.
    """
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    key_re = re.compile(r'^([A-Z][A-Z0-9_]*):\s*(?:#.*)?$')

    # Find start of IID block and end of block
    start = None
    next_start = None
    for i, line in enumerate(lines):
        m = key_re.match(line.rstrip("\r\n"))
        if m:
            if m.group(1) == iid:
                start = i
            elif start is not None:
                next_start = i
                break
    if start is None:
        return
    end = next_start if next_start is not None else len(lines)

    era_re = re.compile(r'^(\s+era:\s*).*$')
    for j in range(start + 1, end):
        m = era_re.match(lines[j].rstrip("\r\n"))
        if m:
            eol = "\n" if lines[j].endswith("\n") else ""
            lines[j] = m.group(1) + era + eol
            path.write_text("".join(lines), encoding="utf-8")
            return

    # Field not found — insert after IID: line
    indent = "  "
    eol = "\n" if lines[start].endswith("\n") else ""
    lines.insert(start + 1, f"{indent}era: {era}\n")
    path.write_text("".join(lines), encoding="utf-8")


@app.patch("/api/critter-era")
async def patch_critter_era(changes: dict = Body(...)):
    """Set era for critters. Body: { IID: 'iron', ... }"""
    for iid, era in changes.items():
        _set_era_field_in_yaml(CRITTERS_PATH, str(iid), str(era))
    return {"ok": True}


def _set_string_field_in_yaml(path: Path, iid: str, field: str, value: str) -> None:
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    key_re = re.compile(r'^([A-Z][A-Z0-9_]*):\s*(?:#.*)?$')
    start = None
    next_start = None
    for i, line in enumerate(lines):
        m = key_re.match(line.rstrip("\r\n"))
        if m:
            if m.group(1) == iid:
                start = i
            elif start is not None:
                next_start = i
                break
    if start is None:
        return
    end = next_start if next_start is not None else len(lines)
    field_re = re.compile(r'^(\s+' + re.escape(field) + r':\s*).*$')
    for j in range(start + 1, end):
        m = field_re.match(lines[j].rstrip("\r\n"))
        if m:
            eol = "\n" if lines[j].endswith("\n") else ""
            lines[j] = m.group(1) + value + eol
            path.write_text("".join(lines), encoding="utf-8")
            return
    lines.insert(start + 1, f"  {field}: {value}\n")
    path.write_text("".join(lines), encoding="utf-8")


@app.patch("/api/item-type")
async def patch_item_type(body: dict = Body(...)):
    """Set critter_type or tower_type. Body: { IID: { item_kind: 'critter'|'tower', type_value: str } }"""
    for iid, info in body.items():
        kind = info.get("item_kind", "")
        value = str(info.get("type_value", ""))
        if kind == "critter":
            _set_string_field_in_yaml(CRITTERS_PATH, str(iid), "critter_type", value)
        elif kind == "tower":
            _set_string_field_in_yaml(STRUCTURES_PATH, str(iid), "tower_type", value)
    return {"ok": True}


@app.get("/api/structure-stats")
async def get_structure_stats():
    return JSONResponse(_parse_structures(STRUCTURES_PATH))


@app.patch("/api/structure-stats")
async def patch_structure_stats(changes: dict = Body(...)):
    """Update structures.yaml in-place. Body: { IID: { field: value } }"""
    _patch_yaml_inplace(STRUCTURES_PATH, changes)
    return {"ok": True}


def _fmt_yaml(v) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    if isinstance(v, (int, float)):
        return f"{v:.10g}"
    return str(v)


def _add_effect_to_yaml(path: Path, iid: str, eff_key: str, value) -> bool:
    """Add a new effect key/value to an item's effects block in a YAML file."""
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    key_re = re.compile(r'^([A-Z][A-Z0-9_]*):\s*(?:#.*)?$')
    key_positions: dict[str, int] = {}
    for i, line in enumerate(lines):
        m = key_re.match(line.rstrip("\r\n"))
        if m:
            key_positions[m.group(1)] = i
    if iid not in key_positions:
        return False
    start = key_positions[iid]
    sorted_pos = sorted(key_positions.values())
    end = next((p for p in sorted_pos if p > start), len(lines))
    new_line = f"    {eff_key}: {_fmt_yaml(value)}\n"
    effects_idx: int | None = None
    for j in range(start + 1, end):
        if re.match(r'^\s{2}effects:', lines[j]):
            effects_idx = j
            break
    if effects_idx is None:
        lines.insert(end, new_line)
        lines.insert(end, "  effects:\n")
    else:
        if re.match(r'^\s{2}effects:\s*(\{[^}]*\})?\s*$', lines[effects_idx].rstrip('\r\n')):
            lines[effects_idx] = "  effects:\n"
        insert_at = effects_idx
        for j in range(effects_idx + 1, end):
            ln = lines[j]
            if ln.startswith("    ") and not ln.lstrip().startswith("#"):
                insert_at = j
            elif not ln.strip():
                continue
            else:
                break
        lines.insert(insert_at + 1, new_line)
    path.write_text("".join(lines), encoding="utf-8")
    return True


def _remove_effect_from_yaml(path: Path, iid: str, eff_key: str) -> bool:
    """Remove an effect key from an item's effects block in a YAML file."""
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    key_re = re.compile(r'^([A-Z][A-Z0-9_]*):\s*(?:#.*)?$')
    key_positions: dict[str, int] = {}
    for i, line in enumerate(lines):
        m = key_re.match(line.rstrip("\r\n"))
        if m:
            key_positions[m.group(1)] = i
    if iid not in key_positions:
        return False
    start = key_positions[iid]
    sorted_pos = sorted(key_positions.values())
    end = next((p for p in sorted_pos if p > start), len(lines))
    eff_re = re.compile(r'^\s{4}' + re.escape(eff_key) + r':\s')
    effects_header_re = re.compile(r'^(\s{2}effects:)\s*$')
    for j in range(start + 1, end):
        if eff_re.match(lines[j]):
            del lines[j]
            # Recalculate end after deletion
            end2 = next((p for p in sorted_pos if p > start), len(lines))
            # Check if the effects block is now empty (no more indented effect lines)
            has_remaining = any(
                re.match(r'^\s{4}\S', lines[k]) for k in range(start + 1, end2)
            )
            if not has_remaining:
                # Find the effects: header line and make it effects: {}
                for k in range(start + 1, end2):
                    m = effects_header_re.match(lines[k].rstrip("\r\n"))
                    if m:
                        eol = "\n" if lines[k].endswith("\n") else ""
                        lines[k] = m.group(1) + " {}" + eol
                        break
            path.write_text("".join(lines), encoding="utf-8")
            return True
    return False


@app.patch("/api/building-effects")
async def patch_building_effects(changes: dict = Body(...)):
    """Update effect values in buildings.yaml. Body: { IID: { effect_key: value } }"""
    _patch_yaml_inplace(BUILDINGS_PATH, changes)
    return {"ok": True}


@app.patch("/api/knowledge-effects")
async def patch_knowledge_effects(changes: dict = Body(...)):
    """Update effect values in knowledge.yaml. Body: { IID: { effect_key: value } }"""
    _patch_yaml_inplace(KNOWLEDGE_PATH, changes)
    return {"ok": True}


@app.post("/api/building-effects")
async def add_building_effect(body: dict = Body(...)):
    """Add an effect key to a building. Body: {iid, effect, value}"""
    ok = _add_effect_to_yaml(BUILDINGS_PATH, body["iid"], body["effect"], body["value"])
    return JSONResponse({"ok": ok}, status_code=200 if ok else 404)


@app.post("/api/knowledge-effects")
async def add_knowledge_effect(body: dict = Body(...)):
    """Add an effect key to a knowledge item. Body: {iid, effect, value}"""
    ok = _add_effect_to_yaml(KNOWLEDGE_PATH, body["iid"], body["effect"], body["value"])
    return JSONResponse({"ok": ok}, status_code=200 if ok else 404)


@app.post("/api/building-effects/remove")
async def remove_building_effect(body: dict = Body(...)):
    """Remove an effect key from a building. Body: {iid, effect}"""
    ok = _remove_effect_from_yaml(BUILDINGS_PATH, body["iid"], body["effect"])
    return JSONResponse({"ok": ok}, status_code=200 if ok else 404)


@app.post("/api/knowledge-effects/remove")
async def remove_knowledge_effect(body: dict = Body(...)):
    """Remove an effect key from a knowledge item. Body: {iid, effect}"""
    ok = _remove_effect_from_yaml(KNOWLEDGE_PATH, body["iid"], body["effect"])
    return JSONResponse({"ok": ok}, status_code=200 if ok else 404)


def _patch_requirements_in_yaml(path: Path, iid: str, new_reqs: list[str]) -> bool:
    """Replace the requirements list for *iid* in a YAML file."""
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    key_re = re.compile(r'^([A-Z][A-Z0-9_]*):\s*(?:#.*)?$')
    key_positions: dict[str, int] = {}
    for i, line in enumerate(lines):
        m = key_re.match(line.rstrip("\r\n"))
        if m:
            key_positions[m.group(1)] = i
    if iid not in key_positions:
        return False
    start = key_positions[iid]
    sorted_pos = sorted(key_positions.values())
    end = next((p for p in sorted_pos if p > start), len(lines))
    req_re = re.compile(r'^(\s+requirements:\s*).*$')
    new_val = "[" + ", ".join(new_reqs) + "]" if new_reqs else "[]"
    for j in range(start + 1, end):
        m = req_re.match(lines[j].rstrip("\r\n"))
        if m:
            lines[j] = m.group(1) + new_val + "\n"
            path.write_text("".join(lines), encoding="utf-8")
            return True
    # requirements line not found — insert after the item key line
    indent = "  "
    lines.insert(start + 1, f"{indent}requirements: {new_val}\n")
    path.write_text("".join(lines), encoding="utf-8")
    return True


@app.patch("/api/item-requirements")
async def patch_item_requirements(body: dict = Body(...)):
    """Set requirements list for items in buildings.yaml or knowledge.yaml.
    Body: { IID: [req1, req2, ...] }  — type auto-detected from which YAML contains the IID.
    """
    results = {}
    yaml_files = [BUILDINGS_PATH, KNOWLEDGE_PATH, CRITTERS_PATH, STRUCTURES_PATH]
    raw_by_path = {p: yaml.safe_load(p.read_text(encoding="utf-8")) or {} for p in yaml_files}
    for iid, reqs in body.items():
        if not isinstance(reqs, list):
            results[iid] = "error: reqs must be a list"
            continue
        reqs = [str(r).strip().upper() for r in reqs if str(r).strip()]
        target = next((p for p, raw in raw_by_path.items() if iid in raw), None)
        if target is None:
            results[iid] = "not found"
            continue
        ok = _patch_requirements_in_yaml(target, iid, reqs)
        results[iid] = "ok" if ok else "error"
    return {"results": results}


@app.patch("/api/tower-effects/{iid}")
async def patch_tower_effects(iid: str, body: dict = Body(...)):
    """Replace the entire effects dict for a tower in structures.yaml, preserving inline comments."""
    new_effects: dict = body.get("effects", {})
    lines = STRUCTURES_PATH.read_text(encoding="utf-8").splitlines()
    iid_idx = next((i for i, ln in enumerate(lines) if ln.startswith(f"{iid}:")), None)
    if iid_idx is None:
        return JSONResponse({"error": f"'{iid}' not found"}, status_code=404)
    if new_effects:
        pairs = ", ".join(f"{k}: {v}" for k, v in new_effects.items())
        new_val = f"  effects: {{{pairs}}}"
    else:
        new_val = "  effects: {}"
    for i in range(iid_idx + 1, len(lines)):
        line = lines[i]
        if line and not line.startswith(" ") and not line.startswith("#"):
            break
        if line.lstrip().startswith("effects:"):
            rest = line[line.index("effects:"):]
            hi = rest.find("#")
            comment = ("   " + rest[hi:]) if hi != -1 else ""
            lines[i] = new_val + comment
            STRUCTURES_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
            return JSONResponse({"ok": True})
    return JSONResponse({"error": "effects line not found"}, status_code=500)


ARTIFACTS_PATH = _CONFIG_DIR / "artifacts.yaml"


@app.get("/api/artifacts")
async def get_artifacts():
    """Return all artifacts from artifacts.yaml."""
    try:
        raw = yaml.safe_load(ARTIFACTS_PATH.read_text(encoding="utf-8")) or {}
        result = []
        for iid, data in raw.items():
            if isinstance(data, dict):
                result.append({
                    "iid": iid,
                    "name": data.get("name", ""),
                    "image": data.get("image", ""),
                    "description": data.get("description", ""),
                    "type": data.get("type", ""),
                    "effects": data.get("effects") or {},
                })
        return JSONResponse(result)
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/artifacts")
async def save_artifacts(request: Request):
    """Save full artifacts list to artifacts.yaml."""
    try:
        items = await request.json()
        raw = {}
        for item in items:
            iid = item["iid"].strip().upper().replace(" ", "_")
            raw[iid] = {
                "name": item.get("name", ""),
                "image": item.get("image", ""),
                "description": item.get("description", ""),
                "type": item.get("type", ""),
                "effects": item.get("effects") or {},
            }
        header = "# Artifact definitions (collectible passive effect items)\n# effects: passive bonuses while the artifact is owned\n# description: flavour text\n\n"
        body = yaml.dump(raw, default_flow_style=False, allow_unicode=True, sort_keys=False)
        ARTIFACTS_PATH.write_text(header + body, encoding="utf-8")
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


RULERS_PATH = _CONFIG_DIR / "rulers.yaml"


@app.get("/api/backups")
async def get_backups():
    """Return metadata for all backup slots (hourly + daily) for prod and dev."""
    import sqlite3
    import re

    def _yaml_empire_count(path: Path) -> int | None:
        try:
            text = path.read_text(encoding="utf-8")
            return len(re.findall(r"^- uid:", text, re.MULTILINE))
        except Exception:
            return None

    def _db_user_count(path: Path) -> int | None:
        try:
            conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
            count = conn.execute("SELECT COUNT(*) FROM users WHERE uid > 0").fetchone()[0]
            conn.close()
            return count
        except Exception:
            return None

    def _mtime(path: Path) -> str | None:
        try:
            import datetime
            ts = path.stat().st_mtime
            return datetime.datetime.utcfromtimestamp(ts).strftime("%Y-%m-%d %H:%M UTC")
        except Exception:
            return None

    def _scan_dir(states_dir: Path, prefix: str, slots: list[str]) -> list[dict]:
        results = []
        for slot in slots:
            db_path   = states_dir / f"gameserver_{slot}.db"
            yaml_path = states_dir / f"state_{slot}.yaml"
            db_exists   = db_path.exists()
            yaml_exists = yaml_path.exists()
            db_mtime   = _mtime(db_path)   if db_exists   else None
            yaml_mtime = _mtime(yaml_path) if yaml_exists else None
            db_users   = _db_user_count(db_path)   if db_exists   else None
            yaml_empires = _yaml_empire_count(yaml_path) if yaml_exists else None
            # timestamps match within 5 minutes?
            consistent = False
            if db_mtime and yaml_mtime:
                import datetime
                fmt = "%Y-%m-%d %H:%M UTC"
                try:
                    diff = abs((datetime.datetime.strptime(db_mtime, fmt) -
                                datetime.datetime.strptime(yaml_mtime, fmt)).total_seconds())
                    consistent = diff <= 300
                except Exception:
                    pass
            results.append({
                "slot": slot,
                "prefix": prefix,
                "db_exists": db_exists,
                "yaml_exists": yaml_exists,
                "db_mtime": db_mtime,
                "yaml_mtime": yaml_mtime,
                "db_users": db_users,
                "yaml_empires": yaml_empires,
                "consistent": consistent,
            })
        return results

    data_root = Path("/app/data")
    out = {}
    for env in ("prod", "dev"):
        hourly_dir = data_root / env / "states" / "hourly"
        daily_dir  = data_root / env / "states" / "daily"
        hourly_slots = sorted({
            p.stem.replace("gameserver_", "").replace("state_", "")
            for p in list(hourly_dir.glob("*.db")) + list(hourly_dir.glob("*.yaml"))
        }) if hourly_dir.exists() else []
        daily_slots = sorted({
            p.stem.replace("gameserver_", "").replace("state_", "")
            for p in list(daily_dir.glob("*.db")) + list(daily_dir.glob("*.yaml"))
        }) if daily_dir.exists() else []
        out[env] = {
            "hourly": _scan_dir(hourly_dir, "hourly", hourly_slots),
            "daily":  _scan_dir(daily_dir,  "daily",  daily_slots),
        }
    return JSONResponse(out)


@app.get("/api/rulers")
async def get_rulers():
    """Return all rulers from rulers.yaml."""
    try:
        if not RULERS_PATH.exists():
            return JSONResponse([])
        raw = yaml.safe_load(RULERS_PATH.read_text(encoding="utf-8")) or {}
        result = []
        for iid, data in raw.items():
            if not isinstance(data, dict):
                continue
            def _ability(val):
                if isinstance(val, dict):
                    levels_raw = val.get("levels", [])
                    return {
                        "name": val.get("name", ""),
                        "description": val.get("description", ""),
                        "levels": [v if isinstance(v, dict) else {} for v in (levels_raw or [])],
                    }
                if isinstance(val, list):
                    return {"name": "", "description": "", "levels": [v if isinstance(v, dict) else {} for v in val]}
                return {"name": "", "description": "", "levels": []}
            result.append({
                "iid": iid,
                "name": data.get("name", ""),
                "description": data.get("description", ""),
                "type": data.get("type", ""),
                "health_min": data.get("health_min", 10),
                "health_max": data.get("health_max", 100),
                "armour_min": data.get("armour_min", 0),
                "armour_max": data.get("armour_max", 10),
                "speed_min":  data.get("speed_min",  0.5),
                "speed_max":  data.get("speed_max",  1.0),
                "damage_min": data.get("damage_min", 1),
                "damage_max": data.get("damage_max", 30),
                "value_min":  data.get("value_min",  10),
                "value_max":  data.get("value_max",  1000),
                "scale_min":  data.get("scale_min",  1.0),
                "scale_max":  data.get("scale_max",  2.0),
                "aura_min":   data.get("aura_min",   0.0),
                "aura_max":   data.get("aura_max",   0.0),
                "animation":  data.get("animation",  ""),
                "q": _ability(data.get("q", {})),
                "w": _ability(data.get("w", {})),
                "e": _ability(data.get("e", {})),
                "r": _ability(data.get("r", {})),
            })
        return JSONResponse(result)
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.post("/api/rulers")
async def save_rulers(request: Request):
    """Save full rulers list to rulers.yaml."""
    try:
        items = await request.json()
        raw = {}
        for item in items:
            iid = item["iid"].strip().upper().replace(" ", "_")
            if not iid:
                continue
            def _ability_out(val):
                if isinstance(val, dict) and "levels" in val:
                    return {
                        "name": val.get("name", ""),
                        "description": val.get("description", ""),
                        "levels": val.get("levels") or [],
                    }
                return {"name": "", "description": "", "levels": val or []}
            raw[iid] = {
                "name": item.get("name", ""),
                "description": item.get("description", ""),
                "type": item.get("type", ""),
                "health_min": float(item.get("health_min", 10)),
                "health_max": float(item.get("health_max", 100)),
                "armour_min": float(item.get("armour_min", 0)),
                "armour_max": float(item.get("armour_max", 10)),
                "speed_min":  float(item.get("speed_min",  0.5)),
                "speed_max":  float(item.get("speed_max",  1.0)),
                "damage_min": float(item.get("damage_min", 1)),
                "damage_max": float(item.get("damage_max", 30)),
                "value_min":  float(item.get("value_min",  10)),
                "value_max":  float(item.get("value_max",  1000)),
                "scale_min":  float(item.get("scale_min",  1.0)),
                "scale_max":  float(item.get("scale_max",  2.0)),
                "aura_min":   float(item.get("aura_min",   0.0)),
                "aura_max":   float(item.get("aura_max",   0.0)),
                "animation":  item.get("animation", ""),
                "q": _ability_out(item.get("q", {})),
                "w": _ability_out(item.get("w", {})),
                "e": _ability_out(item.get("e", {})),
                "r": _ability_out(item.get("r", {})),
            }
        header = "# Ruler definitions\n# Q/W/E: 5 levels of ability effects\n# R: 3 levels of ability effects\n\n"
        body = yaml.dump(raw, default_flow_style=False, allow_unicode=True, sort_keys=False)
        RULERS_PATH.write_text(header + body, encoding="utf-8")
        return JSONResponse({"success": True})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=500)


@app.get("/api/admin/catalog")
async def get_catalog():
    """Return full item catalog (buildings + knowledge) with effects — no auth needed on web port."""
    def _load(path):
        import yaml
        with open(path) as f:
            raw = yaml.safe_load(f) or {}
        return {
            iid: {"name": item.get("name", iid), "effects": item.get("effects") or {}}
            for iid, item in raw.items()
        }
    return JSONResponse({
        "buildings": _load(BUILDINGS_PATH),
        "knowledge": _load(KNOWLEDGE_PATH),
    })


@app.get("/api/sprite-files")
async def list_sprite_files():
    """List all JPG and PNG files in the tools directory."""
    tools_dir = WEB_DIR / "tools"
    files = sorted(
        f.name
        for f in tools_dir.iterdir()
        if f.is_file()
        and f.suffix.lower() in (".jpg", ".jpeg", ".png")
        and ".__orig" not in f.stem
    )
    return JSONResponse({"files": files})


@app.get("/api/maps")
async def list_maps():
    """List all PNG/WebP map files under assets/sprites/maps/."""
    maps_dir = WEB_DIR / "assets" / "sprites" / "maps"
    if not maps_dir.is_dir():
        return JSONResponse({"maps": []})
    files = sorted(
        [{"name": f.name, "url": f"/assets/sprites/maps/{f.name}"}
         for f in maps_dir.iterdir()
         if f.is_file() and f.suffix.lower() in (".png", ".webp")],
        key=lambda x: x["name"]
    )
    return JSONResponse({"maps": files})


@app.get("/api/critters")
async def list_critters():
    """
    Scan assets/sprites/critters/ and return a manifest for every critter.

    Each entry has:
      name   – folder name
      type   – "gifs" or "spritesheet"

    For "gifs":
      files  – {"forward": ..., "left": ..., "right": ..., "backward": ...}

    For "spritesheet":
      file   – relative URL to the PNG (relative to web root)

    Plus the battle display fields: scale (rulers: at level 1), sprite_y_offset
    and, for rulers, scale_by_level (index 0 = level 1).
    """
    from gameserver.network.web_server import sprite_display_fields
    critters_dir = WEB_DIR / "assets" / "sprites" / "critters"
    if not critters_dir.is_dir():
        return JSONResponse({"critters": []})

    # Canonical GIF file names for each direction
    GIF_NAMES = {
        "forward":  "front.gif",
        "left":     "left.gif",
        "right":    "right.gif",
        "backward": "back.gif",
    }

    result = []
    scales = sprite_display_fields(CRITTERS_PATH, RULERS_PATH)

    def _scan_sprite_dir(sprite_dir: Path, name_prefix: str = "") -> None:
        if not sprite_dir.is_dir():
            return
        for d in sorted(sprite_dir.iterdir()):
            if not d.is_dir():
                continue
            name = name_prefix + d.name
            base = f"/{d.relative_to(WEB_DIR)}"
            gif_paths = {dir_: d / fname for dir_, fname in GIF_NAMES.items()}
            if all(p.exists() for p in gif_paths.values()):
                result.append({
                    "name": name,
                    "type": "gifs",
                    "files": {dir_: f"{base}/{fname}" for dir_, fname in GIF_NAMES.items()},
                    **scales.get(name, {"scale": 1.0}),
                })
                continue
            sheets = sorted(f.name for f in d.iterdir() if f.suffix.lower() in (".png", ".webp") and "_splash" not in f.name)
            if sheets:
                result.append({
                    "name": name,
                    "type": "spritesheet",
                    "file": f"{base}/{sheets[0]}",
                    **scales.get(name, {"scale": 1.0}),
                })

    _scan_sprite_dir(critters_dir)
    _scan_sprite_dir(WEB_DIR / "assets" / "sprites" / "ruler", name_prefix="ruler_")

    return JSONResponse({"critters": result})


_SAVED_MAPS_PATH = Path(__file__).resolve().parent.parent / "python_server" / "config" / "saved_maps.yaml"

# Lazy-load game config + power service for map power computation
_map_power_upgrades = None

def _get_map_power_upgrades():
    global _map_power_upgrades
    if _map_power_upgrades is None:
        from gameserver.main import load_configuration
        from gameserver.engine.upgrade_provider import UpgradeProvider
        cfg = load_configuration(config_dir=str(Path(__file__).resolve().parent.parent / "python_server" / "config"))
        up = UpgradeProvider()
        up.load(cfg.items)
        _map_power_upgrades = (up, getattr(cfg.game, "starting_max_life", 10.0))
    return _map_power_upgrades

def _get_structure_era_map() -> dict[str, str]:
    """Return {iid: era_label_en} for all structures, parsed from structures.yaml."""
    from gameserver.util.eras import ERA_LABELS_EN
    data = yaml.safe_load(STRUCTURES_PATH.read_text(encoding="utf-8")) or {}
    result: dict[str, str] = {}
    for iid, item in data.items():
        if isinstance(item, dict):
            era = item.get("era", "stone")
            result[iid] = ERA_LABELS_EN.get(era, era)
    return result

_structure_era_map: dict[str, str] | None = None

def _get_cached_structure_era_map() -> dict[str, str]:
    global _structure_era_map
    if _structure_era_map is None:
        _structure_era_map = _get_structure_era_map()
    return _structure_era_map

_structure_name_map: dict[str, str] | None = None

def _get_structure_name_map() -> dict[str, str]:
    global _structure_name_map
    if _structure_name_map is None:
        data = yaml.safe_load(STRUCTURES_PATH.read_text(encoding="utf-8")) or {}
        _structure_name_map = {
            iid: item.get("name", iid) for iid, item in data.items() if isinstance(item, dict)
        }
    return _structure_name_map

NON_TOWER = {"castle", "spawnpoint", "path", "empty", "blocked", "void", ""}

def _compute_map_towers(m: dict) -> list[dict]:
    """Return [{name, count}, ...] of towers placed on the map, most common first."""
    tower_names = _get_structure_name_map()
    counts: dict[str, int] = {}
    for t in (m.get("hex_map") or []):
        tt = t.get("type", "")
        if isinstance(tt, dict):
            tt = tt.get("type", "")
        if tt in NON_TOWER or not tt:
            continue
        name = tower_names.get(tt, tt)
        counts[name] = counts.get(name, 0) + 1
    return [{"name": n, "count": c} for n, c in sorted(counts.items(), key=lambda kv: -kv[1])]

def _compute_map_path_length(m: dict) -> int | None:
    from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
    from gameserver.util.maze_loader import tile_type
    str_map = {f"{t['q']},{t['r']}": tile_type(t.get("type", "empty")) for t in (m.get("hex_map") or [])}
    path = find_path_from_spawn_to_castle(str_map)
    return len(path) - 1 if path else None

def _compute_map_age_pct(m: dict) -> dict[str, float]:
    """Return {era_label: pct} tower era distribution for a map entry."""
    tower_era = _get_cached_structure_era_map()
    counts: dict[str, int] = {}
    for t in (m.get("hex_map") or []):
        tt = t.get("type", "")
        if isinstance(tt, dict):
            tt = tt.get("type", "")
        if tt in NON_TOWER or not tt:
            continue
        era_label = tower_era.get(tt)
        if era_label:
            counts[era_label] = counts.get(era_label, 0) + 1
    total = sum(counts.values())
    if not total:
        return {}
    return {era: round(cnt / total * 100, 1) for era, cnt in counts.items()}


def _compute_map_defense_power(m: dict) -> float:
    from gameserver.engine.power_service import defense_power
    from gameserver.engine.hex_pathfinding import find_path_from_spawn_to_castle
    from gameserver.models.empire import Empire
    from gameserver.util.maze_loader import tile_type
    upgrades, default_life = _get_map_power_upgrades()
    hex_map = {f"{t['q']},{t['r']}": {"type": tile_type(t.get("type", "empty"))} for t in (m.get("hex_map") or [])}
    empire = Empire(uid=0, name="")
    empire.hex_map = hex_map
    empire.max_life = float(m.get("life") or default_life)
    try:
        path = find_path_from_spawn_to_castle(hex_map)
        path_length = len(path) - 1 if path else None
    except Exception:
        path_length = None
    return defense_power(empire, upgrades, path_length=path_length)


@app.get("/api/saved-maps")
async def list_saved_maps():
    """Return map names and their life values from saved_maps.yaml (curated maps only)."""
    from gameserver.util.maze_loader import load_raw_saved_maps
    maps = load_raw_saved_maps()

    names       = []
    life        = {}
    power       = {}
    age_pct     = {}
    towers      = {}
    path_length = {}
    for m in maps:
        name = m["name"]
        names.append(name)
        if m.get("life") is not None:
            life[name] = m["life"]
        try:
            power[name] = round(_compute_map_defense_power(m), 1)
        except Exception:
            pass
        try:
            age_pct[name] = _compute_map_age_pct(m)
        except Exception:
            pass
        try:
            towers[name] = _compute_map_towers(m)
        except Exception:
            pass
        try:
            path_length[name] = _compute_map_path_length(m)
        except Exception:
            pass
    return JSONResponse({
        "maps": names, "life": life, "power": power, "age_pct": age_pct,
        "towers": towers, "path_length": path_length,
    })


@app.put("/api/tools/map-life")
async def set_map_life(payload: dict):
    """Update the life value of a map in saved_maps.yaml."""
    map_name = payload.get("map_name", "")
    life     = payload.get("life")
    if not map_name or life is None:
        return JSONResponse({"ok": False, "error": "map_name and life required"}, status_code=400)
    try:
        life = float(life)
    except (TypeError, ValueError):
        return JSONResponse({"ok": False, "error": "life must be a number"}, status_code=400)

    if not _SAVED_MAPS_PATH.exists():
        return JSONResponse({"ok": False, "error": "saved_maps.yaml not found"}, status_code=404)

    data = yaml.safe_load(_SAVED_MAPS_PATH.read_text()) or {}
    found = False
    for m in (data.get("maps") or []):
        name = m.get("name", m.get("id", ""))
        if name == map_name:
            m["life"] = life
            found = True
            break
    if not found:
        return JSONResponse({"ok": False, "error": f"Map '{map_name}' not found"}, status_code=404)

    _SAVED_MAPS_PATH.write_text(yaml.dump(data, allow_unicode=True, sort_keys=False))
    return JSONResponse({"ok": True})


@app.get("/api/tools/sim-map")
async def sim_map(map_name: str, era: str, n: int, tower_override: str = "", critter_override: str = ""):
    """Run sim_map.py and stream its output file line-by-line as SSE."""
    import asyncio
    import tempfile
    from fastapi.responses import StreamingResponse

    script = Path(__file__).resolve().parent.parent / "scripts" / "sim_map.py"
    python = Path(__file__).resolve().parent.parent / "python_server" / ".venv" / "bin" / "python3"
    if not python.exists():
        python = Path(sys.executable)

    # Temp file that sim_map.py writes JSON lines into
    out_fd, out_path = tempfile.mkstemp(suffix=".jsonl", prefix="sim_map_")
    os.close(out_fd)

    async def generate():
        proc = await asyncio.create_subprocess_exec(
            str(python), str(script), map_name, era, str(n), out_path,
            tower_override, critter_override,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
            cwd=str(script.parent),
        )
        try:
            with open(out_path, "r") as f:
                while True:
                    line = f.readline()
                    if line:
                        data = line.rstrip("\n")
                        yield f"data: {data}\n\n"
                    else:
                        # No new data — check if process finished
                        try:
                            await asyncio.wait_for(asyncio.shield(proc.wait()), timeout=0.1)
                            # Process done — flush remaining lines
                            for line in f:
                                data = line.rstrip("\n")
                                yield f"data: {data}\n\n"
                            break
                        except asyncio.TimeoutError:
                            await asyncio.sleep(0.05)
        finally:
            try:
                os.unlink(out_path)
            except OSError:
                pass

    return StreamingResponse(generate(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/admin/restart-web")
async def restart_web():
    """Restart the web server process via os.execv (self-restart)."""
    import asyncio
    import os
    import sys

    async def _do_restart() -> None:
        await asyncio.sleep(0.3)
        os.execv(sys.executable, [sys.executable] + sys.argv)

    asyncio.create_task(_do_restart())
    return JSONResponse({"ok": True, "message": "Web server restarting …"})


@app.post("/api/admin/deploy")
async def admin_deploy(body: dict = Body(...)):
    """Trigger deploy.sh on the host for the given env (prod|dev)."""
    env = body.get("env", "prod")
    if env not in ("prod", "dev"):
        return JSONResponse({"ok": False, "detail": "env must be 'prod' or 'dev'"}, status_code=400)

    deploy_script = Path(__file__).parent.parent / "deploy.sh"
    if not deploy_script.exists():
        return JSONResponse({"ok": False, "detail": "deploy.sh not found"}, status_code=500)

    async def _run() -> None:
        await asyncio.sleep(0.3)
        try:
            proc = await asyncio.create_subprocess_exec(
                str(deploy_script), env,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                cwd=str(deploy_script.parent),
            )
            stdout, _ = await proc.communicate()
            logging.info("deploy finished env=%s rc=%s output=%s",
                         env, proc.returncode, stdout.decode(errors="replace")[-2000:])
        except Exception:
            logging.exception("deploy failed env=%s", env)

    asyncio.create_task(_run())
    return JSONResponse({"ok": True, "message": f"Deploy of '{env}' started …"})


def _battle_stats(battle_log: list) -> dict:
    """Winrate overall + per-era, and last-10-per-role, from a bot's battle_log.

    battle_log is wiped every season (run_bot.py::_check_season_reset), so the
    overall rate computed here is implicitly "since season start" — no
    separate season-start timestamp is needed.
    """
    def _rate(entries: list) -> dict:
        wins = sum(1 for e in entries if e.get("won"))
        total = len(entries)
        return {"wins": wins, "losses": total - wins, "total": total,
                "rate": round(wins / total, 3) if total else None}

    by_era: dict[str, list] = {}
    for e in battle_log:
        by_era.setdefault(e.get("era", "stone"), []).append(e)

    def _last(role: str, n: int = 10) -> list[dict]:
        return [{"won": e.get("won"), "era": e.get("era"), "opponent": e.get("opponent"),
                 "ts": e.get("ts")}
                for e in battle_log if e.get("role") == role][-n:]

    return {
        "winrate_season": _rate(battle_log),
        "winrate_by_era": {era: _rate(entries) for era, entries in by_era.items()},
        "last10_attack": _last("attacker"),
        "last10_defense": _last("defender"),
    }


# Bot logs are append-only and only wiped on a season change (run_bot.py::
# _check_season_reset), so within a season they can grow to many MB. Reading
# the whole file on every poll (previously: `log_path.read_text()`) is the
# main cost of this endpoint — bound it to the tail, since only the last 48h
# of strategy-change lines are ever used.
LOG_TAIL_BYTES = 2 * 1024 * 1024  # 2 MB comfortably covers 48h at any cycle interval


def _read_log_tail(log_path: Path) -> str:
    size = log_path.stat().st_size
    with log_path.open("rb") as f:
        if size > LOG_TAIL_BYTES:
            f.seek(size - LOG_TAIL_BYTES)
            f.readline()  # drop the partial first line from the seek
        return f.read().decode(errors="replace")


# Substrings identifying gold-spending action descriptions — checked with
# `in`, not a prefix match, because baseline.py's breach-response/tower-floor
# options wrap a frontier planner's description inside their own
# ("baseline defense (breach response): frontier: flank tile ...", "baseline
# defense (towers N/M): frontier: tower ..."), so the gold-spend marker can be
# embedded rather than leading. Kept as substrings (not a fixed enum) because
# planners format the item/target into the description — see
# bot/planners/{baseline,defense_frontier,attack}.py. Free actions (research,
# spawn/castle relocation, wave-fill with an already-unlocked critter, ruler
# placement/skill-ups, spy/attack calls) are deliberately excluded — only true
# gold spends belong on a "where did the gold go" list.
_GOLD_ACTION_MARKERS = (
    "baseline build ",
    "frontier: era-swap ", "frontier: upgrade ", "frontier: flank tile ",
    "frontier: buy side tile ", "frontier: grow ", "frontier: tower ",
    "buy citizen", "buy slot on wave ", "upgrade critter ",
    "create army", "add wave ", "add first wave ", "era-upgrade wave ",
    "buy tile ",
)


def _is_gold_action(description: str) -> bool:
    return any(marker in description for marker in _GOLD_ACTION_MARKERS)


def _load_bot_status(base: Path) -> dict:
    """Blocking work for get_bot_status() — run off the event loop via to_thread."""
    import re as _re
    from datetime import datetime as _dt, timezone as _tz, timedelta as _td

    states_dir = base / "ai_players" / "states"
    logs_dir = base / "ai_players" / "logs"
    cutoff = _dt.now(_tz.utc) - _td(hours=48)

    if not states_dir.exists():
        return {"bots": [], "personalities": {}}

    # Personality → per-strategy weight multipliers (every bot has ALL skills;
    # personality only re-weights how often each strategy is chosen).
    personalities: dict = {}
    cfg_path = base / "ai_players" / "config.yaml"
    if cfg_path.exists():
        try:
            personalities = (yaml.safe_load(cfg_path.read_text()) or {}).get(
                "personalities", {})
        except Exception:
            personalities = {}

    bots = []
    for f in sorted(states_dir.glob("*.yaml")):
        try:
            state = yaml.safe_load(f.read_text())
        except Exception:
            continue
        name = f.stem
        log_path = logs_dir / f"{name}.log"

        # Strategy timeline (48h-windowed) and gold-spend history (unwindowed:
        # a quiet bot's last 5 spends may be older than 48h — see
        # _is_gold_action). Both walk the same tail scan since re-reading a
        # potentially multi-MB log twice per bot would double the endpoint's
        # main cost for no benefit.
        strategy_history: list[dict] = []
        all_actions: list[dict] = []  # every "action: ..." line, any age
        if log_path.exists():
            for line in _read_log_tail(log_path).splitlines():
                m = _re.match(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}),\d+ \[.*?\] (.*)", line)
                if not m:
                    continue
                try:
                    ts = _dt.strptime(m.group(1), "%Y-%m-%d %H:%M:%S").replace(tzinfo=_tz.utc)
                except ValueError:
                    continue
                msg = m.group(2)
                # msg still carries the logger-name prefix (e.g. "bot: " or
                # "bot.planner.frontier: "), so "action: " can appear anywhere
                # in it, not just at the start — search, not match.
                am = _re.search(r"\baction: (.*)", msg)
                if am and _is_gold_action(am.group(1)):
                    all_actions.append({"description": am.group(1), "ts": m.group(1), "_dt": ts})
                if ts < cutoff:
                    continue
                sm = _re.search(r"new strategy: (\w+) until (\S+)", msg)
                if sm:
                    strategy_history.append({"type": sm.group(1), "until": sm.group(2), "ts": m.group(1)})
                sm2 = _re.search(r"strategy override: (\w+)", msg)
                if sm2:
                    strategy_history.append({"type": sm2.group(1), "source": "override", "ts": m.group(1)})
                if "breach detected" in msg and "forced defense" in msg:
                    # A breach forces a defense strategy; surface it on the
                    # timeline too (the message isn't a "new strategy:" line).
                    bu = _re.search(r"until (\S+)", msg)
                    strategy_history.append({
                        "type": "defense", "source": "breach", "ts": m.group(1),
                        "until": bu.group(1) if bu else None})

        # Attribute each gold spend to whatever strategy was active at that
        # moment: the latest strategy_history entry whose ts is <= the
        # action's ts (all entries here are well-formed "%Y-%m-%d %H:%M:%S"
        # strings from the same log, so plain string comparison sorts
        # correctly). Falls back to the bot's current strategy type only when
        # no history entry precedes the action (e.g. very first action ever).
        hist_sorted = sorted(strategy_history, key=lambda h: h["ts"])
        current_type = ((state.get("strategy") or {}).get("type")) or "unknown"

        def _strategy_at(ts: str) -> str:
            active = current_type
            for h in hist_sorted:
                if h["ts"] <= ts:
                    active = h["type"]
                else:
                    break
            return active

        last_gold_spends = [
            {"description": a["description"], "ts": a["ts"], "strategy": _strategy_at(a["ts"])}
            for a in all_actions[-5:]
        ]

        memory = state.get("memory") or {}
        bots.append({
            "name": name,
            "account": state.get("account", {}),
            "personality": state.get("personality", "balanced"),
            "strategy": state.get("strategy"),
            "runtime": state.get("runtime"),
            "memory_summary": {
                "breaches": (memory.get("defense_weak_waves") or {}).get("breaches", 0),
                "pending_breach": memory.get("pending_breach", False),
                "savings_goal": memory.get("savings_goal"),
                "attack_history_count": len(memory.get("attack_history") or []),
            },
            "strategy_history_48h": strategy_history[-30:],
            "last_gold_spends": last_gold_spends,
            **_battle_stats(memory.get("battle_log") or []),
        })
    return {"bots": bots, "personalities": personalities}


@app.get("/api/tools/bots")
async def get_bot_status() -> JSONResponse:
    """Read all ai_players/states/*.yaml files and last 48 h of each bot log."""
    # Works both in repo layout and Docker (web/ sits next to ai_players/)
    base = Path(__file__).parent.parent
    result = await asyncio.to_thread(_load_bot_status, base)
    return JSONResponse(result)


@app.post("/api/tools/bots")
async def spawn_bot(body: dict = Body(default={})) -> JSONResponse:
    """Create a new bot state file. The fleet will pick it up on next restart."""
    import random as _random
    import re as _re
    import secrets as _secrets

    base = Path(__file__).parent.parent
    ai_players_dir = base / "ai_players"
    states_dir = ai_players_dir / "states"
    states_dir.mkdir(parents=True, exist_ok=True)

    if str(ai_players_dir) not in _sys.path:
        _sys.path.insert(0, str(ai_players_dir))
    from bot.state import random_empire_name, random_fantasy_name

    existing = {p.stem for p in states_dir.glob("*.yaml")}
    name = body.get("name", "").strip()
    if name:
        # Validate caller-supplied name (letters/digits/spaces/hyphen/underscore only)
        if not _re.match(r'^[\w\- ]+$', name):
            return JSONResponse({"ok": False, "detail": "Invalid name"}, status_code=400)
    else:
        for _ in range(100):
            candidate = random_fantasy_name()
            if candidate not in existing:
                name = candidate
                break
        if not name:
            return JSONResponse({"ok": False, "detail": "Could not generate unique name"}, status_code=500)

    if name in existing:
        return JSONResponse({"ok": False, "detail": f"Bot '{name}' already exists"}, status_code=409)

    personalities = ["aggressive", "defensive", "balanced"]
    personality = body.get("personality", "")
    if personality not in personalities:
        personality = _random.choice(personalities)

    suffix = f"_{_secrets.token_hex(2)}"
    username = name[: 20 - len(suffix)] + suffix
    state = {
        "account": {
            "username": username,
            "password": _secrets.token_urlsafe(16),
            "email": "",
            "empire_name": random_empire_name(),
            "uid": None,
        },
        "personality": personality,
        "strategy": None,
        "memory": {
            "last_seen_message_id": 0,
            "defense_weak_waves": {},
            "opponents": {},
            "attack_history": [],
        },
        "runtime": {"cycles": 0, "last_cycle": ""},
    }
    (states_dir / f"{name}.yaml").write_text(yaml.dump(state, allow_unicode=True))
    return JSONResponse({"ok": True, "name": name, "personality": personality,
                         "username": username})


@app.post("/api/tools/bots/{name}/strategy")
async def override_bot_strategy(name: str, body: dict = Body(default={})) -> JSONResponse:
    """Send a strategy override to a running bot via its control-port HTTP server."""
    import re as _re
    import urllib.request as _req
    import urllib.error as _uerr

    if not _re.match(r'^[\w\- ]+$', name):
        return JSONResponse({"ok": False, "detail": "Invalid name"}, status_code=400)

    base = Path(__file__).parent.parent
    states_dir = base / "ai_players" / "states"
    cfg_path = base / "ai_players" / "config.yaml"

    if not (states_dir / f"{name}.yaml").exists():
        return JSONResponse({"ok": False, "detail": "Bot not found"}, status_code=404)

    try:
        cfg = yaml.safe_load(cfg_path.read_text()) or {}
    except Exception:
        return JSONResponse({"ok": False, "detail": "Could not read bot config"}, status_code=500)

    base_port = int(cfg.get("control_port_base", 9300))
    sorted_names = sorted(p.stem for p in states_dir.glob("*.yaml"))
    try:
        port = base_port + sorted_names.index(name) + 1
    except ValueError:
        return JSONResponse({"ok": False, "detail": "Bot not in sorted list"}, status_code=500)

    payload = json.dumps(body).encode()
    bots_host = os.environ.get("BOTS_HOST", "127.0.0.1")
    try:
        r = _req.urlopen(
            _req.Request(f"http://{bots_host}:{port}/strategy", data=payload,
                         headers={"Content-Type": "application/json"}, method="POST"),
            timeout=3)
        resp = json.loads(r.read())
        return JSONResponse({"ok": True, "port": port, "response": resp})
    except _uerr.URLError as e:
        return JSONResponse({"ok": False, "detail": f"Control port {port} unreachable: {e.reason}"},
                            status_code=502)


@app.delete("/api/tools/bots/{name}")
async def delete_bot(name: str) -> JSONResponse:
    """Remove a bot's state file (and log if present). Irreversible."""
    import re as _re
    if not _re.match(r'^[\w\- ]+$', name):
        return JSONResponse({"ok": False, "detail": "Invalid name"}, status_code=400)

    base = Path(__file__).parent.parent
    states_dir = base / "ai_players" / "states"
    logs_dir = base / "ai_players" / "logs"

    state_file = states_dir / f"{name}.yaml"
    if not state_file.exists():
        return JSONResponse({"ok": False, "detail": "Not found"}, status_code=404)

    state_file.unlink()
    log_file = logs_dir / f"{name}.log"
    if log_file.exists():
        log_file.unlink()
    return JSONResponse({"ok": True, "name": name})


def _classic_index() -> HTMLResponse:
    """Classic index.html with env-driven site_url substituted in SEO meta tags."""
    html = (_SERVE_DIR / "index.html").read_text(encoding="utf-8")
    html = html.replace("https://relicsnrockets.io", _SITE_URL)
    return HTMLResponse(html)


@app.get("/", response_class=HTMLResponse, include_in_schema=False)
async def serve_index():
    """Serve the app selected by APP_SHELL (classic by default)."""
    if _APP_SHELL == "world":
        return HTMLResponse((_SERVE_DIR / "world.html").read_text(encoding="utf-8"))
    return _classic_index()


@app.get("/classic", response_class=HTMLResponse, include_in_schema=False)
@app.get("/classic/", response_class=HTMLResponse, include_in_schema=False)
async def serve_classic():
    """Classic app under /classic while the 3D app owns `/` (APP_SHELL=world only)."""
    if _APP_SHELL != "world":
        return HTMLResponse("Not Found", status_code=404)
    return _classic_index()


@app.get("/world.html", include_in_schema=False)
async def guard_world_html():
    """The 3D app is only reachable via `/` with APP_SHELL=world — never directly.

    Registered before the static mount, which would otherwise serve dist/world.html.
    """
    if _APP_SHELL != "world":
        return HTMLResponse("Not Found", status_code=404)
    return RedirectResponse("/", status_code=302)


@app.get("/api-docs", include_in_schema=False)
async def api_docs_redirect():
    """Friendly alias for the public API documentation page."""
    return RedirectResponse("/api.html", status_code=301)


@app.get("/dsgvo.html", include_in_schema=False)
async def dsgvo_redirect():
    """The old registration privacy page is now part of the legal page."""
    return RedirectResponse("/legal.html", status_code=301)


# In production mode, dist/ only contains bundled JS/CSS — serve non-bundled dirs raw
if _BUILD_MODE == "production":
    app.mount(
        "/tools",
        NoCacheStaticFiles(directory=str(WEB_DIR / "tools"), html=True),
        name="tools"
    )
    app.mount(
        "/js",
        NoCacheStaticFiles(directory=str(WEB_DIR / "js")),
        name="js"
    )
    # Sprites: register before the bundle-assets mount so the more-specific path wins
    app.mount(
        "/assets/sprites",
        NoCacheStaticFiles(directory=str(WEB_DIR / "assets" / "sprites")),
        name="sprites"
    )
    # The model folders are not tracked in git (uploaded from rnr_artwork), so a
    # missing one must cost its models only, not the whole web server.
    for _name in ("3d_high", "3d_low", "3d_meta"):
        if not (WEB_DIR / "assets" / _name).is_dir():
            print(f"WARNING: assets/{_name} is missing, its models will return 404")
            continue
        app.mount(
            f"/assets/{_name}",
            NoCacheStaticFiles(directory=str(WEB_DIR / "assets" / _name)),
            name=f"models_{_name}"
        )
    app.mount(
        "/assets/media",
        NoCacheStaticFiles(directory=str(WEB_DIR / "assets" / "media")),
        name="media"
    )
    # Vite bundle assets (hashed JS/CSS/fonts)
    app.mount(
        "/assets",
        NoCacheStaticFiles(directory=str(WEB_DIR / "dist" / "assets")),
        name="dist-assets"
    )

app.mount(
    "/",
    NoCacheStaticFiles(directory=str(_SERVE_DIR), html=True),
    name="static"
)


def main():
    parser = argparse.ArgumentParser(description="E3 FastAPI Web Server")
    parser.add_argument(
        "--port",
        type=int,
        default=8000,
        help="Port to listen on (default: 8000)"
    )
    parser.add_argument(
        "--host",
        type=str,
        default="0.0.0.0",
        help="Host to bind to (default: 0.0.0.0)"
    )
    parser.add_argument(
        "--no-cache",
        action="store_true",
        help="Disable caching (development mode)"
    )
    parser.add_argument(
        "--reload",
        action="store_true",
        help="Enable auto-reload on file changes"
    )
    
    args = parser.parse_args()
    
    global NO_CACHE
    NO_CACHE = args.no_cache
    
    log.info("=" * 60)
    log.info("🚀 E3 Web Server Starting")
    log.info("=" * 60)
    log.info(f"📂 Serving from: {WEB_DIR}")
    log.info(f"🌐 URL:          http://{args.host}:{args.port}")
    log.info(f"🔧 Mode:         {'Development (No-Cache)' if args.no_cache else 'Production'}")
    log.info(f"🔄 Reload:       {'Enabled' if args.reload else 'Disabled'}")
    log.info("=" * 60)
    log.info("ℹ️  Press Ctrl+C to stop")
    log.info("=" * 60)

    # Smart cache middleware: always active (images=immutable, JS/CSS/HTML=no-cache)
    asgi_app = SmartCacheASGIMiddleware(app)
    
    uvicorn.run(
        asgi_app,
        host=args.host,
        port=args.port,
        reload=args.reload,
        log_level="info",
        access_log=True
    )


if __name__ == "__main__":
    main()

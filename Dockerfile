# syntax=docker/dockerfile:1
FROM python:3.12-slim AS base

# Install uv
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app

# Install Python deps first (cached layer)
COPY python_server/pyproject.toml python_server/uv.lock ./
RUN uv sync --frozen --no-dev

# Copy source
COPY python_server/src ./src
COPY python_server/config ./config
COPY python_server/migrations ./migrations
COPY python_server/alembic.ini ./alembic.ini
COPY web ./web
COPY scripts ./scripts
COPY docker-entrypoint.sh ./entrypoint.sh

# Non-root user
RUN useradd -r -u 1000 -s /sbin/nologin appuser \
    && mkdir -p /app/data /app/logs /home/appuser/.cache/uv \
    && chmod +x /app/entrypoint.sh \
    && chown -R appuser:appuser /app /home/appuser
USER appuser

ENV PYTHONPATH=/app/src \
    PYTHONUNBUFFERED=1 \
    UV_PROJECT_ENVIRONMENT=/app/.venv

# ── gameserver stage ──────────────────────────────────────────────────────────
FROM base AS gameserver
# Node runs the terrain generator (web/tools/terrain) at the season wipe
COPY --from=node:24-slim /usr/local/bin/node /usr/local/bin/node
EXPOSE 8080 8765
CMD ["/app/entrypoint.sh", "/app/data/gameserver.db", "/app/data/state.yaml"]

# ── webserver stage ───────────────────────────────────────────────────────────
FROM base AS webserver
EXPOSE 8000
CMD ["/app/.venv/bin/python", "/app/web/fastapi_server.py", "--host", "0.0.0.0", "--port", "8000"]

# ── ai_players stage ──────────────────────────────────────────────────────────
FROM python:3.12-slim AS bots

WORKDIR /app

COPY ai_players/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY ai_players/ ./

RUN useradd -r -u 1000 -s /sbin/nologin appuser \
    && mkdir -p /app/states /app/logs \
    && chown -R appuser:appuser /app
USER appuser

ENV PYTHONUNBUFFERED=1

# BOT_COUNT controls how many bots fleet.py spawns (default: 3)
ENV BOT_COUNT=3

# exec so python replaces sh as PID 1 and receives docker's SIGTERM directly
CMD ["sh", "-c", "exec python fleet.py --count ${BOT_COUNT}"]

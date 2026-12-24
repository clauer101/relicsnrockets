#!/usr/bin/env bash
# deploy.sh — Build and redeploy Docker containers
#
# Usage:
#   ./deploy.sh              # deploy both prod and dev
#   ./deploy.sh prod         # deploy prod only
#   ./deploy.sh dev          # deploy dev only
#   ./deploy.sh prod stop    # stop prod
#   ./deploy.sh dev stop     # stop dev
#   ./deploy.sh -f prod      # force deploy prod even if battles are ongoing
#   ./deploy.sh -f           # force deploy both
#   ./deploy.sh -w prod      # wait until no battles, then deploy prod
#   ./deploy.sh -w           # wait until no battles, then deploy both
#
# Prod (incl. "both") is only deployed from branch 'main'; other branches abort.
#
# Only one run (deploy or stop, any env) at a time; a second one aborts.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

GREEN='\033[1;32m'
YELLOW='\033[1;33m'
RED='\033[1;31m'
NC='\033[0m'

FORCE=0
WAIT=0
ARGS=()
for arg in "$@"; do
    if [[ "$arg" == "-f" ]]; then
        FORCE=1
    elif [[ "$arg" == "-w" ]]; then
        WAIT=1
    else
        ARGS+=("$arg")
    fi
done
set -- "${ARGS[@]+"${ARGS[@]}"}"

# Guard: one run at a time. One lock for all envs, since they share the frontend
# build output. The kernel drops the lock when the script exits, however it dies,
# so there is no stale lock to clean up. Opened in append mode so that a rejected
# run does not truncate the holder's info.
LOCK_FILE="$SCRIPT_DIR/.deploy.lock"
exec 9>>"$LOCK_FILE"
if ! flock -n 9; then
    echo -e "${RED}[ABORT] Another deploy is already running: $(cat "$LOCK_FILE")${NC}" >&2
    exit 1
fi
echo "PID $$, '$0 $*', started $(date '+%Y-%m-%d %H:%M:%S')" >"$LOCK_FILE"

force_stop_containers() {
    local project="$1"
    local compose_file="$2"

    # Find containers by compose project label — avoids `docker compose stop` which can hang.
    local ids
    ids=$(docker ps -q --filter "label=com.docker.compose.project=$project" 2>/dev/null || true)
    if [[ -z "$ids" ]]; then
        # Nothing running — just remove any leftover networks/volumes
        docker compose -p "$project" -f "$compose_file" down --remove-orphans 2>/dev/null || true
        return 0
    fi

    # SIGTERM with 8 s timeout, then SIGKILL anything still alive.
    echo "  Stopping containers (timeout 8s)..."
    local id name
    for id in $ids; do
        name=$(docker inspect --format '{{.Name}}' "$id" 2>/dev/null | sed 's|^/||')
        printf '    stopping %s ... ' "${name:-$id}"
        docker stop --timeout 8 "$id" >/dev/null 2>&1 || true
        echo "done"
    done

    # Force-kill survivors
    local still_up
    still_up=$(docker ps -q --filter "label=com.docker.compose.project=$project" 2>/dev/null || true)
    if [[ -n "$still_up" ]]; then
        for id in $still_up; do
            name=$(docker inspect --format '{{.Name}}' "$id" 2>/dev/null | sed 's|^/||')
            echo -e "${YELLOW}  Force-killing stubborn container ${name:-$id}${NC}"
            docker kill "$id" >/dev/null 2>&1 || true
        done
        sleep 1
    fi

    # Remove containers + networks (all containers already stopped, so this is instant)
    docker compose -p "$project" -f "$compose_file" down --remove-orphans 2>/dev/null || true
}

save_state_before_stop() {
    local env="$1"
    local port="$2"
    local token_file=".admin-token-${env}"

    if [[ ! -f "$token_file" ]]; then
        echo -e "${RED}[WARN] No $token_file found — skipping pre-deploy state save${NC}"
        return
    fi

    # Skip if nothing is listening yet (first deploy)
    if ! curl -s --connect-timeout 1 "http://localhost:${port}/api/health" >/dev/null 2>&1; then
        echo "  No server on :${port} — skipping state save"
        return
    fi

    local token
    token=$(cat "$token_file")
    echo "  Saving state before stop ($env)..."
    local resp
    resp=$(curl -s --max-time 10 -o /dev/null -w "%{http_code}" -X POST \
        "http://localhost:${port}/api/admin/save-state" \
        -H "Authorization: Bearer $token" \
        -H "Content-Type: application/json" 2>/dev/null || echo "000")

    if [[ "$resp" == "200" ]]; then
        echo -e "${GREEN}  State saved (HTTP 200)${NC}"
        sleep 1  # give save a moment to complete
    else
        echo -e "${RED}  State save failed (HTTP $resp) — continuing deploy${NC}"
    fi
}

build_assets() {
    echo "  Building frontend..."
    (export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && cd web && npm run build --silent)
}

# Snapshot the essentials needed to restore prod from scratch (DB, live state,
# bot credentials, season results) into a single overwritten tgz under git.
# Not a substitute for data/prod/states/{daily,hourly} — those are the game's
# own internal history; this is the "server died, rebuild from latest" copy.
backup_prod_data() {
    local backup_dir="data/backups"
    mkdir -p "$backup_dir"

    echo "  Backing up prod data..."
    tar czf "${backup_dir}/prod.tgz.tmp" \
        --ignore-failed-read \
        -C data/prod \
        gameserver.db state.yaml bot_states admin_token results terrain 2>/dev/null || true
    mv "${backup_dir}/prod.tgz.tmp" "${backup_dir}/prod.tgz"

    # --no-verify: this commit only ever touches the binary backup tgz, which
    # the code hooks (ruff/mypy/detect-secrets) can't meaningfully check —
    # running them here would just make automated backups fragile against
    # unrelated repo lint state.
    git commit -q --no-verify -m "backup: prod data snapshot $(date '+%Y-%m-%d %H:%M:%S')" -- "${backup_dir}/prod.tgz" 9>&- \
        && echo -e "${GREEN}  Backup committed${NC}" \
        || echo -e "${YELLOW}  Backup commit skipped (nothing staged or commit failed)${NC}"
}

# Returns the number of active battles for the given env/port, or 0 if unreachable.
_get_battle_count() {
    local port="$1"
    local token_file=".admin-token-${2}"

    if [[ ! -f "$token_file" ]]; then
        echo "0"; return
    fi
    if ! curl -s --connect-timeout 1 "http://localhost:${port}/api/health" >/dev/null 2>&1; then
        echo "0"; return
    fi

    local token resp
    token=$(cat "$token_file")
    resp=$(curl -s --connect-timeout 2 --max-time 10 \
        "http://localhost:${port}/api/admin/status" \
        -H "Authorization: Bearer $token" 2>/dev/null || echo "{}")
    echo "$resp" | python3 -c \
        "import sys,json; d=json.load(sys.stdin); print(sum(1 for a in d.get('attacks',[]) if a.get('phase')=='in_battle'))" \
        2>/dev/null || echo "0"
}

# Check for ongoing battles via the admin status API.
# Prints a warning and returns 1 if battles are in progress, 0 otherwise.
check_battles() {
    local env="$1"
    local port="$2"
    local token_file=".admin-token-${env}"

    if [[ ! -f "$token_file" ]]; then
        echo -e "${YELLOW}  [WARN] No $token_file — skipping battle check${NC}"
        return 0
    fi

    if ! curl -s --connect-timeout 1 "http://localhost:${port}/api/health" >/dev/null 2>&1; then
        return 0  # server not running, nothing to check
    fi

    local battle_count
    battle_count=$(_get_battle_count "$port" "$env")

    if [[ "$battle_count" -gt 0 ]]; then
        echo -e "${RED}  ✗ $battle_count active battle(s) on $env — deploy aborted${NC}"
        echo -e "${RED}    Use -f to force, -w to wait${NC}"
        return 1
    fi
    return 0
}

# Wait until no battles are active, polling every 15 seconds.
wait_for_no_battles() {
    local env="$1"
    local port="$2"
    local token_file=".admin-token-${env}"

    if [[ ! -f "$token_file" ]]; then
        echo -e "${YELLOW}  [WARN] No $token_file — skipping battle wait${NC}"
        return 0
    fi
    if ! curl -s --connect-timeout 1 "http://localhost:${port}/api/health" >/dev/null 2>&1; then
        return 0  # server not running
    fi

    local battle_count
    battle_count=$(_get_battle_count "$port" "$env")
    if [[ "$battle_count" -eq 0 ]]; then
        return 0
    fi

    echo -e "${YELLOW}  ⏳ $battle_count active battle(s) on $env — waiting...${NC}"
    while true; do
        sleep 15
        battle_count=$(_get_battle_count "$port" "$env")
        if [[ "$battle_count" -eq 0 ]]; then
            echo -e "${GREEN}  No active battles — proceeding with deploy${NC}"
            return 0
        fi
        echo -e "${YELLOW}  ⏳ Still $battle_count battle(s) — waiting...${NC}"
    done
}

deploy() {
    local env="$1"
    local compose_file="$2"
    local project="$3"
    local port="$4"

    echo -e "${YELLOW}========================================"
    echo " Deploy: $env"
    echo " $(date '+%Y-%m-%d %H:%M:%S')"
    echo -e "========================================${NC}"

    if [[ "$FORCE" -eq 1 ]]; then
        local bc
        bc=$(_get_battle_count "$port" "$env")
        if [[ "$bc" -gt 0 ]]; then
            echo -e "${YELLOW}  ⚠ $bc active battle(s) on $env — deploying anyway (-f)${NC}"
        fi
    elif [[ "$WAIT" -eq 1 ]]; then
        wait_for_no_battles "$env" "$port"
    else
        if ! check_battles "$env" "$port"; then
            exit 1
        fi
    fi

    docker compose -p "$project" -f "$compose_file" build

    save_state_before_stop "$env" "$port"
    [[ "$env" == "prod" ]] && backup_prod_data
    force_stop_containers "$project" "$compose_file"

    # --wait blocks until every service passes its healthcheck.
    if ! docker compose -p "$project" -f "$compose_file" up -d --wait --wait-timeout 120; then
        docker compose -p "$project" -f "$compose_file" ps
        echo -e "${RED}[FAIL] $env did not become healthy — old images kept${NC}" >&2
        exit 1
    fi
    docker compose -p "$project" -f "$compose_file" ps

    echo -e "${GREEN}[OK] $env deployed${NC}"

    # Every build leaves the previous images dangling; remove them to save disk.
    docker image prune -f || echo -e "${YELLOW}  [WARN] Image prune failed${NC}"
    # Build cache is not covered by the image prune; keep what was used this week.
    docker builder prune -f --filter until=168h \
        || echo -e "${YELLOW}  [WARN] Builder prune failed${NC}"
}

TARGET="${1:-both}"
ACTION="${2:-deploy}"

# Guard: prod may only be deployed from the main branch (no override).
require_main_for_prod() {
    local branch
    branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
    if [[ "$branch" != "main" ]]; then
        echo -e "${RED}[ABORT] Prod deploys are only allowed from branch 'main' (current: '$branch').${NC}" >&2
        echo "        Use './deploy.sh dev' instead." >&2
        exit 1
    fi
}

if [[ "$ACTION" != "stop" && ( "$TARGET" == "prod" || "$TARGET" == "both" || -z "$TARGET" ) ]]; then
    require_main_for_prod
fi

stop_env() {
    local env="$1"
    local compose_file="$2"
    local project="$3"
    local port="$4"

    echo -e "${YELLOW}========================================"
    echo " Stop: $env"
    echo " $(date '+%Y-%m-%d %H:%M:%S')"
    echo -e "========================================${NC}"

    save_state_before_stop "$env" "$port"
    [[ "$env" == "prod" ]] && backup_prod_data
    force_stop_containers "$project" "$compose_file"

    echo -e "${GREEN}[OK] $env stopped${NC}"
}

case "$TARGET" in
    prod)
        [[ "$ACTION" == "stop" ]] \
            && stop_env "prod" "docker-compose.yml" "empire1-prod" "8080" \
            || { build_assets; deploy "prod" "docker-compose.yml" "empire1-prod" "8080"; }
        ;;
    dev)
        [[ "$ACTION" == "stop" ]] \
            && stop_env "dev" "docker-compose.dev.yml" "empire1-dev" "8180" \
            || { build_assets; deploy "dev" "docker-compose.dev.yml" "empire1-dev" "8180"; }
        ;;
    both|"")
        build_assets
        deploy "prod" "docker-compose.yml" "empire1-prod" "8080"
        deploy "dev"  "docker-compose.dev.yml" "empire1-dev" "8180"
        ;;
    *)
        echo "Usage: $0 [-f|-w] [prod|dev|both] [stop]" >&2
        exit 1
        ;;
esac

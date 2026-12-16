#!/usr/bin/env bash
# Disposable-database check (TotalConnect): CI stubs + selected migrations on a throwaway Postgres 16,
# to a throwaway Postgres 16, re-runs isolation tests, then deletes it. Never touches Supabase.
# Usage: scripts/ci-db.sh   (needs Postgres 16 binaries: initdb, pg_ctl, psql)
set -euo pipefail
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1)}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d); PORT=${PG_PORT:-54331}
RUNAS=(); if [ "$(id -u)" = 0 ]; then chown -R postgres "$TMP"; RUNAS=(su postgres -s /bin/bash -c); fi
run(){ if [ ${#RUNAS[@]} -gt 0 ]; then "${RUNAS[@]}" "$*"; else bash -c "$*"; fi; }
run "$BIN/initdb -D $TMP/data -U postgres -A trust >/dev/null"
run "$BIN/pg_ctl -D $TMP/data -o '-p $PORT -k $TMP -c listen_addresses=' -l $TMP/log -w start >/dev/null"
trap 'run "$BIN/pg_ctl -D $TMP/data -m fast stop >/dev/null" || true; rm -rf "$TMP"' EXIT
P=("$BIN/psql" -h "$TMP" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
"${P[@]}" -c "create database ci" >/dev/null
# Only migrations whose base tables are stubbed are applied (others depend on production-only tables).
for f in "$ROOT"/supabase/ci/*.sql ${CI_MIGRATIONS:-$ROOT/supabase/migrations/20261216120000_suite_integration_links.sql $ROOT/supabase/migrations/20261216130000_lender_tabs_and_timecards.sql}; do
  "${P[@]}" -d ci -f "$f" >/dev/null 2>"$TMP/err" || { echo "FAIL $(basename "$f")"; grep -E 'ERROR' "$TMP/err" | head -3; exit 1; }
  echo "applied $(basename "$f")"
done
echo "tables: $("${P[@]}" -d ci -tAc "select count(*) from information_schema.tables where table_schema='public'") · RLS-disabled tables: $("${P[@]}" -d ci -tAc "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity")"
for t in "$ROOT"/tests/db/*.sql; do "${P[@]}" -d ci -f "$t"; done

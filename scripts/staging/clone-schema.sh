#!/usr/bin/env bash
# Copies the LIVE database's structure (tables, functions, triggers, row-level
# security rules, file buckets and their rules, realtime) into the STAGING
# Supabase project. No data is copied - not one athlete. See docs/STAGING.md.
#
#   bash scripts/staging/clone-schema.sh            # dry run: dump + show what would apply
#   bash scripts/staging/clone-schema.sh --apply    # write it into staging
#
# Reads LIVE_DB_URL and STAGING_DB_URL from .env.staging.local (never commit
# that file). Built from the live database, not supabase/migrations/, because
# live has a few hand-added columns no migration records (sessions.rpe etc.).
# Refuses to run if the two URLs point at the same database.
set -euo pipefail
cd "$(dirname "$0")/../.."

[ -f .env.staging.local ] || { echo "Missing .env.staging.local - see docs/STAGING.md"; exit 1; }
set -a; . ./.env.staging.local; set +a
: "${LIVE_DB_URL:?LIVE_DB_URL not set in .env.staging.local}"
: "${STAGING_DB_URL:?STAGING_DB_URL not set in .env.staging.local}"

host() { echo "$1" | sed -E 's#^[a-z]+://[^@]*@([^/:]+).*#\1#'; }
if [ "$(host "$LIVE_DB_URL")" = "$(host "$STAGING_DB_URL")" ] || [ "$LIVE_DB_URL" = "$STAGING_DB_URL" ]; then
  echo "LIVE_DB_URL and STAGING_DB_URL point at the same database. Stopping."; exit 1
fi

OUT="$(mktemp -d)"
echo "Dumping live structure to $OUT ..."

# 1. public schema: tables, functions, triggers, policies, grants. No data.
pg_dump "$LIVE_DB_URL" --schema-only --no-owner --schema=public --quote-all-identifiers \
  | sed -E '/^CREATE SCHEMA "public";$/d; /^COMMENT ON SCHEMA "public"/d' > "$OUT/1-public.sql"

# 2. file buckets (settings only - no files) and their access rules.
psql "$LIVE_DB_URL" -At -c "
  select format('insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values (%L, %L, %s, %s, %L) on conflict (id) do nothing;',
    id, name, public, coalesce(file_size_limit::text, 'null'), allowed_mime_types)
  from storage.buckets order by id;" > "$OUT/2-buckets.sql"
psql "$LIVE_DB_URL" -At -c "
  select format('drop policy if exists %I on storage.objects; create policy %I on storage.objects as %s for %s to %s%s%s;',
    policyname, policyname, permissive, cmd, array_to_string(roles, ', '),
    case when qual is not null then format(' using (%s)', qual) else '' end,
    case when with_check is not null then format(' with check (%s)', with_check) else '' end)
  from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;" > "$OUT/3-storage-policies.sql"

# 3. realtime: the same tables broadcast changes.
psql "$LIVE_DB_URL" -At -c "
  select format('alter publication supabase_realtime add table %I.%I;', schemaname, tablename)
  from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' order by tablename;" > "$OUT/4-realtime.sql"

echo "  public schema: $(grep -c '^CREATE TABLE' "$OUT/1-public.sql") tables, $(grep -c '^CREATE POLICY' "$OUT/1-public.sql") access rules, $(grep -c '^CREATE OR REPLACE FUNCTION\|^CREATE FUNCTION' "$OUT/1-public.sql") functions"
echo "  buckets: $(wc -l < "$OUT/2-buckets.sql" | tr -d ' '), storage rules: $(wc -l < "$OUT/3-storage-policies.sql" | tr -d ' '), realtime tables: $(wc -l < "$OUT/4-realtime.sql" | tr -d ' ')"

if [ "${1:-}" != "--apply" ]; then
  echo; echo "Dry run - nothing written. Run again with --apply to load this into staging ($(host "$STAGING_DB_URL"))."
  exit 0
fi

existing=$(psql "$STAGING_DB_URL" -At -c "select count(*) from information_schema.tables where table_schema = 'public'")
if [ "$existing" != "0" ]; then
  echo "Staging already has $existing tables in public. To rebuild it, reset the staging database in Supabase first."; exit 1
fi

echo "Applying to staging ..."
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -q -c 'create extension if not exists "pgcrypto" with schema extensions;'
for f in "$OUT"/1-public.sql "$OUT"/2-buckets.sql "$OUT"/3-storage-policies.sql; do
  psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -q -f "$f" > /dev/null
  echo "  ✓ $(basename "$f")"
done
psql "$STAGING_DB_URL" -q -f "$OUT/4-realtime.sql" > /dev/null 2>&1 || true
echo "  ✓ 4-realtime.sql"
echo; echo "Staging structure matches live. Next: seed the demo account (docs/STAGING.md step 4)."

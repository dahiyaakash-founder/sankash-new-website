#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
work="$(mktemp -d "${RUNNER_TEMP}/staff-invites.XXXXXX")"
repo="$PWD"
mkdir -p "$work/supabase/migrations" "$work/supabase/functions/team-management"

# A new local project; the production configuration and .env are never copied.
cat > "$work/supabase/config.toml" <<'TOML'
project_id = "sankash-disposable-staff-test"
[auth]
site_url = "http://127.0.0.1:3000"
additional_redirect_urls = ["http://127.0.0.1:3000/ops/accept-invite"]
[db.seed]
enabled = false
TOML

# Authentic role, profile, lead, history and attachment tables and their RLS
# migrations. Omit unrelated jobs, historic individual assignments and seed data.
for timestamp in 20260329175409 20260329180619 20260329182102 20260330114243 20260330114316 20260331044223 20260331125746 20260408090847 20261207120000; do
  cp "$repo"/supabase/migrations/"${timestamp}"_*.sql "$work/supabase/migrations/"
done
cp "$repo/supabase/functions/team-management/index.ts" "$work/supabase/functions/team-management/"
cp -R "$repo/supabase/functions/_shared" "$work/supabase/functions/" 2>/dev/null || true

cd "$work"
trap 'supabase stop --no-backup >/dev/null 2>&1 || true' EXIT
supabase start --exclude studio,postgres-meta,logflare,vector,imgproxy,realtime >/dev/null
supabase status --output env > "$work/local.env"
node "$repo/scripts/ci/staff-invite-check.mjs" "$work/local.env"

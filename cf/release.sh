#!/bin/sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
SHA=$(git rev-parse HEAD)
CHANGED=$(git status --porcelain -- public cf/src cf/wrangler.jsonc cf/release.sh server.js test.js test-scene.js)
if [ -n "$CHANGED" ]; then
  printf 'Release sources are not committed:\n%s\n' "$CHANGED" >&2
  exit 1
fi
REMOTE=$(git ls-remote origin refs/heads/main | cut -f1)
if [ "$SHA" != "$REMOTE" ]; then
  printf 'Push main before deploying: local %s, remote %s\n' "$SHA" "$REMOTE" >&2
  exit 1
fi

npm test
(cd cf && npx wrangler deploy)

CHECK=$(mktemp)
trap 'rm -f "$CHECK"' EXIT HUP INT TERM
ATTEMPT=0
until curl -fsS "https://joinstillroom.com/nav.mjs?release=$SHA" -o "$CHECK" &&
  cmp -s public/nav.mjs "$CHECK" &&
  curl -fsS "https://joinstillroom.com/quiet?release=$SHA" -o "$CHECK" &&
  grep -q "from './nav.mjs'" "$CHECK"; do
  ATTEMPT=$((ATTEMPT+1))
  if [ "$ATTEMPT" -ge 12 ]; then
    printf 'Live asset verification failed after 12 retries\n' >&2
    exit 1
  fi
  sleep 5
done
printf 'Deployed and verified main %s at https://joinstillroom.com/quiet\n' "$SHA"

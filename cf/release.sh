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
curl -fsS "https://joinstillroom.com/nav.mjs?release=$SHA" -o "$CHECK"
cmp public/nav.mjs "$CHECK"
curl -fsS "https://joinstillroom.com/quiet?release=$SHA" | grep -q "from './nav.mjs'"
printf 'Deployed and verified main %s at https://joinstillroom.com/quiet\n' "$SHA"

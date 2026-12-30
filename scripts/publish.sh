#!/bin/sh
# The only way to publish purser.ingleby.com. Needs the owner's yes first.
set -eu
cd "$(dirname "$0")/.."
# A stale or changed checkout would put old pages back over newer ones.
git fetch -q origin main
if [ -n "$(git status --porcelain)" ] || [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "not publishing: this checkout is not a clean copy of origin/main" >&2
  exit 1
fi
node --test tests/*.test.mjs
npx --yes wrangler@4 pages deploy live --project-name purser-ingleby --branch main
node scripts/publish-check.mjs live https://purser.ingleby.com

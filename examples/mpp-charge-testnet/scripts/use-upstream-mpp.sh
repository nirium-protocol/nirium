#!/usr/bin/env bash
# Runs the example against the upstream @stellar/mpp fix, until it is published
# (stellar/stellar-mpp-sdk#108). Published 0.7.1 cannot sign a charge on
# stellar-sdk 17: its client calls toEnvelope().v1(), which sdk 17 made a property.
#
# This rewrites package.json/package-lock.json in your working tree only.
# Undo with: git checkout -- package.json package-lock.json && npm install --legacy-peer-deps
set -euo pipefail
cd "$(dirname "$0")/.."

SHA="${1:-59a6c8d}"   # upstream main, includes the stellar-sdk 17 fix (#99, #102)
WORK="${MPP_UPSTREAM_DIR:-/tmp/stellar-mpp-sdk}"

if [ ! -d "$WORK/.git" ]; then
  git clone --quiet https://github.com/stellar/stellar-mpp-sdk "$WORK"
fi
git -C "$WORK" fetch --quiet --depth 200 origin main
git -C "$WORK" checkout --quiet "$SHA"
echo "building @stellar/mpp from $SHA"
(cd "$WORK" && npm install --no-audit --no-fund --legacy-peer-deps >/dev/null && npx tsc)

TARBALL="$WORK/$(cd "$WORK" && npm pack --silent | tail -1)"
echo "packed $TARBALL"

# mppx must move with it: 0.7.1's peer range is 0.6.x, the fix needs 0.13.4.
npm pkg set "dependencies.@stellar/mpp=file:$TARBALL" 'dependencies.mppx=0.13.4' 'overrides.mppx=$mppx'
npm install --no-audit --no-fund --legacy-peer-deps
echo
echo "done. npm run doctor should now say the charge client is compatible."

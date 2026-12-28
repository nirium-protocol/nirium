#!/usr/bin/env bash
# Which package a release tag publishes, and whether it is only a rehearsal (#225).
# Usage: release-target.sh <tag> <is-prerelease: true|false>
# Prints dir= and dry_run= for $GITHUB_OUTPUT, or stops with the reason.
set -euo pipefail

tag=$1
prerelease=$2
fail() { echo "::error::$1" >&2; exit 1; }

name=${tag%@*}
version=${tag##*@}
case "$name" in
  nirium) dir=packages/sdk ;;
  nirium-cli) dir=packages/cli ;;
  nirium-mcp) dir=packages/mcp ;;
  *) fail "$tag is not a tag of an npm package in this repo" ;;
esac
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || fail "$tag does not end in a version such as 1.2.3 or 1.2.3-rc.1"

# nirium-cli@4.3.4-rc.1 rehearses 4.3.4: package.json already says 4.3.4.
release=${version%%-*}
packaged=$(node -p 'require(process.argv[1]).version' "./$dir/package.json")
[ "$packaged" = "$release" ] || fail "$tag needs version $release in $dir/package.json, which says $packaged"

dry_run=true
if [ "$prerelease" = false ] && [ "$version" = "$release" ]; then
  dry_run=false
  git merge-base --is-ancestor HEAD origin/main || fail "$tag points to a commit that is not on main"
fi

echo "dir=$dir"
echo "dry_run=$dry_run"

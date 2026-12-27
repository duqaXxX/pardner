#!/usr/bin/env bash
# The checks of a tag and its commit that `release.yml`, `release-app.yml` and `release-ios.yml`
# make before they install, build or publish anything. Run from the checkout, with full history
# and `node`, and with these in the environment:
#
#   TAG (the tag's name)  SHA (its commit)  REPO (owner/name)  GH_TOKEN (read access to Actions)
set -euo pipefail

version="$(node -p 'require("./package.json").version')"
if [ "$TAG" != "v$version" ]; then
  echo "::error::the tag $TAG does not name package.json's version $version"
  exit 1
fi
# The release is a plain x.y.z: neither the signed manifest nor TestFlight holds a prerelease, and
# npm publishes one only under a dist-tag `release.yml` does not give.
case "$version" in
  *-*|*+*) echo "::error::$version is a prerelease, which is not released"; exit 1 ;;
esac
if ! grep -qF "## [$version] - " docs/CHANGELOG.md; then
  echo "::error::docs/CHANGELOG.md has no section for $version"
  exit 1
fi
git fetch --no-tags origin main
if ! git merge-base --is-ancestor "$SHA" origin/main; then
  echo "::error::$SHA is not on main"
  exit 1
fi
# CI's push run on this commit, on main: none, or one that has not succeeded, stops here.
# CI runs on main only for a commit that changes package.json (ci.yml), so the tag
# belongs on the commit that sets the version: any other has no run. A run still going
# has no conclusion yet; a later merge that changes package.json can cancel it (re-run
# it, then this).
conclusions="$(gh api "repos/$REPO/actions/workflows/ci.yml/runs?head_sha=$SHA&event=push&branch=main" \
  --jq '[.workflow_runs[] | (.conclusion // .status)] | join(" ")')"
if [ -z "$conclusions" ]; then
  echo "::error::CI has no push run on $SHA (it runs on main only for the commit that sets the version)"
  exit 1
fi
for conclusion in $conclusions; do
  if [ "$conclusion" != "success" ]; then
    echo "::error::CI on $SHA: $conclusions"
    exit 1
  fi
done

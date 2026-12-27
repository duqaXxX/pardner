#!/bin/sh
# Builds the iPhone app (iPhone app design, M9): the shared code into ios/built/, then the app with the
# version of package.json. The arguments go to xcodebuild: a destination, a configuration, the signing.
# `archive` as the first one makes an archive (the release workflow) in place of a build.
set -eu
action=build
if [ "${1:-}" = archive ]; then
  action=archive
  shift
fi
# The caller's folder is kept, so that a relative path in an argument stays theirs. An empty CDPATH: with
# one set, `cd` may go elsewhere, and says where.
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
# From the root: the build tool writes each source's path relative to the current folder, into the app.
(cd "$root" && node ios/build-resources.ts)
version=$(node -p 'require(process.argv[1]).version' "$root/package.json")
exec xcodebuild "$action" -project "$root/ios/Pardner.xcodeproj" -scheme Pardner MARKETING_VERSION="$version" "$@"

#!/usr/bin/env bash
#
# Runs the whole suite on Linux, in a container, as a way to find what a Linux host would change
# (CI runs on Linux only the folders whose tests depend on no platform, and claims no Linux support):
# the project's Node
# (the version in `.node-version`), `npm ci` on a clean copy (no node_modules, dist, build or
# .git), and a user that is not root, since root ignores file permissions and some tests depend on them. A test that passes on macOS
# can still fail on Linux, where every lock is a listening socket instead of a `flock`.
#
#   npm run test:linux                  the working tree, uncommitted changes included
#   npm run test:linux -- --ref <rev>   one commit, as git has it (what a push sends)
#
# Needs Docker. Exits 2 when Docker cannot be reached, else with the status of `npm test`.
# PARDNER_LINUX_IMAGE picks another image (default `node:` and the content of `.node-version`).

set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
image="${PARDNER_LINUX_IMAGE:-node:$(tr -d '[:space:]' < "$root/.node-version")}"
ref=""
if [ "${1:-}" = "--ref" ]; then
  ref="${2:?--ref needs a revision}"
fi

if ! docker info >/dev/null 2>&1; then
  echo "test:linux: Docker cannot be reached; start it and run this again." >&2
  exit 2
fi

source_tar() {
  if [ -n "$ref" ]; then
    git -C "$root" archive --format=tar "$ref"
  else
    # macOS's tar stores extended attributes as `._<name>` files, which Linux would extract as
    # files of their own (`._x.test.ts` among the tests); COPYFILE_DISABLE leaves them out.
    COPYFILE_DISABLE=1 tar -C "$root" --exclude=./node_modules --exclude=./dist \
      --exclude=./build --exclude=./.git -cf - .
  fi
}

# The suite's own limit per file is 300 seconds; the whole run gets 20 minutes.
# `--init`: a first process that reaps what a test kills, as a real machine's does.
source_tar | docker run --rm -i --init --user node "$image" bash -c '
  set -e
  work="$HOME/work"
  mkdir "$work"
  tar -xf - -C "$work"
  cd "$work"
  node --version
  npm ci --no-audit --no-fund >/dev/null
  timeout 1200 npm test
'

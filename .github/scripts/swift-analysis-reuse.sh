#!/usr/bin/env bash
#
# Says whether a CodeQL run, a pull request's or a push of main's, may upload main's own Swift result
# in place of analysing (codeql.yml): the analysis takes about 21 minutes of a macOS runner, and most
# pull requests change nothing it compiles.
#
#   EVENT=pull_request NEWEST='{"id":1,...}' GITHUB_OUTPUT=... bash swift-analysis-reuse.sh
#
# Run it at the root of the checkout of the pull request's merge commit, or of the commit a push brought
# to main. `NEWEST` is main's newest Swift analysis as GitHub lists it, which `plan` reads once
# (codeql.yml): this script judges that one and lists nothing itself. It writes `reuse=<id>`, its id,
# when every condition below holds, and `reuse=` for anything else, with one line that says which case
# it was. `plan` never runs the run's own copy of this file, so that what is being judged cannot loosen
# the comparison that judges it.
set -euo pipefail

EVENT="${EVENT:?EVENT is required}"
OUTPUT="${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"

# The files whose content the Swift analysis depends on: what it compiles, how it is run and this
# comparison. Whatever the case, since the runner's disk does not tell `iOS/` from `ios/`. That disk
# folds more than git's `icase`, which folds ASCII letters alone: a long s (U+017F) in place of the
# `s` of `ios/` opens `ios/`, and the Kelvin sign (U+212A) names `k`. So a changed path with a
# character outside ASCII, wherever it is, gives the whole analysis, before these are compared: the
# repository's paths hold none.
# The `.gitattributes` files too: they decide the text that is checked out, and so compiled, while
# the comparison reads git's blobs, which they leave as they are.
compared=(
  ':(icase,glob)**/*.swift'
  ':(icase,glob)**/.gitattributes'
  ':(icase)ios'
  ':(icase)desktop/native'
  ':(icase).github/workflows/codeql.yml'
  ':(icase).github/scripts/swift-analysis-reuse.sh'
)

errors="$(mktemp)"
changed="$(mktemp)"
trap 'rm -f "$errors" "$changed"' EXIT

whole() {
  echo "whole analysis: $1"
  echo "reuse=" >> "$OUTPUT"
  exit 0
}

said() { tr '\n' ' ' < "$errors"; }

[ "$EVENT" = "pull_request" ] || [ "$EVENT" = "push" ] \
  || whole "the event '$EVENT' is not a pull request or a push"

newest="${NEWEST:-}"
[ -n "$newest" ] || whole "no analysis of main was handed over"
jq -e 'type == "object"' <<< "$newest" > /dev/null 2> "$errors" \
  || whole "what was handed over is not an analysis: $(said)"

# A finding or an error on main means a whole analysis: how a reused result with findings is taken
# was never tried.
jq -e '.error == "" and .warning == "" and .results_count == 0' <<< "$newest" > /dev/null \
  || whole "main's newest Swift analysis has an error, a warning or a result: $(jq -c '{id, error, warning, results_count}' <<< "$newest")"

id="$(jq -r '.id' <<< "$newest")"
commit="$(jq -r '.commit_sha' <<< "$newest")"
# Both go on to commands, so only the shapes GitHub gives them.
[[ "$id" =~ ^[0-9]+$ && "$commit" =~ ^[0-9a-f]{40}$ ]] \
  || whole "main's newest Swift analysis holds no usable id and commit: $(jq -c '{id, commit_sha}' <<< "$newest")"

git fetch --quiet --no-tags --depth=1 origin "$commit" 2> "$errors" \
  || whole "the analysed commit $commit could not be fetched: $(said)"
# `-z` writes each path's own bytes, where git otherwise quotes them in ASCII; `--no-renames` lists
# the old path of a moved file too. To a file: a `$(...)` would drop the NUL bytes and git's status.
git diff --name-only -z --no-renames --ignore-submodules=none "$commit" HEAD > "$changed" 2> "$errors" \
  || whole "the changed paths could not be listed: $(said)"
outside="$(LC_ALL=C tr -d '\000-\177' < "$changed" | wc -c)"
[ "$outside" -eq 0 ] || whole "a changed path holds a character outside ASCII"
# `--ignore-submodules=none` shows a submodule that asks to be ignored.
differs=0
git diff --quiet --ignore-submodules=none "$commit" HEAD -- "${compared[@]}" 2> "$errors" || differs=$?
case "$differs" in
  0) ;;
  1) whole "a compared file differs from commit $commit, the one main's analysis $id read" ;;
  *) whole "git diff failed with exit $differs: $(said)" ;;
esac

echo "reusing main's Swift analysis $id of commit $commit: no compared file differs"
echo "reuse=$id" >> "$OUTPUT"

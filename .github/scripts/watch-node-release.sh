#!/usr/bin/env bash
#
# Opens the Node release watch's issue, brings the open one up to date, or closes it once
# `.node-version` holds the latest release of its major.
#
# The issue is the state: there is no counter to keep, so a missed run costs nothing and a run that
# happens twice writes the same thing. At most one issue is open: an open one is edited, never
# joined by a second. The body is rewritten every time, which notifies nobody.
#
#   GH_TOKEN=... REPO=owner/name bash .github/scripts/watch-node-release.sh
#
# DRY_RUN=1 reads the repository and prints what it would write, touching nothing.
set -euo pipefail

REPO="${REPO:?REPO is required}"
LABEL="node release"
# A security release is taken at once; any other release goes with the weekly updates.
HIGH="priority: high"
MEDIUM="priority: medium"
LOW="priority: low"

number="$(gh issue list --repo "$REPO" --label "$LABEL" --state open --limit 1 \
  --json number --jq '.[0].number // empty')"

# The machine's own node, never `npm run` or `npx`: this script holds a token that writes issues,
# and the report imports Node's standard library only. A failing download or report ends the run
# (`pipefail`), so a bad index never closes or rewrites the issue.
report="$(curl -fsS --retry 3 --max-time 60 https://nodejs.org/dist/index.json \
  | PINNED="$(cat .node-version)" node .github/scripts/node-release-report.mjs)"

if [ -z "$report" ]; then
  echo ".node-version holds the latest release of its major; nothing to report"
  if [ -n "$number" ]; then
    if [ -n "${DRY_RUN:-}" ]; then
      echo "would close issue #$number"
    else
      gh issue close "$number" --repo "$REPO" \
        --comment "\`.node-version\` holds the latest release of its major. Closing." >/dev/null
      echo "closed issue #$number"
    fi
  fi
  exit 0
fi

title="$(printf '%s' "$report" | jq -r .title)"
body_file="$(mktemp)"
trap 'rm -f "$body_file"' EXIT
printf '%s' "$report" | jq -r .body > "$body_file"
if [ "$(printf '%s' "$report" | jq -r .security)" = "true" ]; then
  priority="$HIGH"; others=("$MEDIUM" "$LOW")
else
  priority="$MEDIUM"; others=("$HIGH" "$LOW")
fi

# A closed issue with this title means the release was checked: with no open issue to update,
# opening one would ask for the same check again.
if [ -z "$number" ]; then
  checked_in="$(TITLE="$title" gh issue list --repo "$REPO" --label "$LABEL" --state closed \
    --limit 100 --json number,title --jq '[.[] | select(.title == env.TITLE)][0].number // empty')"
  if [ -n "$checked_in" ]; then
    echo "$title: checked in #$checked_in; nothing to open"
    exit 0
  fi
fi

if [ -n "${DRY_RUN:-}" ]; then
  if [ -n "$number" ]; then echo "would update issue #$number: $title ($priority)"
  else echo "would open an issue: $title ($priority)"; fi
  echo "--- body"; cat "$body_file"
  exit 0
fi

gh label create "$LABEL" --repo "$REPO" --color 0e8a16 \
  --description "A Node release newer than the project's .node-version" \
  >/dev/null 2>&1 || true
gh label create "$HIGH" --repo "$REPO" --color b60205 \
  --description "Breaks something the owner uses today, or blocks other work" \
  >/dev/null 2>&1 || true
gh label create "$MEDIUM" --repo "$REPO" --color fbca04 \
  --description "Improves daily use" \
  >/dev/null 2>&1 || true

if [ -z "$number" ]; then
  number="$(gh issue create --repo "$REPO" --label "$LABEL" --label "$priority" --title "$title" \
    --body-file "$body_file" | grep -oE '[0-9]+$')"
  echo "opened issue #$number"
else
  gh issue edit "$number" --repo "$REPO" --title "$title" --body-file "$body_file" \
    --add-label "$priority" --remove-label "${others[0]}" --remove-label "${others[1]}" >/dev/null
  echo "updated issue #$number"
fi

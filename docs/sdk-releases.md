# SDK releases

Back to [Contributing](../CONTRIBUTING.md#sdk-releases).

- [Running the probe](#running-the-probe)
- [What a claim says](#what-a-claim-says)
- [The certificate and the pin rule](#the-certificate-and-the-pin-rule)
- [The Claude back end alone](#the-claude-back-end-alone)
- [What the source reads of the SDK](#what-the-source-reads-of-the-sdk)
- [What a release adds and removes](#what-a-release-adds-and-removes)
- [The messages compared with the fixtures](#the-messages-compared-with-the-fixtures)
- [The limits the probe checks](#the-limits-the-probe-checks)
- [The release watches](#the-release-watches)

## Running the probe

pardner pins `@anthropic-ai/claude-agent-sdk` to an exact version in `package.json` and runs the
Claude Code CLI that package bundles. The suite replays recorded streams, so it cannot see what a
new Claude Code CLI does differently. The **probe** can. It runs the daemon's own session code
against the real CLI the SDK bundles, with the chat faked, and uses your Claude Code login and tokens
from your plan (Haiku, and Sonnet for the one scene that needs auto mode), so it runs on your machine and is not part of `npm test`:

```
node probe/main.ts            # the pinned SDK, if it is not certified yet; if it is, its stored report
node probe/main.ts --latest   # the newest release on npm, in a temporary git worktree
node probe/main.ts --force    # run even if already certified
node probe/main.ts --surface --from <sdk.d.ts>   # what the installed release adds to that file: no token
node probe/main.ts --scene interrupt   # one scene alone (repeat --scene for more), with the scenes it needs
```

`--scene` is for developing a claim: it runs the named scenes on the installed release, prints
each of their claims' outcome and the stream shapes no fixture has, and stores and certifies
nothing. The full run certifies.

`--latest` works on a worktree of `HEAD`, so commit a change to the probe before using it.

## What a claim says

Each claim in `probe/claims.ts` ends in one of five outcomes:

| Outcome | Meaning |
|---|---|
| HOLDS | the probe caused the event and the behaviour was there |
| BROKEN | the probe caused the event itself and the behaviour was missing: do not pin the release |
| UNPROVEN | the event did not happen, so nothing was learned |
| RETIRED | Claude Code no longer offers the event |
| FELL | a limit claim only: the probe caused the event and the limit of `docs/limits.md` was gone |

A **gesture** claim is one the probe causes itself (a prompt, `/stop`, a resume). A **model**
claim needs Claude to act (call Bash, read a file), so when it fails it is UNPROVEN, never
BROKEN: Claude may simply have chosen otherwise. A **limit** claim holds while a limit of the Agent
SDK section of [docs/limits.md](limits.md) holds (a command still not offered, a tool still
absent, a line of the system prompt still the SDK's). When it does not, the outcome is FELL: the
release is not broken, the limit is gone, and the report asks for the row to change. A limit claim
never blocks a certificate and never moves the exit status; one the run could not prove is
UNPROVEN and goes in the hand checklist. Each reads something that is really there (the Bash tool
in a request, the preset's sections of the system prompt, the initialization message) and is
UNPROVEN otherwise, and it FELL only when a value it parses, or the one command or line it
finds, differs from the measured one, so that a reworded prompt or a failed capture never reads
as a fallen limit.

## The certificate and the pin rule

The release is certified, and its version
added to `probe/certified-versions.json` (with the ids of the limit claims that fell, under `fell`),
only when every gesture claim holds or is retired. What
the run could not prove is printed as a checklist of things to try in a chat, followed by the By
hand field of the functions in [docs/features.md](features.md), whose pages map every feature to its tests, its
probe claims and what nothing checks automatically; a new feature or claim adds its section there.
A feature that rests on the SDK (what it does depends on what the SDK or the CLI emits, accepts
or lists) has a claim in its Probe field, or `by hand: <why>` when a probe cannot see it (the Chrome
extension, for one), which the checklist prints; a feature that does not rest on it (the chat, the
daemon's own words, npm, the LaunchAgent) reads `n/a: <reason>` of a few words. `none`, an
empty field, a mix of the forms and a reason that names a claim fail `test/probe/features.test.ts`.
A failure of the machine rather than the SDK (a turn past its time limit, the network) leaves its
claims UNPROVEN.

Each claim also records the facts it rests on (`seen`) that can differ while it holds: names,
counts of what the probe itself sent, field sets and booleans, never conversation content, a
path, an id, a time or a token count. A fact the pass condition fixes is not kept. A run that certifies writes them to
`probe/observations/<sdk version>.json`, beside the certificate, and the file is committed. The
report sorts every claim against the file of the newest certified release before the probed one
(the certificates of the checkout decide, also for a `--latest` run in a worktree) and lists the
claims, each with its kind, in this order. A release that is already certified prints the report
again from the stored files, at no cost:

| Group | Meaning |
|---|---|
| Changed | the claim holds on other facts than the baseline's; the lines that differ are printed (`+` added, `-` removed, `~` changed) with the `docs/features.md` functions tied to the claim |
| No longer supported | BROKEN |
| Newly supported | FELL: the `docs/limits.md` row the claim checks is printed beside it, and the run ends by asking for the page to change |
| Not proven | UNPROVEN, with its entry in the hand checklist; the kind shows whether it blocks certification (a `gesture` claim does, a `model` or `limit` claim does not) |
| No baseline | the claim holds, but the baseline has no stored facts for it (or no earlier release is certified), so nothing is compared |
| Unchanged | the claim holds on the same facts |
| Retired | RETIRED |

The probe does not judge a change better or worse: read each one, with the features named beside
it, before pinning. The pin rule is that no claim is BROKEN, no gesture claim is UNPROVEN and
every changed claim was read and accepted in the pull request that moves the pin, which also
commits the new observations file. A changed claim does not alter the exit status; the last line
of the claims says how many changed and how many limits fell. A new claim sets `seen` in its scene; a claim that has no
fact that can differ while it holds says so in `NO_FACTS` of `test/probe/verdicts.test.ts`.

The design follows the upgrade guard of [seedeep](https://github.com/duqaXxX/seedeep).

## The Claude back end alone

`node probe/live-agent.ts` is a second live run, of the Claude back end alone: checks through
`ClaudeBackend` and `ClaudeSession` on Haiku, in fresh temporary folders with none of your
settings loaded, one `PASS` or `FAIL` line each. It spends a few cents of tokens, is not tied to a
release, and exits 1 when a check fails.

## What the source reads of the SDK

Before its scenes, the probe checks
[docs/sdk-surface.md](sdk-surface.md), the table of every type, field,
value, method and option of the SDK the source depends on, against the release it runs on. A row
the package no longer defines is BROKEN and stops the run with exit status 3 before any token is
spent. A row marked `reference` that the published
[reference](https://code.claude.com/docs/en/agent-sdk/typescript) no longer names is UNPROVEN and
is listed to be read by hand. The same step reads the bundled CLI for the variables the daemon
sets that only Claude Code's own source reads (`CLI_VARIABLES` in `probe/surface.ts`): one the
binary no longer names, or a CLI that cannot be read, stops the run with exit status 3 as well.
The rows the reference never named and no claim covers are counted;
`node probe/main.ts --surface` lists them and runs both checks, with no token spent. A
change that reads a new field, key or value of the SDK adds its row there in the same pull
request; `test/agent/claude/sdk-surface.test.ts` fails on an imported SDK name with no row.

## What a release adds and removes

A run on a release that is not certified yet also prints, after the claims, Claude Code's own
changelog from the CLI of the newest certified release below it to the CLI under test, every
entry (`probe/changelog.ts`).

A `--latest` run also prints what the release adds beside what it could change: the names its
`sdk.d.ts` declares that the pinned one does not and the names it no longer declares, under "Added
to the SDK" and "Removed from the SDK". The names are the exported declarations, the members of
each object type and interface as `Type.member` (`Options.model`, `SDKCompactBoundaryMessage.uuid`),
the members of the `SDKMessage` union and the `subtype` of each system message
(`system:task_started`). A limit row of `docs/limits.md` and a feature function of `docs/features.md` may
name in a `Rests on` cell or field the SDK names and the `/commands` it depends on, in backticks, or leave
the cell empty when nothing in the SDK would show a change. A cell names only names that exist in
the pinned release, so matching is by name and by owner type: a row that names a type
(`SDKToolProgressMessage`, `Options`) is printed as a candidate when that type gains or loses a
member, a row that names a `Type.member` or a `/command` when that one is removed or gone, and a
new command a limit row lists is a fallen limit candidate. A limit row reads "may now be
supported" for an addition, a feature row "added: check this row"; a removal is "may break" for
both. A candidate is a place to look, never a verdict. If either `sdk.d.ts` or a `Rests on` cell
cannot be read, the run logs one line saying so, prints no block and keeps its exit status. These lines never move the exit
status. `node probe/main.ts --surface --from <sdk.d.ts>` prints the same block for the installed
package against any older `sdk.d.ts` (unpack one with `npm pack @anthropic-ai/claude-agent-sdk@<version>`
outside the repository), with no token spent. `test/probe/diff.test.ts` fails on a `Rests on` name
that the pinned `sdk.d.ts` does not define and on a `/command` that neither
`test/fixtures/sdk/server-info.json` nor a limit row lists.

The probe also compares the commands a session is offered on the release with the list recorded
in `test/fixtures/sdk/server-info.json`, and prints the ones that are new or gone after the
claims. A new command is typed in the chat as `/name` from the day the release is pinned: try it in
a thread, decide what the chat shows for it, then record the list again. The comparison stops no
certificate. `node probe/main.ts --commands` runs it alone, with no token spent.

## The messages compared with the fixtures

Every message the scenes' sessions read is also compared with the streams under `test/fixtures/sdk/`
(`probe/shapes.ts`): per kind of record, the key paths and the type of their value, content and
order left out; a `null` matches any type the path is known with. A kind, a path or a built-in tool
that no fixture shows is a difference, printed with the claims, and any difference stops the
certificate (exit status 4). When the source reads what changed, record that fixture again (and its
goldens with `npm run golden`); when it does not, add the entries the probe prints to
`probe/accepted-shapes.json`, with the Claude Code version, in the pull request that moves the pin,
and commit them before running `--latest` again. Only what a run adds is checked: a path the
fixtures hold and a run did not produce may be one its scenes never caused, so a field that a
release removes or renames shows here only as its new name.

The scenes cause only some of the messages the fixtures hold. A full recording (`probe/families.ts`)
adds one session per family of the others: a subagent and its report, a question answered, a
Monitor, a skill run with `context: fork`, `/clear` and `/usage`, and an API error from a local stub
with a made-up key. Each session has the daemon's session options but its setting sources: none (the
project's alone for the skill), so the owner's settings are not applied, and the claude.ai
connectors are off (`ENABLE_CLAUDEAI_MCP_SERVERS=false`). A family that does not cause what it is
for (the AskUserQuestion call, a subagent's report...) has not finished. Its messages join the
comparison above, and each family lists, as a warning that stops nothing, the paths of its fixtures
it did not produce. The probe runs it when its scenes find a difference, when the SDK's message
types differ from those of the last full recording, when that one is 7 days old, or with `--full`. A
full recording where every family finished writes `probe/full-recording.json`; a family that did not
finish is recorded again on the next run. The report gives each family's cost as its sessions state
it (`total_cost_usd`).

## The limits the probe checks

Every row of the Agent SDK section of [docs/limits.md](limits.md) has a `Checked by` cell:
the ids of the limit claims that check it, or `by hand:` and why (it needs Claude, a phone or
a chat client). `test/docs.test.ts` requires one of the two in every row and a row for every limit claim.
One claim (`P23`) sends every command the page lists as not offered to a session; a command
answered otherwise while others still say `isn't available in this environment` makes it FELL,
and answers that are all reworded or silent leave it UNPROVEN. Another (`P25`) leaves a command
running in the background and reads the turn Claude Code opens by itself when it ends: it holds
while nothing in the stream says what woke that turn. `L1` to `L6`, `L8` and `L9` read requests,
the initialization message and records: the Bash tool's time limits (`L1`, FELL only when a number
differs), the identity line (`L4`), the hint on `!` (`L5`) and the compaction instructions (`L8`)
in a request; the tools, agents and skills (`L3`, `L6`) in the initialization message; and the
records of a turn (`L2` no `session_state_changed`, `L9` no `active_goal`). `L10` holds while no dialog comes for a
message another session sends to a receiver that asks. A FELL claim means
the row leaves the page or changes, in the pull request that moves the pin.

## The release watches

The **SDK release watch** workflow (`.github/workflows/sdk-release-watch.yml`) reads, every day,
the latest `@anthropic-ai/claude-agent-sdk` release from the npm registry, runs `npm test` on it on a macOS runner,
and keeps one issue labelled `sdk release` and `priority: high` with the versions, the outcome and
the checks left to do by hand (`.github/scripts/watch-sdk-release.sh`,
`.github/scripts/sdk-release-report.mjs`). The body is rewritten on each run; a comment is added
once per new version and whenever the suite does not pass. Close the issue once the release is checked: a closed issue with the same title is not
opened again.

The **Node release watch** workflow (`.github/workflows/node-release-watch.yml`) reads, every day,
Node's release index and keeps one issue labelled `node release` while a newer release of the
major in `.node-version` is out, with `priority: high` when a security release is among those
between (`.github/scripts/watch-node-release.sh`, `.github/scripts/node-release-report.mjs`). A
pull request moves `.node-version`; the watch closes the issue once the pin is the latest.

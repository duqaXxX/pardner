# Architecture: the turn-end message

Back to [Architecture](../architecture.md).

The sections of this page:

- [Turn-end message](#turn-end-message)
- [The mark of a work's end](#the-mark-of-a-works-end)

## Turn-end message

The turn-end message is one context line, shown once when the session has ended everything it was doing,
and at a forced end (`/stop`, a restart that does not take the work up again, a lost process, an error). The session decides it and
no provider does: `ThreadSession.showTurnEndIfEnded` runs at that moment, right after the
checkmark (`ThreadSession.reactDoneIfIdle`), at the forced ends (`ThreadSession.abandon`, which a
close and a lost process reach, and the end of a turn or of a task that `/stop` cut), and when
what held the end back goes without a turn's end: a reply's end that failed for good
(`ThreadSession.awaitLanding`) or a prompt that could not start. One definition of the end serves the checkmark
and the turn-end message, `ThreadSession.sessionEnded`: nobody to answer, no unlanded reply, and
`ThreadSession.quiet`, so a condition added to it reaches both. An error does not hold the turn-end message
back as it holds the checkmark. The turn-end message goes under the reply the session's latest work wrote
into (`ThreadSession.turnEndOwedTo`: a turn that started, a report, a standalone update), through
`Reply.showTurnEnd`, and stays owed until the chat says it landed there. The relay chat draws it as a text of its own below the reply (`say` `turn-end`; the app reads `footer` for it too, the word a bot of an earlier release wrote): the work's length, then the session's line (the fields below in the turn-end message's order, each left out when not known, `effort high` or `effort auto (medium)`, `⏸ plan mode on` in place of `⚡ bypass permissions on`, the folder's last two names), written by `turn-end.turnEndFields` and `turn-end.valueWithDetail` as `/status` writes them, and, in a channel of the owner's alone, `TurnEndFields.sessionCost` (never the 5-hour and weekly limits, which the app reads from the bot's usage, kind 18): the latest non-null `turn_ended.cost` of the session, null for an account the agent reported with a plan when it connected (the plan the bot's profile carries, never the limits' account, which a reading kept from before a login switch can still name), kept in memory and reset with the tokens at a new client. The cost is money and stays out of `turnEndFields`, so neither the session's line nor `/status` carries it. The account's email and plan are not written: the app reads the plan from the bot's profile. Work that starts while the turn-end message
is read owes its own, on its own reply, and the read is dropped. It goes on a reply and never on a
line of the daemon's own: after `/stop` it stays on the reply the stop ended, with the line that
says the stop below it. A prompt that could not start wrote no work and is never named, so it
gets none, and a reply whose end did not land takes none. A turn-end message drawn before stays where it
is, and a reply keeps the first turn-end message drawn on it. No reply's end carries the turn-end message, so a reply that rests for background work shows none
(`Reply.rest`), and a turn's end never predicts the session's. A forced end reads what it can:
the agent is not asked for the context usage then, so its turn-end message carries the model and context share of the last read (none when no read was ever made),
and the turn-end message is left out only when nothing at all can be read. When the core expects a report
that never comes (a misattributed turn), the turn-end message waits for `constants.INJECTED_TURN_WAIT`. The turn-end message is handed over as fields
(`TurnEndFields`, from `SessionMeter.turnEndData`), and the provider writes the line: first the work it closes (`TurnEndFields.work`), from the prompt that began
it, or the first turn of a report when no prompt did, to the moment the session ended everything,
background reports included, written as the terminal writes a turn's length
(`turn-end.formatWorkDuration`) and `done` with the end time (a chat may draw it as a date, which each reader's
client shows in its own time zone); the start is kept in memory only, so a daemon restart
begins a new count at the next prompt or turn, and `/status` never has it. Then `⚡ bypass permissions on` when bypass is on, the model from `AgentSession.contextUsage`
(the SDK's `getContextUsage()`, named by the display name of the agent's model list, `core/models.ts`;
after a model switch, the id of the latest `model_changed` until a turn that went to the model ends
or the usage names that id, `SessionMeter.modelSwitched`; a switch inside a turn waits for the next one), the advisor the session runs with (`AgentSession.advisor`, with the `advisor` capability; read at every turn-end message and `/status`: the thread's own value, none while the agent's tool cannot run, and never the settings files' `advisorModel`), the effort level, the name of the folder this thread was opened in,
the git branch and the uncommitted changes of the folder the session works in, the session's tokens
from the turn's `turn_ended` event (the `modelUsage` of the `result` record, summed by
`turn-end.sessionTokens`), the context percentage from the same `contextUsage`; and, in `/status` only (the turn-end message leaves them out), the 5-hour and
weekly limits with the time to each reset, and last the account the agent is logged in to.
With limits, that account is the one they were read for (`UsageLimits.account`), so that a login
switched since the thread connected never shows one account's limits beside another's name;
without them it is the account the thread's process reported at its connect (`AgentInfo.account`).
For Claude both are the email of the initialize answer's `account`, which the SDK reads once, when
the process starts; both are kept in memory only. `/status` shows the account's plan beside
it; the turn-end message does not. The folder the session works in is the `cwd` of the
latest hook input, which follows a `cd` and a worktree (`ThreadSession.workingDirectory`, set by the
event `folder_changed`): the back end registers a `Stop` hook, and a `PostToolUse` hook after every
tool, so a turn stopped or failed before its `Stop` still moves it. A subagent's hook names the
subagent's own folder (one with a worktree of its own works there) and moves nothing. Until a hook reports it, and
again after the agent process restarts, it is the thread's own folder. The changes are the lines
inserted and deleted since the last commit, staged and unstaged, untracked files not counted, as
ccstatusline's git-changes counts them. They come from plumbing commands
(`git diff-files --shortstat` and `git diff-index --cached --shortstat HEAD`, the empty tree before
a first commit), which never write the index: `git diff` refreshes it under `index.lock`, and a diff
killed at `turn-end.GIT_TIMEOUT` would leave the lock behind and stop every commit. The branch and the
changes show only where that folder is in a repository the daemon's git may run in
(`AgentBackend.trustedRepository`, for Claude `trust.trustedRepository`: one the owner trusted in
Claude Code by its own key, since a trusted folder does not stand for a repository inside it);
anywhere else no git runs and the turn-end message leaves both out (`/bind` and `/status` name the
repositories below the folder still to trust: `AgentBackend.untrustedRepository`, for Claude
`trust.untrustedRepository`, and `listing.untrustedRepositories`, at most
`directory.UNTRUSTED_ROWS`, each with `AgentWords.trust` at its key),
since a diff runs the `clean` filters a repository's config names. git is given the repository with
`--git-dir` and started at the repository's root (`turn-end.runGit`), so it searches for nothing from
the folder: a planted `.git` file, a bare layout or a `core.worktree` there is never read.
`core.fsmonitor` is off, and `--ignore-submodules=dirty` keeps git out of every nested repository
the index names, so a submodule counts by its checked-out commit alone, also one set to
`ignore = all`. Inside the repository's own `.git` directory the branch alone shows. All the git
calls of one turn-end message share `turn-end.GIT_TIMEOUT` (`turn-end.gitState`), and a git process still running
when it passes is killed. The effort level is the one Claude Code reports in the input of the `Stop`
hook (`effort.level`, the event `effort_observed`); `/effort` and `/model` run no hook, so after one
of them the turn-end message follows the event `effort_changed`, which the Claude back end reads from the
output of the command (`Set effort level to ...`, `translate.effortChanged`) in the result that
names the command in `local_command`. A model change that names no level says null.
The model follows the event `model_changed`, which the Claude back end reads from the `to_model` of
the `PostModelSwitch` hook, run before the command's result: `getContextUsage()` still names the
model before the command after it (measured 2026-10-16, Claude Code 2.1.301). Every `source` of the
hook counts, since each is a change of the model the turn-end message names. A connect to a new process drops
the event's model: a new client starts from its own state, and the `PostModelSwitch` of a resume, if
the hook runs on one, sets it again.
The core keeps the owner's setting (`SessionMeter.effortSetting`: a fixed level, or null for the
agent's default) apart from the level the last turn ran at (`SessionMeter.effort`), and
`SessionMeter.effortFields` builds the turn-end message from both. A fixed level shows as itself (the level
a turn reports instead, if it differs, since that ran). With the default, the turn-end message shows the
agent's word for it (`Capabilities.effortDefault`; Claude: `auto`) in `TurnEndFields.effort`, and
the observed level in `TurnEndFields.effortObserved`, which the turn-end message draws as
`auto (medium)`, as the terminal's `/effort` reads `auto (currently medium)`. Once a turn has
reported that the model takes no effort (`effort_observed` with a null level), the turn-end message shows
`not supported` (`texts.EFFORT_NOT_SUPPORTED`) whatever the setting, until a turn reports a level,
a command changes the effort or the model, or the agent changes the model (`model_changed`). A change
of model clears the observed level too: the setting alone shows until a turn reports on the new one.
An agent with no default word shows the observed level alone, left out until reported, unless the daemon
itself just set a stored level, and `not supported` once a turn reports a model that takes none.
The limits come from the agent (`AgentBackend.usageLimits`, present with the
capability `usageLimits`); for Claude they are read on a session of its own. The read asks the SDK's
structured usage request first (`ClaudeSession.usageStructured`, no model turn, checked by
`usage-structured.ts`): the percent is the request's `utilization` and the reset the date of its `resets_at`.
The text of Claude Code's `/usage` is the fallback, sent as a prompt and read by `usage.ts`, when the request
answers no plan limits (an API key) or no window at all, answers a shape the validator refuses, fails, is missing from the SDK or takes
more than 10 seconds. The prompt is sent after a good structured answer too: its result carries `credential_expires_at`,
the end of the login, which `UsageLimits.loginEndsAt` holds (`null` when the result has none, absent when the `/usage` run failed or was
silent for 10 seconds after good limits, which is no failed read). The request is marked experimental in `sdk.d.ts`, so every release is checked (probe
claim P51). `UsageProbe` writes `usage: structured` or `usage: text fallback (<reason>)` to the log when the source
changes from the previous read's, and `usage: no limits read for a plan account` when a plan account first reads no limit. When the limits came from the structured call and the `/usage` run for the login's end date failed, it writes `usage: login end date not read (timeout|error)`, once for a run of failures with the same reason: it writes again when the reason changes or after a read that got the date.
Each read starts a session and closes it, never kept on disk (`persistSession` false), so that the limits
and the account come from one process started for the read,
started in the home directory with none of the owner's setting sources, without the
permission to bypass and without the Chrome flag (`UsageProbe`, over `ClaudeBackend.startBare`).
The core caches them for five minutes (`turn-end.UsageCache`, `turn-end.USAGE_TTL`); the event `limits_changed`, which
the back end makes of the SDK's rate-limit record, invalidates the cache. A turn starts a read in the
background, and a turn's end starts another (`UsageCache.readAfterTurn`, within the five minutes too) once a read
has given limits and they hold no reset to come for the 5-hour window, since the message that opens a window comes after the read
of its turn's start. It waits for the turn-start read first. An
after-turn read that failed, or answered a window with still no reset to come, keeps the turns' ends from reading
for the cache's five minutes, and one that answered no 5-hour window for 30. A turn in which a request failed to
authenticate is followed by none, since a read that names an account clears the signed-out mark, and neither is
a session closed meanwhile. A read the owner asks for from the app (`UsageCache.readNow`) passes the five minutes
and both holds, sets neither, and starts at most one process in 15 seconds; a request inside those seconds is answered
as read once any read has given limits since that one started. An asked read that failed or named no account does not
start the five minutes, so the next turn's start reads again, on a new login if the owner made one. The turn-end message
waits for no read and takes what the cache holds; `/status` waits for a read on its way, up to `constants.USAGE_WAIT`
(10 seconds). The cache dates the limits
(`readAt`), which the bot's usage (kind 18) carries as `at`, and an
`invalidate` during a read leaves the cache stale. A probe with no answer
within `usage.USAGE_TIMEOUT` gives up and closes its session. The limit fields exist only with a
claude.ai subscription. A field that cannot be read is left out.
The git fields and the trust verdict come from one lookup, `directory.verdictBy` (the agent's
`trustedRepository`, then, with `folderTrust` declared and no trusted repository, its `untrustedRepository`;
neither runs git; an error from either is logged and gives no verdict), made by `turn-end.gitReading` under `turn-end.GIT_TIMEOUT` with the git calls: a lookup that
stalls gives no mark and no git fields. Where the agent says the repository holding the folder lacks only
the owner's trust, `SessionMeter.turnEndData` passes `TurnEndFields.gitUntrusted` and the provider draws a
mark in place of the git fields (`git: not trusted`); `/status` shows `Git: not trusted` and names that
repository, read from the folder the session works in and so possibly outside the bound folder, with the line that asks for the trust. A repository
with no work tree git can list, a lookup that fails (logged) and an agent without `folderTrust` give no mark.
The lookup runs at every turn-end message, so trusting the repository in the agent's terminal gives a normal turn-end message on
the next turn with no restart.

`/status`, sent inside a session's thread, lists the same values one per line (`Model: ...`,
`Context: ...`), read by the same `SessionMeter.turnEndData` and written from the same list,
`turn-end.turnEndFields`, as the turn-end message writes them (`turn-end.formatStatusFields`), then the running
tasks; bypass and the folder are left out, since its Mode and Directory lines show them. When the
session works in another folder than the one it was opened in, a `Working in:` line names it before
the values. Once the thread has a session id, a `Terminal:` line under `Session:` gives
`cd <folder> && claude --resume <id>` (`directory.terminalLine`), which continues the same session
in the terminal: a session created through the SDK stays out of the terminal's picker
([Continuing a session in the terminal](../setup/using-it.md#continuing-a-session-in-the-terminal)). While a turn or background work runs,
warnings follow it (`ThreadSession.terminalWarnings`). For a back end with a login folder of
its own (`CLAUDE_CONFIG_DIR`) the command carries `CLAUDE_CONFIG_DIR=<folder>` before `claude`,
since `AgentBackend.words` is built from the folder the back end resolved. The folder is the
thread's own, quoted for the shell; the id is stored from the
first turn's `session_started` event, so the line shows during that turn too. The line is written
with `ChatProvider.code`, which lengthens the span's fence around any backtick in it, and is left out
when the folder cannot be used (`DirectoryUnavailable`). It starts the thread's agent process when
none is running, since the model and the context come from it (the context usage is answered before
a session's first turn and during a turn; measured: "Usage before first turn"). The session tokens
are those of the process's last result, left out until its first turn and after a result that
reports none (`/usage`, `/clear`). Claude Code's version comes with a turn's `init` record and not
with the start (measured: "Version on init"), so a process started by `/status` shows
`started, version shown after the first turn`. When the directory is missing, unreadable or not
trusted, the status ends with the message a prompt would get there; when the process fails to start
for another reason, it ends with the error line a prompt would get.

## The mark of a work's end

`ThreadChat.workEnded` tells the chat once that the thread's work has ended, for a chat that tells the
owner of it (the member is optional). The session calls it when `ThreadSession.sessionEnded` holds, as for
the turn-end message, and the work held a prompt of the owner's not told yet (`ThreadSession.endOwed`,
read by `tellWorkEnded`). `durationMs` runs from the start of the work, null when that is not known.

A prompt makes the work owed when it is queued, or when its turn starts. These never do: a word of the
daemon's, a command in `AgentWords.upkeep`, the model, effort and advisor commands, a `!command` the owner
declines, a run the agent starts by itself (a scheduled one included) and the turn a stop cut. A restart's
resume prompt counts from its turn alone, so one that is refused or dropped leaves the work cut.

A work that ends on an error is told: a lost process, a session that cannot be resumed, and a prompt that
failed before it could be queued (`ThreadSession.promptFailed`, after the error line, and after the prompt's
answer where a message of the owner's stands for the prompt). An error that came while a question about a
message not yet sent was open is told when the question is declined, by the owner or by a stopping daemon,
and a prompt that failed during a run of the agent's own when the run ends. A work the owner ends is told
nothing, also with such a question open: `/stop` and the stop of a task, the deletion of the thread or of the held
message, the forgetting of its channel, the move to the terminal and ending the session with its process. So
is work a restart takes up again, and a resumed turn whose login had expired.

The crash repair tells it too, with no duration, for work the crash cut that no restart takes up: a thread
with a reply left open, or with a working or waiting root that has no open request or has one raised inside
a turn among them. A thread whose open requests all ask about a message not yet sent (the same-folder
question, the terminal's, a `!command` confirmation) is told nothing, also when a background task ran behind
them, since `state.json` does not record running tasks.

The chat is told one turn of the event loop after the turn's end (`ThreadSession.endWork`), so each
prompt's `handled` comes first: the relay chat's answer is queued before the mark, which an app that reads
no mark takes for a turn-end message. The relay chat writes it as a `turn-end` with no line
([the relay chat](../relay-provider.md)) and rings the owner's phones for it
([pushes](../relay-provider.md#pushes-to-the-owners-phones)).

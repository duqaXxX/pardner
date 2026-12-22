# Replies

Back to [Features](../features.md).

The functions of this page:

- [A prompt gets one reply that grows as the agent writes; one longer than the chat can hold goes on in further messages](#a-prompt-gets-one-reply-that-grows-as-the-agent-writes-one-longer-than-the-chat-can-hold-goes-on-in-further-messages)
- [A shell command that runs shows its seconds: the app writes `Running · 12s` on its line, counted every second from the start the daemon sends; a background command's closed line ends `✓ Done · 5m 00s` or `× Failed · 5m 00s`](#a-shell-command-that-runs-shows-its-seconds-the-app-writes-running--12s-on-its-line-counted-every-second-from-the-start-the-daemon-sends-a-background-commands-closed-line-ends--done--5m-00s-or--failed--5m-00s)
- [A message to a subagent that has ended draws no card: `⎿ Resuming agent <id>` as a small grey line](#a-message-to-a-subagent-that-has-ended-draws-no-card--resuming-agent-id-as-a-small-grey-line)
- [A refusal and the model that answers instead: Claude Code's sentence as a quoted warning, the turn-end message on the new model, the refused text kept and marked](#a-refusal-and-the-model-that-answers-instead-claude-codes-sentence-as-a-quoted-warning-the-turn-end-message-on-the-new-model-the-refused-text-kept-and-marked)
- [A run of tool calls is one task card: the call running now, then the counts of what ended in the terminal's words, opening on its shell commands; when the reply ends, a run with none folds into one line](#a-run-of-tool-calls-is-one-task-card-the-call-running-now-then-the-counts-of-what-ended-in-the-terminals-words-opening-on-its-shell-commands-when-the-reply-ends-a-run-with-none-folds-into-one-line)
- [An Edit or a Write shows once it has ended: one collapsed container titled with the call's line (`Update(notes.txt)`), the sentence under it, the diff or the new file's first lines inside, and no card. One that failed is a card with the reason](#an-edit-or-a-write-shows-once-it-has-ended-one-collapsed-container-titled-with-the-calls-line-updatenotestxt-the-sentence-under-it-the-diff-or-the-new-files-first-lines-inside-and-no-card-one-that-failed-is-a-card-with-the-reason)
- [Status reaction: one on each session's root message, ⏳ working, ✋ waiting for you, ✅ ended or stopped with `/stop`, ❌ error or a restart that cut it short, 🔄 in place of ⏳ while a stop or restart waits for the thread; a Claude Code process lost while the session is idle changes nothing](#status-reaction-one-on-each-sessions-root-message--working--waiting-for-you--ended-or-stopped-with-stop--error-or-a-restart-that-cut-it-short--in-place-of--while-a-stop-or-restart-waits-for-the-thread-a-claude-code-process-lost-while-the-session-is-idle-changes-nothing)
- [Thread activity: the core tells the chat that a thread is working while a message of yours has no finished answer and while the agent says it works, and that it is compacting while it compacts, and never counts what runs](#thread-activity-the-core-tells-the-chat-that-a-thread-is-working-while-a-message-of-yours-has-no-finished-answer-and-while-the-agent-says-it-works-and-that-it-is-compacting-while-it-compacts-and-never-counts-what-runs)
- [Reply turn-end message: one line, once, under the reply of the session's latest work when the session has ended everything, and at a forced end (a text of the bot on the relay chat); the usage boxes at the foot of the app's sidebar (one per account) and the account's line in Settings, Bots](#reply-turn-end-message-one-line-once-under-the-reply-of-the-sessions-latest-work-when-the-session-has-ended-everything-and-at-a-forced-end-a-text-of-the-bot-on-the-relay-chat-the-usage-boxes-at-the-foot-of-the-apps-sidebar-one-per-account-and-the-accounts-line-in-settings-bots)
- [The advisor while one is set: `advisor Opus` in the turn-end message after the model, `Advisor:` in `/status`](#the-advisor-while-one-is-set-advisor-opus-in-the-turn-end-message-after-the-model-advisor-in-status)
- [Approvals: Approve and Deny buttons for a tool call, each resolved only in its own thread; a request still waiting when the Claude Code process ends is withdrawn](#approvals-approve-and-deny-buttons-for-a-tool-call-each-resolved-only-in-its-own-thread-a-request-still-waiting-when-the-claude-code-process-ends-is-withdrawn)
- [Questions: the form shows every option whole, takes your own answer as the last option, Other, optional Notes with a real option, and a review page with Edit, and the answers stay in the reply as one record](#questions-the-form-shows-every-option-whole-takes-your-own-answer-as-the-last-option-other-optional-notes-with-a-real-option-and-a-review-page-with-edit-and-the-answers-stay-in-the-reply-as-one-record)
- [A compaction is a line of the reply: `Compacting conversation` with its running time, then `Conversation compacted` and `20.7k → 5.0k tokens`, on `/compact` and when Claude Code compacts on its own](#a-compaction-is-a-line-of-the-reply-compacting-conversation-with-its-running-time-then-conversation-compacted-and-207k--50k-tokens-on-compact-and-when-claude-code-compacts-on-its-own)
- [The relay chat writes a reply's text as it is written: held text goes out as a part every 5 seconds while the prompt has no answer, after a pause of 1 second, and before a call's line, `finish` and the end of the turn; a report turn's text goes out per pause](#the-relay-chat-writes-a-replys-text-as-it-is-written-held-text-goes-out-as-a-part-every-5-seconds-while-the-prompt-has-no-answer-after-a-pause-of-1-second-and-before-a-calls-line-finish-and-the-end-of-the-turn-a-report-turns-text-goes-out-per-pause)
- [A turn's tool calls are lines of the thread, one per call: written when the call starts and again when its status, output or preview changes, closed `Stopped` (an error after `/stop`) or `Running in background` at the turn's end, cut at a line end when one passes the size of a message](#a-turns-tool-calls-are-lines-of-the-thread-one-per-call-written-when-the-call-starts-and-again-when-its-status-output-or-preview-changes-closed-stopped-an-error-after-stop-or-running-in-background-at-the-turns-end-cut-at-a-line-end-when-one-passes-the-size-of-a-message)
- [Finished calls of a reply fold into one muted line in the terminal's words (`Read 2 files, ran 3 shell commands`), opened by a click on their own rows; a running, waiting or failed call, a background command, an agent, a card, a diff and a call with an image keep their rows](#finished-calls-of-a-reply-fold-into-one-muted-line-in-the-terminals-words-read-2-files-ran-3-shell-commands-opened-by-a-click-on-their-own-rows-a-running-waiting-or-failed-call-a-background-command-an-agent-a-card-a-diff-and-a-call-with-an-image-keep-their-rows)
- [A call to an MCP tool is titled as the terminal titles it, by the server and the tool: `claude.ai Claude Docs - batch (MCP)`, `plugin:context7-plugin:context7 - resolve-library-id (MCP)`, with the call's first text input after it](#a-call-to-an-mcp-tool-is-titled-as-the-terminal-titles-it-by-the-server-and-the-tool-claudeai-claude-docs---batch-mcp-plugincontext7-plugincontext7---resolve-library-id-mcp-with-the-calls-first-text-input-after-it)
- [API errors: a reply Claude Code wrote itself about a failure shows its text; a background subagent's failed request is the reason in its end line](#api-errors-a-reply-claude-code-wrote-itself-about-a-failure-shows-its-text-a-background-subagents-failed-request-is-the-reason-in-its-end-line)

## A prompt gets one reply that grows as the agent writes; one longer than the chat can hold goes on in further messages

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/stream.test.ts`, `test/agent/claude/reply/renderer.test.ts`
- Probe: P1, P3, P20
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

### Details

- Two text blocks with no tool call between them (the inner turns of a `/goal`) are written a paragraph apart.

## A shell command that runs shows its seconds: the app writes `Running · 12s` on its line, counted every second from the start the daemon sends; a background command's closed line ends `✓ Done · 5m 00s` or `× Failed · 5m 00s`

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/chat/relay/lines-out.test.ts`, `test/desktop/rows/line.test.ts`
- Probe: P10
- Rests on:
- By hand: No test draws the counter as it runs. Not run yet in the built app: ask for `sleep 20` in a thread and watch the line count each second, then end `✓ Done` for a background command

## A message to a subagent that has ended draws no card: `⎿ Resuming agent <id>` as a small grey line

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/report-turn.test.ts`
- Probe: P35
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## A refusal and the model that answers instead: Claude Code's sentence as a quoted warning, the turn-end message on the new model, the refused text kept and marked

- Test suite: `test/agent/claude/translate.test.ts`, `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/sessions.test.ts` (`the turn-end message names the model that answered after a refusal of the session's model`), `test/agent/claude/reply/golden.test.ts`
- Probe: by hand: a refusal cannot be provoked on demand
- Rests on: `SDKModelRefusalFallbackMessage`, `SDKModelRefusalNoFallbackMessage`
- By hand: Not run yet: it waits for the next real refusal on the dev instance (Opus 5.5 flags some sessions). Check that the quoted warning shows Claude Code's sentence whole, that the turn-end message names the fallback model, and note where the warning falls among the text (the notice's place in the stream is unmeasured) and what the `↩ Retracted` line points at; check `/status` and the next turn's turn-end message too. A fallback of a subagent alone (`scope: local`) must leave the session's model as it was

## A run of tool calls is one task card: the call running now, then the counts of what ended in the terminal's words, opening on its shell commands; when the reply ends, a run with none folds into one line

- Test suite: `test/agent/claude/reply/previews.test.ts`, `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/stream.test.ts`
- Probe: P10
- Rests on:
- By hand: Run on 2026-10-27 on desktop for a 300 s command: the running card counts its seconds, and the ended card lists its line; not run yet on iOS. Not run yet for the one card: ask for three shell commands in a row, one of which fails, and one that runs over 30 s: one card names the command that runs, by its description, and reads `Ran 3 shell commands` when the run has ended; when the reply ends the card stays, opens on the three commands, the long one included, on desktop and iOS, and rings no second notification. A run of reads alone (`Read 2 files`) gives way to that line in grey, with no mark. On desktop, open the card while the reply is still written: it stays open when the reply's last words and its turn-end message arrive

## An Edit or a Write shows once it has ended: one collapsed container titled with the call's line (`Update(notes.txt)`), the sentence under it, the diff or the new file's first lines inside, and no card. One that failed is a card with the reason

- Test suite: `test/agent/claude/reply/previews.test.ts`, `test/agent/claude/reply/renderer.test.ts`
- Probe: P13
- Rests on:
- By hand: Ask for two edits and a new file: each is one row, its title in code style, with no `Update(...)` card above it; a diff opens and closes on desktop and mobile, and one opened while the reply is still written stays open through its later edits; it colours on desktop, the squares on mobile; the subtitle shows while the container is closed, on desktop and mobile; an edit that fails shows as a card with the reason

## Status reaction: one on each session's root message, ⏳ working, ✋ waiting for you, ✅ ended or stopped with `/stop`, ❌ error or a restart that cut it short, 🔄 in place of ⏳ while a stop or restart waits for the thread; a Claude Code process lost while the session is idle changes nothing

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/stream.test.ts`
- Probe: P3, P8, P11
- Rests on:
- By hand: The reaction moves ⏳ to ✅ in the channel list; after `/stop` it shows ✅, not ❌. Start a background command that runs a minute, then restart the daemon: the root shows 🔄 in the channel until the command ends and the session closes, then ✅

## Thread activity: the core tells the chat that a thread is working while a message of yours has no finished answer and while the agent says it works, and that it is compacting while it compacts, and never counts what runs

- Test suite: `test/agent/claude/sessions/thread-line.test.ts` (`an owner turn shows Working from the prompt to the end of its reply`, `a task that outlives its turn leaves the line empty, with no count`, `an owner prompt sent while a background task runs shows Working`, `a report turn shows Working from the task's end, before its first event`, `a subagent left in the background keeps Working until its report has ended`, `a process lost while the agent says it works clears the line`, `a report turn that compacts shows the compacting text, not Working`), `test/agent/claude/sessions/stream.test.ts` (`a task that outlives its turn is not counted by the thread status`), `test/agent/claude/sessions/turn-end-at-the-end.test.ts` (`case 1: Working stays until the turn-end message is drawn, so the thread's bottom never goes blank`), `test/agent/claude/sessions/compaction.test.ts`
- Probe: P22
- Rests on: `SDKSessionStateChangedMessage`
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## Reply turn-end message: one line, once, under the reply of the session's latest work when the session has ended everything, and at a forced end (a text of the bot on the relay chat); the usage boxes at the foot of the app's sidebar (one per account) and the account's line in Settings, Bots

- Test suite: `test/core/turn-end.test.ts`, `test/chat/relay/turn-end-out.test.ts`, `test/core/flows/messages-status.test.ts` (`the turn-end message and /status say git is not trusted for a repository the agent does not cover`, `a folder that is no repository, and an agent with no record of trust, show no git mark`), `test/agent/claude/translate.test.ts`, `test/agent/claude/info.test.ts`, `test/agent/claude/turn-end-git.test.ts`, `test/core/turn-end-git.test.ts`, `test/agent/claude/sessions/turn-end-at-the-end.test.ts`, `test/core/flows/turn-end-forced-end.test.ts`, `test/agent/claude/sessions/work-duration.test.ts`, `test/core/models.test.ts`, `test/agent/claude/sessions/capabilities.test.ts`, `test/conformance/chat.ts`, `test/agent/claude/hooks.test.ts`, `test/agent/claude/usage-probe.test.ts`, `test/agent/claude/usage-structured.test.ts`
- Probe: P2, P3, P14, P15, P16, P51
- Rests on: `Query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat. The account's limits come from the SDK's structured usage request, and the text of `/usage` as its fallback and, always, for the date the login ends: on a Team login and on an API-key login run `timeout -k 10 120 node probe/usage-structured-by-hand.mjs default` and `... apikey` at each SDK release, and read the bot's log for `usage: structured`.

## The advisor while one is set: `advisor Opus` in the turn-end message after the model, `Advisor:` in `/status`

- Test suite: `test/agent/claude/advisor.test.ts`, `test/core/turn-end.test.ts`, `test/core/models.test.ts`, `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/capabilities.test.ts`
- Probe: P50
- Rests on: `Options.settings`, `Settings.advisorModel`, `Query.applyFlagSettings`, `resolveSettings`
- By hand: Checked 2026-10-28 on desktop with the terminal's `/advisor`, before the advisor was set per channel and per thread: the turn-end message and `/status` named the advisor of the settings. Now the turn-end message and `/status` name the thread's own advisor (set with `/advisor` in the channel or the thread, see the commands page) and none while the settings or the environment turn the tool off with `CLAUDE_CODE_DISABLE_ADVISOR_TOOL`; the files' `advisorModel` is not read. Not run yet: on iOS

## Approvals: Approve and Deny buttons for a tool call, each resolved only in its own thread; a request still waiting when the Claude Code process ends is withdrawn

- Test suite: `test/core/requests.test.ts`, `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/lost-request.test.ts`, `test/scenario/step-8-process-lost.test.ts`, `test/scenario/step-14-waiting-call.test.ts`, `test/core/flows/asking.test.ts`
- Probe: P11
- Rests on: `SDKPermissionDeniedMessage`
- By hand: none

## Questions: the form shows every option whole, takes your own answer as the last option, Other, optional Notes with a real option, and a review page with Edit, and the answers stay in the reply as one record

- Test suite: `test/core/requests.test.ts`, `test/agent/claude/requests.test.ts`, `test/agent/claude/reply/previews.test.ts`, `test/agent/claude/sessions/sessions.test.ts`, `test/core/flows/asking.test.ts`
- Probe: P36
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## A compaction is a line of the reply: `Compacting conversation` with its running time, then `Conversation compacted` and `20.7k → 5.0k tokens`, on `/compact` and when Claude Code compacts on its own

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/compaction.test.ts`
- Probe: P21
- Rests on: `SDKCompactBoundaryMessage`
- By hand: In a thread of the app with a few turns send `/compact`: the reply is one line, `Compacting conversation` with `Running` and its time (about 20 seconds in the recordings), then `Conversation compacted` with the counts beside it; the row above the composer reads `Working…` meanwhile

## The relay chat writes a reply's text as it is written: held text goes out as a part every 5 seconds while the prompt has no answer, after a pause of 1 second, and before a call's line, `finish` and the end of the turn; a report turn's text goes out per pause

- Test suite: `test/chat/relay/replies-out.test.ts`
- Probe: n/a: written by the relay chat from the core's text
- Rests on:
- By hand: Ask for a long answer in a thread with the app: the text shows in pieces every few seconds while it is written

## A turn's tool calls are lines of the thread, one per call: written when the call starts and again when its status, output or preview changes, closed `Stopped` (an error after `/stop`) or `Running in background` at the turn's end, cut at a line end when one passes the size of a message

- Test suite: `test/chat/relay/lines-out.test.ts`, `test/chat/relay/inbound.test.ts`
- Probe: n/a: written by the relay chat from the core's lines
- Rests on:
- By hand: Run a prompt that edits a file in a channel with the app: the call's line and its diff appear under the prompt while it runs

## Finished calls of a reply fold into one muted line in the terminal's words (`Read 2 files, ran 3 shell commands`), opened by a click on their own rows; a running, waiting or failed call, a background command, an agent, a card, a diff and a call with an image keep their rows

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/reply/previews.test.ts`, `test/chat/relay/lines-out.test.ts`, `test/desktop/rows/call-fold.test.ts`
- Probe: by hand: the folded line against the terminal's own on one run
- Rests on:
- By hand: Not run yet on `dev`. In a thread, send a prompt that reads two files and runs a command: the calls show as `Read 2 files` and `Ran 1 shell command` lines between the texts, each a click away from its rows, and a failed command keeps its red row. Inline code in a text stands on its own ground with no border

## A failed shell command's line says its exit code and the last line it printed: `Exit code 3 · error: build failed at step 12`

- Test suite: `test/core/reply/plain-tools.test.ts`
- Probe: n/a: the core builds the line from the call's result
- Rests on:
- By hand: Ask Claude to run a command that prints several lines and then fails, such as `for i in 1 2 3; do echo "line $i"; done; echo "error: boom" >&2; exit 3`: the call's row reads `Exit code 3 · error: boom`. A command that fails with no output reads `Exit code 1`, and a command that succeeds folds into `Ran 1 shell command`, whose rows show the call and no result line.

### Details

- The first non-blank line of the result and the last non-blank line are kept together only when the first line is at most 40 characters; the whole row is cut at 200. A longer first line stands alone, cut at 200. A failed call that is not a command keeps its first line alone. The terminal's expanded view shows the whole output, which the app does not yet (see [the limits](../limits/sdk-session-and-tools.md)).

## A call to an MCP tool is titled as the terminal titles it, by the server and the tool: `claude.ai Claude Docs - batch (MCP)`, `plugin:context7-plugin:context7 - resolve-library-id (MCP)`, with the call's first text input after it

- Test suite: `test/agent/claude/translate.test.ts`, `test/core/reply/plain-tools.test.ts`
- Probe: n/a: names are read off the `init` record
- Rests on: `SDKSystemMessage`
- By hand: In a session with an MCP server, ask for one of its tools: the call's line reads `<server> - <tool> (MCP)`

## API errors: a reply Claude Code wrote itself about a failure shows its text; a background subagent's failed request is the reason in its end line

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/sessions.test.ts`
- Probe: P40
- Rests on:
- By hand: Not reproducible on demand against the real API. When a turn ends on an API error, the thread shows the same sentence as the terminal, once Claude Code has given up retrying

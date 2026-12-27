# Replies

Back to [Features](../features.md).

The functions of this page:

- [A prompt gets one reply that grows as the agent writes; one longer than the chat can hold goes on in further messages](#a-prompt-gets-one-reply-that-grows-as-the-agent-writes-one-longer-than-the-chat-can-hold-goes-on-in-further-messages)
- [A shell command that runs shows its seconds after its description, counted every second from the start the daemon sends; a background command's closed line keeps its time, with `failed` on a failed one](#a-shell-command-that-runs-shows-its-seconds-after-its-description-counted-every-second-from-the-start-the-daemon-sends-a-background-commands-closed-line-keeps-its-time-with-failed-on-a-failed-one)
- [A message to a subagent that has ended draws no card: in the app a step, `Resumed <type>(<task>)`](#a-message-to-a-subagent-that-has-ended-draws-no-card-in-the-app-a-step-resumed-typetask)
- [A refusal and the model that answers instead: Claude Code's sentence as a quoted warning, the turn-end message on the new model, the refused text kept and marked](#a-refusal-and-the-model-that-answers-instead-claude-codes-sentence-as-a-quoted-warning-the-turn-end-message-on-the-new-model-the-refused-text-kept-and-marked)
- [A run of tool calls is one task card: the call running now, then the counts of what ended in the terminal's words, opening on its shell commands; when the reply ends, a run with none folds into one line](#a-run-of-tool-calls-is-one-task-card-the-call-running-now-then-the-counts-of-what-ended-in-the-terminals-words-opening-on-its-shell-commands-when-the-reply-ends-a-run-with-none-folds-into-one-line)
- [An Edit or a Write shows once it has ended: one collapsed container titled with the call's line (`Update(notes.txt)`), the sentence under it, the diff or the new file's first lines inside, and no card. One that failed is a card with the reason](#an-edit-or-a-write-shows-once-it-has-ended-one-collapsed-container-titled-with-the-calls-line-updatenotestxt-the-sentence-under-it-the-diff-or-the-new-files-first-lines-inside-and-no-card-one-that-failed-is-a-card-with-the-reason)
- [Status reaction: one on each session's root message, ⏳ working, ✋ waiting for you, ✅ ended or stopped with `/stop`, ❌ error or a restart that cut it for good, 🔄 in place of ⏳ while a stop or restart waits for the thread; a Claude Code process lost while the session is idle changes nothing](#status-reaction-one-on-each-sessions-root-message--working--waiting-for-you--ended-or-stopped-with-stop--error-or-a-restart-that-cut-it-for-good--in-place-of--while-a-stop-or-restart-waits-for-the-thread-a-claude-code-process-lost-while-the-session-is-idle-changes-nothing)
- [Thread activity: the core tells the chat that a thread is working while a message of yours has no finished answer and while the agent says it works, and that it is compacting while it compacts, and never counts what runs](#thread-activity-the-core-tells-the-chat-that-a-thread-is-working-while-a-message-of-yours-has-no-finished-answer-and-while-the-agent-says-it-works-and-that-it-is-compacting-while-it-compacts-and-never-counts-what-runs)
- [Reply turn-end message: one line, once, under the reply of the session's latest work when the session has ended everything, and at a forced end (a text of the bot on the relay chat); the usage boxes at the foot of the app's sidebar (one per account) and the account's line in Settings, Bots](#reply-turn-end-message-one-line-once-under-the-reply-of-the-sessions-latest-work-when-the-session-has-ended-everything-and-at-a-forced-end-a-text-of-the-bot-on-the-relay-chat-the-usage-boxes-at-the-foot-of-the-apps-sidebar-one-per-account-and-the-accounts-line-in-settings-bots)
- [The advisor while one is set: `advisor Opus` in the turn-end message after the model, `Advisor:` in `/status`](#the-advisor-while-one-is-set-advisor-opus-in-the-turn-end-message-after-the-model-advisor-in-status)
- [Approvals: Approve and Deny buttons for a tool call, each resolved only in its own thread; a request still waiting when the Claude Code process ends is withdrawn](#approvals-approve-and-deny-buttons-for-a-tool-call-each-resolved-only-in-its-own-thread-a-request-still-waiting-when-the-claude-code-process-ends-is-withdrawn)
- [Questions: the form shows every option whole, takes your own answer as the last option, Other, optional Notes with a real option, and a review page with Edit, and the answers stay in the reply as one record](#questions-the-form-shows-every-option-whole-takes-your-own-answer-as-the-last-option-other-optional-notes-with-a-real-option-and-a-review-page-with-edit-and-the-answers-stay-in-the-reply-as-one-record)
- [A compaction is a line of the reply: `Compacting conversation` with its running time, then `Conversation compacted` and `20.7k → 5.0k tokens`, on `/compact` and when Claude Code compacts on its own](#a-compaction-is-a-line-of-the-reply-compacting-conversation-with-its-running-time-then-conversation-compacted-and-207k--50k-tokens-on-compact-and-when-claude-code-compacts-on-its-own)
- [The relay chat writes a reply's text as it is written: held text goes out as a part every 5 seconds while the prompt has no answer, after a pause of 1 second, and before a call's line, `finish` and the end of the turn; a report turn's text goes out per pause](#the-relay-chat-writes-a-replys-text-as-it-is-written-held-text-goes-out-as-a-part-every-5-seconds-while-the-prompt-has-no-answer-after-a-pause-of-1-second-and-before-a-calls-line-finish-and-the-end-of-the-turn-a-report-turns-text-goes-out-per-pause)
- [A turn's tool calls are lines of the thread, one per call: written when the call starts and again when what it says changes, closed `Stopped` (an error after `/stop`) or `Running in background` at the turn's end, cut at a line end when one passes the size of a message](#a-turns-tool-calls-are-lines-of-the-thread-one-per-call-written-when-the-call-starts-and-again-when-what-it-says-changes-closed-stopped-an-error-after-stop-or-running-in-background-at-the-turns-end-cut-at-a-line-end-when-one-passes-the-size-of-a-message)
- [The finished steps between two texts of the bot are one summary line (`Read 1 file, ran 1 shell command`) with the icons of their kinds, which a click opens into a row for each step](#the-finished-steps-between-two-texts-of-the-bot-are-one-summary-line-read-1-file-ran-1-shell-command-with-the-icons-of-their-kinds-which-a-click-opens-into-a-row-for-each-step)
- [A click on a call's row opens what the call was given and what it said, closed until then](#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then)
- [A failed shell command's row opens on its exit code and the last lines it printed](#a-failed-shell-commands-row-opens-on-its-exit-code-and-the-last-lines-it-printed)
- [A call to an MCP tool is titled as the terminal titles it, by the server and the tool: `claude.ai Claude Docs - batch (MCP)`, `plugin:context7-plugin:context7 - resolve-library-id (MCP)`, with the call's first text input after it](#a-call-to-an-mcp-tool-is-titled-as-the-terminal-titles-it-by-the-server-and-the-tool-claudeai-claude-docs---batch-mcp-plugincontext7-plugincontext7---resolve-library-id-mcp-with-the-calls-first-text-input-after-it)
- [API errors: a reply Claude Code wrote itself about a failure shows its text; a background subagent's failed request is the reason its end gives](#api-errors-a-reply-claude-code-wrote-itself-about-a-failure-shows-its-text-a-background-subagents-failed-request-is-the-reason-its-end-gives)

## A prompt gets one reply that grows as the agent writes; one longer than the chat can hold goes on in further messages

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/stream.test.ts`, `test/agent/claude/reply/renderer.test.ts`
- Probe: P1, P3, P20
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

### Details

- Two text blocks with no tool call between them (the inner turns of a `/goal`) are written a paragraph apart.

## A shell command that runs shows its seconds after its description, counted every second from the start the daemon sends; a background command's closed line keeps its time, with `failed` on a failed one

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/chat/relay/lines-out.test.ts`, `test/desktop/rows/line.test.ts`, `test/desktop/rows/call-rows.window.ts`, `test/desktop/conversation/column.window.ts`
- Probe: P10
- Rests on:
- By hand: No test draws the counter as it runs. Not run yet in the built app: ask for `sleep 20` in a thread and watch the line count each second, then, once the command has ended, open its summary line and see its time on a background command's

### Details

- The time stands right after the call's description, in the muted colour: `12s` while the command runs, `5s` on a finished background command, `3s · failed` with `failed` in red on a failed one. With no start to time from, a successful command shows nothing and a failed one `failed`.
- A line that runs in the background has an icon after its time, with `Running in background` as its tooltip and accessible name, and keeps it once finished, reading `Ran in background`. An agent's finished line has it too, except one that started while the call waited for it, which has no start to tell it by.
- In a thread, the spinner in the column beside the row says that it runs. Under a typed word there is no column, so the row has a spinner after its time.
- A line that waits for you says `Waiting for you` and a line cut off says `Interrupted`, at the same place.
- The list of what still runs above the composer keeps `Running · 12s`.

## A message to a subagent that has ended draws no card: in the app a step, `Resumed <type>(<task>)`

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/report-turn.test.ts`, `test/core/reply/notice-steps.test.ts`
- Probe: P35
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

### Details

- The step is counted `Resumed 1 agent` on its summary line. A message that fails turns the same step into a failed one.
- Where the reply draws no steps, and for an agent whose type and task are no longer kept, it is `⎿ Resuming agent <id>`, the terminal's words.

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

### Details

- In the desktop app a finished Edit or Write folds into [the summary line](#the-finished-steps-between-two-texts-of-the-bot-are-one-summary-line-read-1-file-ran-1-shell-command-with-the-icons-of-their-kinds-which-a-click-opens-into-a-row-for-each-step) of the steps around it. Its preview shows once you open that line and [click its row](#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then).
- A new file's preview holds up to 200 lines and 20,000 characters, then `… +N lines`.

## Status reaction: one on each session's root message, ⏳ working, ✋ waiting for you, ✅ ended or stopped with `/stop`, ❌ error or a restart that cut it for good, 🔄 in place of ⏳ while a stop or restart waits for the thread; a Claude Code process lost while the session is idle changes nothing

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/stream.test.ts`
- Probe: P3, P8, P11
- Rests on:
- By hand: The reaction moves ⏳ to ✅ in the channel list; after `/stop` it shows ✅, not ❌. Start a background command that runs a minute, then restart the daemon: the root shows 🔄 in the channel until the command ends and the session closes, then ✅. A session whose work the restart cuts and takes up again keeps ⏳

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
- By hand: In a thread of the app with a few turns send `/compact`: the reply is one line, `Compacting conversation` with `Running` and its time (about 20 seconds in the recordings), then `Conversation compacted` with the counts beside it; the row above the composer reads `Compacting conversation` meanwhile (`Working…` in the iPhone app)

## The relay chat writes a reply's text as it is written: held text goes out as a part every 5 seconds while the prompt has no answer, after a pause of 1 second, and before a call's line, `finish` and the end of the turn; a report turn's text goes out per pause

- Test suite: `test/chat/relay/replies-out.test.ts`
- Probe: n/a: written by the relay chat from the core's text
- Rests on:
- By hand: Ask for a long answer in a thread with the app: the text shows in pieces every few seconds while it is written

## A turn's tool calls are lines of the thread, one per call: written when the call starts and again when what it says changes, closed `Stopped` (an error after `/stop`) or `Running in background` at the turn's end, cut at a line end when one passes the size of a message

- Test suite: `test/chat/relay/lines-out.test.ts`, `test/chat/relay/inbound.test.ts`
- Probe: n/a: written by the relay chat from the core's lines
- Rests on:
- By hand: Run a prompt that edits a file in a channel with the app: the call's line and its diff appear under the prompt while it runs

## The finished steps between two texts of the bot are one summary line (`Read 1 file, ran 1 shell command`) with the icons of their kinds, which a click opens into a row for each step

- Test suite: `test/desktop/rows/stretch.test.ts`, `test/desktop/rows/call-fold.test.ts`, `test/desktop/thread/list.window.ts`, `test/core/reply/fold-words.test.ts`, `test/core/reply/notice-steps.test.ts`, `test/core/sessions/end-steps.test.ts`, `test/chat/relay/lines-out.test.ts`
- Probe: by hand: the summary line against the terminal's own on one run
- Rests on:
- By hand: Not run yet. In a thread of the app, ask for one turn that reads a file, runs a command that fails, runs a skill, starts a background agent and writes a file of more than 4 lines: once the steps have ended, one line stands between two texts with the icons of their kinds and `· 1 failed`; opened, each step has a row, and a click on the new file's shows 4 lines and `Show all N lines`. While the agent runs, its launch keeps a row of its own. Inline code in a text stands on its own ground with no border

### Details

- A step is a finished tool call (a skill, an agent's launch and a written file included) or a notice of the bot's own: an agent that finished, was stopped, waits on its own background work or is resumed, a message from a subagent or from another session, the end of a background command written apart from its line, and the end of a task of another kind.
- The summary line stands for the steps between two texts of the bot, in a thread and in the answer under a typed word. It shows one icon for each kind it holds (shell command, file read, file written, skill, agent, message, and a wrench for any other tool), in the order the kinds first appear. Its words follow in the same way, one group for each sentence with its count. A call's own row, running or finished, shows the icon of its kind in the same way; a failed or stopped one keeps its own mark.
- `Read N file` and `Ran N shell command` are the terminal's words. The others are Pardner's own, since the terminal has none inside its folded line: `Used N skill`, `Started N agent`, `Wrote N file` (an edit too), `Received N message`, `Finished N agent`, `Stopped N agent`, `Resumed N agent`, `N agent waiting on background work`, `Finished N background command`, `Stopped N background command`, `Finished N task` and, for a tool with no words of its own, `Called N tool`. Each is plural past one.
- A call with a failed hook under it or an image it returned folds like any other: the hook's row and the image stand under its step while the summary line is open. The closed line adds `· N hook failure` (`failures` past one, each repeat counted) in red.
- A failed step adds `· N failed` in red, and the line is closed until you open it, as any summary line is. A call you denied and one that reads `Stopped` are not counted, and neither is an agent's launch: the agent's end is the step that counts.
- A summary line ends at a text, at a request or a question, at a call that runs or waits (an agent's launch runs as long as the agent does), at a compaction's line, a hook's card or the record of answered questions, and at the turn's end. These keep rows of their own. A step that was running joins the lines around it into one when it ends.
- Opened, the line draws a row for each step under a guide line, titled as the step's line is: a command by its description, a file by its path, an agent by its type and task, a message by who sent it. A failed agent's end shows why it failed under its row. [A click on a row](#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then) opens what its step holds.
- A line you opened stays open while its thread is shown, also when a step joins it. A search result that is one of its steps opens it. A step you opened keeps its summary line open, also when it was running and joins one as it ends.
- A reply that draws no steps writes the notices as text: the card of a scheduled run, and the answer to `/stop` for an agent the stop ended.

## A click on a call's row opens what the call was given and what it said, closed until then

- Test suite: `test/core/reply/step-detail.test.ts`, `test/agent/claude/reply/step-detail.test.ts`, `test/chat/relay/lines-out.test.ts`, `test/desktop/rows/step-detail.window.ts`, `test/desktop/rows/line.test.ts`, `test/desktop/thread/step.window.ts`
- Probe: n/a: the core builds the detail from the call's events and the app draws it
- Rests on:
- By hand: Not run yet. In a thread of the app, ask for a command that prints 10 lines, a command that fails, a new file of 30 lines, a skill and a background command: each row is closed and opens on a click to the step's content below, `Show more` and `Show all N lines` open the rest, and the background command's shows its input alone

### Details

A row with something to show has a chevron and opens on a click, inside an opened summary line and outside one, in a thread and under a typed word. The row of a command that has a description shows the description alone, and the command stands in the opened row; with no description the command is the row's title, with `$ <command>` after it.

| Step | What its row opens |
|---|---|
| Shell command | The whole command after `$ `, then its output |
| Edit or Write with a preview | The diff or the new file, with no input and no output |
| Read | A failed one its error. A successful one does not open: its path opens the file |
| Skill | The arguments it was given |
| Message sent to an agent (`SendMessage`) | The words, as Markdown |
| Message received, an agent's report | The words, as Markdown |
| Agent launched or ended | Nothing in the row, except a completed agent's `Report from` row, which opens on the report. In a thread, a click on the launch's step shows [the agent in the thread's place](desktop-thread.md#the-electron-app-shows-an-agents-transcript-in-the-threads-place). A resumed agent's step opens on the words sent to it |
| A plan approved or refused | Nothing: the step does not open, and a refused one says so under its row. The plan's text is on its card only until you answer |
| Any other tool (MCP, web, a `NotebookEdit`, a failed edit) | Every input, one `key: value` line each, then the result |

- A call whose work went to the background keeps its input and no output, whatever its kind. A subagent's calls have no rows, so nothing of them is kept. An answered question's record does not open.
- An Edit or a Write has no row until it ends. One cut before its result (the turn closed) opens on its inputs.
- The bot sends at most 4,000 characters of an input and 30 lines and 4,000 characters of an output, then `… +N lines`, or `…` where no whole line is left out. A failed call's output keeps its first line and its last ones, with the count between them. A call your stop cut reads `Stopped`.
- Closed, an output shows its first 4 lines, and a failed call's its first line and its last 3 in the failure's colour, each on one line cut with an ellipsis. `Show more`, offered also when the column cuts a line, shows every line the bot sent, wrapped, then `Show less`.
- The words of a message or of a report are cut at 6 drawn lines, with `Show more` when more is there.
- A preview shows 4 lines, each on one line cut with an ellipsis, with its line numbers in grey, then `Show all N lines`, or `Show K of N lines` when the bot sent K of the N lines of the file. Every opened preview of a file that the app can open has `Open file` under it, and the path in the title of such a row is no link.
- A failed call whose step holds its output shows only its red mark while closed. One that holds none (a line from an older bot, a step of the bot's own) says its error under its head.
- A row you opened stays open while its thread is shown, also when the call changes. Closing a step leaves its summary line open, and closing the summary line closes its steps.
- With a bot older than this, a row opens only on a preview or a message, and a new file's preview holds 10 lines.
- What a step holds leaves the bot's machine encrypted end to end, is kept by the relay and in the app's copy, and can be read by every member of the channel.

## A failed shell command's row opens on its exit code and the last lines it printed

- Test suite: `test/core/reply/plain-tools.test.ts`, `test/core/reply/step-detail.test.ts`, `test/desktop/rows/step-detail.window.ts`
- Probe: n/a: the core builds the line from the call's result
- Rests on:
- By hand: Ask Claude to run a command that prints several lines and then fails, such as `for i in 1 2 3; do echo "line $i"; done; echo "error: boom" >&2; exit 3`: the call's row has the red mark, and a click shows `Exit code 3` first and `error: boom` last

### Details

- The bot's line also carries the first and the last non-blank line of the result on one row, `Exit code 3 · error: boom`, when the first is at most 40 characters, cut at 200; a longer first line stands alone. The app draws that row under the head only for a line with no output to open, and an app older than the step detail always draws it.
- The terminal's expanded view shows the whole output, where the app has at most 30 lines of it (see [the limits](../limits/sdk-session-and-tools.md)).

## A call to an MCP tool is titled as the terminal titles it, by the server and the tool: `claude.ai Claude Docs - batch (MCP)`, `plugin:context7-plugin:context7 - resolve-library-id (MCP)`, with the call's first text input after it

- Test suite: `test/agent/claude/translate.test.ts`, `test/core/reply/plain-tools.test.ts`
- Probe: n/a: names are read off the `init` record
- Rests on: `SDKSystemMessage`
- By hand: In a session with an MCP server, ask for one of its tools: the call's line reads `<server> - <tool> (MCP)`

## API errors: a reply Claude Code wrote itself about a failure shows its text; a background subagent's failed request is the reason its end gives

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/sessions.test.ts`, `test/core/sessions/end-steps.test.ts`
- Probe: P40
- Rests on:
- By hand: Not reproducible on demand against the real API. When a turn ends on an API error, the thread shows the same sentence as the terminal, once Claude Code has given up retrying

### Details

- In the desktop app the agent's end is a step titled `Agent "<description>" failed`, counted in `· N failed`, with the reason under it once its summary line is opened.

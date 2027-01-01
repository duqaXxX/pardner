# Limits

The sections of this page:

- [Limits of the Claude Agent SDK](#limits-of-the-claude-agent-sdk)
- [Limits of the relay chat](#limits-of-the-relay-chat)
- [Done on the machine](#done-on-the-machine)
- [Choices of pardner](#choices-of-pardner)
- [Not checked](#not-checked)

What you can do with Claude Code in the terminal and cannot do, or do differently, when you
drive it from a chat through pardner. Each limit is listed under whoever sets it, since
that says whether it can change: a limit of the Claude Agent SDK applies to any program that
drives Claude Code, a limit of a chat to any program that drives that chat, and a choice of
pardner is this project's own.

Each agent pardner can drive has a section of its own, which lists every difference found
between a session started from the chat and the same agent in its terminal, the small ones too.
Claude Code is the only agent today. Each chat has a section of its own too, with what its client
or its platform limits: the relay chat is the only chat today. Elsewhere on the page, a limit that
has an equivalent you would not notice is left out. `/status`, `/help` and
`/resume` are typed as in the terminal, and `/stop` interrupts as Esc does. The limits of a
single command (how many folders `/bind` lists, how large a file `/open` shares) are in
[setup/using-it.md](setup/using-it.md#commands), beside the command.

Where a limit may have a way around it, the last column names the issue that looks into it.

In the Agent SDK section, `Checked by` names the release probe's claims that check a row on every
new SDK release (`L1` to `L6` and `L8` to `L11` are limit claims of their own, `P23`, `P24` and `P25` are
older claims that turned into limit claims), or says `by hand:` and why only a person can. A limit
claim that no longer holds does not block a release: the probe asks for this page to change
([SDK releases](sdk-releases.md)). `Rests on` names, in backticks, the SDK names (`Query.stopTask`,
`SDKTaskStartedMessage`) and the `/commands` that would show the limit lifted; the cell is empty
when nothing in the SDK would. The probe prints the row beside a new release's added or removed
name or command that matches it, as a candidate to look at.

## Limits of the Claude Agent SDK

This is the section of the Claude agent. pardner drives Claude Code through the Claude Agent
SDK, which runs it without its interactive terminal. pardner starts a session with Claude
Code's own system prompt and with the terminal's defaults for subagents and web searches, which
the SDK leaves out; what still differs is below. Claude Code also keeps some features for the
interactive terminal: it answers a command it does not offer there with
`/<name> isn't available in this environment.` pardner answers `/name` for each command this
page lists as not offered itself, with what to do instead where there is something, and sends
Claude Code nothing; any other command is passed through as you type it.

The first rows are about how a session runs, the others about commands.

- [Limits of the Claude Agent SDK: a session and its tools](limits/sdk-session-and-tools.md)
- [Limits of the Claude Agent SDK: background work](limits/sdk-background-work.md)
- [Limits of the Claude Agent SDK: the conversation and the commands](limits/sdk-conversation-and-commands.md)

The rows on how a session runs were measured on 2026-10-13 with Claude Code 2.1.296 and the
TypeScript SDK 0.3.296. The first request of an interactive session and of a session started
with pardner's options, in the same folder, with the same prompt and model, were written to
disk with `OTEL_LOG_RAW_API_BODIES` and compared. The model, the thinking and effort settings,
the CLAUDE.md block, the five sections of the system prompt and 12 of the 14 tools were
identical. Three lines of the system prompt differed (who Claude is, the hint on `!`, the note
on `EndConversation`), two tools differed (the rows on commands and on questions), and the
terminal sent two tools more. The time limits are the ones the `Bash` tool states to Claude,
read with and without the variable. The line on who Claude is, in the row `How Claude is told who it is` of [the conversation and the commands](limits/sdk-conversation-and-commands.md), is the one a
session the daemon started quoted when asked. A command of 40 minutes left in the background of two
sessions of the SDK was stopped after 30 minutes in the one without the variable and ran to its
end in the one with `BASH_DEFAULT_TIMEOUT_MS=14400000`. That a subagent does not wait for the subagents it started
is Claude Code's own statement ([sub-agents](https://code.claude.com/docs/en/sub-agents)), and
was not run.

The rows on a project's MCP server, on publishing an artifact, on signing in to a connector, on a
skill an MCP server serves and on `ship-local` and `steward` were measured on 2026-12-04 with the
TypeScript SDK 0.3.335 and the same Claude Code 2.1.335 binary on both sides, in a throwaway
folder. The first request of an interactive session and of a session started with pardner's
options (copied from `src/agent/claude/session.ts`) were written to disk with
`OTEL_LOG_RAW_API_BODIES` and compared. For what the session does not list, both prompts waited
25 seconds so that slower servers had connected. The project's servers were stdio servers, and the
served skill was the one of the `context7` plugin's server.

The row on `/plugin-authoring` was run from a thread on 2026-10-27 with Claude Code 2.1.312: the
command loaded the skill, and Claude listed the kinds of mod it makes and asked which to build.
That a pane, a band, a status line entry and a toast belong to the terminal's own screen is what
that list names; no mod was built.

The rows on a task started in the background and on a turn Claude Code opens by itself were
measured on 2026-10-15 with Claude Code 2.1.300 and the TypeScript SDK 0.3.300, in one session
started with pardner's options (`replay-user-messages` included) and Haiku 5.5: a Monitor whose
script printed two lines and was stopped with `TaskStop`, a command and a subagent, both in the
background. The Monitor's first line came while the owner's turn still ran: Claude Code took it
into that turn and replayed the prompt that carries it, a `<task-notification>` text the SDK
does not document. Claude Code then opened three turns by itself, for the Monitor's second line
and for the two ends. No `user` record came before any of the three: only each turn's `result`
says, in its `origin`, that a task's notification opened it, and the one the Monitor's line
opened carries no `runId`. The release
probe sends a command to the background on every new SDK and checks that this still holds (claim
P25). The terminal's lines are those of a session run side by side with the daemon the same day.

The rows on commands were measured on 2026-10-09 with Claude Code 2.1.292 and again on
2026-10-10 with 2.1.294, and sent
again by the release probe on every new SDK (see [SDK releases](sdk-releases.md)). Claude
Code's commands reference lists 119 built-in commands; a session started through the SDK is
offered 50 of them. Twenty-two of the others were each sent as pardner sends a command:
the nineteen that the rows of the pages above listed then, `/status`, `/help` and `/chrome`. Each got the answer quoted above,
at no cost in tokens. All twenty-two were sent again through the TypeScript SDK 0.3.296 (Claude
Code 2.1.296) on 2026-10-12, with the same answer, and the commands those rows listed then through 0.3.300
(Claude Code 2.1.300) on 2026-10-14, 0.3.301 (Claude Code 2.1.301) on 2026-10-15, 0.3.302
(Claude Code 2.1.302) on 2026-10-18, 0.3.303 (Claude Code 2.1.303) on 2026-10-19, 0.3.304
(Claude Code 2.1.304) on 2026-10-20, 0.3.309 (Claude Code 2.1.309) on 2026-10-24, 0.3.310
(Claude Code 2.1.310) on 2026-10-24, 0.3.312 (Claude Code 2.1.312) on 2026-10-27 and 0.3.316
(Claude Code 2.1.316) on 2026-11-01; the seventeen they list now through 0.3.318 (Claude Code
2.1.318) on 2026-11-04, 0.3.319 (Claude Code 2.1.319) on 2026-11-07, 0.3.321 (Claude Code
2.1.321) on 2026-11-10, 0.3.322 (Claude Code 2.1.322) on 2026-11-11, 0.3.323 (Claude Code
2.1.323) on 2026-11-13, 0.3.327 (Claude Code 2.1.327) on 2026-11-18, 0.3.330 (Claude Code 2.1.330) on 2026-11-22, 0.3.332 (Claude Code 2.1.332) on 2026-11-28, 0.3.333 (Claude Code 2.1.333) on 2026-12-01, 0.3.334 (Claude Code 2.1.334) on 2026-12-02, 0.3.335 (Claude Code 2.1.335) on 2026-12-03, 0.3.337 (Claude Code 2.1.337) on 2026-12-05 and 0.3.341 (Claude Code 2.1.341) on 2026-12-11 and 0.3.346 (Claude Code 2.1.346) on 2026-12-12 and 0.3.347 (Claude Code 2.1.347) on 2026-12-15 and 0.3.350 (Claude Code 2.1.350) on 2026-12-16 and 0.3.351 (Claude Code 2.1.351) on 2026-12-17 and 0.3.352 (Claude Code 2.1.352) on 2026-12-18 and 0.3.356 (Claude Code 2.1.356) on 2026-12-23.
Computer use was absent from the session's servers although it was switched on for the folder,
on the Python SDK 0.2.164 (Claude Code 2.1.292, 2026-10-09) and again on the TypeScript SDK
0.3.296 (Claude Code 2.1.296, 2026-10-12), 0.3.300 (Claude Code 2.1.300, 2026-10-14), 0.3.301
(Claude Code 2.1.301, 2026-10-15), 0.3.302 (Claude Code 2.1.302, 2026-10-18), 0.3.303
(Claude Code 2.1.303, 2026-10-19), 0.3.304 (Claude Code 2.1.304, 2026-10-20), 0.3.309
(Claude Code 2.1.309, 2026-10-24), 0.3.310 (Claude Code 2.1.310, 2026-10-24), 0.3.312
(Claude Code 2.1.312, 2026-10-27), 0.3.316 (Claude Code 2.1.316, 2026-11-01), 0.3.318
(Claude Code 2.1.318, 2026-11-04), 0.3.319 (Claude Code 2.1.319, 2026-11-07), 0.3.321
(Claude Code 2.1.321, 2026-11-10), 0.3.322 (Claude Code 2.1.322, 2026-11-11), 0.3.323
(Claude Code 2.1.323, 2026-11-13), 0.3.327 (Claude Code 2.1.327, 2026-11-18), 0.3.330 (Claude Code 2.1.330, 2026-11-22), 0.3.332 (Claude Code 2.1.332, 2026-11-28), 0.3.333 (Claude Code 2.1.333, 2026-12-01), 0.3.334 (Claude Code 2.1.334, 2026-12-02), 0.3.335 (Claude Code 2.1.335, 2026-12-03), 0.3.337 (Claude Code 2.1.337, 2026-12-05) and 0.3.341 (Claude Code 2.1.341, 2026-12-11) and 0.3.346 (Claude Code 2.1.346, 2026-12-12) and 0.3.347 (Claude Code 2.1.347, 2026-12-15) and 0.3.350 (Claude Code 2.1.350, 2026-12-16) and 0.3.351 (Claude Code 2.1.351, 2026-12-17) and 0.3.352 (Claude Code 2.1.352, 2026-12-18) and 0.3.356 (Claude Code 2.1.356, 2026-12-23). The
same session started with `--chrome` listed
Claude in Chrome as connected, which is a different server.

Where the SDK has a way of its own, pardner uses it: the permission mode switch to `plan` for
`/plan` (measured on the TypeScript SDK 0.3.303 on 2026-10-20 and again on
0.3.312, Claude Code 2.1.312, on 2026-10-29).

## Limits of the relay chat

The relay chat is in development: the module is registered as `relay` and the app that shows its messages is installed from a release ([installing the app](setup/installing-the-app.md)).
What it writes is text, and the rows of the pages below are what a reader of those messages will not find.

- [Limits of the relay chat: the thread](limits/relay-chat-thread.md)
- [Limits of the relay chat: the app](limits/relay-chat-app.md)
- [Limits of the relay chat: keys and recovery](limits/relay-chat-keys.md)
- [Limits of the relay chat: the app's menus, windows and notifications](limits/relay-chat-system.md)
- [Limits of the relay chat: the message search](limits/relay-chat-search.md)
- [Limits of the relay chat: several persons](limits/relay-chat-persons.md)
- [Limits of the relay chat: the iPhone app](limits/relay-chat-iphone.md)

## Done on the machine

These need the terminal on the machine that runs the sessions, once or now and then. Away from
it they cannot be done.

| What | Why | Looked into |
|---|---|---|
| Logging Claude Code in or out | `claude` and `/login` on the machine. `/login` and `/logout` answer with that pointer | none |
| Configuring Claude Code: adding an MCP server or signing in to one, turning a plugin on, changing its settings | Done in the terminal, with `claude mcp`, `claude plugin`, `/mcp` or `/config`; pardner offers no way of its own. A session started from the chat loads the result from your Claude Code settings. Signing in from the chat would carry an authorization code through a chat message | none |
| Trusting a folder or a repository you have not used before | Claude Code shows its trust dialog in the terminal only. A session starts only in a trusted folder, and the turn-end message, `/status`, the app's Files panel and its GitHub view read git only in a repository trusted by itself, one inside a trusted folder too | none |
| Updating pardner when it is a checkout, a link, a build in another prefix, or a daemon no service runs | `/pardner` says why. The update from the chat replaces the copy `npm install -g` replaces, with a version npm publishes, and the daemon stops to do it, which only a service starts again (`pardner service install`). A copy of any other kind is updated in the terminal | none |
| Updating pardner from the chat or the app when a relay service is loaded from the copy | Refused: a relay serves several people, so it is updated by hand with `pardner update` in a terminal on that machine, which also restarts it. The terminal's update does not refuse | none |

## Choices of pardner

| What | In the terminal | With pardner | Looked into |
|---|---|---|---|
| Who can use it | Whoever sits at the machine | The owner alone: the bot obeys the person it was paired with and nobody else | none |
| Unsent drafts in the iPhone app | Not measured for a process that ends with text in its input | Unsent text is in one file for each person, unreadable while the phone is locked and left out of the backup: it survives iOS ending the app. It leaves when sent or cleared, at the end of the pairing or with its person. A message waiting for a set-up is in it, and a refused one back in the composer. A message with files stays until the relay holds it or you dismiss its row; files are never written | none |
| Where it runs | macOS, Linux and Windows | macOS, as a LaunchAgent in your login session | none |
| A shell command you type | `! <command>` runs at once | `!<command>` runs only after a click on **Run** under it: one more step for each command, and no guard against someone who holds the owner's account in the chat, since the click passes the same owner check as the message. `PARDNER_SHELL=off` turns the word off for an instance | none |
| Permission modes | Every mode Claude Code has | Bypass on or off for a thread; any other mode is the one your Claude Code settings start in | none |
| A mode changed while something else happens (an approval, a slow switch, a restart) | The switch is made in the session you are looking at | A few narrow cases end differently from what was typed. [More](#plan-and-bypass-while-something-else-happens) | none |
| Markdown in an answer being written | The terminal formats the text as it arrives | The app formats an answer's text as it arrives, at each part that reaches the app. A structure half written is drawn half written until the next part: a table grows by rows, an open code fence is code to the end, an unclosed `**` shows its marks until a later part closes it | none |
| A long answer, a wide table, a text with many blocks | The terminal formats it | A text over 16,000 characters, a table over 20 columns, a text of over 1,000 blocks (a table counts its cells) or one whose images, each counted with its whole address (also when several share one definition), add up to over 256,000 characters of addresses is drawn as written, with only its code spans in monospace and nothing else formatted | none |
| A pasted or dropped text with one character of more than 30 combining marks | The terminal takes the text as it comes (not measured for such a character) | The composer refuses the text and says so in its notice line, and nothing goes in. [More](#a-pasted-or-dropped-text-with-one-character-of-more-than-30-combining-marks) | none |
| Return in the app's composer window | Enter submits the prompt | In the window the composer opens for a long message (Ctrl+G, or `Write in a window` under `+`) Return and Shift-Return are a new line, and ⌘Return or the send button sends; the small composers send on Return and take Shift-Return as a new line. ⌘Return does nothing in a small composer. The bot list still picks on Return in the window, and ⌘Return never picks | none |
| A table wider than its column | The terminal draws the whole table (not measured for a table wider than the window) | The column shows the columns that fit whole, from the left, with a fade at the right edge and a footer, `+N columns · Open table`; [More](#a-table-wider-than-its-column) | none |
| The first prompt of a session on screen | The terminal shows it as you typed it | In the app's channel the message is drawn as the `@name`, the session's title and up to two lines of the text once it has a title; the whole text and the files are behind a button on the title's line, and in the thread's column | none |
| Being told when a session waits or ends | The terminal rings or shows the prompt where you are | The app raises a notification for a request that reaches it live, with the session's title and its command, for the end of the work a prompt started, and for the end of the checks of a thread's pull requests. [More](#being-told-when-a-session-waits-or-ends) | none |
| A double click on a window's header | A terminal window's title bar does what System Settings, Desktop & Dock, "Double-click a window's title bar to" says | The app's main window has no title bar, and the bar across its top (outside the logo group and the search field) and the channel's header move the window. What a double click on one does where that setting is not Zoom has not been tried | [#182](https://github.com/duqaXxX/pardner/issues/182) |
| Selecting text in a formatted answer | One selection runs across the whole answer | One selection stays in one text: a message's, one segment of an answer under a typed word, one row of a call's preview, a text of an opened step, or the command or input of a request's card. [More](#selecting-text-in-a-formatted-answer) | none |
| Copying a message you wrote | A selection copies the words as typed | Selecting a message of yours and pressing Cmd-C copies the words as drawn, with the markup dropped (`**bold**` copies as bold), as it does for a bot's message; `Copy as Markdown` in the message's right-click menu copies the text as sent | none |
| An MCP server asks you for input during a call (a form, or a link to sign in) | Claude Code shows a dialog: the form's fields, or a question about opening the link | Not offered, though the SDK could (`Options.onElicitation`): `src/` sets none, so the SDK declines the request at once and it never reaches the chat; [More](#an-mcp-server-asks-you-for-input-during-a-call-a-form-or-a-link-to-sign-in) | none |
| More working directories for a session | `/add-dir` | Not offered, though the SDK could (`Options.additionalDirectories` at the start, `Query.applyFlagSettings` while it runs): a thread works in the folder its channel was bound to | none |
| The commands a session finds | Every folder of your shell's `PATH` | The folders of `node`, of npm's global `bin` and of `claude`, as `pardner service install` found them, then `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`: a folder your shell's profile adds, such as `~/.cargo/bin`, is not there | none |
| How many running tasks are listed | A line under the prompt counts every task | The row above the composer counts every open task line and its popover lists them all, oldest first | none |
| A session's transcript changed from outside Claude Code (a backup restored over it, a sync tool that replaces it) | A resume reads the whole file again | A goal's and the stop hooks' lines are read from the transcript as Claude Code appends to it, and a file changed from outside is not told apart from it: its lines may show twice in the thread, or not at all. Claude Code itself only appends to the file it started, through turns, `/compact` and a resume (measured 2026-10-29) | none |
| Notes on an answer | The terminal offers Notes only on a question whose options have previews (measured 2026-10-16, Claude Code 2.1.301) | Not offered, though the SDK could (`annotations.<question>.notes` in the answer of `AskUserQuestion`): a question's card has no Notes field | none |
| A goal when you stop a whole channel | No channels: Esc stops one session and keeps its goal | `/stop` in the channel drops the goal of every session whose Claude Code process is open, with its own `/goal clear`, which nothing in the threads shows. [More](#a-goal-when-you-stop-a-whole-channel) | none |
| Stopping background work | Esc interrupts the turn that runs. Stopping a background subagent from `/tasks` leaves the agent alive: it opens a turn of its own and reacts, and may go on (observed by the maintainer on 2026-10-18) | `/stop` with no turn running and a background task alive, or one that has just ended and whose report turn has not started, closes the agent's process, which ends every background command and agent and any work they would have continued. [More](#stopping-background-work) | none |

### A pasted or dropped text with one character of more than 30 combining marks

The composer refuses the text and says so in its notice line, and nothing goes in. The count is the one the thread uses to write a long run of marks: more than 30 code points after the first of a character. The bot's guess at the next prompt is not shown, and Tab does not take it, when it has such a character; text typed in the field is not checked

### A table wider than its column

The column shows the columns that fit whole, from the left, with a fade at the right edge and a footer, `+N columns · Open table`; a click on the table or the footer opens the whole table in a window of its own, 640 points wide and as tall as the table up to the screen, and scrolling past it. The window shows the table as it was when opened, and its Copy copies the table as Markdown rebuilt from its cells (code spans in backticks, links kept as links, punctuation escaped; emphasis is not written back). There is no sideways scroll in the thread, and a link in the preview is no link until the window is open

### Being told when a session waits or ends

The app raises a notification for a request that reaches it live, with the session's title and its command (macOS keeps the text, the title and the command included, in its notification centre until the notification is removed, as an answer or an unpairing does for a request; a `Work done`, the notification of finished checks (such as `Pull request #42 checks passed`) and an `Update available` (the newer versions it names) stay until you clear them, remove the person they were posted for or quit the app), for the end of the work a prompt started, which the bot writes in the thread, and for the [end of the checks](features/desktop-system.md#the-electron-app-notifies-the-end-of-a-threads-checks) of a pull request that a thread opened or holds a commit of. Only while Pardner runs, on each Mac that runs it: two Macs paired to the same person raise their own, and an answer from one reaches the other as the bot's verdict, which removes the other's. A command may be cut by macOS (the thread and the menu bar panel show it whole). A notification has no button: a press opens its thread, where you answer on the card.

### Selecting text in a formatted answer

A drag across two messages selects in the one it started in, and Select All takes the text last pressed. A copy is plain text, with a blank line where blocks are drawn apart, list items on their own lines, a table as rows of tab-separated cells, and a code block's lines without its language word or its `Show all N lines` line. A selection stays while the answer it is in grows, and is dropped when the new text changes the Markdown around it so that the selected words are no longer where they were. A right click offers `Copy` of the selection and `Copy as Markdown` of the whole message

### An MCP server asks you for input during a call (a form, or a link to sign in)

Not offered, though the SDK could (`Options.onElicitation`): `src/` sets none, so the SDK declines the request at once and it never reaches the chat; the call returns whatever the server does after a decline (measured 2026-12-05, SDK 0.3.335, Claude Code 2.1.335, form and URL mode, in a scratch session started with the daemon's options outside the daemon, read on the SDK's message stream). An `Elicitation` hook in your Claude Code settings may answer first (not measured); the MCP task flow was not measured either

### A goal when you stop a whole channel

`/stop` in the channel drops the goal of every session whose Claude Code process is open, with its own `/goal clear`, which nothing in the threads shows. A message of yours already sent to Claude Code runs after the stop, and the goal extends its turn (to the ninth check, about 27 seconds when measured on Claude Code 2.1.319); the goal is cleared once that turn has ended, and a message you write meanwhile waits for the clear. A session whose process closed (after an hour with nothing to do, in the stop itself because only background tasks ran, after a terminal read) is not started again for it, and keeps its goal until you write there

### Plan and bypass while something else happens

Plan and bypass can be changed while something else is under way. These cases are accepted as they are:

- A set from the app with one value refused (a model that does not exist, chosen with bypass off) changes nothing, the bypass off included. The answer says why.
- If Claude Code never answers a mode switch, later switches, your prompts and a plan's approval wait until its process ends. A `/stop` sent in a thread that has run no turn yet, or the deletion of that thread, ends that process at once. After any other `/stop`, the process, with its background tasks, is ended by what you send next: a message, a mode switch or `/status`. A `/plan` typed as the first thing after a restart, to a process that answers nothing at all, takes a second `/stop`. pardner sets no time limit. A bypass off is already saved.
- If Claude Code never answers a change of model or effort, the later messages of the thread wait. A `/stop` does not free the thread, and with a background task running it is not answered either. Restarting the bot does: the restart takes about 30 seconds more, and the messages that waited have to be sent again, the first of them without being named as unsent. With a message waiting, answer `Restart now`: a restart that waits for the running work waits for that message too, for up to 29 minutes. A bypass off still applies at once.
- If Claude Code does not answer the read of the context at a turn's end, `/stop` stops the wait, and the turn-end message shows the context last read. A read that starts after the `/stop`, such as the one at the end of the turn it cut, takes a second `/stop`.
- If Claude Code never answers the `/goal clear` that a `/stop` in a channel sends, the thread waits until its process ends: a message sent there is not run, and no `/stop` frees it.
- A `/stop` that arrives right after a restart, before the model is known, can make a plan that is on look refused in the session settings.
- `/plan` from bypass that Claude Code does not take, or whose process ends before plan starts, leaves bypass on, and the line says plan is not on.
- `/plan` typed just after you approve a plan: the approval goes on in your normal mode and the session then goes back into plan. A tool started in between asks permission.
- `/bypass-permissions off` typed just after you approve a plan is sent after the approval. A tool Claude Code starts in between runs in bypass.
- A tool that started while Claude Code's process was being closed would run in the mode the process had (not observed).
- A saved bypass that Claude Code will not give (your settings disable it) is left out: the message runs and asks for permission, and the next one tries again.
- If pardner dies while it is turning bypass on or leaving plan, the choice is not saved.
- With the relay unreachable, an off applies when it arrives. With two devices, the choice that reaches the bot last holds.
- A mode change Claude Code made by itself that pardner has not read when you type a word counts as newer than your word. A `/plan` that found the session already in plan can be undone by it.
- If Claude Code did not report a switch pardner asked for (not observed), its own mode changes would go unnoticed until the next turn starts.

### Stopping background work

`/stop` with no turn running and a background task alive, or one that has just ended and whose report turn has not started, closes the agent's process, which ends every background command and agent and any work they would have continued. The next message resumes the same session, and the agent may mention the tasks that were cut (measured 2026-10-18, Claude Code 2.1.302). The resumed process's own word on those tasks is not shown, and the same holds for a task cut by a forced restart of the daemon.

## Not checked

- A session that runs for hours. Its first request and the one after a compaction were compared
  with the terminal's (the rows above). Claude Code's own source shows no check on the kind of
  session for the reminders a later request can carry (the date, the to-do list, recalled
  memories), but a long session, one that crosses midnight and the reminders some models get
  were not measured.
- The 47 commands Claude Code does not offer to an SDK session and that are not named above were
  not sent one by one. Most are outside daily use (themes, key bindings, installers).
- A command that is offered can still open a dialog in the terminal (`/config`, `/mcp`,
  `/agents`): what each does from the chat was not tried with the TypeScript SDK pardner is built
  on.
- A different Claude Code under a running session when an update replaces pardner's copy. Measured
  on 2026-10-17 (SDK 0.3.301 on both sides): a session kept its process, ran a 40-second command
  across the replacement and worked after it. The versions used in the measurement pinned the same SDK,
  so the new copy had the same Claude Code; the first update between two different ones is the
  proof that the update works.
- The daemon has never run on a Linux or a Windows host. CI runs the daemon's tests on macOS alone
  (on Linux it runs those of `test/desktop/reading`, `test/desktop/markdown` and `test/github`);
  `npm run test:linux` runs the whole suite in a Linux container on request, and no test runs on Windows.

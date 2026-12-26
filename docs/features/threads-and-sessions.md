# Threads and sessions

Back to [Features](../features.md).

The functions of this page:

- [Owner only: a message, button or form from anyone else does nothing](#owner-only-a-message-button-or-form-from-anyone-else-does-nothing)
- [One session per thread: a top-level message opens a thread and its session; a reply continues it; a reply in a thread that holds no session is refused for the owner alone and starts nothing, and `/stop`, `/resume` and `/bind <folder>` typed there change nothing](#one-session-per-thread-a-top-level-message-opens-a-thread-and-its-session-a-reply-continues-it-a-reply-in-a-thread-that-holds-no-session-is-refused-for-the-owner-alone-and-starts-nothing-and-stop-resume-and-bind-folder-typed-there-change-nothing)
- [A word typed at the top of a channel, and a prompt refused before its session opened, are answered as a message with the bot's line under it, never as a session: the bot says in the prompt's answer whether its thread holds a session, and writes its lines for that prompt with the prompt as `re`](#a-word-typed-at-the-top-of-a-channel-and-a-prompt-refused-before-its-session-opened-are-answered-as-a-message-with-the-bots-line-under-it-never-as-a-session-the-bot-says-in-the-prompts-answer-whether-its-thread-holds-a-session-and-writes-its-lines-for-that-prompt-with-the-prompt-as-re)
- [`/bind` and the folder list: only folders Claude Code trusts; refused inside a session's thread; the old-folder notice when an existing thread keeps another folder; the repositories below that still need their own trust](#bind-and-the-folder-list-only-folders-claude-code-trusts-refused-inside-a-sessions-thread-the-old-folder-notice-when-an-existing-thread-keeps-another-folder-the-repositories-below-that-still-need-their-own-trust)
- [`/unbind` removes a channel's folder and keeps its threads: a new message gets the notice that the channel is not bound until `/bind`, a thread goes on in its own folder, and the app shows the bot as not set up](#unbind-removes-a-channels-folder-and-keeps-its-threads-a-new-message-gets-the-notice-that-the-channel-is-not-bound-until-bind-a-thread-goes-on-in-its-own-folder-and-the-app-shows-the-bot-as-not-set-up)
- [A thread's start: a top-level message that opens a session asks nothing and starts with the channel's defaults, else `default` and `normal`, field by field](#a-threads-start-a-top-level-message-that-opens-a-session-asks-nothing-and-starts-with-the-channels-defaults-else-default-and-normal-field-by-field)
- [Same-folder hold: a message to an idle session asks `Send anyway?` while another live session in the same folder is working; `/stop` and a restart cancel the wait](#same-folder-hold-a-message-to-an-idle-session-asks-send-anyway-while-another-live-session-in-the-same-folder-is-working-stop-and-a-restart-cancel-the-wait)
- [Idle close and resume: a thread's Claude Code process closes after an hour with nothing to do and resumes on the next message; `/resume` moves a folder's session into the thread of the `/resume` message](#idle-close-and-resume-a-threads-claude-code-process-closes-after-an-hour-with-nothing-to-do-and-resumes-on-the-next-message-resume-moves-a-folders-session-into-the-thread-of-the-resume-message)
- [Chrome: a session has Claude Code's browser tools when `/chrome` is set to Enabled by default in the terminal; each browser action asks in the thread as any tool does](#chrome-a-session-has-claude-codes-browser-tools-when-chrome-is-set-to-enabled-by-default-in-the-terminal-each-browser-action-asks-in-the-thread-as-any-tool-does)
- [Effort kept across a resume: `/effort` set in a thread survives an idle close or a restart](#effort-kept-across-a-resume-effort-set-in-a-thread-survives-an-idle-close-or-a-restart)
- [A restart lets running turns finish (up to 29 minutes after `launchctl kill TERM`), keeps approvals open, and refuses new messages with a list of the threads it still waits for](#a-restart-lets-running-turns-finish-up-to-29-minutes-after-launchctl-kill-term-keeps-approvals-open-and-refuses-new-messages-with-a-list-of-the-threads-it-still-waits-for)
- [With work running, `/pardner restart` asks first: `Restart now` cuts the work and resumes it, `Wait` restarts once it has finished, `Cancel` does not restart](#with-work-running-pardner-restart-asks-first-restart-now-cuts-the-work-and-resumes-it-wait-restarts-once-it-has-finished-cancel-does-not-restart)
- [A restart that stops waiting for running work takes it up again: at the next start the session gets one prompt and goes on](#a-restart-that-stops-waiting-for-running-work-takes-it-up-again-at-the-next-start-the-session-gets-one-prompt-and-goes-on)
- [A logged-out Claude Code gets the login instructions](#a-logged-out-claude-code-gets-the-login-instructions)
- [A session starts as a terminal session does: Claude Code's own system prompt, every subagent in the background, web searches that refill; `BASH_DEFAULT_TIMEOUT_MS` in `.env` reaches Claude Code as written](#a-session-starts-as-a-terminal-session-does-claude-codes-own-system-prompt-every-subagent-in-the-background-web-searches-that-refill-bash_default_timeout_ms-in-env-reaches-claude-code-as-written)
- [The session's title (generated, or set by `/rename`) as a text of the bot the app reads as the thread's name; the owner's message stays as written](#the-sessions-title-generated-or-set-by-rename-as-a-text-of-the-bot-the-app-reads-as-the-threads-name-the-owners-message-stays-as-written)
- [On a chat that replaces the thread's first message (none today: the relay chat keeps it), once the session has a title, that message reads only the title in bold, after the tag when there is one; the owner's words leave it then, kept in `state.json` for `/status`](#on-a-chat-that-replaces-the-threads-first-message-none-today-the-relay-chat-keeps-it-once-the-session-has-a-title-that-message-reads-only-the-title-in-bold-after-the-tag-when-there-is-one-the-owners-words-leave-it-then-kept-in-statejson-for-status)
- [A notice in the thread when the agent could not save the session to disk as its process exited: one text for the conversation, one for its settings, with the cause (disk full, quota, a failed write); none when nothing was lost, any background task still ran, or the daemon stopped](#a-notice-in-the-thread-when-the-agent-could-not-save-the-session-to-disk-as-its-process-exited-one-text-for-the-conversation-one-for-its-settings-with-the-cause-disk-full-quota-a-failed-write-none-when-nothing-was-lost-any-background-task-still-ran-or-the-daemon-stopped)

## Owner only: a message, button or form from anyone else does nothing

- Test suite: `test/conformance/chat.test.ts`, `test/core/flows/lists-owner.test.ts`
- Probe: n/a: chat owner check
- Rests on:
- By hand: none

## One session per thread: a top-level message opens a thread and its session; a reply continues it; a reply in a thread that holds no session is refused for the owner alone and starts nothing, and `/stop`, `/resume` and `/bind <folder>` typed there change nothing

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/core/state.test.ts`, `test/core/flows/messages.test.ts`
- Probe: P3, P6, P7
- Rests on:
- By hand: Send two top-level messages in the same channel: each opens its own thread and its own session. Reply in a session's thread: the session answers in the thread. Not run on the relay chat yet

## A word typed at the top of a channel, and a prompt refused before its session opened, are answered as a message with the bot's line under it, never as a session: the bot says in the prompt's answer whether its thread holds a session, and writes its lines for that prompt with the prompt as `re`

- Test suite: `test/scenario/word-or-session.test.ts`, `test/core/flows/messages-word-or-session.test.ts`, `test/chat/relay/replies-out.test.ts`
- Probe: n/a: relay chat
- Rests on:
- By hand: Send `/bypass-permissions on` at the top of a channel: the bot's line follows it in the channel's log, with `re` the prompt

## `/bind` and the folder list: only folders Claude Code trusts; refused inside a session's thread; the old-folder notice when an existing thread keeps another folder; the repositories below that still need their own trust

- Test suite: `test/core/folders.test.ts`, `test/agent/claude/trust.test.ts`, `test/core/state.test.ts`, `test/core/flows/lists-bind.test.ts`, `test/core/flows/lists-matching.test.ts`, `test/agent/claude/files/listing.test.ts`, `test/core/files/listing.test.ts`, `test/agent/claude/backend.test.ts`
- Probe: P34
- Rests on:
- By hand: Bind a folder you trusted in the terminal the same day; bind one that holds a repository you never opened in Claude Code, run its line, and send `/status`

## `/unbind` removes a channel's folder and keeps its threads: a new message gets the notice that the channel is not bound until `/bind`, a thread goes on in its own folder, and the app shows the bot as not set up

- Test suite: `test/core/flows/unbind.test.ts`, `test/core/state.test.ts`, `test/core/bot-state.test.ts`, `test/core/commands.test.ts`, `test/chat/relay/bot-state.test.ts`, `test/protocol/bot-state.test.ts`
- Probe: n/a: the daemon's own word
- Rests on:
- By hand: Send `/unbind` in a bound channel: the answer says the folder is removed, `/status` says `Directory: no folder` and lists each thread with its own folder, a reply in an open thread is answered, a new top-level message gets the not-bound notice, `/bind` binds again (the last folder too), and `/unbind` inside a thread is refused. The relay chat writes a new kind 8 for the channel with the last folder and `unbound: true`; the app's Channel Settings then shows the bot's card with `No folder`, a mention opens the setup window on the last folder, a text that starts with `/` still reaches the bot, and Change… sends `/bind` for the last folder. A pardner of an earlier release that reads the file takes the channel as bound to its last folder and drops the flag at its first write. Not run in the built app or against a real relay

## A thread's start: a top-level message that opens a session asks nothing and starts with the channel's defaults, else `default` and `normal`, field by field

- Test suite: `test/core/flows/thread-start.test.ts`, `test/core/flows/thread-start-first-message.test.ts`, `test/scenario/step-15-first-message-start.test.ts`, `test/core/state.test.ts`, `test/protocol/bot-state.test.ts`, `test/core/flows/setup-bypass.test.ts`, `test/core/setup.test.ts`, `test/agent/claude/session.test.ts` (`a model is set with Claude Code's own command, and its turn shows nothing`), `test/conformance/agent.ts` (`a model change shows nothing, and the next turn runs after it`, `interrupting a model change rejects it and closes the session`)
- Probe: P17, P18, P27, P28
- Rests on: `Query.setModel`, `Query.setPermissionMode`
- By hand: Not run yet on the relay chat. `normal` leaves the mode to your Claude Code settings, `bypass` is stored as `/bypass-permissions on` is, `plan` is applied before the first turn and not stored, and a stop or a hold's Cancel before the first turn keeps the choice for the thread's next message, whatever the channel's defaults are by then. A prompt's `settings` (an older app's composer) are ignored. A top-level prompt's `start`, which the app's `Send Message` window writes (see [Desktop composer](desktop-composer.md)), takes the place of the channel's defaults for that thread alone. The bot keeps it in the thread's entry of `state.json` until the session's id is stored there, so a restart before the first turn still starts with it. Send `/plan on` in a bound channel, then a message: the thread's first turn is a plan (an `ExitPlanMode` approval comes, and `/status` says `Mode: plan`); `/plan off` then a message starts in your own mode; a restart or an idle close returns the thread to its normal mode

## Same-folder hold: a message to an idle session asks `Send anyway?` while another live session in the same folder is working; `/stop` and a restart cancel the wait

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/core/flows/asking.test.ts`, `test/core/flows/messages-shell-guards.test.ts`, `test/chat/relay/inbound-beside.test.ts`, `test/desktop/link/channels.test.ts`, `test/protocol/app-link.test.ts`, `test/desktop/rows/thread-rows.test.ts`
- Probe: P3
- Rests on:
- By hand: Bind two channels to the same folder, keep one busy, send a message in the other: it holds and asks. Run on 2026-11-09 on the dev instance, desktop: the question's link read the busy session's title (`Attesa di 60 secondi`) and opened that thread. The setting shared between devices and the card leaving the thread have not been tried by hand yet.

### Details

In the Electron app, [Settings](desktop-settings.md), General, has `Ask before sending while another thread is at work in
the same folder`, `Yes` by default. It is one value for all your devices, the iPhone included, and for every bot and
channel. You change it in the Mac app. With `No` the app that sends says so in the prompt, and the bot sends it without
asking. A message keeps the value it had when you sent it, also while it waits for the relay. A device asks until it
has read your settings from the relay since it started, and while some of what another device wrote there cannot be read
yet. A connection that drops afterwards leaves the choice it had read, and a change you make in the Mac app counts on
that Mac at once. A `!command` follows the setting too, and is still confirmed with `Run`. The question about a session
open in a terminal is not affected. A bot older than the setting asks anyway.

Once you press `Send anyway` and the bot has taken the answer, the app no longer draws the card in the thread, nor counts
it as a reply, whatever the setting says. The card stays while the answer is on its way, when it is refused or not
delivered, and after `Don’t send`. Search does not find the card's question.

## Idle close and resume: a thread's Claude Code process closes after an hour with nothing to do and resumes on the next message; `/resume` moves a folder's session into the thread of the `/resume` message

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/core/state.test.ts`, `test/core/flows/lists-resume.test.ts`
- Probe: P6, P7
- Rests on:
- By hand: none

## Chrome: a session has Claude Code's browser tools when `/chrome` is set to Enabled by default in the terminal; each browser action asks in the thread as any tool does

- Test suite: `test/agent/claude/chrome.test.ts`, `test/agent/claude/sessions/sessions.test.ts`
- Probe: by hand: needs the Chrome extension and its native host
- Rests on:
- By hand: not run yet: with `/chrome` on Enabled by default and Chrome open, ask in a new thread to open a page and read its title: an approval names the navigation, and after Approve the tab opens in your Chrome and the reply gives the title. Turn it off in `/chrome` and ask the same in another new thread: Claude has no browser tool

## Effort kept across a resume: `/effort` set in a thread survives an idle close or a restart

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/translate.test.ts`
- Probe: P15, P16, P26
- Rests on:
- By hand: none

## A restart lets running turns finish (up to 29 minutes after `launchctl kill TERM`), keeps approvals open, and refuses new messages with a list of the threads it still waits for

- Test suite: `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/stream.test.ts`, `test/agent/claude/sessions/report-turn.test.ts`, `test/core/state.test.ts`, `test/daemon.test.ts`, `test/core/requests.test.ts`
- Probe: n/a: daemon shutdown
- Rests on:
- By hand: `launchctl kill TERM` with a turn running in one thread, then a message in another: the refusal names the first thread with a link that opens it, and `/status` in the channel lists it too; `launchctl kill TERM` with an approval pending: the daemon keeps running and the approval stays open; once it is answered, or `/stop` is typed in its thread, the turn ends, the approval's buttons are gone, and the daemon reconnects; a session that sends `launchctl kill TERM` and then waits in the background for the new process no longer holds the restart

### Details

- The refusal lists each thread the restart still waits for: its channel, a link labelled with the session's title and what holds it there (`a turn is running`, `an approval or a question is waiting for you`, `2 shells running`, `a background task is about to report, within 30 seconds`). It shows eight rows at most and a count of the rest.
- Under the rows it adds `` `/stop` in a thread ends the wait there. ``, unless every listed thread only waits for a report, which ends by itself.
- `/status` typed in a channel adds, in a message of its own, the rows of that channel's threads and a count of those in other channels, which it does not name.
- At the 29-minute limit an approval or a question still open gets no answer in a thread that is taken up again, and is denied elsewhere.
- Closing a session deletes any approval, question or same-folder hold message it denies, not just the ones `/stop` denies.

## With work running, `/pardner restart` asks first: `Restart now` cuts the work and resumes it, `Wait` restarts once it has finished, `Cancel` does not restart

- Test suite: `test/core/flows/restart-card.test.ts`, `test/daemon.test.ts`
- Probe: n/a: daemon shutdown
- Rests on:
- By hand: Seen on a development bot (2026-12-24, desktop): with threads at work, `/pardner restart` put the card with a row for each; `Cancel`, `Wait`, `Keep waiting` and `Restart now` did what they say, and `Restart now` brought the bot back in about 3 seconds with the threads taken up again. Not run yet: on iOS

### Details

- The question is asked only when a restart would wait for something: a turn, an approval or a question, a background command or agent still running (also after its turn has ended), or a report still to come. With nothing of the sort the restart goes as before, also with a monitor left running.
- The card is a question like Claude's own, in the thread of your message. It reads `Restart now?`, one row per thread of this channel (its title, what holds the restart there and the command that runs), a count of the threads of other channels, eight rows at most, then `A command cut in the middle may run twice. Restart now cuts what runs when you press it.`
- It also says how many messages were not sent yet and will have to be sent again: those in a queue, and those sent to Claude Code whose turn has not begun.
- `Skip`, typed words or `Cancel` restart nothing.
- `/pardner restart` typed again replaces the card. While a restart already waits, the card offers `Restart now` and `Keep waiting`.
- The card is removed when a restart or a stop begins by another way.
- An answer is checked again: during an install, or while another process updates, nothing restarts and the channel says why.
- A card left open by a bot that crashed or was killed is removed when the bot next starts.
- `Update` in the app asks the same under the bot ([what the app does](../setup/updating.md#what-the-app-does-with-it)), and
  `pardner service restart` and `pardner update` in a terminal ask it as
  [one line of counts](../setup/updating.md#a-restart-from-a-terminal-with-work-running).

## A restart that stops waiting for running work takes it up again: at the next start the session gets one prompt and goes on

- Test suite: `test/core/flows/after-restart.test.ts`, `test/core/sessions/restart-marks.test.ts`, `test/core/sessions/restart-cut.test.ts`, `test/chat/relay/restart.test.ts`, `test/chat/relay/restart-relay.test.ts`, `test/chat/relay/restart-shown.test.ts`, `test/daemon.test.ts`
- Probe: n/a: daemon shutdown and start
- Rests on: `Query.setPermissionMode`
- By hand: Seen on a development bot (2026-12-24, desktop), the work cut with `Restart now`: the reply ended with `pardner restarted: the work goes on below.` and the session ran its cut command again to its end. `Writing…` stayed under the cut reply, which is corrected since (issue #686) and not seen again by hand. Not run yet: on iOS, and the work cut by a second `launchctl kill TERM`

### Details

- The work is cut when the restart stops waiting for it: a second `SIGTERM`, or the 29-minute limit. `SIGINT` (Ctrl-C) and a failure of the daemon mark nothing, and nothing goes on after them.
- A thread is taken up again when it had a turn running, a background command or agent, or the report of one still to come. A `!command` of yours alone, a turn you were stopping and a first prompt with no session yet are not.
- The cut reply ends with `pardner restarted: the work goes on below.`, and `Writing…` leaves it when the app learns of the cut. No end of work is written, so no `Work done` notification comes then.
- At the next start the session gets one prompt: the bot has restarted, a restart it asked for is complete, its background work of the kinds named has ended, a command that was cut is run again only when that does no harm, and an open approval or question was not refused and is to be made again.
- A session in plan mode comes back in plan mode, with the bypass that was waiting for the plan's approval.
- The thread reads `Running` while that turn runs. When it ends, the messages the restart cut are answered and read as ended.
- Messages that had not reached the session are listed in the thread, to be sent again.
- The thread says when the work is not taken up:
  - `Not resumed after the restart: send a message to go on.` when no device of yours had made the thread work since the daemon started, when you answered no to writing beside a terminal, or when plan mode could not be put back.
  - `Not resumed after the restart: a device that wrote here was removed.` when one of those devices is no longer paired.
  - The line that says why, when the folder is no longer trusted or the session is gone.
  - Nothing, when you deleted one of the cut messages.
- A start that fails for a while keeps the work for the next restart. So does an expired login, when the agent did nothing in the resumed turn before it failed; the thread says how to log in. A message you send in the thread, `/stop`, `/terminal` or `/rewind` gives the work up. `/stop` with nothing running says `The work the restart cut will not be resumed.`
- `/plan off` or `/bypass-permissions` typed before the work is taken up sets the mode it goes on in.
- A second restart before the prompt reaches the session takes the work up at the start after it. A restart that cuts the resumed turn marks the thread again.

## A logged-out Claude Code gets the login instructions

- Test suite: `test/agent/claude/reply/renderer.test.ts`
- Probe: P39
- Rests on:
- By hand: Log out in the terminal, send a message

## A session starts as a terminal session does: Claude Code's own system prompt, every subagent in the background, web searches that refill; `BASH_DEFAULT_TIMEOUT_MS` in `.env` reaches Claude Code as written

- Test suite: `test/agent/claude/session.test.ts`, `test/agent/claude/backend.test.ts`, `test/probe/probe.test.ts`
- Probe: P30
- Rests on:
- By hand: Start a thread and ask Claude what its system prompt says about memory: it quotes a section. Ask for two subagents whose results it needs: the reply rests and each result comes in a report. The refill of web searches shows in no request, so nothing but the terminal tells it. With the variable at `14400000`, leave `sleep 2400` in the background: it ends by itself after 40 minutes

## The session's title (generated, or set by `/rename`) as a text of the bot the app reads as the thread's name; the owner's message stays as written

- Test suite: `test/chat/relay/turn-end-out.test.ts`, `test/chat/relay/fields-out.test.ts`, `test/core/sessions/title.test.ts`, `test/core/flows/messages-titles.test.ts`
- Probe: P32
- Rests on:
- By hand: Not run on a live relay chat

### Details

- The bot asks for the title at the end of each turn. Until it has one, it also asks at the end of each message
  of the running turn, so a first turn's title reaches the app while that turn works. After a read or a send
  that fails, only the turn's end asks.

## On a chat that replaces the thread's first message (none today: the relay chat keeps it), once the session has a title, that message reads only the title in bold, after the tag when there is one; the owner's words leave it then, kept in `state.json` for `/status`

- Test suite: `test/core/flows/messages-titles.test.ts`, `test/core/state.test.ts`, `test/agent/claude/backend.test.ts`, `test/agent/claude/capabilities.test.ts`, `test/conformance/agent.ts`, `test/conformance/chat.ts`
- Probe: P32
- Rests on:
- By hand: Measured 2026-10-20 on Claude Code 2.1.302: the title is readable at the end of the turn that wrote it, and claim P32 proves on each release that `getSessionInfo().customTitle` holds the generated one. Run on a dev workspace on 2026-10-20 (Claude Code 2.1.303): the first message became the bold title with `(edited)`; `/rename x` replaced it; `/tag` put the tag before it and pinned it; a first message with an image attached kept the image after the edit. A first message as short as `ciao` got no title from Claude Code, so it stayed as written until a later turn

## A notice in the thread when the agent could not save the session to disk as its process exited: one text for the conversation, one for its settings, with the cause (disk full, quota, a failed write); none when nothing was lost, any background task still ran, or the daemon stopped

- Test suite: `test/agent/claude/writes-lost.test.ts`, `test/scenario/step-13-writes-lost.test.ts`
- Probe: by hand: a full disk cannot be provoked on demand
- Rests on: `SDKSessionWritesLostMessage`, `SDKBackgroundTasksChangedMessage`, `SDKSessionStateChangedMessage`
- By hand: Not run yet: fill a scratch volume, run a session with its transcript folder on it, let the session close idle (or send `/stop`) and check the notice's text and that the close takes under 2 s.

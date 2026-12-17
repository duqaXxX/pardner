# Files, images and background work

Back to [Features](../features.md).

The functions of this page:

- [Claude shares a file of the session's folder into the thread by itself (the tool `mcp__pardner__share_file`), as `/open` shares it; a file outside the folder, an empty one or one over the chat's limit is refused to Claude with the reason](#claude-shares-a-file-of-the-sessions-folder-into-the-thread-by-itself-the-tool-mcp__pardner__share_file-as-open-shares-it-a-file-outside-the-folder-an-empty-one-or-one-over-the-chats-limit-is-refused-to-claude-with-the-reason)
- [In the relay chat, a click on a call's line, `/open <path>` and `share_file` send a file of the session, up to 30 MB](#in-the-relay-chat-a-click-on-a-calls-line-open-path-and-share_file-send-a-file-of-the-session-up-to-30-mb)
- [A message a background subagent sends while it runs, shown as `Message from <name>:` and the text as a quote in the reply; its hand-back shows no such line](#a-message-a-background-subagent-sends-while-it-runs-shown-as-message-from-name-and-the-text-as-a-quote-in-the-reply-its-hand-back-shows-no-such-line)
- [A message from another of your sessions, shown in the reply](#a-message-from-another-of-your-sessions-shown-in-the-reply)
- [Scheduled jobs (`/loop`): runs rewrite one loop card, `Scheduled run · every minute · run 14 · 22:18`, with the run's words and the reply turn-end message of that run, and one message says `Scheduled loop ended · 14 runs`; `/status` lists each job; the hour-idle close waits while the agent lists one](#scheduled-jobs-loop-runs-rewrite-one-loop-card-scheduled-run--every-minute--run-14--2218-with-the-runs-words-and-the-reply-turn-end-message-of-that-run-and-one-message-says-scheduled-loop-ended--14-runs-status-lists-each-job-the-hour-idle-close-waits-while-the-agent-lists-one)
- [A scheduled run's line, small and grey, before each run's reply: the bot sends `Running scheduled task` with the run's time, and the app draws `Scheduled task started at 22:49`](#a-scheduled-runs-line-small-and-grey-before-each-runs-reply-the-bot-sends-running-scheduled-task-with-the-runs-time-and-the-app-draws-scheduled-task-started-at-2249)
- [The suggested next prompt in the thread's composer (relay chat and app): italic grey text in the empty field with a `Tab` key cap beside it, Tab or → fills it](#the-suggested-next-prompt-in-the-threads-composer-relay-chat-and-app-italic-grey-text-in-the-empty-field-with-a-tab-key-cap-beside-it-tab-or--fills-it)
- [An image a tool returns, under the call's line (relay chat and app): a thumbnail of each image of a `Read` of a PNG or a screenshot, at most 160 points high, which a click shows in the viewer](#an-image-a-tool-returns-under-the-calls-line-relay-chat-and-app-a-thumbnail-of-each-image-of-a-read-of-a-png-or-a-screenshot-at-most-160-points-high-which-a-click-shows-in-the-viewer)
- [Images and files in a prompt reach the agent: an image as an image, a text file by its name](#images-and-files-in-a-prompt-reach-the-agent-an-image-as-an-image-a-text-file-by-its-name)
- [Attached images and files: the bot fetches a prompt's files, then an image goes to the agent as an image part and any other file is saved to a private folder and named under `Attached files:` in the prompt; a refused file stops the whole message; the answer says why, and which file when it is one](#attached-images-and-files-the-bot-fetches-a-prompts-files-then-an-image-goes-to-the-agent-as-an-image-part-and-any-other-file-is-saved-to-a-private-folder-and-named-under-attached-files-in-the-prompt-a-refused-file-stops-the-whole-message-the-answer-says-why-and-which-file-when-it-is-one)
- [Images in place, the bot's part (issue #389): an image goes into the prompt right after the text before the place the prompt's `images` give (an `at` and the image's `sha256`); an entry that matches no image is dropped alone, and a malformed key reads as absent](#images-in-place-the-bots-part-issue-389-an-image-goes-into-the-prompt-right-after-the-text-before-the-place-the-prompts-images-give-an-at-and-the-images-sha256-an-entry-that-matches-no-image-is-dropped-alone-and-a-malformed-key-reads-as-absent)
- [Background tasks of every kind: their line, the list of what still runs, each task's end line and Claude Code's report; the reply rests, its stream stopped with no turn-end message, until every task it started has ended and been reported](#background-tasks-of-every-kind-their-line-the-list-of-what-still-runs-each-tasks-end-line-and-claude-codes-report-the-reply-rests-its-stream-stopped-with-no-turn-end-message-until-every-task-it-started-has-ended-and-been-reported)

## Claude shares a file of the session's folder into the thread by itself (the tool `mcp__pardner__share_file`), as `/open` shares it; a file outside the folder, an empty one or one over the chat's limit is refused to Claude with the reason

- Test suite: `test/core/sessions/share-action.test.ts`, `test/agent/claude/daemon-tools.test.ts`, `test/agent/claude/session.test.ts`, `test/conformance/agent.test.ts`
- Probe: P49
- Rests on: `createSdkMcpServer`
- By hand: Run on 2026-11-11 on the dev build, seen on iOS: asked in plain words to show `README.md` and to make a test PDF and show it, Claude called the tool in each turn and the file arrived as a message of its own right after the reply's message, while the reply was still streaming; the reply's text kept growing in the message above, stayed visible on iOS, and the turn-end message closed it in that message, and iOS showed the file below the turn-end message. The reply's line names the call by its tool name, as for any tool the module declares no words for. Not counted yet: how many pushes a shared file adds. Not run: a call with `defaultMode` set to `default` (an approval first), and `/stop` during a large upload

## In the relay chat, a click on a call's line, `/open <path>` and `share_file` send a file of the session, up to 30 MB

- Test suite: `test/chat/relay/open-file.test.ts`, `test/chat/relay/share-out.test.ts`, `test/chat/relay/lines-out.test.ts`, `test/chat/relay/outbox-files.test.ts`
- Probe: n/a: the relay chat and the app
- Rests on:
- By hand: Not yet run by hand with the app and a bot

## A message a background subagent sends while it runs, shown as `Message from <name>:` and the text as a quote in the reply; its hand-back shows no such line

- Test suite: `test/agent/claude/subagent-message.test.ts`, `test/agent/claude/sessions/subagent-message.test.ts`, `test/core/reply/subagent-message.test.ts`
- Probe: by hand: a real subagent sends its parent a message with `SendMessage`
- Rests on:
- By hand: Run on 2026-11-01 on `dev`, desktop, with bypass on and off: the line and the quoted text showed in the open reply, and no hand-back frame. Pushes not counted. To repeat: in a thread, ask Claude to start a background subagent that sends you a message and then runs a command for 30 seconds: the reply shows `Message from general-purpose:` and the quoted text while the subagent runs, with no new message when a reply is open, and no such line when it hands back

## A message from another of your sessions, shown in the reply

- Test suite: `test/agent/claude/sessions/peer-message.test.ts`, `test/agent/claude/translate.test.ts`
- Probe: by hand: needs a second Claude Code session
- Rests on:
- By hand: Not run yet on `dev`. In a thread in bypass, with a terminal session also in bypass, ask the terminal to send that session a message (`SendMessage`): the thread's reply opens with `📨 From another session:` and the text, and Claude answers it

## Scheduled jobs (`/loop`): runs rewrite one loop card, `Scheduled run · every minute · run 14 · 22:18`, with the run's words and the reply turn-end message of that run, and one message says `Scheduled loop ended · 14 runs`; `/status` lists each job; the hour-idle close waits while the agent lists one

- Test suite: `test/agent/claude/sessions/loops.test.ts`, `test/agent/claude/hooks.test.ts`, `test/agent/claude/session.test.ts`, `test/conformance/chat.ts`
- Probe: by hand: needs a live `/loop`, which the probe does not run
- Rests on: `StopHookInput`, `SessionCronSummary`
- By hand: not run yet: send `/loop 1m say hi` in a thread: after each minute the same message gains the next run number, the time of the run, its words and its turn-end message, and no new message or push appears; `/status` shows a `Loop` line; ask Claude to delete the loop: one new message says the loop ended with the runs counted; with `/loop 5m` and a prompt that hands work to a background agent, the agent's report rewrites the card with no push, and after a message of yours below the card it comes as an ordinary reply

## A scheduled run's line, small and grey, before each run's reply: the bot sends `Running scheduled task` with the run's time, and the app draws `Scheduled task started at 22:49`

- Test suite: `test/core/flows/messages-run-hint.test.ts`, `test/agent/claude/translate.test.ts`, `test/chat/relay/run-hint-out.test.ts`, `test/conformance/chat.test.ts`, `test/desktop/thread/list.window.ts`
- Probe: by hand: needs a live `/loop`
- Rests on: `SDKMessage`
- By hand: Not run yet on `dev`. In a thread, send `/loop 1m say hi`: each minute a grey line `Scheduled task started at <time>` stands above that run's reply, in the Mac's time zone and time format, and the thread's reply count does not grow for it

## The suggested next prompt in the thread's composer (relay chat and app): italic grey text in the empty field with a `Tab` key cap beside it, Tab or → fills it

- Test suite: `test/core/flows/messages-run-hint.test.ts`, `test/chat/relay/run-hint-out.test.ts`, `test/conformance/chat.test.ts`, `test/desktop/composer/suggestion.test.ts`
- Probe: P47
- Rests on: `Options.promptSuggestions`, `SDKPromptSuggestionMessage`
- By hand: Not run yet on `dev`. After a turn that ends with a suggestion (about 4 of 11 turns) the composer of the thread, with an empty field and nothing after the turn, shows the guess in grey in place of `Reply to <bot>`: Tab or the right arrow puts it in the field, a typed letter replaces it, Return on the grey text sends nothing, and any new message in the thread takes it away; another member's app shows nothing

## An image a tool returns, under the call's line (relay chat and app): a thumbnail of each image of a `Read` of a PNG or a screenshot, at most 160 points high, which a click shows in the viewer

- Test suite: `test/agent/claude/translate.test.ts`, `test/core/reply/line-images.test.ts`, `test/core/flows/messages-images.test.ts`, `test/chat/relay/image-out.test.ts`, `test/chat/relay/outbox-images.test.ts`, `test/conformance/chat.test.ts`, `test/desktop/files/files.window.ts`
- Probe: by hand: needs a live `Read` of an image
- Rests on: `SDKUserMessage`
- By hand: Not run yet on `dev`. In a thread ask Claude to read a small PNG: under the `Read` line a thumbnail appears once the call ends, the grey box first; a click shows the viewer, which draws the image under the file name of the path the call read when it read one image from a path ending in `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` (`image-1.png` for a screenshot or any other path); the terminal's `Ctrl+O` shows `Read image (113 bytes)` and no image

## Images and files in a prompt reach the agent: an image as an image, a text file by its name

- Test suite: `test/agent/claude/prompt.test.ts`
- Probe: P4, P5
- Rests on:
- By hand: The relay chat carries files since the attachments work: its row is the next one

## Attached images and files: the bot fetches a prompt's files, then an image goes to the agent as an image part and any other file is saved to a private folder and named under `Attached files:` in the prompt; a refused file stops the whole message; the answer says why, and which file when it is one

- Test suite: `test/chat/relay/attachments.test.ts`, `test/chat/relay/inbound-attachments.test.ts`, `test/chat/relay/inbound-files.test.ts`, `test/chat/relay/inbound-files-relay.test.ts`
- Probe: P5
- Rests on:
- By hand: Not run with the app yet: the composer and the hand test of a pasted screenshot, a PDF and a spreadsheet are pending

## Images in place, the bot's part (issue #389): an image goes into the prompt right after the text before the place the prompt's `images` give (an `at` and the image's `sha256`); an entry that matches no image is dropped alone, and a malformed key reads as absent

- Test suite: `test/chat/relay/attachments.test.ts`, `test/chat/relay/inbound-attachments.test.ts`, `test/protocol/content-vectors/prompt-images-content.json`
- Probe: by hand: the terminal's own order of text and images in a prompt was not measured
- Rests on:
- By hand: The app writes `images` ([the composer attaches files and pictures](desktop-composer.md#the-electron-apps-composer-attaches-files-and-pictures)); not run against a real bot

## Background tasks of every kind: their line, the list of what still runs, each task's end line and Claude Code's report; the reply rests, its stream stopped with no turn-end message, until every task it started has ended and been reported

- Test suite: `test/agent/claude/reply/renderer.test.ts`, `test/agent/claude/sessions/background-forms.test.ts`, `test/agent/claude/sessions/command-end-line.test.ts`, `test/agent/claude/sessions/sessions.test.ts`, `test/agent/claude/sessions/stream.test.ts`, `test/agent/claude/sessions/report-turn.test.ts`, `test/agent/claude/sessions/prompt-replay.test.ts`, `test/agent/claude/sessions/handback.test.ts`, `test/agent/claude/sessions/report-after-turn-end.test.ts`, `test/agent/claude/sessions/running-list.test.ts` (`a reply that waits on a command shows the list and no turn-end message, and the end removes it; the end of the session draws the turn-end message`, `a reply written below takes the list once it rests, and the first loses it`, `while the reply written below is still a stream, no reply shows the list`, `a subagent left in the background shows its start, its count of calls and its step`, `a call of an agent nested in the subagent is not its step`, `a command's line has no step`), `test/agent/claude/sessions/report-at-bottom.test.ts` (`a command typed under the waiting reply sends the report to a reply at the bottom (R1)`, `an overtaken reply whose task ends with no turn is logged, and posts nothing`, `a reply with a command of the owner's below it ends where it is when the notification never comes`)
- Probe: P19, P25, P41
- Rests on: `SDKTaskStartedMessage`, `SDKTaskUpdatedMessage`, `SDKTaskNotificationMessage`, `SDKBackgroundTasksChangedMessage`
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

### Details

- A command left running in the background keeps its call's line, which becomes the command's: `Running in background`, no output (the call's result names a path of the bot's machine), and its end closes that line in place. The command is a line of the list of what still runs, and its end closes that line in place when the turn that started it still runs; after that turn too, its line closes in place and the app draws `✓ Done · 5m 00s` (green) or `× Failed · 5m 00s` (red) on it, with no end text of the bot and no exit code. The end text `✓ Background command "Wait 40 seconds" completed (exit code 0)` is written only where the line does not say the end in sight: a command with no line, one the daemon holds no reply for (after a restart), one a scheduled run started (its card draws no line), one that was stopped, and one whose report lands in another reply than the one that holds its line (something is drawn below that reply: a message of the owner's or of another person, a word of the daemon, a request card, a file; so the agent's report is a reply of its own further down), where it opens the report. The same holds when the report rides the turn of a message the owner wrote while the command ended: that message's reply opens with the end text. A command a subagent leaves running is in the list too and has no line and no end line: its end is told to the subagent, whose own end line follows. The same holds for a subagent continued after a restart of the daemon.
- In the relay chat a background task's line stays open after the answer and closes when the task ends, whenever that is; an agent's end is its card, where it ended, and a command's end is one line. The row above the composer counts the open tasks (`Working · N tasks running`) and lists them on a click. A bot that starts again closes the lines the journal still holds open as `Stopped: the bot restarted`.
- Several tasks started in the background by one message have a line each, the call's own, as the terminal draws a line per call.
- The list of what still runs counts what is in the background alone, as the terminal's `1 shell still running` does: a command the turn still waits for shows on its own card and is not in it.
- A task's end line is small and grey, as the count of a run of calls is, from its first draw: a stream carries it as the same `context` block the update after the stream's stop writes. It keeps its `✓` or `✗`.
- A report opens with the end lines of the tasks that had ended when Claude Code began that turn. A task that ends after it waits for the turn that reports it, as in the terminal.
- A task Claude Code starts in the background keeps its call's line, in one form whatever its kind (a command, a Monitor, a subagent, a workflow, a kind a later release adds): the line reads `Running in background` while the task works. A subagent's line carries the task the agent was given (`agent`) and the count of its calls, and none of its steps while it works; a subagent that runs on another model than the session names it after its title (`Agent: review · Haiku`), added when the call's result arrives. A task that starts again (a subagent a message continues) gets no second line, unless the daemon restarted since it first started. When the task ends while the turn that started it runs, its line closes in place; what a subagent said back is a card of its words, and no end text is written for it. A subagent that ends while a task of its own still runs is not done: its line stays running, and `Agent "<description>" is waiting on its own background work` is written where the conversation is.
- The app draws a subagent's line as `Asked an agent`, the task the agent was given, then `Running in background` and its state words, and `N calls` once it has ended with calls. The card of a subagent's words reads `Agent replied` and the reply's first line that says something; a click opens a window with the whole reply, drawn as Markdown, and Copy, which puts the whole reply on the pasteboard. Any other card of words opens the same window with Show. The window closes with the traffic lights.
- In the app a line of work still running after its prompt's answer reads `Running` and its time, and its thread stays running, unless the session's bot is removed in Devices. The row above the composer shows while a prompt runs, a request waits, a line is open or the bot names the thread as one it works on (unless the newest prompt to that bot waits to be taken). The bot names it from the moment a background task lives, as the Agent SDK's set of live tasks says, to the end of the turn that reports the task, and while a turn Claude Code started itself runs, and says so at each change. The row reads `Waiting for you`, else `Working · N tasks running` for the open lines of tasks, else `Working…`. A click on its words lists those tasks, oldest first, with their time; a click on one scrolls the thread to its line.
- A turn Claude Code opens by itself with no task's end to report, such as one a Monitor's event opens, shows Claude Code's text alone: the SDK does not send what woke it (`docs/limits.md`).
- A subagent in the background keeps its call's line, and nothing it does shows in the conversation: its calls, the commands it runs, a request of its own that fails. The line reads `Running in background` and counts its calls; none of its steps shows on it. It is also a line of the list of what still runs, its type, what it does, how long it has run and the number of calls it has made, with a second line under it: the call it is at (the words the thread uses for a call). The line is redrawn when the subagent starts its next call, so the time it shows stays as it was between two calls. A call of an agent nested in it is not counted. A background command's list line has no second line, since the SDK has no public way to read its output while it runs (issue #21). A subagent the call waits for (a skill run in a fork) keeps its card, which counts its calls.
- When a subagent ends while the turn that started it runs, its line closes in place and what it said back is a card of its words; no end text is written. After that turn its end is its card, where the agent ended; an end text, `✓ Agent "Background sleeper" finished · 33s`, is written only when there is no card. One that failed says why after the words, `✗ Agent "Background sleeper" failed: Agent terminated early due to an API error: ...`, cut at 400 characters. A subagent that ends while a command it started in the background still runs is waiting, not done, and its line has no mark: `Agent "Background sleeper" is waiting on its own background work · 13s`, then its card where it ended, or `✓ Agent "Background sleeper" finished · 54s` when it has none, once it ends for good.
- A background subagent's words are a card under its end, as the terminal's message from it that `ctrl+o` opens: closed on `Message from mechanical`, open on what it said. A report it hands back shows at once, while it still waits on its own work; otherwise its words show once it is done.
- A message that Claude Code took into a running turn, a report turn included, is released when that turn ends, and the reply says so at its end, in the message below yours: `Claude Code took your message into this turn.`
- A message sent while a background task is about to report is answered in a reply of its own, and the report renders into that reply when it is still at rest, or opens a reply of its own at the bottom, since the message sits below the reply that started the task. The two come in the order Claude Code runs the two turns.
- A report renders into the reply that started its task only while that reply is the last thing in the thread. Otherwise it renders into the thread's last reply when that one is at rest (its turn ended and it still waits for a task or a report), under its end line, so a prompt gets as few messages as possible. With a message of yours, a word of the daemon or any other message as the last thing in the thread, or the last reply already ended, the report opens a reply of its own at the bottom. The reply that started the task ends with no report under it, by edit where it is. A reply left behind whose task ends with no report under it is logged.
- A report that comes after the reply that started its task has ended gets a reply of its own at the bottom. The turn-end message of the end it closes is under that report; the turn-end message of an earlier end stays where it was, on the reply above. A turn-end message drawn after a reply ended is an edit and does not notify. Both turn-end messages stay after a restart of the daemon between the two.
- A background subagent that hands its report back to the main agent is reported in the reply that started it, while that reply is still open and the last thing in the thread, whether its task's end is told before, during or after the report. The turn Claude Code then gives the task's notification, which does nothing, shows nowhere.

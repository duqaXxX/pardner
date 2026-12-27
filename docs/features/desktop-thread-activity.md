# The Electron app: the thread column's activity row

Back to [Features](../features.md).

The row at the foot of a thread's column (`app/pages/thread/activity.tsx`), which says what the session does, with its `Stop`
and the list of its running tasks. The column itself is described in [the thread column](desktop-thread.md).

What this page describes appears only once a Mac is [paired](desktop-pairing.md) by the Electron app's own link.

The functions of this page:

- [The Electron app's thread column says what the session does, with its running tasks](#the-electron-apps-thread-column-says-what-the-session-does-with-its-running-tasks)

## The Electron app's thread column says what the session does, with its running tasks

- Test suite: `test/desktop/thread/activity.window.ts`, `test/desktop/thread/step.test.ts`, `test/desktop/thread/panel.window.ts`, `test/desktop/reading/naming.test.ts`, `test/desktop/reading/thread-aside.test.ts`, `test/core/sessions/running-step.test.ts`, `test/agent/claude/translate.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: Not run yet. Ask a bot for a long new file: while Claude writes it, the row reads `Writing <name>` with its time, and `Working…` or the next step once the file's line is drawn.

### Details

- While the session runs or waits, one line at the foot shows the bot's picture and name, the step that runs, the time
  it has run, `N tasks ▾` while background tasks run, and at the right `Stop`, which sends `/stop` to the session's bot
  (see [the composer](desktop-composer.md)). The column has no other `Stop`. Where the row is narrower than 400 px it
  takes two lines: the picture, the name and `Stop`, then, under the name, the step, its time and the tasks.
- A step that reads or writes a file is `Reading <name>` or `Writing <name>`; any other is worded as its line in the
  thread, so that a command with a description is its description. The words are cut where the line has no room, and
  their tooltip holds them whole; on a row just wide enough for one line, a long bot name and running tasks can leave
  them none. `Working…` stands while
  the bot runs no call. A request that waits for you reads `Waiting for you`, with no time.
- An edit or a write of a file sends its line when the call has ended, so until then the row takes the file from the
  bot's state of the channel: `Writing <name>` from the moment Claude has written the file's path, while it writes the
  rest of the call and while the call runs. The line of a call that started later takes the row from it. A subagent's
  edits are not named.
- The time is the step's: from its start when the bot times it, as it does a command, else from the time of its line.
  A file that is being written counts from when its path was written, the wait for your approval included. Under
  `Working…` it is the time since the running turn began. While no prompt runs, it counts from the line of a
  scheduled run that is newer than the start of every prompt; with no such line there is no time, as when a
  prompt's background task alone is left.
- A session runs while a prompt of the thread runs, while a line of its work is open, and while its bot's newest state
  of the channel names the thread as one it works on beyond a prompt's own turn (a background task that lives, a task
  that ended and waits for the turn that reports it, a turn the agent started itself). The last does not count while the
  newest prompt to that bot waits for the bot to take it. None of the three counts once the session's bot is removed in
  Devices; a request it left open keeps the thread `Waiting for you`. The same state is the one of the thread's summary,
  its row on the [sessions board](desktop-requests.md) and the menu bar icon.
- While a session runs and the relay says its bot is not connected, the row at the foot says `Bot offline`, with no task
  list and no `Stop`; the summary says `Bot offline` in a grey pill. Nothing changes while the app does not know who is
  connected, and a session that waits for you keeps its words.
- A `Work done` notification comes at the answer of a prompt that is work
  ([which prompts are not](desktop-system.md)), except when a background task outlives that turn: then it
  comes once, at the message the bot writes to close the work after the turn that reports the task. If the bot never
  writes that message, no notification comes for that work, also when the report is in the thread. None comes either if
  the work is stopped (with `Stop`, or with `/stop` typed in the thread or at the top of the channel) or the bot is
  removed in Devices meanwhile, or if the app restarts or reconnects from scratch while it waits. A new prompt the bot
  takes meanwhile gets the notification of its own turn instead.
- With tasks, a click on `N tasks ▾` lists each open task with its name and `Running · 12s`, counted each second.
  An agent shows its type, or `Agent`, over its task. A click on a task brings its line to the top of the column, which then stops following the end. Esc closes the
  list alone.

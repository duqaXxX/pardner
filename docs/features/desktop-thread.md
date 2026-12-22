# The Electron app: the thread column

Back to [Features](../features.md).

The column of one thread in the Electron app's main window (`app/pages/thread/`), with what it opens: the
window of a whole reply (`app/pages/reply/`), and the usage boxes of the sidebar
(`app/pages/shared/usage/`, with their refresh in `app/pages/usage/`).

What this page describes appears only once a Mac is
[paired](desktop-pairing.md) by the Electron app's own link. The cards that answer a request are described in
[requests](desktop-requests.md). The composer under the thread is described in [the composer](desktop-composer.md). A file opens in
the viewer, described in [files](desktop-files.md).

The functions of this page:

- [The Electron app opens a thread beside the conversation and closes it](#the-electron-app-opens-a-thread-beside-the-conversation-and-closes-it)
- [The Electron app gives a thread a window of its own](#the-electron-app-gives-a-thread-a-window-of-its-own)
- [The Electron app's thread column shows the session's title and data at its head](#the-electron-apps-thread-column-shows-the-sessions-title-and-data-at-its-head)
- [The Electron app's thread column keeps a note on a thread](#the-electron-apps-thread-column-keeps-a-note-on-a-thread)
- [The Electron app gives a thread a status: Active, To verify, To publish or Done](#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done)
- [The Electron app's thread column lists the opening message and the replies by day](#the-electron-apps-thread-column-lists-the-opening-message-and-the-replies-by-day)
- [The Electron app's thread column shows notices, scheduled runs and requests](#the-electron-apps-thread-column-shows-notices-scheduled-runs-and-requests)
- [The Electron app's thread column stays at its end](#the-electron-apps-thread-column-stays-at-its-end)
- [The Electron app's thread column copies and deletes from its context menus](#the-electron-apps-thread-column-copies-and-deletes-from-its-context-menus)
- [The Electron app's thread column says what the session does, with its running tasks](#the-electron-apps-thread-column-says-what-the-session-does-with-its-running-tasks)
- [The Electron app shows a hook that failed under the call or the agent it ran for](#the-electron-app-shows-a-hook-that-failed-under-the-call-or-the-agent-it-ran-for)
- [The Electron app shows a reply whole in a window of its own](#the-electron-app-shows-a-reply-whole-in-a-window-of-its-own)
- [The Electron app's sidebar shows the usage of each account](#the-electron-apps-sidebar-shows-the-usage-of-each-account)

## The Electron app opens a thread beside the conversation and closes it

- Test suite: `test/desktop/thread/panel.window.ts`, `test/desktop/conversation/thread-choice.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A click on a thread's summary opens it in the window's right column, at its newest reply and with its task list
  closed.
- `Close the panel` and Esc close it, and the band under its message goes. A field, a tooltip, an alert and the
  task list take their own Esc first.
- It also closes when another channel is chosen, when the thread is deleted and when it turns out to be a typed
  word's answer. A reconnection closes it, and what the link reads again brings it back, at its end.
- The column is at least 320 wide and 640 until the person sizes it; a double click on its divider gives 640 again.
  A window too narrow for it gives the column what the conversation leaves, and the main window first opens at
  1440 by 900 points.

## The Electron app gives a thread a window of its own

- Test suite: `test/desktop/window/thread-windows.window.ts`, `test/desktop/window/thread-page.window.ts`, `test/desktop/window/detached.window.ts`, `test/desktop/window/thread-attach.window.ts`, `test/desktop/window/thread-placement.window.ts`, `test/desktop/window/thread-reference.window.ts`, `test/desktop/window/thread-arrange.window.ts`, `test/desktop/window/thread-restore.window.ts`, `test/desktop/thread-place.test.ts`, `test/desktop/windows-file.test.ts`, `test/desktop/thread-window-contract.test.ts`, `test/desktop/thread-window-mark.test.ts`, `test/desktop/detached-keep.test.ts`, `test/desktop/conversation/thread-choice.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: with two displays, detach a thread onto the second one, work in it, then attach it from its menu and by the red button; quit with thread windows open and answer `Reopen` and then `Start without them` at the next start

### Details

- `Detach` in the thread's `…` menu opens the thread in a window of its own and closes the column. One thread has one
  window, and any number of threads can have one. The first window opens 640 wide and as high as the main window, can be
  made as small as 320 by 400, and is listed in the Window menu. It has no title bar: the traffic lights stand over
  the first row of the thread's head, which is 46 points high, shows the session's title and, in a lighter type, the
  channel and the bot, and moves the window. In a window of one thread a grip of six dots stands before the title: it is
  not part of the move, and drags the thread onto another thread window to join it as a tab (see
  [Thread tabs](desktop-thread-tabs.md)). In a narrow window the channel and the bot are cut first, then the
  title. The window's own title, which the Window menu lists, is the session's title, the channel and the bot; a
  session title longer than 80 characters is cut there.
- The window does what the column does: the head with its status and note, the replies, requests, the activity row with Stop and
  its tasks, and the composer, whose tools are shown only while you use it (see [the composer](desktop-composer.md)). Its head has no magnifier and no close button. Its `…`
  menu is always there: `Status` for a session, `Attach`, then `Delete Thread…` when a device of the person wrote the opening message. A file or a call's path opens in the file viewer over the window, and a
  window opened from it (a reply, a table, a file, the composer) opens on its screen.
- A new thread window opens at the size and on the screen of the thread window you used last, 20 points down and right
  of it. The size is the one that window had before it was zoomed or put in full screen. With no thread window open, it
  takes the size and the place of the one closed last, kept until the app quits. A size too wide or too tall for the
  screen is cut to it in that direction, and never goes below 320 by 400. A remembered place with less than 64 by 32
  points on any screen (a display unplugged) is dropped, and the window opens as the first one does; one that hangs
  over a screen's edge is moved in. A thread window that covers 90% or more of its screen's work area, which includes one
  larger than the screen in both directions, counts as zoomed: its size is not followed, but its screen is. The new window
  opens on that screen at the size the first thread window gets (640 wide, as high as the main window), whatever place is
  remembered. A remembered place that covers 90% of its screen is dropped, and the window opens as the first one does.
- `Arrange Thread Windows` in the Window menu tiles the thread windows: two side by side, three in columns, four two by
  two, over the work area of the screen the window in front is on. The windows take the tiles in the order they stand:
  by the left edge, and two windows at the same left edge from the higher to the lower. With four windows the two highest take the top
  row and the other two the bottom row, each row from left to right, so a grid already tiled two by two stays as it is. The item is on while two to four thread windows are open, on any screen and in any state. A press leaves out the windows
  that are minimised, in full screen, zoomed or on another screen. It does nothing when the windows left are not two to
  four or a tile would be below 320 by 400: on a screen about 800 points high, a grid of four may be too short, and then the item
  does nothing for four windows there. A window in the tiles counts as placed: it is the size the next new window takes.
- A thread window can hold several threads as tabs of one window, with a strip over the thread and a drag of each tab, as
  [thread windows as tabs](desktop-thread-tabs.md) describes. `Arrange Thread Windows` counts windows, not tabs.
- Opening a detached thread raises its window: from its summary, its row on the sessions board, a search result,
  which also scrolls the window to the row and marks it, a notification and the menu bar panel. The board's and the
  menu bar panel's `#channel` show the channel in the main window and leave the thread where it is.
- `Attach` in the window's `…` menu puts the thread back in the column and brings the main window forward. The red button
  and Command-W do the same while the main window is open or minimised; with the main window closed they only close
  the window. What was typed in the composer is there in the column. The scroll position, the open folds, choices on a
  request that were not sent and a note that was not saved are not carried over.
- A detached thread counts as read while its window is open, not minimised and the window you are using (the focused one). A
  thread in a window that has no focus does not count as read: it keeps its dot until you click that window.
- A window whose thread waits for the owner's answer to a request, or holds a reply not read once its turn is over while it does
  not count as read, leads its title with `● `, which the Window menu and Mission Control show. A dot before the title in the
  head marks the same thing, since the window has no title bar to draw it: amber for a request that waits, blue for a reply not
  read, as in the channel and on the sessions board. A reply that arrives in a window you are using is read at once and marks
  nothing, and a turn that is still running marks nothing. The mark adds no notification.
- The window closes when its thread or channel is deleted and when the pairing ends. Quitting the app closes it
  without attaching. The quit saves the thread windows open then in `windows.json` of the app's data folder: for each
  window its place and size (as before a zoom or full screen), its threads in order and the one
  shown, by their ids and with no message text. At the next start, once the main window shows and the Mac is paired,
  the app asks once, with `Reopen` and `Start without them`, counting threads: `Reopen 3 thread windows?` for three
  (`Reopen 1 thread window?` for one).
  `Reopen` opens each window again with its threads; a saved place with less than 64 by 32 points on any screen, or
  one that covers 90% of its screen, gives a window placed as a new one is. A thread open by then is not opened twice.
  Either answer deletes the file.
  There is no question when no thread window was open at the last quit. The scroll position, what was typed in a
  composer and the order of the windows in front are not kept, and a window that was minimised, zoomed or in full screen
  reopens as a plain window at its normal size. Nothing is saved after a crash or a force quit, or by a quit while the Mac is not paired or the question
  is up, which leaves the file for the next paired start. Ending the pairing deletes the file. The file is read back with at most 40
  windows and 200 threads; one that cannot be read is deleted.
- The window has no search of its own: Command-F goes to the main window's search, where a result in this thread
  raises the window. With the main window closed, Command-F only opens it.
- While a thread is still loading, and for one deleted while the app was not connected, the window is blank and has
  no `Attach`, but its top 46 points move it like the head's row does; the red button and Command-W do there what they
  do on any thread window.

## The Electron app's thread column shows the session's title and data at its head

- Test suite: `test/desktop/thread/head.window.ts`, `test/desktop/thread/session-facts.test.ts`, `test/desktop/thread/panel.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The head holds the session's title on one line, once the bot has sent one.
- Its `…` button (`Thread actions`) offers, for a session, [`Status`](#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done),
  then [`Detach`](#the-electron-app-gives-a-thread-a-window-of-its-own) and, when a
  device of the person wrote the opening message, `Delete Thread…`. Before it stands the `ⓘ` of [the thread's note](#the-electron-apps-thread-column-keeps-a-note-on-a-thread),
  once the app holds the opening message, before the `ⓘ` the status tag of a `To verify`, `To publish` or `Done` thread (in the right column with the panel selector the tag ends the title's line under it), and before them the magnifier `Search in this thread`, which opens
  [the thread's own search](desktop-search.md#the-electron-app-searches-one-thread-from-its-panel).
- Under them stands the bot's session line, with 12 points of room under it, in the bot's order: the model, the branch with its lines added and
  removed, `Context N%` with a bar, the tokens. The same line is its tooltip. The folder the bot writes at the end of
  its line is in neither, since the channel's header names it; a line with no context, no tokens and no git part is
  shown whole, as its last part cannot be told from the model or the branch.
- The mode mark of the data (`⏸ plan mode on`, `⏸ plan mode on, then ⚡ bypass permissions on`, `⚡ bypass permissions on`) comes from the thread's `settings` while they
  are newer than the session line, so it moves when the bot says plan mode was lost; after a turn's end has written a
  newer line, it is the one that line holds.
- A thread whose bypass is off shows the mode in force in the same place, in the words of the terminal's status bar (`auto mode on`), when its bot's `settings` name it
  (`runs`), and nothing when they do not. The Claude bot names Claude Code's modes `accept edits on`, `auto mode on` and `don't ask on`, and nothing for the plain `default` (the terminal's `manual mode on`), and writes the settings again each time Claude Code reports another mode. It stays under a newer line that has no mark of its own, since a bot writes its
  settings only when they change. A bot of an earlier release names its modes `ask first`, `accept edits`, `auto` and `don't ask`, and the app shows them as the bot wrote them.
- The model and the effort are drawn from the thread's `settings` too while those are newer than the session line, so a new thread shows
  them before its first turn ends and `/model` or `/effort` show at once, by the name in the bot's model list (a model the list
  does not hold keeps the name the last line gave, and shows as its value where there is none). A model or an effort that the settings leave at `default` is the line's, which names what ran. Once a
  turn's end has written a newer line, it is the one that line holds. The context, the tokens and the branch come only from the line. The mode mark, the model, the advisor, the effort and the tokens are in bold, and the rest of the line in the muted colour, apart from the branch's added and removed counts.
- For a bot whose account has no plan, `API · $X.XX this session` follows.
- `advisor <model>` follows the model while the thread runs with an advisor. It is read from the thread's `settings` and
  shown once, by the name in the bot's model list. A thread set to
  `Off` shows none. An advisor that ranks below the session's model is shown although Claude Code does not attach it.
- The title, the `settings`, the session line and the cost each come from the newest
  [field message](../architecture/field-messages.md#a-threads-field-messages) of the thread's bot, which the app holds whenever
  it holds the opening message, so they do not depend on how much of the thread is loaded. A value with no readable
  field message, as in a thread of an older bot, is read from the bot's messages the app holds.

## The Electron app's thread column keeps a note on a thread

- Test suite: `test/desktop/thread/note.window.ts`, `test/desktop/thread/note-column.window.ts`, `test/desktop/thread/note.test.ts`, `test/desktop/reading/thread-fields.test.ts`, `test/desktop/reading/thread-fields-link.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: write a note on a thread from one Mac with the bot off, then open the thread on a second Mac and click its `ⓘ`: the field shows the same text

### Details

- A thread has one note of up to 500 characters, or none. An `ⓘ` (`Note`) stands in the thread's head, with a note or
  without one, and opens the note in a field under it. The field has no `Save` or `Cancel`.
- The field is the composer's, with the composer's formatting row under it: bold (`⌘B`), italic (`⌘I`),
  strikethrough, paragraph style, link, the two lists, quote, code and code block. It has no attachments, mentions,
  emoji or send button. Return is a new line. The note is kept as Markdown: a note that was formatted opens formatted,
  and a text typed with no formatting is kept as typed. When formatted text would not read back, what is sent leaves
  out its empty lines, list items and quote lines, the empty lines at the end of a code block that ends the note and
  the spaces at the end of a line outside a code block. A note that would not read back even without them is sent as
  typed.
- The note is saved when you leave the field: a click outside, the `ⓘ` again, the focus moving out of the popover
  (Tab first goes through the formatting row), another window or app coming to the front, `Cmd+Enter`, or another
  thread opened in its place. The paragraph menu and the link's address are part of the popover and save nothing. An
  unchanged field sends nothing, and neither does one whose text as sent is the note already saved. An emptied one
  removes the note. Esc closes the paragraph menu or the link's
  address first; otherwise it closes the field and discards what was typed, with the focus in the field or in no text
  field at all, as after a note that could not be sent came back.
- Over 500 characters, counted on the Markdown that would be sent, with its signs, the field stays open with `A note holds at most 500 characters.` under it, and nothing is saved
  until the text is shorter.
- A note with invisible or direction-changing characters is also shown above the field, with those characters written
  out (`[U+202E]`).
- Anyone in the channel can edit the note, from any of their Macs, and the one the relay placed last is the note. A
  bot cannot write one, and the note is never sent to the agent. It is encrypted as the channel's messages are.
- If another note arrives while the field is open, `Another note was saved while you were editing:` shows it above the
  field, or `The note was removed while you were editing.`, with `Use theirs` and `Keep mine`. A text that was changed
  stays in the field and is not saved by leaving it: `Keep mine` saves it over the other note and `Use theirs`
  discards it.
- The field closes as the note is sent. This Mac shows the sent text meanwhile, offline too: the `ⓘ` opens the field
  on it.
- A note that cannot be sent, or that the relay refuses, comes back in the field under `Not saved.`, without taking the
  keyboard; with Files or GitHub over the thread, it comes back when the thread does. Leaving it untouched hides it
  behind a dot on the `ⓘ` and sends nothing. `Cmd+Enter` sends it again, and so does changing the text and leaving.
- A field kept open by its own line (too long, or another note saved meanwhile) is hidden while Files, GitHub, a file or a GitHub item opened over the window covers
  the thread, and is there again, with what was typed, when the thread is. A click that opens one of them is a click
  outside, so a field that can be saved is saved and closed first.
- While the newest note cannot be read on this Mac, the thread has no `ⓘ` there; a field already open says
  `A newer note cannot be read on this device.` and is not saved.
- The note is no message of the thread: it draws no row and counts as no reply.

## The Electron app gives a thread a status: Active, To verify, To publish or Done

- Test suite: `test/desktop/thread/state.window.ts`, `test/desktop/conversation/state.window.ts`, `test/desktop/shared/state.test.ts`, `test/desktop/reading/thread-fields.test.ts`, `test/protocol/app-link-paged.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: right click a session with a real pointer and pick `To verify` on one Mac with the bot off, then open the channel on a second Mac: the thread shows `To verify` under its opening message and in its head

### Details

- A session's thread is `Active`, `To verify`, `To publish` or `Done`. A thread nobody has set is `Active`. `To publish` is open like `To verify`:
  its thread is downloaded whole.
- You change it from a menu: a right click on the session's block in the channel, on its row of the sessions board or
  on its opening message in the thread column offers `Status`, and so does the thread's `…` button. The four values
  are listed with the current one checked, and a pick saves it.
- A tag says `To verify`, `To publish` or `Done`: beside the thread's summary under the opening message and in the thread's head. It is
  no button, and an `Active` thread has none. The thread's row of the sessions board draws no tag: its group says it, unless the row waits or runs.
  Each word has its own colour in both themes: `To verify` is violet, `To publish` cyan and `Done` green, none of the blue, amber or red
  that other pills of the app use. In the channel the tag of a `Done` thread is dimmed with the rest of the finished thread's block.
- The status is yours to set. A message, a command, an answer to a request or the end of a run leaves it as it is, so a
  `Done` thread you write in stays `Done`. The bot does not see it, and it can be set while the bot is offline or
  removed.
- A picked value shows at once, offline too, and is sent when the link is back.
- A pick that cannot be sent, or that the relay refuses, says `Not saved.` where the tag stands (on the sessions board's row, on a line of its own), and the thread keeps
  its saved value. It stays until your next pick.
- While the newest status cannot be read on this Mac, there is no tag and `Status` is disabled.
- A thread that is no session (a message between people, or a typed word's) has no status.
- After the first screen, the app downloads every thread's status and, whole, each thread that is not `Done`, however
  old it is.
- A thread appears only once all its messages have arrived, in a channel, in the panel and on the board, so what is
  said of it (its status, its replies, `Waiting for you`) is read from the whole of it.

## The Electron app's thread column lists the opening message and the replies by day

- Test suite: `test/desktop/thread/list.window.ts`, `test/desktop/rows/thread-rows.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A day word stands over the opening message and at each change of day. Under the opening message, `1 reply` or
  `N replies`, once a message or an answer has followed it. Calls are not counted.
- A bot's reply has one head, with `Bot` beside its name and the time. An answer still being written says `Writing…`.
- The turn's length is a line of its own after the turn's last row, `Worked for 9s`, as the terminal writes it. It is
  small, muted, not clickable and not selectable, and it hangs on the text's column like a row with no head. It shows
  whenever the bot wrote a turn-end message with a length, also when a person's message stands inside the turn. A turn
  that was stopped or interrupted writes no turn-end message and has no line. A search result is never this line.
- A message under one of the same author and day has no avatar and no name.
- The blocks of a bot's reply (its texts, folds of calls, calls and previews) stand 16 points apart in the thread, and
  so do a person's messages under one another, where the channel's list keeps them closer; a preview's body stays under
  its own line.
- Tool calls, folds of finished calls, previews and the images a call returned are drawn as under a typed word in
  [the conversation](desktop-conversation.md#the-electron-app-shows-what-a-typed-word-answered-under-it).
- A prompt behind one that still runs says `Queued`, and one its offline bot has not taken says
  `<bot> is offline. It gets this message when it is back.`

## The Electron app's thread column shows notices, scheduled runs and requests

- Test suite: `test/desktop/thread/list.window.ts`, `test/desktop/rows/thread-rows.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A bot's notice is a small line with an icon: a square when it starts with `Stopped`, else an `i`.
- A scheduled run opens with `Scheduled task started at HH:mm`.
- A request is a [card that answers it](desktop-requests.md#the-electron-app-answers-a-bots-request-with-a-card-of-its-type).

## The Electron app's thread column stays at its end

- Test suite: `test/desktop/thread/list-scroll.window.ts`, `test/desktop/column/follow.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A thread opens at its newest reply; a short one starts under the top. While the end is in view the list stays
  there, and a reader who scrolled up is not moved.
- A thread is drawn with all its replies or not at all, so reaching the top of the column loads nothing more.
- A test paints a thread of 1,000 rows in under 3 s, a limit with room for a slow CI runner (153 ms on an
  Apple silicon Mac with Electron 45.6.1, 2026-12-09).

## The Electron app's thread column copies and deletes from its context menus

- Test suite: `test/desktop/thread/list.window.ts`, `test/desktop/column/menus.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A message and an answer offer what they offer in
  [the conversation](desktop-conversation.md#the-electron-apps-context-menus-copy-a-message-and-offer-its-deletion),
  with `Delete Thread…` on the opening message. Text is selected one message at a time, as there.
- On a session's thread the opening message offers [`Status`](#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done) first; no other message does.
- A bot's notice offers `Copy` of its whole text and the deletion.
- A call, a fold, a preview and a request offer `Delete…` of their exchange alone.
- A scheduled run's line, a count of messages that cannot be read, a day word and the count of replies have no
  menu.

## The Electron app's thread column says what the session does, with its running tasks

- Test suite: `test/desktop/thread/activity.window.ts`, `test/desktop/thread/panel.window.ts`, `test/desktop/reading/naming.test.ts`, `test/desktop/reading/thread-aside.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- While the session runs or waits, a row at the foot shows the bot's picture and name, then `Working…`,
  `Working · 1 task running`, `Working · N tasks running` or `Waiting for you`, and a `Stop` button that sends
  `/stop` to the session's bot (see [the composer](desktop-composer.md)).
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
- With tasks, a click on those words lists each open task with its name and `Running · 12s`, counted each second.
  A click on a task brings its line to the top of the column, which then stops following the end. Esc closes the
  list alone.

## The Electron app shows a hook that failed under the call or the agent it ran for

- Test suite: `test/agent/claude/hook-failures.test.ts`, `test/agent/claude/agent-files.test.ts`, `test/core/reply/hook-failures.test.ts`, `test/core/sessions/hook-failures.test.ts`, `test/chat/relay/lines-out.test.ts`, `test/desktop/rows/line.test.ts`, `test/desktop/rows/thread-rows.test.ts`, `test/desktop/reading/message.test.ts`, `test/desktop/rows/call-rows.window.ts`
- Probe: P52, P53
- Rests on:
- By hand: In a folder whose settings have a `PreToolUse` hook for `Bash` that prints a Python error to stderr and exits 1, ask Claude to run `echo hi`: the call shows its result as usual and a red row `✗ PreToolUse:Bash hook failed: TypeError: …` under it; a click on the row opens a window with all the hook printed. Ask for an agent that runs two commands in the background: its head carries one row, `✗ PreToolUse:Bash hook failed ×2: …`

### Details

- A hook of yours that fails shows as a red row under the call it ran for, in the words of the terminal: `✗ <hook name> hook failed`, then the last line of what the hook printed to stderr (a Python crash ends on the error, not on `Traceback (most recent call last):`), cut at 300 characters. The row ends with a chevron, and a click on it opens the window of a whole reply with the hook's name as its title and everything the hook printed in a code block, as written, cut at 1,500 characters. A longer text keeps its end, where a crash puts its error, and starts with `…`.
- A call that a failed hook sits under does not fold into the line `Ran 3 shell commands` with the calls around it: it keeps its own row.
- The hooks that fail without blocking (any exit code but 0 and 2) and a `PostToolUse` hook that exits 2 give this row; a `PreToolUse` hook that exits 2 on a call of the main session gives no row, because the call's result already says it. Inside an agent it gives a row under the agent's head, which has no line for its calls. A hook that succeeds, and what a hook prints to stdout, show nothing. A hook that printed nothing reads `No output (exit code 1)`.
- A hook that fails on a call a subagent makes shows under the subagent's head, whether the agent runs in the thread's turn or on in the background after it, with the other failures of its calls. The bot reads them from the subagent's own file while the agent runs, one read with each record the agent sends.
- The same failure on the same line again, a broken hook that fails on every call of an agent, raises a count in place of adding a row: `✗ PreToolUse:Bash hook failed ×23: TypeError: …`. A line keeps five distinct failures; the ones past them are counted in a last row, `+3 more hook failures`, which opens nothing.
- A failure that belongs to no call of the thread (a `SessionStart` hook, a call of an earlier reply, an answered question, which shows as a record) is a card of the reply with a red mark, titled `<hook name> hook failed` (and `×N` when it repeats), that opens the same window. With no reply open it waits and opens the thread's next reply.
- A `Stop` hook is not shown by this row: its failure already shows as `⎿ Stop hook error:` at the turn's end.
- A bot of an earlier release sends none of this, and an app of an earlier release draws a newer bot's line as it did, with no row.
- What the terminal prints and this does not: the hook's whole output where the row shows its last line (the window shows all), and no `×N`. See [the limits](../limits/sdk-session-and-tools.md).

## The Electron app shows a reply whole in a window of its own

- Test suite: `test/desktop/reply/reply.window.ts`, `test/desktop/reply/open.test.ts`, `test/desktop/thread/panel.window.ts`, `test/desktop/window/windows.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A click on an agent's reply (`Message from @implementer`), or `Show` on a message's line, in a thread or under a typed word, opens a window of
  640 by 520. Its title is the line's; it holds the whole output drawn as a bot's text, and
  `Copy`, which copies the output as written.
- One reply has one window: asked again, the one that is open comes forward. Another title or output opens a
  second one.
- The window cannot be minimised, and Esc closes it. It also closes when the Mac's pairing ends.
- A title over 512 UTF-16 units (an emoji counts as two) is cut.

## The Electron app's sidebar shows the usage of each account

- Test suite: `test/desktop/thread/usage.window.ts`, `test/desktop/thread/usage-bots.test.ts`, `test/desktop/reading/usage-box.test.ts`, `test/desktop/usage/model.test.ts`, `test/desktop/thread/panel.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- At the foot of the sidebar, over the person's row, stands one box for each account of the person's bots. A box
  starts closed: the account, cut in the middle when long, and a donut for each of the 5-hour and the 7-day window
  it knows, filled to the window's share and followed by `5h 23%` or `7d 48%`. The window's reset (`Resets in 3h`)
  is the tooltip of the donut and its words. A click on the box's title row, or Return or Space on its chevron,
  opens the box: the account, the plan, and for each window its share, when it resets and a bar. The chevron points
  right while the box is closed and down while it is open. The lines about
  the login show closed and open. Each box opens and closes on its own, and this Mac's settings keep it that way
  across a restart, as the ids of the box's bots; an unpairing closes them all. An `API` box has no chevron. In the
  menu bar panel the boxes are always open, with no chevron and no donuts.
- The boxes are drawn again each minute, the resets in the tooltips included. The reset of a 5-hour window shows once the turn of the
  message that opened the window has ended: the bot reads the usage again then. It leaves that read out for 5
  minutes after one that failed or found no reset, for 30 after one that found no 5-hour window, and after a turn
  that failed to authenticate.
- In the sidebar, each box with a plan has a refresh button left of its chevron, closed and open. A click asks each
  bot of the box that is online and lists `usage` in its profile's `panels` to read its usage now, with no message
  sent to a session, and the icon turns (under Reduce Motion it stands still) until each has answered or its request
  has ended. A request ends after 120 seconds, or at once when the relay reports its bot offline before the bot has
  answered. The numbers a bot answers with show in this window at once; the menu bar panel,
  which has no button, and the person's other devices get them with the bot's own usage message, which it writes at
  most once a minute. The icon's tooltip is `Refresh usage`. After a request that brought no numbers it says why
  until the next click: the bot's refusal (`pardner is updating. Try again in a moment.`,
  `The usage could not be read. Try again in a few seconds.`, `The bot is stopping.`),
  `The bot did not answer. Try again.`, `The request could not be sent.`, `The answer of the bot could not be read.`,
  `<bot> restarted before it answered.` or `<bot> did not read the request.` With no bot to ask the icon is dim and a
  click does nothing: `The bot is offline` (also while the app is not connected to the relay), or
  `Update the bot to refresh usage` when no bot of the box is new enough. The answered numbers are kept in memory
  until the bot's usage message is as new, and an unpairing drops them.
- A bot with no plan that wrote a cost has a box of its own that says `API`, with no refresh button.
- A box whose account has a bot with no valid login says `Not signed in` in the sidebar's amber, one short line however many bots it covers; the line's tooltip names them: ``Claude Code is not signed in on <bots>. Run `claude` and `/login` on the bot's machine.`` The windows of the account stay while another bot of the account is signed in, and are left out when every bot of it is signed out (they were the last ones read). The same box shows in the menu bar panel, and Settings, Bots shows `Not signed in` on a line of its own below the bot's four lines. A login that expired, a `/logout` and a bot never signed in read alike, so the line claims no cause. The bot learns it at a session start or when a turn's request fails to authenticate, and after the owner signs in again the line goes at the bot's next usage read on the working login: at the start of the next turn that reads, at a turn's end while the 5-hour window has no reset to come, or at a click on the box's refresh button (or when the bot restarts on a working login); a login that expires with no turn after it shows no warning until one. A bot of an older version writes no mark, and its box goes as before.
- A box whose account has a login that ends in 5 days or less says `Login ends in about N days` (`1 day` for one), in the same amber, and the menu bar panel shows it too; the tooltip of the line reads ``Claude Code login ends in about N days on <bot>. Run `claude` and `/login` on the bot's machine.`` Settings, Bots shows `Login ends in about N days` on a line of its own below the bot's four lines. A date that has passed reads `Login may have ended` in the box and in Settings, Bots, and its tooltip ``Claude Code login may have ended on <bot>. Run `claude` and `/login` on the bot's machine.``: an idle bot sets no signed-out mark, and the SDK calls a past date "probably ended". The date is the end of the login's refresh chain, so the real end can come up to 3 days earlier. The box names the bot whose login ends first among those that are signed in; a signed-out bot shows the signed-out line only. The bot reads the date when it reads the usage (at a turn's start, for `/status`, at some turns' ends while the 5-hour window has no reset to come, and at a click on the box's refresh button), so after `/login` on the bot's machine the line stays until the bot's next usage read, at the latest the one of the next prompt to that bot that reads, and longer when the `/usage` run that carries the date fails on that read: the bot's log then says `usage: login end date not read (timeout)` or `(error)`, and the old date stays. An API-key login has no date and no line.

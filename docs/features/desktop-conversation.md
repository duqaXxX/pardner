# The Electron app: the conversation

Back to [Features](../features.md).

The centre column of the Electron app's main window (`app/pages/conversation/`): the chosen channel's header
and its messages, the selection and the menus, and the deletion.

What this page describes appears only once a Mac is
[paired](desktop-pairing.md) by the Electron app's own link. The open thread stands beside it in
[the thread column](desktop-thread.md), and the header's Files button in [files](desktop-files.md). The channel's
[GitHub](desktop-github.md) view is a tab over the column. The composer is described in [the composer](desktop-composer.md). A file in a message opens
in the viewer, described in [files](desktop-files.md).

The functions of this page:

- [The Electron app shows a channel's messages by day, each thread with a summary under its message](#the-electron-app-shows-a-channels-messages-by-day-each-thread-with-a-summary-under-its-message)
- [The Electron app opens a card with a bot's description from its name or picture](#the-electron-app-opens-a-card-with-a-bots-description-from-its-name-or-picture)
- [The Electron app's channel shows the threads of the statuses you tick](#the-electron-apps-channel-shows-the-threads-of-the-statuses-you-tick)
- [The Electron app shows the message that started a session as the session's title](#the-electron-app-shows-the-message-that-started-a-session-as-the-sessions-title)
- [The Electron app opens a channel on its newest message and loads older ones at the top](#the-electron-app-opens-a-channel-on-its-newest-message-and-loads-older-ones-at-the-top)
- [The Electron app shows the last 90 days of the conversation at once, also with no connection](#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection)
- [The Electron app draws a message's Markdown and asks before it opens a link](#the-electron-app-draws-a-messages-markdown-and-asks-before-it-opens-a-link)
- [The Electron app heads a code block with its language and folds a long one](#the-electron-app-heads-a-code-block-with-its-language-and-folds-a-long-one)
- [The Electron app marks the message whose thread is open and says what became of a prompt](#the-electron-app-marks-the-message-whose-thread-is-open-and-says-what-became-of-a-prompt)
- [The Electron app shows what a typed word answered under it](#the-electron-app-shows-what-a-typed-word-answered-under-it)
- [The Electron app shows a message's images and file cards](#the-electron-app-shows-a-messages-images-and-file-cards)
- [The Electron app shows a wide table as a preview and opens it in a window](#the-electron-app-shows-a-wide-table-as-a-preview-and-opens-it-in-a-window)
- [The Electron app's channel header renames the channel from its menu](#the-electron-apps-channel-header-renames-the-channel-from-its-menu)
- [The Electron app selects and copies the text of one message at a time](#the-electron-app-selects-and-copies-the-text-of-one-message-at-a-time)
- [The Electron app's context menus copy a message and offer its deletion](#the-electron-apps-context-menus-copy-a-message-and-offer-its-deletion)
- [The Electron app deletes a channel, a thread or a message after asking](#the-electron-app-deletes-a-channel-a-thread-or-a-message-after-asking)

## The Electron app shows a channel's messages by day, each thread with a summary under its message

- Test suite: `test/desktop/conversation/column.window.ts`, `test/desktop/conversation/model.test.ts`, `test/desktop/conversation/app.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The channel's own messages stand oldest first, with `Today`, `Yesterday` or the date between two days. The day
  words are read again each minute and when the window is seen again.
- A person's avatar is a circle and a bot's a rounded square. A prompt starts with the bot's `@name`, which stands before the title of a
  prompt drawn as its session's title.
- A message under one of the same author and day has no avatar and no name, unless a summary or a typed word's
  answer stands between them, or one of the two is the open thread's.
- A thread's summary says how many replies it has, the time of the last reply, and `Running`
  or `Waiting for you`, or `Bot offline` while the session runs and its bot is not connected. A thread between people has
  no avatar and no run state. A reply is one turn of a bot that wrote text, however many texts it wrote, or one
  message of a person after the first. Calls, requests and the bot's notices are not counted, and a thread where
  only tools have run shows no count and no time of a last reply. Beside a session's summary stands a tag for [the thread's status](desktop-thread.md#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done)
  when it is `To verify` (violet), `To publish` (cyan) or `Done` (green), and a right click on the block offers `Status`. A dot stands before the replies of a session that has ended, is not `Done` and has a
  reply you have not read, as on the channel's row in the [sidebar](desktop-sidebar.md), until you open the thread.
- `Running` is a soft amber pill, the colour of a bot's mention. `Waiting for you` is a soft red pill with a red dot.
- With the pointer on `Running`, or with the keyboard focus on it, a list opens after a moment with the tasks the session
  runs: each agent or command with its name and the time it has run, counted each second. An agent's name is its
  type, or `Agent` when it has none, with its task under it. A click on a row opens the thread at that task's line. A session that runs with no task
  shows what its newest call does, or `Working…`, and a click there opens the thread. The list closes when the pointer
  leaves the pill and the list, or with Escape, which leaves the thread panel open. A click on `Running` opens the thread,
  like the rest of the summary. `Waiting for you` and `Bot offline` have no list, and the iPhone app has none.
- A message the relay refuses for good says `Not delivered.` with the reason where it stands, a deletion it refuses brings
  the message back with `Not deleted.` under it, and the channel goes on. A message that had not reached the relay when
  you deleted its thread is not sent while the deletion waits; if the relay refuses the deletion, it says
  `Not delivered.`.
- When the app could not read a channel because a message in it is one the app cannot handle, a line over the list says
  `Pardner could not read this channel: a message in it is not one Pardner can handle. New messages, answers and approvals of its bots are not shown. The other channels are not affected.`
  What the list showed before stays, and what you send in the channel still goes. The other channels load and update as before. The app tries the
  channel again each time it starts, and the line goes when the message is no longer on the relay or the app handles it.
- A test paints a channel of 1,000 messages in under 3 s, a limit with room for a slow CI runner (200 ms on an
  Apple silicon Mac with Electron 45.6.1, 2026-12-08).

## The Electron app opens a card with a bot's description from its name or picture

- Test suite: `test/desktop/conversation/open-click.window.ts`, `test/desktop/rows/message-rows.window.ts`, `test/desktop/conversation/model.test.ts`, `test/desktop/window/phone.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on: the browser's popover and CSS anchor positioning
- By hand: not run yet

### Details

- In a channel and in a thread, a click on a bot's picture or name in the head of its message opens a card with the
  picture at 64 points, the name and the description you gave the bot in [`Edit bot`](desktop-settings.md#the-electron-apps-edit-bot-form-sets-a-bots-picture-name-and-description-which-the-bot-stores). The iPhone app does the same
  at a tap.
- The bot's picture in a thread's summary line, under the message that opened the thread, opens the same card; the
  rest of the line opens the thread. On the iPhone the picture answers a tap anywhere in a square of 44 points around
  it. The keyboard and a screen reader meet the line as one button that opens the thread.
- The card stands under the picture, or above it at the window's end; on the iPhone with the keyboard open it stands
  above. A second click on the name, a press outside and Escape close it, and that Escape leaves the thread panel
  open. The press that closes it outside also does what it does there: on a message with a thread, it opens the
  thread.
- A bot with no description has no card: its name, its picture and its thread's line look and act as before. A message
  under one of the same author has no head, and so no card from that message.

## The Electron app's channel shows the threads of the statuses you tick

- Test suite: `test/desktop/conversation/filter.window.ts`, `test/desktop/conversation/state-filter.test.ts`, `test/desktop/window/opening.window.ts`, `test/desktop/reading/channel-view.test.ts`, `test/desktop/link/page-thread-go.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The channel's header has a filter button, three lines that narrow. Its menu, headed `Status`, holds the four
  [statuses](desktop-thread.md#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done), each with a tick, and the last tick cannot be taken off. `Active`, `To verify` and `To publish` are ticked at each
  launch. The button is filled while the ticks differ from those, and its tooltip names them
  (`Status: Active, To verify, To publish`, `Status: All`).
- A session's thread whose status is not ticked is hidden, its opening message and summary. A thread that runs or waits
  for you is shown whatever is ticked, and so is everything that is no session: a text between people, a typed word's
  answer.
- A `Done` thread that is shown is dimmed.
- The button shows a dot when a thread it hides has a reply you have not read. A `Done` thread has none.
- A thread you open from the sessions board or from a search result, and the channel opened on it by `Go to #channel`
  (on the board, the `Repositories` page or a thread's own window) or the menu bar panel's `#channel`, tick its status for that channel.
- The choice is each channel's own and lasts while the app runs, a closed window included; a launch goes back to
  `Active`, `To verify` and `To publish`.
- While `Done` is not ticked, the channel does not load its `Done` threads, though the
  [copy on this Mac](#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection)
  downloads those of the last 90 days. Ticking it shows a spinner while the channel is read with them, from its newest
  message; unticking it lets the `Done` threads go from memory, but the one open in the panel. A search and the sessions
  board can still download `Done` threads, and one that gets a new message is loaded and stays hidden.
- The other statuses work on what is loaded. While the threads loaded are hidden and the list does not fill the column,
  the app loads older pages.

## The Electron app shows the message that started a session as the session's title

- Test suite: `test/desktop/conversation/column.window.ts`, `test/desktop/conversation/app.window.ts`, `test/core/flows/messages-titles.test.ts`, `test/desktop/conversation/preview.test.ts`
- Probe: P32
- Rests on:
- By hand: Not run yet. Mention a bot with a long first message and two files: within a few seconds the channel shows the `@name`, the title, a button and `2 files`, with up to two lines of the message under them, in place of the message. The button opens the message as written; `Copy` copies its text; Escape closes the popover and leaves the thread open. A right click on the title and `Copy as Markdown` gives the original text.

### Details

- Once the bot has sent a title, the channel draws the message as the bot's `@name`, the title, a button,
  `Original message`, and the number of files the message holds. Until then, and for a session that never gets a
  title, the message stands as written.
- The title is semibold and 2 points larger than the message text.
- Under the title stand the message's first lines, two at most, in the muted colour: plain text with no formatting
  and no files, a list's numbers kept. The line breaks inside a paragraph are joined, so it wraps to the column's
  width, while each item of a list and each line of code keep a line of their own. A message that only says its title
  has none. They are text only, not a control.
- The button opens a popover with the message as written: the `@name`, the formatting and the files, and `Copy`
  for its text, which a message of files alone does not have. A long message scrolls inside it. Escape or a click
  outside closes it, and so does opening a file from it or following one of its links, which asks first as any
  link does.
- The stored message is not changed: the thread's column, the search and the message's menu read the words as
  written. A search result in one of these messages brings the channel to it, where it reads as the title.
- A later title (`/rename`) replaces the one shown.
- A message between people, and a typed word's, are never drawn as a title.

## The Electron app opens a channel on its newest message and loads older ones at the top

- Test suite: `test/desktop/conversation/scroll.window.ts`, `test/desktop/conversation/loader.window.ts`, `test/desktop/conversation/app.window.ts`, `test/desktop/reading/history.test.ts`, `test/desktop/reading/channel-view.test.ts`, `test/desktop/reading/channel-view-random.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A channel opens on its newest message, also after a switch back to it and after a reconnection that reads it
  again: where it was scrolled is not kept. A channel shorter than the column starts under the header.
- The first time a channel is opened, a spinner that a screen reader says as `Loading messages` stands for the
  list until its first read ends (30 messages, the channel's first one, five pages, or a page the relay refuses),
  and the list then appears at once. The rows of what is being sent to the channel, and of what was not sent or
  delivered, show under the spinner. A channel read once shows no spinner again, except when you tick `Done` on it. While the link is not loaded,
  not connected or stopped, the column draws what it holds instead. An emptied connection brings
  the spinner back, and so does a restart of the relay during the first read on a device that has not yet read the
  relay to its end.
- A channel you come back to draws what it showed, older messages included, and asks for nothing while the window stays open. A restart of
  the relay changes nothing of this: what is shown stays, and what was written meanwhile arrives.
- While the end is in view, the list stays there as messages arrive, an answer grows or the window gets shorter.
  A reader who scrolled up is not moved; scrolling back to the end follows again.
- While older messages may exist, reaching the top asks for them, with a spinner that a screen reader says as
  `Loading older messages`. The message in view stays where it is as they appear above it. When the first message
  is held the row goes.
- The app also holds, whole, the old threads with a bot in them that are not `Done`, for their
  [status](desktop-thread.md#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done), while the channel's
  messages between them and the recent ones are missing. The channel does not draw them in place, so the list has no holes:
  each appears when the pages reach it. Above the row that loads older messages stand only those whose thread
  runs or waits, has an unread reply, is open or has its own window.

## The Electron app shows the last 90 days of the conversation at once, also with no connection

- Test suite: `test/desktop/link/pairing-relay.test.ts`, `test/desktop/link/pairing-launch.test.ts`, `test/desktop/link/connection.test.ts`, `test/desktop/menu-panel/notifier-link.test.ts`, `test/protocol/app-link-copy.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The app keeps an encrypted copy of the conversation on this Mac. It holds the threads with a message of the last 90
  days and, whatever their age, those where something still runs or waits and those with a bot in them that are not
  `Done`. A launch draws from it without waiting for the relay, and what was written since appears as it arrives. If
  the copy holds no channel yet, the logo stays until the relay answers or cannot be reached.
- With no connection you can read what the copy holds. A step then shows its title, and its thread says
  `Not connected. The details of the steps are on the relay.` Scrolling stops where the copy ends, until there is a
  connection: just above the first thread that is too old for the copy, even if an older thread that is not `Done`
  comes after it. [The search](desktop-search.md) finds what the copy holds. The sidebar's sections cannot be changed
  until there is a connection, and it says `Not connected. Your sections can be changed once connected.`
- What was written while the app was closed raises no notification.
- The copy is erased when this Mac is removed from your devices, at `Pair again`, at a recovery and when its person is
  removed from the app. A Mac that was removed and never connects again keeps showing what it had.
- A device with no copy yet, as at its first launch, reads the whole relay once, and the app can be used meanwhile.

## The Electron app draws a message's Markdown and asks before it opens a link

- Test suite: `test/desktop/window/markdown.window.ts`, `test/desktop/window/markdown-hostile.window.ts`, `test/desktop/markdown/block-parser.test.ts`, `test/desktop/markdown/pieces.test.ts`, `test/desktop/markdown/links-and-bounds.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A bot's text, an answer while it is written and a person's message are drawn as Markdown: headings, emphasis,
  lists, quotes, code blocks, tables, rules and code spans. The text takes the width of the row, so it follows the window
  when it is resized and the thread panel when it opens.
- A click on a link asks `Open this link?` with the address and, on a line of its own, its host. A long address
  scrolls by itself, so that the host stays in sight. `Open` opens it; `Cancel` and Esc open nothing.

## The Electron app heads a code block with its language and folds a long one

- Test suite: `test/desktop/window/markdown.window.ts`, `test/desktop/markdown/view-layout.test.ts`, `test/desktop/rows/call-rows.window.ts`, `test/desktop/rows/message-rows.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A code block wraps its long lines under a header with its language and a `Copy code` button. A block with no
  language has no header, and its button stands in its top right corner.
- A code block of a message past 30 lines shows its first 24 with `Show all N lines`, then `Show less`. A call's
  preview is cut sooner, at 4 lines, and shows only once [its row is opened](replies.md#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then).

## The Electron app marks the message whose thread is open and says what became of a prompt

- Test suite: `test/desktop/conversation/column.window.ts`, `test/desktop/conversation/thread-choice.test.ts`, `test/desktop/conversation/app.window.ts`, `test/desktop/conversation/model.test.ts`, `test/desktop/conversation/open-click.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A message under the pointer stands on a band across the column. A click on a summary, the picture of a bot with a
  description aside, which [opens its card](#the-electron-app-opens-a-card-with-a-bots-description-from-its-name-or-picture), opens its thread: the
  message keeps a stronger band and [the thread column](desktop-thread.md) opens beside the conversation. A thread with
  [its own window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) has its window raised instead.
- A click on a message that has a thread opens it as the summary does. It works on the whole block: the message's text and
  the empty space to the right of a short line, its time, the blank part of its header, the room under its avatar, beside
  its summary and at the edge of its band. The sender's name, the avatar, a link, a button, an image, a file card and the
  strip it stands in, the status tag and the answer to a typed word act on their own and open nothing. A press that ends a
  drag, such as one that selects text and lets go over the header, opens nothing and keeps the selection, and a copy of a
  selection works as before. The pointer is a hand over the whole block, its text included, and the arrow over the name, the
  avatar (but a hand over those of a bot with a description, which open its card), the answer to a typed word, the status tag, the file cards and a popover (a button or a link keeps its own hand);
  a message with no thread shows no hand. A right click keeps its menu, and the summary stays the way in from the keyboard.
- Choosing another channel lets the open thread go. A reconnection that reads the channel again keeps it.
- Above a summary, `Started` or `Interrupted` stands for a prompt the bot has started, or a run has cut, with no
  reply yet to show for it.
- When a removal of a device caused the interruption, the note says so: `Stopped: the device that started it was
  removed.`
- A prompt to a bot you removed from your devices has ended: `<bot> was removed` stands under it, and it is
  neither queued nor running.
- Under a prompt that only a newer bot can read stands `Update <bot> to use this.` The same line answers a request of a
  view (a panel, the setup window, a card of the composer) that the bot is too old to read.
- A message, or a request of a bot, that only a newer Pardner can read is a row that says
  `This message needs a newer Pardner.`
- Under a prompt its bot has not taken, with the bot offline, stands
  `<bot> is offline. It gets this message when it is back.` Nothing is said while the app does not know who is
  connected.

## The Electron app shows what a typed word answered under it

- Test suite: `test/desktop/rows/thread-rows.test.ts`, `test/desktop/rows/line.test.ts`, `test/desktop/rows/tool-title.test.ts`, `test/desktop/rows/diff.test.ts`, `test/desktop/rows/call-rows.window.ts`, `test/desktop/conversation/column.window.ts`, `test/desktop/thread/panel.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

A typed word or a refused prompt opens no session. Its answer stands under it: the messages, the tool calls with
[rows that open](replies.md#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then), its finished steps folded into
[summary lines](replies.md#the-finished-steps-between-two-texts-of-the-bot-are-one-summary-line-read-1-file-ran-1-shell-command-with-the-icons-of-their-kinds-which-a-click-opens-into-a-row-for-each-step),
the images a call returned, the turn's length, and `Interrupted` or `Not run`, which a removal of the device that
sent the prompt changes to `Stopped: the device that started it was removed.` or
`Not run: the device that sent it was removed.`. A failed hook's row opens
[a window of its own](desktop-thread.md#the-electron-app-shows-all-a-failed-hook-printed-in-a-window-of-its-own).

A call's head, here and in a thread, is one line: a title too long for it is cut in the middle, and the head's
tooltip holds the title whole, with what follows it (the path in the title's place where the title opens its file). A path inside the channel's bound folder is written from that
folder (the folder itself is `.`), any other path as it is; the tooltip holds the path whole.

A title that has a subject is written as the terminal writes it, `Read(src/a.ts)`: the verb in bold, the parentheses
and the subject in the regular weight, the subject in the code font where it is a path or a command. A preview's title
(`Write(src/a.ts)`) is drawn the same way. An agent's head is its type and its task, `implementer(Fix the fold)`, then its model and its effort. A title
with no subject stay as they were. A Write's summary reads `Wrote 12 lines` where the title already shows the path.

An opened preview stands under its row, in a box with rounded corners on a ground like a code block's. A file a Write
created has its line numbers in a muted column of their own, and a line too long for the column is cut with an
ellipsis. Copying the body gives the numbers and the lines as written, each line whole.

## The Electron app shows a message's images and file cards

- Test suite: `test/desktop/files/rules.test.ts`, `test/desktop/files/store.test.ts`, `test/desktop/conversation/column.window.ts`, `test/desktop/conversation/app.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

The images of a person's message are thumbnails in a row that wraps, each at most 160 points high with its own ratio, in a
channel and in a thread alike; a single image is a thumbnail too. The name and the size of an image show when the pointer rests on it. An
image a bot sent as its file is drawn at the same size, under its name, which folds it. An image is fetched when it first comes into view; a GIF is animated.
Any other file is a
card with an icon, its name and its size. The card of a `.txt`, `.md` or `.csv` file of UTF-8 text, up to 20 MiB, sent by an
active device of the person's own account, also shows up to 12 of its first lines above the name. A click on a card or an image opens the file in
the viewer, described in [files](desktop-files.md). The fetched images are dropped when the Mac's pairing ends.

## The Electron app shows a wide table as a preview and opens it in a window

- Test suite: `test/desktop/table/preview.window.ts`, `test/desktop/table/table.window.ts`, `test/desktop/table/source.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

A table whose columns would not fit the column shows the ones that fit whole, from the left, with a fade at the right
edge and a footer, `+N columns · Open table`. A click anywhere on it opens the whole table in a window of its own, 640
points wide and as tall as the table up to the screen, with `Copy` for the table as Markdown. The window shows the
table as it was when opened, and it closes when the Mac's pairing ends.

## The Electron app's channel header renames the channel from its menu

- Test suite: `test/desktop/sidebar/menus.test.ts`, `test/desktop/conversation/app.window.ts`, `test/desktop/settings/channel-model.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

The header shows `#` and the channel's name on one line, and after the name, in smaller grey text, where the channel's new
threads start: the bot's folder as a path below the bot's root, then `New threads:` and what they start with in the words and the order of a thread's data (the
mode mark, nothing for the default mode, then the model and `effort` with its level), for example
`pardner/demo · New threads: Opus 5.5 · effort high` for a folder `<root>/pardner/demo`. The folder and `New threads:` are in the muted colour and each value is in bold, as the model of a thread's data is.
A folder that is the root itself, one outside it, or one of a bot that tells no root shows its last part alone. It reads what `Channel Settings…` lists, so after `New threads:` it says `not known
yet` in place of those values until the bot has reported them, and it shows nothing while no bot has a folder in the
channel. A bot whose folder is gone or cannot be used (not trusted, missing, unreadable) is left out of the line, of the
count and of the hover; `Channel Settings…` says why. Hovering the line shows each bot's whole folder. A channel with
several bots shows one line when they have the same folder and the same values, and `N bots` (the count) when they differ;
the hover then lists each bot's line. The name keeps its room first: a long
name cuts the line down to nothing. Its `…` menu holds `Rename…`, `Channel Settings…`, which
opens [the channel's settings](desktop-sidebar.md#the-electron-apps-channel-settings-window-lists-the-bots-set-up-in-a-channel),
and `Delete Channel…`. Both `Rename…` and `Delete Channel…` are off until the device list is read. `← Results` stands before the name while the search's list waits
([the message search](desktop-search.md)).

## The Electron app selects and copies the text of one message at a time

- Test suite: `test/desktop/conversation/selection.window.ts`, `test/desktop/column/menus.test.ts`, `test/desktop/conversation/app.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A drag, a Shift-click, Shift with the arrows and Select All stay in one text: a message's, one segment of an
  answer under a typed word, one row of a call's preview, a text of an opened step (an input, an output, a message's
  words), or the command or input of a request's card. Select All takes the text last pressed, and nothing
  after a press outside every text. Names, times, the header and a code block's own buttons are not selected.
- A copy is plain text: a list item keeps its marker, a table's cells are tab separated.
- A selection stays while the answer it is in grows. It is dropped by a press elsewhere, and when the new text
  changes the Markdown around it so that the selected words are no longer where they were.

## The Electron app's context menus copy a message and offer its deletion

- Test suite: `test/desktop/column/menus.test.ts`, `test/desktop/conversation/context-menu.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A right click anywhere on a message, its empty room included, opens the Mac's menu: `Copy as Markdown`, or
  `Copy` for a file, a message that cannot be read and a bot's body that is not text. On a word, which the click
  selects, or on a selection, `Copy` of the selected text stands before `Copy as Markdown`.
- `Copy as Markdown` on a segment of an answer takes the whole answer.
- A right click on a session's block, its opening message or its summary, offers
  [`Status`](desktop-thread.md#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done) first.
- Where your devices may delete the message, `Delete…` or `Delete Thread…` follows. A call's line, a fold and a preview
  offer `Delete…` of their exchange alone.
- A menu answered after its message left the channel does nothing.

## The Electron app deletes a channel, a thread or a message after asking

- Test suite: `test/desktop/conversation/app.window.ts`, `test/desktop/deletion/deletions.test.ts`, `test/desktop/deletion/offer.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Delete…` on a message your devices wrote deletes it, and a prompt's answer with it; on a piece of a bot's reply
  to your prompt it deletes the whole exchange. `Delete Thread…` is on a thread's opening message that one of your
  devices wrote, when it is a prompt or has replies, and in the thread panel's `…` menu. `Delete Channel…` is in the
  header's menu and in the channel's menu of the sidebar.
- On a reply that no prompt of yours opened, such as the report of a background task, `Delete…` asks
  `Delete this reply?` and takes everything the bot wrote in it, its steps and files included.
- The question says what goes, from all your devices and the relay with no way back, and that a session at work
  there is stopped. Its buttons are `Cancel` and `Delete`, and Return answers Cancel. What is deleted leaves the
  screen when the link reports it. A channel's question also says
  `Your project files and Claude Code's own history on the bot's computer stay.`
- A message that a deletion reaches only through a message the app has not loaded leaves the screen too: the app
  follows the links in the headers of the messages it holds no content of, the erased ones included.
- Before a thread is deleted the app loads it whole. A deletion the link does not take says `Could not delete`, or
  `Deletion not saved`.
- A question or a failure still open when the Mac's pairing ends goes with it.

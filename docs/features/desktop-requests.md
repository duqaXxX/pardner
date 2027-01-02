# The Electron app: requests

Back to [Features](../features.md).

The cards that answer a bot's request in the Electron app (`app/pages/requests/cards/`), drawn in
[the thread column](desktop-thread.md), and the sessions board (`app/pages/requests/board/`), which lists every
session and answers the approvals from its rows.

What this page describes appears only once a Mac is
[paired](desktop-pairing.md) by the Electron app's own link.

The functions of this page:

- [The Electron app answers a bot's request with a card of its type](#the-electron-app-answers-a-bots-request-with-a-card-of-its-type)
- [A card of the Electron app shows where its answer stands](#a-card-of-the-electron-app-shows-where-its-answer-stands)
- [A focused card of the Electron app answers with Return and Escape](#a-focused-card-of-the-electron-app-answers-with-return-and-escape)
- [The Electron app lists every session on its sessions board](#the-electron-app-lists-every-session-on-its-sessions-board)
- [A session's row on the Electron app's board opens its thread and answers an approval](#a-sessions-row-on-the-electron-apps-board-opens-its-thread-and-answers-an-approval)
- [The Electron app tells a reply you have not read from one you have](#the-electron-app-tells-a-reply-you-have-not-read-from-one-you-have)

## The Electron app answers a bot's request with a card of its type

- Test suite: `test/desktop/requests/cards.window.ts`, `test/desktop/requests/card.test.ts`, `test/desktop/requests/text.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

| Request | Heading | What it shows | Buttons |
|---|---|---|---|
| A command's permission | `Allow this command?`, or the bot's title when approving it turns bypass on | The tool, its description, the command and the input's other fields | `Allow`, `Deny` |
| Another permission, a plan | The bot's title | The tool, its description, and the input or the plan | `Allow`, `Deny` |
| A question | The bot's title | Each question with its options and an `Other` field | `Answer`, `Skip` |
| A shell command | `Run this command?` | The whole command and `in <folder>` | `Run`, `Don’t run` |
| A held message | `Send anyway?` | `Another session is working in this folder`, with that session's title when it is known | `Send anyway`, `Don’t send` |
| A terminal's session | The bot's title | | `Go`, `Cancel`; `Cancel` alone while the terminal is busy |

- The words of a request are drawn as text, never as Markdown. A command, an input, a plan, a tool's name and a
  folder write hidden and direction-changing characters as `[U+XXXX]`; the other words (a title, a description, a
  question and its options) write the direction-changing ones.
- A command, an input and a plan are drawn left to right in the order of their characters, right-to-left letters
  included, on the card; so is the command or path of a row of the sessions board and the menu bar panel. A blank a
  shell does not split words on (a non-breaking or an em space) is written as `[U+XXXX]`, and so is a carriage return
  that ends no line; the card of a command and a `!command` confirmation write every carriage return. The narrow
  no-break space, which macOS puts in file names, is written that way only in a command waiting for approval and on its
  card. A row and a notification of
  a command waiting for approval write a line feed as `↵`, and every carriage return, line separator and paragraph
  separator as `[U+XXXX]`; a permission's path draws each of these breaks as `↵`. The row of a question, and the line
  of a running command or path, write the two separators and a carriage return that ends no line as `[U+XXXX]`; the
  task of a running agent draws every break as `↵`.
- A command over 140 characters or two lines shows two lines until `Show full command ▾`, and `Hide ▴` folds it
  again. An input, a plan and a folded command are cut at 4,000 characters, with `Show all`. A shell command is
  never cut.
- The command and the input can be selected and copied.
- `Answer` is enabled once every question has an answer. In a single choice a pick clears `Other`, and text typed
  in `Other` replaces the pick; in a multiple choice it is one more answer.
- A request this device cannot read, and one whose bot was removed, say `Waiting for you` and have no button. A
  request of a type the app does not know is one it cannot read: its card shows the request's title.
- A removed bot takes no answer, so its open request does not put its thread or its session in `Waiting for you`.

## A card of the Electron app shows where its answer stands

- Test suite: `test/desktop/requests/cards.window.ts`, `test/desktop/requests/store.test.ts`, `test/desktop/requests/state.test.ts`, `test/desktop/rows/thread-rows.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A press sends one answer: the controls are disabled and the card says `Sending…`, also after a restart while
  the answer is still to be delivered.
- An answer that could not be sent says `Not sent.` with the reason, one the relay refused says `Not delivered.`,
  and one the bot refused shows the bot's words. The buttons come back.
- An ended permission is one row: the tool, the command or file it asked for, drawn left to right in the order of its
  characters with `↵` where the command has a line feed or the file's path a line break, and `Allowed` or `Denied`.
  Another ended card keeps its heading with what was answered, `Withdrawn`, `Answered` or the words the bot wrote over it.
- The card of a held message leaves the thread once the bot has taken `Send anyway`. After `Don’t send` it stays with
  `Not sent`.
- Picks, `Other` text and `Show all` stay while the window is open, also with the thread
  closed. Quitting the app, closing the window or unpairing forgets them.

## A focused card of the Electron app answers with Return and Escape

- Test suite: `test/desktop/requests/keys.window.ts`, `test/desktop/requests/card.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A card takes the keyboard only when you click it or move to it with Tab, and shows a ring while it has it. A
  right click, a Control-click, and a drag, double click or triple click that selects text do not give it the
  keyboard; a card that already had it keeps it.
- A right click in `Other` opens no menu.
- Return presses the first button and Escape the second. A focused button acts on its own; Return on a focused
  option of a question presses `Answer` and leaves the option as it is (Space picks it).
- On a busy terminal's card Return does nothing, also on `Cancel`, and Escape cancels.
- A held Return presses nothing after the first.
- In `Other`, Return does nothing and Escape leaves the field.
- Escape closes the thread from a card with no button (a request the app cannot read, or one whose bot was removed) and from one whose answer
  is on its way; a thread's own window stays open.
- A press on `Allow` or `Deny` that is dragged away answers nothing and gives no button the keyboard, so the Return
  that follows does nothing, unless a button already had it from Tab: Return presses a button reached with Tab. The
  card in the board's popover is the same card.
- An ended card takes no keyboard.

## The Electron app lists every session on its sessions board

- Test suite: `test/desktop/requests/board.window.ts`, `test/desktop/requests/board.test.ts`, `test/desktop/requests/board-channels.window.ts`, `test/desktop/requests/folds.test.ts`, `test/desktop/requests/sessions.window.ts`, `test/desktop/shared/kept-channels.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The `Sessions` entry above the channels in the sidebar shows the number of sessions waiting for you and opens the
  board in place of the channel's conversation, with no channel chosen. A second press leaves it open. A channel of
  the sidebar, `Repositories`, and `Go to #channel` in the panel, leave it.
- The header says `Sessions` and, beside it, how many wait and run and in how many channels, or
  `Nothing waiting, nothing running`.
- The groups are `Waiting for you`, `Running`, `To verify`, `To publish`, `Active` and `Done`, each only when it has a row; `Done` also shows while older history is left to read. A thread
  that waits or runs is in its group whatever its [status](desktop-thread.md); any other is in the group of its status.
- `Active`, `To verify` and `To publish` have the newest activity first and hold every thread of their status, however
  old.
- In every group the sessions stand by channel, under one heading per channel: `#channel`, the bot and the number of
  the group's sessions there, as in `#demo · Atlas · 3 sessions`. A channel stands where its first session stands in
  the group's order. A channel whose sessions on the board are of more than one bot names no bot in its headings, and
  each of its rows names its own before the time. The heading starts with the sections the channel sits in
  (`Team › #demo`) unless every session the board holds sits in the same ones. The headings of `Done` have no count,
  because only the sessions read so far are known.
- The headings of `To verify`, `To publish` and `Active` fold, and a press anywhere on one folds or opens it. Those of
  `Waiting for you` and `Running` never do. A folded heading also says `last` and the time of its newest session. A
  channel starts folded in `Active` and open in `To verify` and `To publish`.
- Under a folded heading these stay in sight: a session with an unread reply, one marked `Interrupted` or `Not run`,
  and the one open in the panel beside the board. A session goes under the fold once it is read and no longer open.
- A press on a heading in `Active` opens or folds the channel there alone. A press in `To verify` or `To publish` folds
  or opens it in those two, and folding it there folds it in `Active` too. This Mac keeps the folds in its settings
  until you change them, and drops a channel's when the channel is deleted, and all of them when the pairing ends. No
  heading is drawn before the folds are read.
- A count is said only when every thread it would count has arrived. While a thread is on its way (all of them until
  the app has every thread with a bot in it that is not `Done`, and every one where something runs or waits), a small
  spinner stands in place of the number: beside the
  headings of the groups and of the channels, in the header, on the `Sessions` entry, on the channel's row of the sidebar and on a closed section that
  holds it. A row already there is drawn and answered as usual. An app that cannot reach the relay shows the numbers
  of what it holds.
- `Done` is folded each time the board is shown: its heading alone, with no count, and a chevron before its name that points right while it is folded and down while it is open, as the sidebar's sections do. A press opens it on its 20 newest rows, and `Show 20 more` adds 20, downloading older
  pages of history when they are needed, with a spinner while they come.
- A row opens its thread in the panel beside the board, whatever its channel, and the board stays; a thread with
  [its own window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) has its window raised instead. The panel's
  `Go to #channel` leaves the board for that channel with the thread open, scrolled to the message that started the
  session, and ticks its status in the channel's filter if the filter hid it. Leaving by a channel of the sidebar
  closes a panel whose thread is of another channel.
- The up and down arrows move over the rows drawn and the headings that fold, Return opens the row or folds or opens
  the channel, and Escape closes the panel; the board stays. The
  list has the keyboard when the board appears; a button of the thread's panel that holds it keeps it when the
  rows appear.
- With channels never read, as [the sidebar's page](desktop-sidebar.md) says, an empty board shows that line instead.
  With no session and no older history left to read the board says `No sessions yet`, with a line on how to start one and a `Go to #channel` button for
  the first channel; a spinner stands in its place while the first pages are read and while a thread is still on its
  way. A board whose channels are all folded shows their headings.
- The first time the board is opened its spinner stays until its first read ends, and the rows then appear at once.
  While the link is not loaded, not connected or stopped, the board draws the rows it holds instead. On a device that
  has not yet read the relay to its end, a restart of the relay during the first read brings the spinner back.
- The board loads the first page of every channel it lists, from the
  [copy on this Mac](desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection)
  as far as it goes and else from the relay, and older pages only for the rows of `Done` you have
  opened. It does not follow the channel choice while it is on, and leaving it asks the channel then shown only if that
  channel was not read yet. A channel that arrives while `Done` is open is read too.
- The clocks of the rows stop when the board is left.
- The time of a `Running` row counts from the start of the oldest prompt whose work is still going, a turn or a background call it started. A call that begins after the turn ended, a word typed meanwhile and a prompt sent meanwhile do not restart it. A scheduled run's line that is newer than that start restarts it at the run.

## A session's row on the Electron app's board opens its thread and answers an approval

- Test suite: `test/desktop/requests/board-row.window.ts`, `test/desktop/requests/board.test.ts`, `test/desktop/requests/board-channels.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A row is two lines under its channel's heading: the title, and the detail, which is the request of a row that
  waits, the running call of a row that runs, or the newest reply. Beside them are a mark, a pill, the row's buttons
  and the time. A session that ended has no icon: its mark's place is empty, or holds the dot of an unread reply. A
  session that waits, runs, is queued or is marked `Interrupted` or `Not run` keeps its icon. A session with no title
  and no text in its first message reads `Untitled session`.
- The detail's line stays, empty, when there is nothing to show on it (between two steps, before the first one), so a
  row's height does not follow what its session does. The list moves when a row or a heading enters or leaves: a
  session changes group, a channel gets its first session in a group, an unread session appears under a folded heading
  or goes under it once read, or you fold or open a channel.
- The time of a row that waits, is queued or ended is a time of day in your Mac's format: the hour alone for today,
  after `yesterday`, or after the day and month, with the year when it is not this one.
- A row draws no tag of the thread's [status](desktop-thread.md#the-electron-app-gives-a-thread-a-status-active-to-verify-to-publish-or-done):
  the groups `To verify`, `To publish`, `Active` and `Done` say it, and a row that waits or runs shows it in the thread's head only. A refused status pick says `Not saved.` on a line of its own, between the title and the detail,
  until the next pick; a row with no note has no extra line. On a row that offers `Allow` or `Run` the
  detail runs across the row and the buttons stand on a last line under it, so what is run is read before them. A right
  click on the row offers `Status`, and a pick moves the row at once. Each word of a row is one line: a line break in a
  tool's name or a command shows as a space, `↵` or `[U+XXXX]`, so nothing after it can hide from you before you press
  `Allow`.
- A press on the title, on the time or on any empty part of the row opens the thread. The detail of a permission or a shell
  command opens the request's card in a popover under it, about 440 points wide with its command whole and selectable,
  and Escape closes it, and the thread's panel stays; when the card has the keyboard (after a click on it or Tab) Escape
  presses the card's second button instead. The popover closes when the row's request changes and does not open again for the next.
- `Allow` and `Deny` (`Run` and `Don’t run`) are on the row of every permission and shell command. They share the
  thread card's answer: one press, on the row, in the popover or in the panel, sends one answer and disables the
  others. A question, a held message and the other requests have no button on their row.
- The bot says which input of a permission is its command or file, by what the agent declares for any tool: for
  Claude Code `command`, else `file_path`, else `notebook_path`, so a notebook edit shows its file.
- A row says what of a permission it does not show: `+1 more: run_in_background` names up to three fields of the
  input, on the tool's line, and the command or file has a line of its own under it, `+1 more: plan` stands for a plan, and `then bypass` comes first of what is left out when approving
  the plan turns bypass on. With no command and no file, the tool's name comes first and what is left out after it. A field's name
  writes every character beyond printable ASCII as `[U+XXXX]`, a line feed as `↵`, and is cut at 40. The `description` and
  `timeout` of Claude Code's `Bash`, and the `offset` and `limit` of its file tools, are not counted; on any other tool,
  an MCP server's among them, they are. `Allow` stays on the row, and the card that the detail opens has the whole
  request.
- When the rows in `Waiting for you` change (one leaves, one arrives, or a row's request becomes another), `Allow` and
  `Deny` on every row are off for half a second, and the second press of a double click answers nothing, so that a
  press does not answer a request that just moved under the pointer. A card opened in a row of the menu bar panel does
  the same; the popover and the thread's card do not.
- `Stop` is on a row that waits or runs and sends `/stop` to the session's bot; it is off while the thread cannot take commands (see [the composer](desktop-composer.md)).
- A running row whose bot the relay says is not connected stays in `Running` and in its count, with the pill `Bot offline`,
  the still mark of a `Queued` row, and nothing on its detail line, no running time and no `Stop`. They come back with the bot.
- `Queued` on a row means the bot has not read your newest prompt to it: no start, answer or refusal of the bot
  names that prompt. A text of the bot written after it is no sign of it.
- An ended row whose newest prompt a bot stopped or refused because the device that sent it was removed keeps the pill
  `Interrupted` or `Not run`, and its detail says why in place of the last reply: `Stopped: the device that started it
  was removed.` or `Not run: the device that sent it was removed.`
- A row whose newest prompt went to a bot you removed from your devices reads `Ended`.
- With the panel open the pill of a row with no answer to give goes where the row is narrow,
  before the detail does, which keeps about eight characters, and `Stop` is its square alone.
- A press on one of the row's buttons, or on a button of the card in its popover, that is dragged away answers
  nothing and gives it no keyboard, so the Return that follows does nothing; a button of the popover's card that already
  had the keyboard from Tab is pressed by Return.

## The Electron app tells a reply you have not read from one you have

- Test suite: `test/desktop/requests/board.window.ts`, `test/desktop/requests/read-marks.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A session that neither waits nor runs and is not `Done`, with a reply you have not read, has a blue dot: in the
  mark's place when it ended, before the title when it is marked `Interrupted` or `Not run`. In the dark theme its
  title is also whiter than the others. Setting a session `Done` marks what it holds read on this Mac. Taken back, it shows the dot
  only for a reply written while it was `Done`. A status picked while the link was down counts at
  once for this dot, in the sidebar, in a channel's list and in a thread's window.
- A thread is read when the panel draws it, on the sessions board, the `Repositories` page or a channel, and again at each new reply
  while it stays open. The row of the thread the panel draws shows no dot.
- This Mac alone remembers what is read: it is not synced, and a mark is kept for 30 days.

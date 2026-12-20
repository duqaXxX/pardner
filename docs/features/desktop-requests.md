# The Electron app: requests

Back to [Features](../features.md).

The cards that answer a bot's request in the Electron app (`desktop/pages/requests/cards/`), drawn in
[the thread column](desktop-thread.md), and the sessions board (`desktop/pages/requests/board/`), which lists every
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
| A command's permission | `Allow this command?` | The tool, its description, the command and the input's other fields | `Allow`, `Deny` |
| Another permission, a plan | The bot's title | The tool, its description, and the input or the plan | `Allow`, `Deny` |
| A question | The bot's title | Each question with its options and an `Other` field | `Answer`, `Skip` |
| A shell command | `Run this command?` | The whole command and `in <folder>` | `Run`, `Don’t run` |
| A held message | `Send anyway?` | `Another session is working in this folder`, with that session's title when it is known | `Send anyway`, `Don’t send` |
| A terminal's session | The bot's title | | `Go`, `Cancel`; `Cancel` alone while the terminal is busy |
| A setup, from an older bot | `Set up this session` | `Model`, `Effort` and, when the bot offers it, `Bypass permissions` | `Start` |

- The words of a request are drawn as text, never as Markdown, with hidden and direction-changing characters
  written as `[U+XXXX]`.
- A command over 140 characters or two lines shows two lines until `Show full command ▾`, and `Hide ▴` folds it
  again. An input, a plan and a folded command are cut at 4,000 characters, with `Show all`. A shell command is
  never cut.
- The command and the input can be selected and copied.
- `Answer` is enabled once every question has an answer. In a single choice a pick clears `Other`, and text typed
  in `Other` replaces the pick; in a multiple choice it is one more answer.
- A request this device cannot read, and one whose bot was removed, say `Waiting for you` and have no button.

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
- An ended permission is one row: the tool, the command or file it asked for, and `Allowed` or `Denied`. Another
  ended card keeps its heading with what was answered, `Withdrawn`, `Answered` or the words the bot wrote over it.
- The card of a held message leaves the thread once the bot has taken `Send anyway`. After `Don’t send` it stays with
  `Not sent`.
- Picks, `Other` text, the setup's choices and `Show all` stay while the window is open, also with the thread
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
- A right click in `Other`, on a picker or on the `Bypass permissions` switch opens no menu.
- Return presses the first button and Escape the second. A focused button acts on its own; Return on a focused
  option of a question presses `Answer` and leaves the option as it is (Space picks it).
- On a busy terminal's card Return does nothing, also on `Cancel`, and Escape cancels.
- A held Return presses nothing after the first.
- In `Other`, Return does nothing and Escape leaves the field.
- Escape closes the thread from a card with no second button (a setup) and from one whose answer is on its way; a
  thread's own window stays open.
- A press on `Allow` or `Deny` that is dragged away answers nothing and gives no button the keyboard, so the Return
  that follows does nothing, unless a button already had it from Tab: Return presses a button reached with Tab. The
  card in the board's popover is the same card.
- An ended card takes no keyboard.

## The Electron app lists every session on its sessions board

- Test suite: `test/desktop/requests/board.window.ts`, `test/desktop/requests/board.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- The `Sessions` entry above the channels in the sidebar shows the number of sessions waiting for you and opens the
  board in place of the channel's conversation, with no channel chosen. A second press leaves it open. A channel of
  the sidebar, and `Go to #channel` in the panel, leave it.
- The header says `Sessions` and, beside it, how many wait and run and in how many channels, or
  `Nothing waiting, nothing running`.
- The groups are `Waiting for you`, `Running`, `Active`, `To verify` and `Done`, each only when it has a row; `Done` also shows while older history is left to read. A thread
  that waits or runs is in its group whatever its [status](desktop-thread.md); any other is in the group of its status.
- `Active` and `To verify` are never folded, the newest activity first, and hold every thread of their status, however
  old.
- A count is said only when every thread it would count has arrived. While a thread is on its way (all of them until
  the app has downloaded every thread that is not `Done`), a small spinner stands in place of the number: beside the
  headings, in the header, on the `Sessions` entry, on the channel's row of the sidebar and on a closed section that
  holds it. A row already there is drawn and answered as usual. An app that cannot reach the relay shows the numbers
  of what it holds.
- `Done` is folded each time the board is shown: its heading alone, with no count. A press opens it on its 20 newest rows, and `Show 20 more` adds 20, downloading older
  pages of history when they are needed, with a spinner while they come.
- A row opens its thread in the panel beside the board, whatever its channel, and the board stays; a thread with
  [its own window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) has its window raised instead. The panel's
  `Go to #channel` leaves the board for that channel with the thread open. Leaving by a channel of the sidebar
  closes a panel whose thread is of another channel.
- The up and down arrows move the selected row, Return opens it, and Escape closes the panel; the board stays. The
  list has the keyboard when the board appears; a button of the thread's panel that holds it keeps it when the
  rows appear.
- With no session and no older history left to read the board says `No sessions yet`, with a line on how to start one and a `Go to #channel` button for
  the first channel; a spinner stands in its place while the first pages are read and while a thread is still on its
  way.
- The first time the board is opened its spinner stays until its first read ends, and the rows then appear at once.
  While the link is not loaded, not connected or stopped, the board draws the rows it holds instead, and after a
  restart of the relay during the first read the spinner returns.
- The board downloads the first page of every channel it lists, and older pages only for the rows of `Done` you have
  opened. It does not follow the channel choice while it is on, and leaving it asks the channel then shown again. A
  channel that arrives while `Done` is open is read too.
- The clocks of the rows stop when the board is left.

## A session's row on the Electron app's board opens its thread and answers an approval

- Test suite: `test/desktop/requests/board-row.window.ts`, `test/desktop/requests/board.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A row is three lines: the title; the sections, `#channel` and the bot; and the detail, which is the request of a
  row that waits, the running call of a row that runs, or the newest reply. Beside them are the state's icon, a pill,
  the row's buttons, the tag of a `To verify` or `Done` [status](desktop-thread.md#the-electron-app-gives-a-thread-a-status-active-to-verify-or-done) and the time. A right click on the
  row offers `Status`, and a pick moves the row at once. Each word of a row is one line: a line break in a tool's name or a command shows as a space or `↵`, so
  nothing after it can hide from you before you press `Allow`.
- A press on the title, on the time or on any empty part of the row opens the thread. `#channel` leaves the board for
  the channel with the session's thread open (a thread with its own window stays there). The detail of a permission or a shell
  command opens the request's card in a popover under it, about 440 points wide with its command whole and selectable,
  and Escape closes it, and the thread's panel stays; when the card has the keyboard (after a click on it or Tab) Escape
  presses the card's second button instead. The popover closes when the row's request changes and does not open again for the next.
- `Allow` and `Deny` (`Run` and `Don’t run`) are on the row of every permission and shell command. They share the
  thread card's answer: one press, on the row, in the popover or in the panel, sends one answer and disables the
  others. A question, a held message and the other requests have no button on their row.
- `Stop` is on a row that waits or runs and sends `/stop` to the session's bot; it is off while the thread cannot take commands (see [the composer](desktop-composer.md)).
- A running row whose bot the relay says is not connected stays in `Running` and in its count, with the pill `Bot offline`,
  the still mark of a `Queued` row, and no detail, no running time and no `Stop`. They come back with the bot.
- `Queued` on a row means the bot has not read your newest prompt to it: no start, answer or refusal of the bot
  names that prompt. A text of the bot written after it is no sign of it.
- With the panel open the row keeps its three lines and the status tag; the pill gives way before the command
  does, which keeps about eight characters, and `Stop` is its square alone.
- A press on one of the row's buttons, or on a button of the card in its popover, that is dragged away answers
  nothing and gives it no keyboard, so the Return that follows does nothing; a button of the popover's card that already
  had the keyboard from Tab is pressed by Return.

## The Electron app tells a reply you have not read from one you have

- Test suite: `test/desktop/requests/board.window.ts`, `test/desktop/requests/read-marks.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A session that neither waits nor runs and is not `Done`, with a reply you have not read, has its title in semibold
  and a blue dot before it. Setting a session `Done` marks what it holds read on this Mac. Taken back, it shows the dot
  only for a reply written while it was `Done`.
- A thread is read when the panel draws it, on the sessions board or in a channel, and again at each new reply
  while it stays open. The row of the thread the panel draws shows no dot.
- This Mac alone remembers what is read: it is not synced, and a mark is kept for 30 days.

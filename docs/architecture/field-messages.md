# Architecture: a thread's field messages

Back to [Architecture](../architecture.md).

The sections of this page:

- [A thread's field messages](#a-threads-field-messages)
- [What a thread did](#what-a-thread-did)
- [What the link holds of every thread](#what-the-link-holds-of-every-thread)

## A thread's field messages

The relay chat keeps six values of a thread as messages of their own, called field messages: the
title, the settings, the work line with the cost, the guess at the next prompt, the note and the state. The app loads a window of a thread,
and a field message comes with the thread's root whatever that window holds.

A field message is an `info` item of its slot's topic whose header's `thread` is the root, with no
`re` (`src/protocol/fields.ts`). The content is encrypted as any message's and holds the slot's whole
value, so the newest field message of a slot is its value and no write depends on an earlier one. Each
content is a row of the field table (`src/protocol/table.ts`), which the bot and the app read with the
same `readItem`. A reader skips a key it does not know, and refuses the whole value when a known key
does not read, except the settings' `planStays`: anything but `true` there reads as absent. A state
word from a later version is skipped, and the app shows the thread's state as unknown. The vectors are
`test/protocol/content-vectors/thread-field-content.json`.

| Slot | Writer | Content | Written |
|---|---|---|---|
| `title` | The thread's bot | `{"title": "…"}` | When the agent gives the thread a title (`titleThread`) |
| `settings` | The thread's bot | `{"settings": {…}}`: `model`, `effort`, `mode`, `bypass`, and `runs`, the agent's name for the mode in force, where it has one | At a work's end, with a word's answer, and after each change of the mode (`ThreadChat.settingsChanged`), when they differ from the last this process queued for the thread, the first time after a start, and [again after a `work` field](#a-threads-field-messages) |
| `work` | The thread's bot | `{"session": "…", "usage": {"at", "cost"}, "git": {…}}`, each key optional; [`git`](#what-a-thread-did) is what the thread did on git | Beside a work's end that has a session line or a cost, and when `git` changes; a forced end writes none |
| `next` | The thread's bot | `{"next": "…"}`, the guess at the thread's next prompt, cut at 2,000 code points | When the agent guesses one after a turn and no prompt is owed ([the suggested next prompt](files-and-history.md#the-suggested-next-prompt)) |
| `note` | An app device of any person in the channel | `{"note": "…"}`, up to 500 code points, empty for no note | When the person leaves the changed field, or at `Cmd+Enter` or `Keep mine`, through `channels:send` (`writeNote`, `app/link/writers.ts`) |
| `state` | An app device of any person in the channel | `{"state": "active"}`, `"verify"`, `"publish"` or `"done"`, padded with spaces to 32 bytes so the four seal to one length | When the person picks a value from `Status`, in the right click menu of the thread's block, of its row of the sessions board or of its opening message, or in the thread's `…` menu, through `channels:send` (`writeState`, `app/link/writers.ts`) |

A field message that cannot be queued is logged by its slot.

The settings of a work's end and of a word's answer are written once their item is stored, and a
mode can change during that wait. The relay chat orders settings by the call that handed them over,
and writes no field with settings older than the last it queued for the thread. The app takes a
`work` field newer than the `settings` field, one that changed the session line or the cost, to mean
that the settings are behind, so when newer settings were queued before a work end's `work` field,
the relay chat queues the newest again after it.

The app's link (`AppLink`) tells a field message by its header, opened or not. A field message is a
message of its thread: whatever asks or keeps the thread asks or keeps it. It takes none of a page's
100 places, and the pages go by each thread's newest message that is not a field, so a title or a
state moves no thread ahead. A channel's state (the `channel` item) and its name belong to no thread and take no
place either: the start set brings each bot's newest state and the newest name, and the one before when the
newest does not read.

The link tags each field message it hands to the page with its slot and the kind of its sender's
device. The page's reading (`ThreadDraft.takeField`) takes the bot's slots from the thread's
bot, and the note and the state from an app device. A field message draws no row and counts as no reply. A bot
slot with a readable field message wins over the thread's ordinary messages. The settings also come
from the bot's answer to a `set` (`control-answer`), the newer of the two by position
(`ThreadDraft.takeSettings`). With no `work` field, the session line and the cost come from the bot's
newest `work-done` that holds them. The title, the guess and what the thread did on git come from
their fields alone. When the newest note does not open or does not read, the note is locked and the
app offers no way to write over it. A thread with no state field is `Active`. When the newest state
from an app device does not open or does not read, the thread is shown as `Active` and its control is
off. No message changes a state, and the bot neither writes nor reads it.

The `work` field is written whole, so the relay chat keeps the last value it queued for each
thread, and reads the newest `work` field of its own back as it reads the settings. After the run's
first rest it writes when the `git` the core hands it differs, with the session line and cost
written last. A work's end with neither writes the field only when `git` changed. Nothing is written
before the first rest, since the newest field may be unread. A thread that existed before the start
and has no field read back gets one at its next work's end. A thread opened in this run gets one as
soon as `git` holds something, before its first turn ends.

The bot reads its own settings field messages back for one thing, the plan mode of an earlier run.
At the run's first rest the inbound tells the core each thread whose newest settings field says
plan mode without `planStays` (`ChatInbound.planLost`). A newer `control-answer` of the bot's own
that says plan wins over a field that says otherwise, and a thread with no settings field is read
from the newest `settings` of those answers.

## What a thread did

The `git` key of the `work` field holds what the thread did on git and on a code host. `readWorkGit`
(`src/protocol/work-git.ts`) reads it by the rule of every field: an unknown key is skipped at any
depth, and a known one that does not read refuses the whole value, session line and cost included.

| Key | What it holds |
|---|---|
| `commits`, `items` | How many commits and how many change requests and issues the thread has, those not listed included |
| `issues` | How many of the items are issues, those not listed included |
| `repositories` | One entry for each repository with something listed |

| Key of a repository | What it holds |
|---|---|
| `name` | The path of its `origin`, or the name of its folder |
| `domain` | The host name of its `origin`, which tells two repositories of one path apart; absent with no `origin` |
| `host` | `name`, `change` (the host's word for a change request) and `sign` (what it writes before the number); absent where no code host serves the repository |
| `panel`, `subfolder` | `true` where the channel's panel serves it, so a card can be asked for; the subfolder of the channel's folder it is in |
| `stale` | Present while the host refuses reads, with `at`, the time of the last one that gave the repository's items, when known |
| `commits` | Each with `sha`, `time`, `subject`, `branch`, `pushed: true` and `change`, the number of its change request |
| `items` | Each with `kind` (`change` or `issue`), `number`, `did`, `state` (`open`, `closed` or `merged`), `title` and `url` |
| `items`, a change request's also | `own: true` for one the thread opened or that holds one of its commits, `head` (its head commit, which the app uses to [notify the end of its checks](../features/desktop-system.md#the-electron-app-notifies-the-end-of-a-threads-checks) once for each outcome), `checks` (`failing`, `pending`, `passed`, `all`, `endedAt`), `review`, `approvals` |

`endedAt` of `checks` is when the newest of the head's checks ended. It is absent while one is pending, or
when a time is not said.

Times are in milliseconds. `did`, `state` and `review` are read as text, so that a later bot can add
a word to them. The desktop app draws the value in the thread's
[Git view](../features/desktop-thread-git.md).

## What the link holds of every thread

A thread is here the messages linked to one another by `thread` or by `re`, read from the headers. A
message of a conversation channel reaches the app's pages only when the relay has answered every
message of its thread, with the message or with its tombstone (`History` in
`src/protocol/app-history.ts`), or when the [device's copy](#what-a-device-keeps-of-the-conversation) holds its conversation. The pages then get the thread in one delivery, in position order. So a row,
a count or a preview is read from the whole thread, and no value depends on how many messages a page
asked for.

- The link asks the whole of a thread that is not on the screens, whatever calls for it: a page, the
  start set, a live message or a state that arrives. A page brings the newest
  threads not on the screens, each whole, until their messages reach 100. A text nobody answered is a
  thread of one message. One `get` asks up to 256 messages, of as many threads as they make.
- A thread is `Active` until the owner sets it otherwise. It is open to the owner when the newest
  state field an app device wrote does not read `done`; a state a bot wrote counts for nothing. Every
  thread that is not `Done` and has a bot in it is held whole after the start: the start set asks the threads that are
  open by their headers or named working, and after `loaded` the link asks the newest state field of
  every thread, then every thread open to the owner, the newest first. When those are
  answered it tells `states`; it does not when the relay refused one. Their `get`s are sent after
  every other, so the first screen does not wait for them. A start from the copy asks for what is new alone, and a
  thread that left the copy counts as `Done` there.
- Of a `Done` thread the start asks its state alone, unless its headers show it open or the bot names it working: that
  one is asked whole. A title or a state that leaves such a thread
  `Done`, with nothing else of it held or asked, is let go and comes again with the thread.
- A drop keeps or takes a thread whole. An open or working thread stays, and so does one the screens
  show running or waiting.
- A relay restart keeps what waits and what the pages were told, and asks again what the relay had
  refused. Only before the first rest, with no signed head to give back, is all read again: what waits
  is forgotten, and a message told before is told again only when whether it opens has changed.
- The link says what is on its way (`coming`): everything until the start has ended, then the
  channels in which a thread waits or the relay refused a message. A count over such a channel shows
  a spinner in place of its number.
- `loaded` carries each channel's newest header, and where the pass that led to it ended: the menu
  bar's page judges from there what is new enough to notify. A start from the copy tells `loaded` and
  `states` before the relay is there, and again with the relay's. Every start then tells `settled`, once
  the relay has given or refused each message of the start set. The menu bar's page notifies from
  `settled` on. So what was written while the app was closed raises none, and what comes after is told
  at once, also while the relay has yet to send a thread or after it refused one.

## What a device keeps of the conversation

Each device keeps an encrypted copy of the conversation (`src/protocol/app-copy.ts`), in the folder `copy`
beside its link's files: `key`, `state` and a file for each thread. Of the threads in
[what the copy holds](../features/desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection) it keeps the
texts, the titles of the steps and the keys of the attached files. The files themselves, the rest of each step and the
other threads stay on the relay.

- The key is random, and sealed to the device's own key in the Secure Enclave. On the iPhone the files cannot
  be read while the phone is locked. The folder is left out of backups.
- A launch draws the threads open to the owner from the copy before it dials, then reads on from the point the
  copy was saved at and asks only what came since. A channel's page comes from the copy down to where it ends, and
  older ones from the relay. With no connection such a page waits.
- In memory a run holds the message headers of what the copy keeps, of what is still to be read from the relay, and
  of the threads on the screens. Of every other thread it holds a record: the positions of its messages, what is
  open in it and one hash, which the relay's answer is checked against when the thread is opened.
- A search (`src/protocol/app-search.ts`) goes by these records, newest thread first. It reads the threads of the copy
  from their files and, once the full list is asked, gets the others whole from the relay, behind what the screens ask.
  Of those it keeps only the texts a search reads, until it closes or a deletion takes them. The link's process matches
  the words, and the page gets the results alone.
- The app saves after an event of the connection, once the outbox and the link's files are written, when the relay's
  end is read and 200 items or more were read since the last save, or 2,000 fetched messages wait to be saved. With no
  copy at its start, it also saves once the first fill, which asks what the copy lacks, is answered, however little that
  holds, and it writes none before the start's asks are answered, the channels' names among them. It
  saves when the Mac app quits and when the iPhone app leaves the screen, where it asks iOS for the time to do it. The
  threads' files are not flushed to the drive: a thread whose file a power cut lost is fetched again.
- A deletion read takes its text out of the files at once.
- When the relay says that this device was removed, the app first marks the copy as owed an erase (`copyOwed` in
  `pairing.json`) and saves nothing more of it. Then the connection closes, the copy is erased, its key first, and the
  mark is cleared. If the erase fails or the app ends before it, the next start erases the copy before anything is read from it. `Pair again`, a recovery and the removal of the person
  erase it too. A relay put back from an older copy erases nothing.
- A copy that does not open is erased and the device reads all again, once. One that cannot be read now, as while the
  phone is locked, is left as it is, and that run goes on without it.

# Architecture: a thread's field messages

Back to [Architecture](../architecture.md).

The sections of this page:

- [A thread's field messages](#a-threads-field-messages)
- [What a thread did](#what-a-thread-did)
- [What the link holds of every thread](#what-the-link-holds-of-every-thread)

## A thread's field messages

The relay chat keeps five values of a thread as messages of their own, called field messages: the
title, the settings, the work line with the cost, the note and the state. The app loads a window of a thread,
and a field message comes with the thread's root whatever that window holds.

A field message is a kind 11 (the kind of an edit) whose header's `thread` is the root and whose
`re` names the sender itself and `fieldName(root, slot)`: the first 16 bytes of a SHA-256 over a
label, the root's sender and name and the slot's number (`src/protocol/fields.ts`). No message has
that name. The content is encrypted as any message's and holds the slot's whole value, so the
newest field message of a slot is its value and no write depends on an earlier one. A reader skips
a key it does not know, and refuses the whole value when a known key does not read, except the
settings' `planStays`: anything but `true` there reads as absent. The bot and the app read a field
with the same `readField`. The vectors are `test/protocol/vectors/field.json` and
`test/protocol/content-vectors/thread-field-content.json`.

| Slot | Writer | Content | Written |
|---|---|---|---|
| `title` | The thread's bot | `{"title": "…"}` | With the `say` `title` text (`titleThread`), and alone by `publishTitle` |
| `settings` | The thread's bot | `{"settings": {…}}`, the object a turn-end message carries, with `runs`, the agent's name for the mode in force, where it has one | Beside each message that carries `settings`, and alone after each mode the agent reports (`ThreadChat.settingsChanged`), when they differ from the last this process queued for the thread, the first time after a start, and [again after a `work` field](#a-threads-field-messages) |
| `work` | The thread's bot | `{"session": "…", "usage": {"at", "cost"}, "done": {…}}`, each key optional; [`done`](#what-a-thread-did) is what the thread did on git | Beside a work's end that has a session line or a cost, and when `done` changes; a forced end writes none |
| `note` | An app device of any person in the channel | `{"note": "…"}`, up to 500 code points, empty for no note | When the person leaves the changed field, or at `Cmd+Enter` or `Keep mine`, through `channels:send` (`writeNote`, `app/link/writers.ts`) |
| `state` | An app device of any person in the channel | `{"state": "active"}`, `"verify"`, `"publish"` or `"done"`, padded with spaces to 32 bytes so the four seal to one length | When the person picks a value from `Status`, in the right click menu of the thread's block, of its row of the sessions board or of its opening message, or in the thread's `…` menu, through `channels:send` (`writeState`, `app/link/writers.ts`) |

The bot goes on writing the `title` text and the fields inside the turn-end message, which is what
an app without field messages reads. A field message that cannot be queued is logged by its slot.

A text and a turn-end message write their `settings` field once they are stored, and a mode can
change during that wait. The relay chat orders settings by the call that handed them over, and
writes no field with settings older than the last it queued for the thread. A `say` `tell` line built
after newer settings were queued carries those newest settings, and a turn-end message built after them
carries no `settings`. The app takes a `work`
field newer than the `settings` field, one that changed the session line or the cost, to mean that
the settings are behind, so when newer settings were queued before a turn-end message's `work` field,
the relay chat queues the newest again after it.

A thread titled before field messages existed gets its title field from `title.publishTitles`. At
each start, once the chat has started, it goes over the threads of `state.json` that have a session
and no `title_published`, reads each title from the agent and hands it to
`ChatProvider.publishTitle`, which writes the field message with no `title` text. `title_published`
is set once that is queued, or once a turn's `titleThread` is. A thread the agent has no title for,
or whose read or write fails, is tried again at the next start.

The app's link (`AppLink`, with the rules of `src/protocol/paging.ts`) tells a field message by its
header, opened or not. A field message is a message of its thread: whatever asks or keeps the thread
asks or keeps it, and it takes none of a page's 100 places. A channel's state (kind 8) takes none either: the
start set brings each bot's newest.

The link tags each field message it hands to the page with its slot and the kind of its sender's
device. The page's reading (`ThreadDraft.takeField`) takes the three bot slots from the thread's
bot, and the note and the state from an app device. A field message draws no row and counts as no reply. A bot
slot with a readable field message wins over the thread's ordinary messages, and a slot with none
is read from them. When the newest note does not open or does not read, the note is locked and the
app offers no way to write over it. A thread with no state field is `Active`. When the newest state
from an app device does not open or does not read, the thread is shown as `Active` and its control is
off. No message changes a state, and the bot neither writes nor reads it.

The `work` field is written whole, so the relay chat keeps the last value it queued for each
thread, and reads the newest `work` field of its own back as it reads the settings. After the run's
first rest it writes when the `done` the core hands it differs, with the session line and cost
written last. A work's end with neither writes the field only when `done` changed. Nothing is written
before the first rest, since the newest field may be unread. A thread that existed before the start
and has no field read back gets one at its next work's end. A thread opened in this run gets one as
soon as `done` holds something, before its first turn ends.

The bot reads its own settings field messages back for one thing, the plan mode of an earlier run.
At the run's first rest the inbound tells the core each thread whose newest settings field says
plan mode without `planStays` (`ChatInbound.planLost`). A newer text of the bot's own that says
plan wins over a field that says otherwise, and a thread with no settings field is read from the
newest `settings` of the bot's texts.

## What a thread did

The `done` key of the `work` field holds what the thread did on git and on a code host. `readDone`
(`src/protocol/work-done.ts`) reads it by the rule of every field: an unknown key is skipped at any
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
message of its thread, with the message or with none (`Gate` in `src/protocol/gate.ts`). A message
a deletion covers counts once its `get` is answered or once the link held it, never from its header
alone. The pages then get the thread in one delivery, in position order. So a row,
a count or a preview is read from the whole thread, and no value depends on how many messages a page
asked for.

- The link asks what a waiting thread lacks, whatever made it wait: a page, the start set, a live
  message or a state that arrives. A page picks its newest 100 messages to decide how far back it
  goes, and brings each of their threads whole.
- A thread is `Active` until the owner sets it otherwise. It is open to the owner when the newest
  state field an app device wrote does not read `done`; a state a bot wrote counts for nothing. Every
  thread that is not `Done` is held whole after the start: the start set asks the threads that are
  open by their headers or named working, and after `loaded` the link asks the newest state field of
  each sender of every thread, then every thread open to the owner, the newest first. When those are
  answered it tells `states`; it does not when the relay refused one. Their `get`s are sent after
  every other, so the first screen does not wait for them.
- Of a `Done` thread the start asks its state alone, unless its headers show it open or the bot names it working: that
  one is asked whole. A title or a state that leaves such a thread
  `Done`, with nothing else of it held or asked, is let go and comes again with the thread.
- A drop keeps or takes a thread whole. An open or working thread stays, and so does one the screens
  show running or waiting.
- After a relay restart what waits is forgotten, and the positions the pages were told are asked
  again with their threads. A message told before is told again only when whether it opens has changed.
- The link says what is on its way (`coming`): everything until the start has ended, then the
  channels in which a thread waits or the relay refused a message. A count over such a channel shows
  a spinner in place of its number.
- `loaded` carries each channel's newest header, and where the pass that led to it ended: the menu
  bar's page judges from there what is new enough to notify.

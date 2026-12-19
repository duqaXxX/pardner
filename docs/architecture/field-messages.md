# Architecture: a thread's field messages

Back to [Architecture](../architecture.md).

The sections of this page:

- [A thread's field messages](#a-threads-field-messages)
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
settings' `planStays`: anything but `true` there reads as absent. The vectors are
`test/protocol/vectors/field.json` and
`test/protocol/content-vectors/thread-field-content.json`.

| Slot | Writer | Content | Written |
|---|---|---|---|
| `title` | The thread's bot | `{"title": "…"}` | With the `say` `title` text (`titleThread`), and alone by `publishTitle` |
| `settings` | The thread's bot | `{"settings": {…}}`, the object a turn-end message carries, with `runs`, the agent's name for the mode in force, where it has one | Beside each message that carries `settings`, and alone after each mode the agent reports (`ThreadChat.settingsChanged`), when they differ from the last this process queued for the thread, and the first time after a start |
| `work` | The thread's bot | `{"session": "…", "usage": {"at", "cost"}}`, each key optional | Beside a work's end that has a session line or a cost; a forced end writes none |
| `note` | An app device of any person in the channel | `{"note": "…"}`, up to 500 code points, empty for no note | When the person leaves the changed field, or at `Cmd+Enter` or `Keep mine`, through `channels:send` (`writeNote`, `desktop/link/writers.ts`) |
| `state` | An app device of any person in the channel | `{"state": "active"}`, `"verify"` or `"done"`, padded with spaces to 32 bytes so the three seal to one length | When the person picks a value from the state's menu, in the thread's head, under its opening message or on its row of the sessions board, through `channels:send` (`writeState`, `desktop/link/writers.ts`) |

The bot goes on writing the `title` text and the fields inside the turn-end message, which is what
an app without field messages reads. A field message that cannot be queued is logged by its slot.

A thread titled before field messages existed gets its title field from `title.publishTitles`. At
each start, once the chat has started, it goes over the threads of `state.json` that have a session
and no `title_published`, reads each title from the agent and hands it to
`ChatProvider.publishTitle`, which writes the field message with no `title` text. `title_published`
is set once that is queued, or once a turn's `titleThread` is. A thread the agent has no title for,
or whose read or write fails, is tried again at the next start.

The app's link (`AppLink`, with the rules of `src/protocol/paging.ts`) holds field messages by
their header, opened or not:

- A page that asks for a root, or keeps it under a message it asks for, also asks for the newest
  field message of each slot and sender of that root it does not hold, in the same batch. So does
  the start set after a relay restart, for each root it asks for.
- A drop that keeps a root keeps the newest held field message of each slot and sender of it.
- A field message takes none of a page's 100 places, and neither a page nor a drop follows its
  `thread` to the root.
- A field message that arrives live is held alone and does not make the link ask for its thread
  whole.

The link tags each field message it hands to the page with its slot and the kind of its sender's
device. The page's reading (`ThreadDraft.takeField`) takes the three bot slots from the thread's
bot, and the note and the state from an app device. A field message draws no row and counts as no reply. A bot
slot with a readable field message wins over the thread's ordinary messages, and a slot with none
is read from them. When the newest note does not open or does not read, the note is locked and the
app offers no way to write over it. A thread with no state field is `Active`. When the newest state
from an app device does not open or does not read, the thread is shown as `Active` and its control is
off. No message changes a state, and the bot neither writes nor reads it.

The bot reads its own settings field messages back for one thing, the plan mode of an earlier run.
At the run's first rest the inbound tells the core each thread whose newest settings field says
plan mode without `planStays` (`ChatInbound.planLost`). A newer text of the bot's own that says
plan wins over a field that says otherwise, and a thread with no settings field is read from the
newest `settings` of the bot's texts.

## What the link holds of every thread

A thread is `Active` until the owner sets it otherwise, however old it is, so the app's link holds
more than the pages do. A thread here is a root with a `to` and no `thread`, that no deletion
covers. It is open to the owner when the newest state field an app device wrote does not read
`done`; a thread with none, or with one the link cannot read, is open. A state a bot wrote counts
for nothing.

A thread's digest is its opening message, the newest field message of each slot and sender, and its
newest 10 other messages with what their `re` name inside the thread (`digestOf` in
`src/protocol/paging.ts`).

- After `loaded` the link asks the newest state field of each sender of every thread, chosen from
  the headers. The start set and `loaded` do not wait for it.
- Once those are answered it asks the digest of every thread open to the owner, the newest threads
  first and in batches, so that they reach the app as they are answered. When every ask of the two
  steps is answered it tells `states`. It does not tell `states` when the relay refused one.
- The `get`s of these two steps are sent after every other `get`, a search's included, so the first
  screen does not wait for old threads. A page or a followed thread that needs a message one of
  them asks brings that batch forward, and a page ends only once every `get` that carries one of its
  messages is answered.
- A drop keeps the newest held state field of each sender of every thread. Of a thread open to the
  owner it keeps the digest; an open or working thread stays whole.
- A state field that arrives live is held, and when its thread is then open to the owner the link
  asks the digest it does not hold.
- After a relay restart the start set runs again, then both steps, and `states` is told again. The
  start set asks again everything held, old threads included, so that `loaded` waits for them then.

The sessions board shows the counts of `Active` and `To verify` once `states` is told, and a spinner until then while it is connected and reading.


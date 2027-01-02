# The relay chat provider

How the relay chat draws the chat seam, for someone changing the code. It is the daemon's chat
and it is in development: it is registered as `relay` (variables in [setup.md](setup.md)), and the
app that reads its messages is installed from a release ([installing the app](setup/installing-the-app.md)). What differs from the terminal is in the
section "Limits of the relay chat" of [limits.md](limits.md). The core, the seams and the registry
are in [architecture.md](architecture.md).

## What a start builds

`relayChat().build` reads the pairing and `RELAY_ADDRESS`, opens the store, and builds one `Run` that the reading of the owner's
messages (`BotReader`, defined in `src/protocol/bot-reader.ts` and built in `inbound.ts`) and the outbox (`outbox.ts`) share, so that a start read back
is of this run. The connection dials when the daemon starts the provider and ends in `stop`, before the
sessions close; `close` erases the keys held in memory.

## The thread

A message in a thread names its root, by sender and name, in the signed header's `thread`, and the
body's JSON holds none. The chat writes it for every message of the bot that is in a thread (pieces, closing items, requests, changes,
lines, texts, work ends, thread fields), and reads it from the owner's prompts, decisions and click prompts. The root itself carries none. A
`started` and a `not-run` take the thread of the prompt they name, and none when the prompt has none (a root's notices
and a channel's own word's carry none). A `closing` or an `ended` names the turn's `started`, which is no root, so it always carries the thread. A message of the old shape, with the
thread in its body, is not read as in a thread.

`ChatProvider.threadWork` puts what a thread did on git and on a code host into the thread's
[`work` field](architecture/field-messages.md#a-threads-field-messages).

## A reply

`openReply(onOpenMessage, prompt)` takes the owner's message the reply is for. The core passes it for
every turn of an owner's prompt, `!command` included, and nothing for a report turn. Everything a
reply writes is an item of a turn, which its `re` names by the turn's `started`. While the prompt
has no closing item, that is the prompt's turn. Written after it, or by a reply with no prompt of
its own (a report turn, a scheduled run), it is a turn no prompt opened: the chat writes its
`started`, with no `re`, and that reply ends it at its `finish` or `closeOut` with a `closing` that
holds its texts, or with `ended` when it wrote none. A reply ends only the turn it opened, so a
resting reply that closes while a report is written leaves the report whole. `scheduledRun` opens
such a turn for its line, and the next reply that writes a turn of no prompt goes on in it, a
finished resting reply apart. The core calls `turnStarts` on a reply when a turn of the agent's
starts writing into it, so that a report that goes on in a resting reply is the turn at work. When
the outbox does not take a turn's `started`, nothing is written under it: the reply reads as
unlanded, and a request is refused. A removal that closes the thread's session ends such a turn as
`removed`, and a deletion of its thread as `stopped`; one whose `started` the deletion covers gets
no end, and stops no session. After either, a reply whose turn was ended
or deleted writes nothing of what it still held; the turn of a device that stays keeps its text. After
a restart such a reply goes on in the turn taken up again. What a closed-out reply writes later is a
`text` of the thread with `say` `say`.

The chat declares `nativeStreaming`, so the core hands the reply each delta of a text. A plain
`text` call (no notice, ending, aside or answers) is held; the reply writes what it holds 5 seconds
after the first held character (only while the prompt's turn is open and the reply has not
finished), 1 second after the last held call, and before any other call of the reply. One queue
orders every write of the reply, a flush reading the held text when its turn comes. Before the chat
writes anything else into the thread (a request's card, a notice), it flushes the thread's open
replies and waits for them, so a question stands below the text that introduces it.

A text of a turn is written as `piece` items, each at most 64 KiB of UTF-8 and cut between
characters, with `at`, the number of texts of the turn that were complete before it. A line or a
request completes the text before it. The pieces of a text share one `at`, and the turn's `closing`
holds the texts whole (`TurnTexts` in `turn-texts.ts`). `rest` draws nothing.

`last` and `overtaken` come from the thread's real order (`src/chat/relay/order.ts`). The chat
records each row the app draws at the bottom when it queues it (a piece, a line, a text of the
daemon's, a request, a file, a `work-done` that has the work's length, a scheduled run's line), and
every prompt and text of another sender when it reads it (not the lines another bot writes, which
the app draws nowhere). A reply is `last` when its newest row has nothing after it, and it is not
while it has written nothing. Another sender's rows after a pending row of the bot's land above it,
so a row queued and not yet read back stays the newest. Changes, thread fields and images are no
rows. The outbox tells which rows it dropped (`Outbox.dropped`), which are forgotten when a reply
asks and at the next rest; a changed incarnation forgets the rows already read. `overtaken` is true
when another reply queued a row after this reply's newest one; the core does not read it.

A tool call is a `line`, written for as long as the reply lives: `task` and `finish` write whatever
the prompt's state, so a task that ends after the turn closes its line. The `line` holds the core's
`TaskUpdate` without `id` and `name`, with `startedAt` in wall-clock milliseconds and the `at` of
its place among the turn's texts. A `line-change` (`re` the line) holds the fields that changed,
and `finish` writes one for each line it closes that differs in any field. The change that says how
the line ended carries `closes`, the only one that does; a line that had ended when it was first
written gets such a change with no field, so that its thread is not left open. A field the line no
longer has cannot be said by a change. A content past the room of a message has its longest field
(the preview's body, the details, the output, or the detail's output or input) cut at a line end
with `… +N lines`, a single line past the room between characters with `…`; a failed call's detail
output keeps its first line and its last ones. A line is not counted in what the reply waits to
land, so a line the outbox refuses never makes the reply unlanded. `step` (a line of the daemon's
own: a task's end, a message between agents, a resume) is written the same way; its content carries
`step: true`, which tells a reader that the title is a whole sentence. The name of every line the
process writes goes into a set (`Inbound.mine`) before it is queued, and stays there until the
process ends.

A request is a `request` item of one turn, with `at`, the card's title and what is asked. Where the
core asks it for one of the owner's messages (a `!command`'s confirmation, the same-folder hold, a
terminal's question), it is of that message's turn. Any other is of the turn at work: that of the
reply that writes, a report that goes on in a resting reply included, else the one a scheduled run
just opened, else that of the prompt the core works on, else a report's, and between turns the latest
prompt's. A file the thread shares names its turn by the same rule, the one `/open` asks for being of
its own message's, and none between turns. A request that does not fit a message is refused with
`relay_too_large`. The bot ends it with an `outcome`. A decision the core takes
(`ChatInbound.answer` answers true) ends it at once with `answered`, and what the core then does
with the request's message writes nothing more. A terminal's question is the exception: it ends
with the sentence the core puts in its place. A request the core takes back with no decision ends
with `withdrawn`. A text of the daemon's that the chat rewrites or takes back gets a `change`.

At each rest of the reading, once the core has taken up what a restart cut, the bot ends the lines
and requests a dead process left open. The reader (`src/protocol/bot-reader.ts`) keeps each `line`
and `request` item of the bot's read back that nothing closed, and `Inbound` names in `mine` those
this process wrote. At the rest every other request gets an `outcome` `{"withdrawn": true}`. A line
still `pending` or `in_progress` gets a closing `line-change` with `status` `error`, `output`
`Stopped: the bot restarted` and `details` null; a line that had ended gets one that changes
nothing. One that waits in the outbox is not written again, and one the outbox refuses is written
at a later rest. The set is built again from the sequence at every start and nothing is stored.

`closeOut` answers at once: true when every piece is already read back, false while one is not, and
the core then waits in the background with `waitLanded`, as the seam splits them. `waitLanded`
resolves true once every piece is read back, false when one was refused or dropped (it never
landed), when their `AbortSignal` aborts, and once the provider is stopped. A wait made after the
stop ends false at once, and `settle` is a last look that answers at once whether the reply has
landed, so closing the sessions never waits for a read-back that cannot come.

A message the relay refuses leaves the outbox and the channel goes on. A refused `closing` or
`ended` is replaced once by an `ended` with `ended` `failed`, which keeps its `session`, so that its turn does not stay open;
refused again, it is only logged. A refused request is not replaced: the core's wait for it ends at
`/stop` or at a restart.

`showTurnEnd` writes a work's end as a `work-done`, after whatever the reply still holds: its
`duration`, the session's line in `session` (mode, model, effort, branch and changes, context,
tokens and the folder's last two names, each left out when not known, written by the core's
turn-end message formatter) and, in a channel whose only member is the owner and for an account the
agent reported with no plan, `usage` with `at`, the work's end, and `cost`, the session's estimated
cost in US dollars. `usage` is absent otherwise, and never carries the 5-hour and weekly limits,
which the app reads from the bot's usage. A channel the module has not read yet, or one with a
second member, gets no `usage`; no email, plan or account is written, and the cost is also in the
`work` field and the bot's usage, and in no `/status` line. One with no length and no line is not
written. The reply keeps the first one drawn on it: a second call answers true and writes nothing,
a lost reply answers false, and a queue that refuses lets the next offer write it. The thread's
settings of the same call go to its
[`settings` field](architecture/field-messages.md#a-threads-field-messages).

`workEnded` writes that the thread's work has ended as a `work-done` of its own, holding
`durationMs` when the core knows how long the work took and nothing otherwise. It goes after
whatever the thread's open replies hold, is no row of the thread's order, and moves no field. The
app counts it as no reply; the Mac raises `Work done` from it. A queue that refuses or fails is
logged and the mark is lost.

`image` on a reply (declared as `lineImages`) hands the images a call's result held to the chat,
once, after the call's line has its end. For a line the reply wrote, it writes a `line` with no
title, `of`, the hex name of that line, and the images as its files, named `image-<n>.<ext>`
(`png`, `jpeg`, `gif`, `webp`, else `img`) and each at most `fileLimit`; a larger image is dropped
and logged by its size, and so are the images of a call whose line was not written. In the reply's
queue it only seals the item and keeps it aside (`Outbox.queueFile`); the blob files, the puts and
the append run beside the queue and nothing waits for them, so a put the relay does not answer
holds no later line, `settle` or request. A `line-change` closes it once it is queued. It is no
part of the reply's names: a refused put is logged by the call's id and the image is dropped. One
whose blob file is gone at a start, or whose put the relay refuses after the append, is dropped
whole and logged, where any other message with a file goes without it and says so.

`ChannelChat.notice`, `say` and `tell`, and `ThreadChat.say` and `tell`, write `text` items, split
at 64 KiB, with `say` `notice`, `say` or `tell`. One that answers a prompt names the prompt's turn
by `re`, so the app draws it under that prompt. A word's `settings`, where the core gives them, go
to the thread's `settings` field. A refused one makes `say` reject, while `tell` and the notices
only log. `titleThread` writes the session's title as the thread's
[`title` field](architecture/field-messages.md#a-threads-field-messages) and keeps the last title
written per thread in memory, so the same words are not written again after an idle close; it never
calls `keep`, since the root keeps the owner's words. `scheduledRun` (declared as
`scheduledRunLine`, and the relay declares no `loopCard`) writes a `line` titled
`Running scheduled task` with `scheduledAt`, the run's start in epoch milliseconds, in a turn of
its own. `suggestNext` (declared as `nextPromptHint`) writes the thread's `next` field, the agent's
guess at the owner's next prompt cut to 2,000 characters. Both write after what the thread's open
replies still hold; a refused queue is logged by name and never rejects.

## A file

The chat declares `fileUpload` and a `fileLimit` of 31,457,280 bytes (30 MB).
A line carries `path` when the core's `TaskUpdate` has one; a path over 4096 bytes is left out, never cut.
A `control` with `do: "open"`, a `path`, no `about` and a thread in its header is a click on a line: it goes through the reader as any
prompt, sets no latest prompt, and is handed to `ChatInbound.openFile` beside the inbound's queue, so a slow read
holds no later prompt or `/stop`; it never reaches `message`. Its answer is a `control-answer`,
`{markdown: "", modified}`, in the thread, with the file as its one blob, queued by `Outbox.queueFile` and decided in the
same store write; a refusal is the sentence in `markdown` with no file. With no thread the answer is
`OPEN_TOP_LEVEL`, and a relay that refuses the blob (too large, or any other answer) gives `SHARE_REFUSED`.
`ThreadChat.share` writes a `text` with no words and the `title` in the thread, in the turn of the message it names,
else in the turn at work when there is one, with the file as its blob, and resolves once the
message is appended; a refusal rejects with a `ChatError` whose name is the sentence the owner reads.

## A control

A `control` item asks the bot for something that is no turn of the agent's: `do` is `set`, `stop` or `open`, or `panel`
names what a panel asks. The bot reads it in its place among the prompts, writes `started` or `not-run` as for a prompt,
and closes it with one `control-answer` whose `re` is the control's start. It never reaches `message`.

- `set` names any of `folder`, `model`, `effort`, `plan` and `bypass` and goes to `ChatInbound.set`
  (`core/flows/set.ts`); a `folder` of null unbinds. With a thread in the header it sets that session, without one the
  channel's defaults. A `set` that names nothing asks what is in force. A refused value changes nothing, since every
  value is checked before anything is stored or applied. The answer holds the sentence in `markdown` and what is now in
  force in `bind`, `defaults` or `settings`, after a failure too.
- In a thread, `plan` true and `bypass` false are applied as soon as the set is read, `model` and `effort` once the
  session is idle, and `plan` false and `bypass` true after them. One of the last two is not applied when its switch
  changed again meanwhile: a later set or typed word chose it, or a plan lost or left without its approval dropped the
  bypass. The answer says so. A `bypass` false holds however its call ends, since a process that will not leave bypass
  is ended. A value the session no longer takes once idle is said in the answer, and a switch already made stays.
- A channel's set that waits for its folder does not store a switch that a later set or word has stored meanwhile.
- `stop` in a thread stops its session; one with no thread gets `The bot did not run this prompt.`
- A control of a removed device, or a deleted one, stores and applies nothing more from that moment; a call it had
  already made can still complete.
- A control that a restart cut is answered `Not known whether it was done.` with `unknown: true`, and a new issue's
  answer also says to check the repository before creating it again. The bot does not run it a second time.
- A panel is answered with no session and no turn. The words, who is answered and what each answer holds are in
  [Panel requests](relay-provider-panels.md). `/context` and `/usage` of the composer are the panel `word`.

## The files of a prompt

A prompt with files is held until the bot has fetched every blob it names, then read as any prompt. `InboundMessage.literal` is true and `content` checks the files with the rules of `docs/limits.md`: an image becomes an image part of the prompt, any other file is saved to the instance's scratch folder and its path is listed under `Attached files:`. A refused file makes `content` answer null after the prompt's `closing` message says why, and which file when one file is refused. The prompt's content may carry `images` (#585): a list of `{"sha256", "name"}`, whose order is the order of the images, `sha256` the lowercase hex digest of the image's bytes and `name` its file's name, which the bot ignores. The whole key is skipped, and the prompt built as without it, unless it is a list whose entries each hold a `sha256` of 64 lowercase hex digits. The bot does not read the text: a digest may repeat (equal images are matched to the entries in turn), an entry matching no image is dropped alone, and `content` is the text, then for each matched image, in list order, a text part `[Image N]` (N from 1, over the images sent) followed by the image, then the `Attached files:` list as a text part of its own; an image no entry names follows the named ones in file order, with no words. A `text` to people may carry `images` beside its `markdown`; the bot reads the key of a prompt only. The bot reads the key with `readImageList` of `src/protocol/image-list.ts`. Vectors in `test/protocol/content-vectors/prompt-images-content.json`.

## One answer per prompt

Every turn the bot started gets exactly one item that closes it, naming the turn's `started`: a `closing` message
with the texts of its replies, or an `ended` item when there is no text. A control is closed by a
`control-answer`. With none, a restart closes the turn as cut although it ran; one written early
shows it answered although a crash cut it. `ChatInbound.message` is no signal: measured on 2026-11-17
with the memory chat and the plain agent, it resolves when the prompt reaches the agent, with the turn
still held, and at once for a prompt sent during a turn and for a `/word`. The seam therefore has
`InboundMessage.handled?(session)`, which the core calls once when it no longer works on the message: when the
turn that took it ends (`Turn.done`), or, for a word, a drop or a refusal, when its flow ends. The core calls it after `replyOnFailure`, so a failure's text is written before the prompt closes.
`session` says whether the prompt's thread holds a session then: false for a top-level prompt answered as a word, or refused before any session opened. The relay writes `"session": false` in that prompt's `closing`, `ended` or `control-answer` (and in its own answer to a top-level prompt it could not hand on, "The bot did not run this prompt."; a core that throws still calls `handled`, which says whether it opened a session), and nothing otherwise. A closing text past the room of a message is cut at a line end and the message says `cut`. A line of the daemon's that answers a prompt (`ChannelChat.notice` and `say` take the prompt's id) is written as a text of that prompt's turn, so the app draws it under the prompt. The update notice answers no prompt and names none. The memory chat records the id (`calls("answers")`) and ignores the verdict. The relay's inbound sets it and writes the closing item and the decision in one store write. A prompt whose work in the core ends after the provider was stopped is not closed, so the next
start closes it as cut.

A prompt that opens a thread can carry a `start` key: the settings the owner chose for that thread alone, in the shape `{ "model", "effort", "mode" }`, `mode` being `normal`, `plan` or `bypass`, plan with bypass written as `bypass` with `"plan": true` (vectors: `test/protocol/content-vectors/defaults-content.json`). `defaultsOf` and `startOf` of `src/protocol/bot-state.ts` read it (`startOf` is the inverse of `wireDefaults`: it gives the core's `Choice`, plan with `bypass: true`), by the rule of the channel state's `defaults`: `model` 1 to 128 and `effort` 1 to 32 code points, `mode` one of the three, `plan` only beside `bypass` (vectors: `test/protocol/content-vectors/prompt-start-content.json`). The relay's inbound hands it to the core as `InboundMessage.start` only for a prompt with no `thread`; the thread then starts with it over the channel's defaults, which do not change. A prompt whose `start` is there and does not read is said not run (`not-run`, `why` `unreadable`), in a thread too, so that it is never run with other settings than the owner chose. A key the reader does not know, in the body or inside `start`, is skipped. A prompt, at the top of a channel or in a thread, can carry `beside: true`: the owner does not want to be asked before it is written beside another thread at work in the same folder. The app writes it while its setting for that question is `No`, and the inbound hands it on as `InboundMessage.beside`, with which the core skips the same-folder hold, a `!command`'s included. With any other value of the key the prompt is said not run, as with a `start` that does not read. The check of who sent the prompt is the one every prompt passes before its body is read.


At a stop the daemon waits on `flushed`, which resolves once everything queued so far was taken by the relay or its
signal aborts. At the run's first rest the inbound tells the core each thread left in plan mode
(`ChatInbound.planLost`, [read back](architecture/field-messages.md#a-threads-field-messages)), ahead of any prompt's hand-on;
nothing of it is stored. Then, once in the process whatever incarnation follows, it calls
`ChatInbound.caughtUp`, on which the core takes up what a restart cut, and only then writes what the reading owes
(below).

## What the bot writes at the end of a reading

Reading a message writes nothing. When the bot has read to the relay's end it writes what nothing in the sequence or
in its outbox already says:

- `started` for each prompt it takes and `not-run` for each it does not run, with `why` `unreadable`,
  `relay-restarted`, `removed` or `newer-bot` (a message addressed to the bot that it does not know). The prompt runs
  once its `started` is read back.
- For each turn with no closing item that is not at work, a `closing` holding the texts of its pieces with
  `ended` `restart`, or an `ended` item with `ended` `restart` when it wrote none or when it cannot open one of its
  pieces, which then stay in view. A turn of a removed device says `removed`. A turn is closed once, however often
  the bot restarts. A turn no prompt opened is at work while the process that opened it holds it (`Reports` in
  `reports.ts`); its `started`, if still in the outbox at a restart, is sent, and the turn closed once read back.
- For each control with no `control-answer`, the answer that says it is not known whether it was done ([A
  control](#a-control)).
- For each request an earlier process left open, an `outcome` `withdrawn`; for each line, a `line-change` that
  closes it.

A turn that the core takes up again after a restart goes on under the same `started` and stays open until the work
ends. When it does, its `closing` holds the texts written before the restart too.

A `decision` is handed to the core only for a request this process asked and still waits for, after the reading ends.
Any other decision does nothing and writes nothing, as does one whose answer does not fit the request's type, which
leaves the request waiting.

`ChatProvider.originOf(id)` is the device that sent a message. The core keeps, for the work of each thread, the
devices it came from, and a restart's mark keeps those of the work it cut.
`ChatProvider.resume(ref, prompts, origins)` takes the cut prompts up again. It refuses when a
deletion covers one of them, when there is no origin, and when an origin is not active in the owner's
device log as read then. Otherwise it puts the prompts and the origins where a hand-on puts them, so a
later removal or deletion stops the work, and returns `handled(answer, later)`: with `true` each turn is closed;
with `false` the work is given up and the turns are closed as cut; with `false` and `later` `true` (the mark was
given back, as for an expired login) they stay open for the next start.

`ChannelChat.notice` resolves with the id of the line it queued: the name of its first piece, led by the thread's
id when the line is in a thread. `ChannelChat.rewrite` queues a `change` of that line (`re` the line, in the thread
its id names, content `{"markdown"}`), which needs nothing read back: the line of a restart is rewritten so by the
next start. The app puts the new text in the line's place, for a bot's change
of its own text alone.

## A removed device

The reading reports a `remove` or a `reset` entry of the device log that takes devices out of the active ones
(`Out` `removed`, with the devices and the entry's position). The inbound acts on it before it hands on another
prompt. A pass reads the log from its start, so it reports the same entry after a restart or a change of the relay's
incarnation, and the bot acts only on a device it had not already seen removed.

- A prompt of a removed device that the bot had not handed on is decided `removed` and said `not-run`.
  The hand-on checks the sender once more, so a prompt that was waiting on a blob, in the queue or on a stop is
  refused too. The decision is stored, and a later start of an earlier run does not turn it into a cut as it does
  for `unread`.
- A turn of a removed device that is waiting in the bot's own queue or is running is closed with `ended` `removed`,
  in a `closing` when it wrote a text.
- The core is asked to stop what came from the removed devices, with `ChatInbound.removed(origins)`. A session is
  closed when something of those devices is in the agent: a turn, a prompt handed over, a background task, a report
  still awaited or a list of scheduled jobs. Elsewhere only their prompts not yet handed over are dropped, and their
  `!command` is stopped. The core answers at once with each thread where something that ran is stopped, a closed
  session or a running `!command`, and says of each whether its session is closed. The provider writes one line,
  `Stopped: the device that started it was removed.`, in each thread it was answered; a thread where only a prompt
  was dropped gets none. A `reset` that removes several devices is one call. A prompt of a device that stays, sent
  while a thread closes, waits for the close and then resumes the thread's session.

The `not-run` item says `why` `removed` and the `ended` item `ended` `removed` when a removal caused it. The app
draws `Not run: the device that sent it was removed.` and `Stopped: the device that started it was removed.`

A session closed this way writes neither line of a `/stop`, and its process ends even when it is idle. A request
that the app's panel has in flight is not stopped.

## Epochs

The outbox takes its epoch decisions from the keeper (`src/protocol/keeper.ts`), the function the app runs
too, so the two never disagree. At each rest it asks `startOf` of each channel whether it needs a new epoch: none yet,
closed by the relay, no key held for the current one, or a sender
out of counters (`rollover`, reported by the build). The bot builds the entry, submits it and reads the answer
back; an epoch another device started first is refused at its position, and the bot then answers in that one.

An epoch holds one seal for each member, to that person's current reading key. A removal, a recovery or a new
reading key in a member's device log closes the epoch of each of their channels; an added device closes none and
writes in the open one. A bot writes no device-log entry: where it holds no reading key of its owner, its seal not
opening, it starts no epoch, logs `relay: this bot holds no reading key, so it takes no prompt until its person's
apps give it one` once, and works again at the next key that opens.

The person's space is a channel of its own (its entry 0 carries a nonce derived from the person). At a rest that
finds none, the bot creates it: entry 0 is a function of the person and this device, so asking again places the
same bytes, and a relay that answers 2 has another device's space.

No refusal stops a channel. A message the relay refuses leaves the outbox and the next one goes. When it refuses a new
epoch entry, the bot asks for that key again at the next connection: until then, what waits for it leaves the outbox,
not delivered, and is never sent by itself, a turn's closing message becoming a short `ended: failed` that goes the same
way, while deletions are still sent. The person's space follows the same rule.

## The bot's profile, usage and channel states

What the bot writes about itself and each channel is in [Profile and state](relay-provider-profile.md).

## Pushes to the owner's phones

`Pushes` (`push.ts`) rings the owner's phones for each request the chat writes (`ask`, whatever its type) and for
each mark of a work's end (`workEnded`), once the relay holds the message (`Outbox.landed`), so that the app a tap
opens finds it. It reads what it needs from the sequence and keeps it in memory, so a restart reads it again.

- A phone is an active device of the owner whose latest name message in the person's space holds a `push` field. A
  name message without the field, and a removal, end it. A name message or an arrangement the bot cannot open is
  kept, and tried again at each ring.
- One token is rung once. A phone paired again is a new device with the token of the old one, so among the active
  devices that registered one token the bot rings the one whose registration was written last.
- As the app, `Pushes` takes nothing from a device removed before the message's place in the sequence. What a device
  wrote while it was active keeps its place, so its arrangement stands until a later one replaces it.
- `Names.rings` reads the shared toggles: nothing rings while `Notifications` or the event's row is off, or while an
  arrangement waits for its key.
- The words are `src/notification/`'s. The title is the app's. In a thread whose opening prompt mentions this bot it
  is the latest `title` field the bot wrote. With no
  title, an emptied one included, and in a thread a text opened, it is the first non-blank line of what opened the
  thread: a prompt to this bot or a text, as last rewritten. A thread another bot's prompt opened has none here, so
  its push has no title. A thread whose opening message the bot cannot open when it reads it (no key of its epoch
  yet, as for a bot added after it was written) has no such line, so its push has a title only if the bot gave it
  one. A deletion of a thread or of its channel drops what headed it.
- A file's path is written from the channel's stored folder, and a held message names the thread at work.
- Each phone gets its own envelope, encrypted under the note key of its registration, with the bot's id in the
  authenticated bytes and no signature (`sealPush`), in a `ring` frame
  with the SHA-256 of the notification's id as collapse id and an expiry of 24 hours. A request's id is the one the
  Mac gives it. Each work's end has an id of its own, which is not the Mac's.

A push waits for the reading to be at rest, so that what the owner changed while the bot was away is read first. A
request is then rung only if it still waits, judged once the inbound side has handled all it has taken
(`Inbound.settled`, a reply read and not yet handed on included): not once the bot withdrew it, marked it
answered, read a deletion that covers it or had the core take its reply. A reply the bot refuses (one it cannot read,
one the core throws on, one of a removed device) leaves the request waiting, and it is rung. A
`ring` the link could not send is asked again at the next rest, and the toggles and the registration are read again
then. A sent one is never sent again. `off` (the relay holds no APNs key) is logged once a run, `failed` and a
connection that ended before the answer each time, with no token or envelope in the line. `dead` leaves that
registration alone until the phone writes to the bot again, any message: its app ran, so it has asked iOS for its
token. After a restart the bot tries it once more. Stopping the provider drops what still waits.

## A start that cannot dial

A put-back or a fault the store holds is final: the bot would never dial. The start refuses with
`the relay must be recreated: it was put back from an older copy or is at fault, and the bot dials it
no more; once it is, move the instance's .env away, then run setup again`. A `RELAY_ADDRESS` that
is not `host:port` stops the start too, with the setup's own wording.

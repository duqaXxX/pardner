# The relay chat provider

How the relay chat draws the chat seam, for someone changing the code. It is the daemon's chat
and it is in development: it is registered as `relay` (variables in [setup.md](setup.md)), and the
app that reads its messages is installed from a release ([installing the app](setup/installing-the-app.md)). What differs from the terminal is in the
section "Limits of the relay chat" of [limits.md](limits.md). The core, the seams and the registry
are in [architecture.md](architecture.md).

## What a start builds

`relayChat().build` checks the `.env` against the pairing (`RELAY_OWNER` and `RELAY_KEY` must be the
ones the bot was paired with), opens the store, and builds one `Run` that the reading of the owner's
messages (`BotReader`, defined in `src/protocol/bot-reader.ts` and built in `inbound.ts`) and the outbox (`outbox.ts`) share, so that a start read back
is of this run. The connection dials when the daemon starts the provider and ends in `stop`, before the
sessions close; `close` erases the keys held in memory.

## The thread

A message in a thread names its root, by sender and name, in the signed header's `thread`, and the
body's JSON holds none. The chat writes it for every message of the bot that is in a thread (texts, parts, answers, requests, edits,
lines, files, a turn-end message, a title), and reads it from the owner's prompts, replies and click prompts. The root itself carries none. A start,
a cut and a not-read notice (kinds 3, 6, 7) take the thread of the message they name, and none when that message has none (a root's notices
and a channel's own word's carry none); the answer to a reply (kind 5) takes the reply's header thread. A message of the old shape, with the
thread in its body, is not read as in a thread.

`ChatProvider.threadWork` puts what a thread did on git and on a code host into the thread's
[`work` field](architecture/field-messages.md#a-threads-field-messages).

## A reply

`openReply(onOpenMessage, prompt)` takes the owner's message the reply is for; the core passes it for
every turn of an owner's prompt, `!command` included, and nothing for a report turn. The reply
writes text and the turn's lines. The chat declares `nativeStreaming`, so the core hands the reply each delta of a text. A plain `text` call (no notice, ending, aside or answers) is held; the reply writes what it holds 5 seconds after the first held character (only while the prompt has no answer and the turn has not finished), 1 second after the last held call, and before any other call of the reply (`task`, `finish`, `closeOut`, `settle`, `waitLanded`, a text that is not plain). One queue orders every write of the reply, a flush reading the held text when its turn comes. Before the chat writes anything else into the thread (a request's card, a notice), it flushes the thread's open replies and waits for them, so a question stands below the text that introduces it. When it writes, and while that prompt has no answer, the text becomes parts (kind 4), each at
most 64 KiB of UTF-8 and cut between characters, each naming by `re` the answer the prompt will get;
the text is added to that answer. Text written after the prompt's answer, or by a reply with no
prompt, goes out as texts of the thread (kind 1, "say"), also split at 64 KiB. `rest` draws nothing.

`last` and `overtaken` come from the thread's real order (`src/chat/relay/order.ts`). The chat records each row the app draws at the bottom when it queues it (a part, a line's text, a say, a notice, a tell, a request, a file, a turn-end message that has the work's length, a scheduled run's line, and an answer of the bot's own that has text and no part), and every prompt and text of another sender when it reads it (not the lines another bot writes, which the app draws nowhere). A reply is `last` when its newest row has nothing after it; it is not while it has written nothing. Another sender's rows after a pending row of the bot's land above it, so a row queued and not yet read back stays the newest. Edits, titles, next hints and images are no rows. The outbox tells which rows it dropped (`Outbox.dropped`), which are forgotten when a reply asks and at the next rest; a changed incarnation forgets the rows already read. `overtaken` is true when another reply queued a row after this reply's newest one; the core does not read it.

`showTurnEnd` writes a work's end as one text of its own (kind 1, no `re`, `say` `turn-end`), after whatever the reply still holds and never as part of its answer: its content has the work's length in `markdown`, the session's line in `session` (mode, model, advisor, effort, branch and changes, context, tokens and the folder's last two names, each left out when not known, written by the core's turn-end message formatter), the thread's `settings` (left out when [newer ones were already queued](architecture/field-messages.md#a-threads-field-messages)) and, in a channel whose only member is the owner and for an account the agent reported with no plan, `usage` with `at`, the work's end, and `cost`, the session's estimated cost in US dollars; `usage` is absent otherwise, and never carries the 5-hour and weekly limits, which the app reads from the bot's usage (kind 18). A channel the module has not read yet, or one with a second member, gets no `usage`; no email, plan or account is written, and the cost is also in the `work` field message and the bot's usage (kind 18), and in no `/status` line. The reply keeps the first turn-end message drawn on it: a second call answers true and writes nothing, a lost reply answers false, and a queue that refuses lets the next offer write it. `settings` is `{model, effort, mode, bypass}` (`ThreadSession.settings`) and, while an advisor is set, `advisor`, a text holding the advisor's model name: `model` and `effort` are the values the session uses, `default` or the list's own, `mode` is `normal`, `plan` or `bypass` as in force, and `bypass` is the stored switch that `mode` hides while plan runs. `ThreadChat.tell` writes the same object, in its first piece only, beside the line that answers `/model`, `/effort`, `/bypass-permissions` or `/plan` in a thread (kind 1, `say` `tell`); a refusal carries none, and a line built after [newer settings were queued](architecture/field-messages.md#a-threads-field-messages) carries those. The app takes it only from a bot's line addressed to its thread. The same lines carry `answers`, an optional field in the first piece too: the id of the owner's message that held the word (the sender's 64 hex digits and then the name's), written for a confirmation, a refusal, a line that says nothing took effect and, alike, the failure line of any word whose handler threw (`wordReport`: a shell command and `/stop` too, not only the settings words) while a session holds the thread; a failure told in the channel names the prompt with `re` and carries none. The app hides the line that confirms a word it sent (the line names that word and its `settings` show the word in force) and draws every other: a refusal, a line that reports another value, a line with no `answers` or no `settings`. A line told for anything else, and one of a bot older than the field, has none. A word typed in a thread that holds no session (`/bypass-permissions` and `/plan` before the thread has one, or a word the agent does not offer) is answered by a text in the channel, not in the thread: it names no word, and carries `re` only when the word was a top-level prompt, so the app draws it as a line of the bot. Vectors in `test/protocol/content-vectors/thread-settings-content.json` and `thread-answers-content.json`. `titleThread` writes the session's title as one text (`say` `title`, `markdown` the title) and a [field message](architecture/field-messages.md#a-threads-field-messages), and keeps the last title written per thread in memory, so the same words are not written again after an idle close; it never calls `keep`, since the root keeps the owner's words. `scheduledRun` (declared as `scheduledRunLine`, and the relay declares no `loopCard`) writes one text (kind 1, no `re`, `say` `run`) with `at`, the run's start in epoch milliseconds, and `markdown` `Running scheduled task`, which an app that does not know `run` draws as it is; the app writes the line with the time in its own zone. `suggestNext` (declared as `nextPromptHint`) writes one text (kind 1, no `re`, `say` `next`) with `next`, the agent's guess at the owner's next prompt cut to 2,000 characters, and no `markdown`: the app reads it for the thread's composer and draws no row. Both write after what the thread's open replies still hold; a refused queue is logged by name and never rejects. The content shapes are in `test/protocol/content-vectors/session-text-content.json`. The app reads the word `footer` for this message too, which a bot of an earlier release wrote.

`workEnded` writes that the thread's work has ended as one text of its own (kind 1, no `re`, `say` `turn-end`), with `markdown` empty and `done`, an object holding `durationMs` when the core knows how long the work took. It goes after whatever the thread's open replies hold, is no row of the thread's order, and moves no field. The app draws nothing for it and counts it as no reply; the Mac raises `Work done` from it. A queue that refuses or fails is logged and the mark is lost. A bot of an earlier release writes none, so an app that reads the mark raises no `Work done` for it.

`image` on a reply (declared as `lineImages`) hands the images a call's result held to the chat, once, after the call's line has its end. For a line the reply wrote, it writes one text (kind 1, no `re`, `say` `image`) with `line`, the hex name of the line's text, and the images as its files, named `image-<n>.<ext>` (`png`, `jpeg`, `gif`, `webp`, else `img`) and each at most `fileLimit`; a larger image is dropped and logged by its size, and so are the images of a call whose line was not written. In the reply's queue it only seals the text and keeps the sealed item aside (`Outbox.queueFile`); the blob files, the puts and the append run beside the queue and nothing waits for them, so a put the relay does not answer holds no later line, `settle` or request. The text is no part of the reply's names: a refused put is logged by the call's id and the image is dropped. An image text whose blob file is gone at a start, or whose put the relay refuses after the append, is dropped whole and logged, where any other message with a file goes without it and says so. The shape is in `test/protocol/content-vectors/session-text-content.json`.

A tool call is a line, written for as long as the reply lives: `task` and `finish` write whatever the
prompt's state, after its answer and after `finish` too, so a task that ends after the turn closes its line
and its end step and card follow where it ended. A reply with no prompt (a scheduled run, a report turn that
opened a reply of its own) writes its lines with no `re`. `task` writes a text (kind 1, `re` the prompt when
there is one, content `say` `task` and
the line) when it first sees a call, and an edit (kind 11, `re` the line's text) when the line's status,
output, task, model, background mark, run, hook failures, preview or detail differs from what was last written (the model arrives with an agent's launch result, after the line was first written); `finish` writes an edit for each line it closes that
differs in any field. The line is the core's `TaskUpdate` without `id` and `name`, with `startedAt`
in wall-clock milliseconds. A content past the room of a message has its longest field (the preview's body,
the details, the output, or the detail's output or input) cut at a line end with `… +N lines`, a single line past
the room between characters with `…`; a failed call's detail output keeps its first line and its last ones. A line is not counted in what the reply waits to land, so a line the outbox refuses
never makes the reply unlanded, also in a reply that holds nothing but lines. `step` (a line of the
daemon's own: a task's end, a message between agents, a resume) writes a line in the same way, so it
is never a part of the reply's answer; its content carries `step: true`, which tells a reader that the
line is a step and that its title is a whole sentence. The name of every line the process writes goes into a set (`Inbound.mine`)
before its text is queued, and stays there until the process ends.

At each rest of the reading the bot closes the lines a dead process left open. `Inbound` opens its own kind 1
texts with `say` `task` and kind 11 edits with a `task`, keeps each line whose newest status is `pending` or
`in_progress` by its text's name (the newest body read) unless the name is in `mine`, and drops a line read
closed. At the rest every line in the map gets an edit, `status` `error`, `output` `Stopped: the bot
restarted` and `details` null, and leaves the map once queued. The map is built from the journal at every
start and nothing is stored.

`closeOut` answers at once: true when every part is already read back, false while one is not, and
the core then waits in the background with `waitLanded`, as the seam splits them. `waitLanded` resolves true once every part is read back, false when a part was refused or dropped
(it never landed), when their `AbortSignal` aborts, and once the provider is stopped. A wait made
after the stop ends false at once, and `settle` is a last look that answers at once whether the reply has landed, so closing the sessions never waits for a read-back that cannot come.

## A file

The chat declares `fileUpload` and a `fileLimit` of 31,457,280 bytes (30 MB).
A line carries `path` when the core's `TaskUpdate` has one; a path over 4096 bytes is left out, never cut.
A prompt whose content has `open: true` and whose header has a thread is a click on a line: it goes through the reader as any
prompt, sets no latest prompt, and is handed to `ChatInbound.openFile` beside the inbound's queue, so a slow read
holds no later prompt or `/stop`; it never reaches `message`. Its answer is the prompt's kind 5,
`{markdown: "", modified}`, in the thread, with the file as its one blob, queued by `Outbox.queueFile` and decided in the
same store write; a refusal is the sentence in `markdown` with no file. With no thread the answer is
`OPEN_TOP_LEVEL`, and a relay that refuses the blob (too large, or any other answer) gives `SHARE_REFUSED`.
`ThreadChat.share` writes a kind 1 `{say: "file", title}` in the thread with the file as its blob and resolves once the
message is appended; a refusal rejects with a `ChatError` whose name is the sentence the owner reads.

## A panel request

A prompt whose content has `panel` is answered by the bot with no session and no turn. The words,
who is answered and what each answer holds are in [Panel requests](relay-provider-panels.md).

## The files of a prompt

A prompt with files is held until the bot has fetched every blob it names, then read as any prompt. `InboundMessage.literal` is true and `content` checks the files with the rules of `docs/limits.md`: an image becomes an image part of the prompt, any other file is saved to the instance's scratch folder and its path is listed under `Attached files:`. A refused file makes `content` answer null after the prompt's own answer (kind 5) says why, and which file when one file is refused. The prompt's content may carry `images`, in text order: a list of `{"at", "sha256", "name"}`, `at` the UTF-16 offset in `text` just after an image's marker, `sha256` the lowercase hex digest of the image's bytes and `name` its file's name, which the bot ignores. In the first form the bot reads the key only when it is a list whose entries all have an `at` that is an integer from 0 to the text's length, strictly above the one before and not between the two halves of a surrogate pair, and a `sha256` of 64 lowercase hex digits; otherwise the whole key is skipped and the prompt is built as without it. Each entry is matched by the SHA-256 of the opened bytes to an image the agent accepts (equal images in turn), and an entry matching none is dropped alone. `content` then splits `text` at the matched offsets and puts each image after its slice, leaving out a slice that is empty or only whitespace; images no entry names follow the last slice, and the `Attached files:` list ends the last text part, or is a text part of its own after the images when the text ends on an image. The key has a second form (#585): a list of `{"sha256", "name"}` with no `at`, whose order is the order of the images. The bot then reads neither the text nor `name`: a digest may repeat (equal images are matched to the entries in turn), an entry matching no image is dropped alone, and `content` is the text, then for each matched image, in list order, a text part `[Image N]` (N from 1, over the images sent) followed by the image, then the `Attached files:` list as a text part of its own; an image no entry names follows the named ones in file order, with no words. A list that mixes the forms, or breaks the rules of either, is skipped whole. A text to people (kind 1) may carry `images` beside its `markdown`, in the second form only (it has no text for an `at` to point into); the bot reads the key of a prompt only. The bot reads the key with `readImageList` of `src/protocol/image-list.ts`. Vectors in `test/protocol/content-vectors/prompt-images-content.json`.

## One answer per prompt

Every prompt the bot started must get exactly one answer (kind 5, `re` the prompt, the whole text of
its replies or empty). With none, a restart shows the prompt cut although it ran; one written early
shows it answered although a crash cut it. `ChatInbound.message` is no signal: measured on 2026-11-17
with the memory chat and the plain agent, it resolves when the prompt reaches the agent, with the turn
still held, and at once for a prompt sent during a turn and for a `/word`. The seam therefore has
`InboundMessage.handled?(session)`, which the core calls once when it no longer works on the message: when the
turn that took it ends (`Turn.done`), or, for a word, a drop or a refusal, when its flow ends. The core calls it after `replyOnFailure`, so a failure's text is written before the prompt closes.
`session` says whether the prompt's thread holds a session then: false for a top-level prompt answered as a word, or refused before any session opened. The relay writes `"session": false` in that prompt's answer (and in its own answer to a top-level prompt it could not hand on, "The bot did not run this prompt."; a core that throws still calls `handled`, which says whether it opened a session), and nothing otherwise. A line of the daemon's that answers a top-level prompt (`ChannelChat.notice` and `say` take the prompt's id) is written as a text (kind 1) with `re` the prompt, so the app draws it under that prompt. The answer to a `/bind` (`ChannelChat.notice`'s third argument) adds `"bind": { "folder", "state", "applied" }` to the content of the first piece of that text, `state` being `usable`, `untrusted`, `missing` or `unreadable`; later pieces and every other line have none, and the field is the channel's stored folder and its state, which differ from the folder the text names when two binds cross. `applied` is `true` on the answer of a `/bind` that took effect and `false` on every other reply that carries the stored folder (a path outside the root, a folder that is missing, a bind held back while a thread works, the pick of the folder already bound): it tells a success from a refusal that carries the old folder. A bot older than the field writes none, and a reader skips an `applied` that is not a boolean alone; the app's reader skips a `bind` that lacks a `folder` or a `state` or names another state, as `test/protocol/content-vectors/bind-content.json` lists. The update notice answers no prompt and names none. The memory chat records the id (`calls("answers")`) and ignores the verdict. The relay's inbound sets it and writes the answer and the decision in one store write. A prompt whose work in the core ends after the provider was stopped is not answered, so the next
start reads it as cut.

The answer to a word that set a channel's defaults (`ChannelChat.notice`'s fourth argument) adds `"defaults": { "model", "effort", "mode" }` to the first piece in the same way, `mode` being `normal`, `plan` or `bypass`, plan with bypass after it written as `bypass` with `"plan": true` (`wireDefaults` of `src/protocol/bot-state.ts`, so that a reader that does not know `plan` shows bypass), and `advisor` (a text, absent for none) when the agent has an advisor; a refusal has none. The app reads the object with `defaultsOf`, by the rule of the channel state's `defaults`, and the bot cuts the values to that rule first (`readableDefaults` of `src/chat/relay/bot-state.ts`): a model or an effort that does not read is written as `default`, and an advisor that does not is left out (vectors: `test/protocol/content-vectors/defaults-content.json`). A prompt that opens a thread can carry a `start` key: the settings the owner chose for that thread alone, in the shape of `defaults` above, plan with bypass written as `bypass` with `"plan": true`. `defaultsOf` and `startOf` of `src/protocol/bot-state.ts` read it (`startOf` is the inverse of `wireDefaults`: it gives the core's `Choice`, plan with `bypass: true`), by the rule of the channel state's `defaults`: `model` 1 to 128 and `effort` 1 to 32 code points, `mode` one of the three, `plan` only beside `bypass`, `advisor` optional and 1 to 128 (vectors: `test/protocol/content-vectors/prompt-start-content.json`). The relay's inbound reads it only in a prompt with no `thread`, never in a prompt inside a thread or in a reply (kind 10), and hands it to the core as `InboundMessage.start`; the thread then starts with it over the channel's defaults, which do not change. A `start` that is there and does not read is not run with other settings than the owner chose: the prompt is not handed on and is answered `The bot did not run this prompt.`, as a prompt without text is. A key the reader does not know, in the body or inside `start`, is skipped, and a `settings` key in a prompt of an older app is ignored. A prompt, at the top of a channel or in a thread, can carry `beside: true`: the owner does not want to be asked before it is written beside another thread at work in the same folder. The app writes it while its setting for that question is `No`, and the inbound hands it on as `InboundMessage.beside`, with which the core skips the same-folder hold, a `!command`'s included. Any other value of the key stops the prompt as a `start` that does not read does. A bot older than the key skips it and asks. The check of who sent the prompt is the one every prompt passes before its body is read.


At a stop the daemon waits on `flushed`, which resolves once everything queued so far was taken by the relay or its
signal aborts. At the run's first rest the inbound tells the core each thread left in plan mode
(`ChatInbound.planLost`, [read back](architecture/field-messages.md#a-threads-field-messages)), ahead of any prompt's hand-on;
nothing of it is stored. Then, once in the process whatever incarnation follows, it calls
`ChatInbound.caughtUp`, on which the core takes up what a restart cut.

`ChatProvider.origins(ref)` is the devices whose prompts reached the thread in this process.
`ChatProvider.resume(ref, prompts, origins)` takes the cut prompts up again. It refuses when a
deletion covers one of them, when there is no origin, and when an origin is not active in the owner's
device log as read then. Otherwise it puts the prompts and the origins where a hand-on puts them, so a
later removal or deletion stops the work, and returns `handled(answer)`: with `true` each prompt gets
the empty answer (kind 5) that closes it, under the name the parts of its reply carry, with `false` none.

`ChannelChat.notice` resolves with the name of the line it queued, its first piece's when it is long, and
`ChannelChat.rewrite` queues an edit of that line (kind 11, `re` the line, no thread, content
`{"markdown"}`): the line of a restart is rewritten so by the next start. The app puts the new text in the
line's place, for a bot's edit of its own text alone.

## A removed device

The reading reports a `remove` or a `reset` entry of the device log that takes devices out of the active ones
(`Out` `removed`, with the devices and the entry's position). The inbound acts on it before it hands on another
prompt. A pass reads the log from its start, so it reports the same entry after a restart or a change of the relay's
incarnation, and the bot acts only on a device it had not already seen removed.

- A prompt of a removed device that the bot had not handed on is decided `removed` and answered as not run (kind 7).
  The hand-on checks the sender once more, so a prompt that was waiting on a blob, in the queue or on a stop is
  refused too. The decision is stored, and a later start of an earlier run does not turn it into a cut as it does
  for `unread`.
- A run of a removed device that is waiting in the bot's own queue or is running is cut (kind 6).
- Every thread where the device handed a prompt to the core is stopped and its session closed, with
  `ChatInbound.stop(ref, { quiet: true, close: true })`. The provider then writes one line,
  `Stopped: the device that started it was removed.`, in each thread where a session was stopped. A `reset` that
  removes several devices stops a thread once. A prompt of a device that stays, sent while the thread closes, waits
  for the close and then resumes the thread's session. The removed device leaves the thread's origins once that stop
  returned, so a restart that cuts the removal still marks the thread as its work.

The notice of a prompt not run (kind 7) and of a run cut (kind 6) carries `{"why":"removed"}` as its content when a
removal caused it, and `{}` in every other case, as before. A reader takes the field only when it is the string
`removed` and skips any other value, so a bot and an app of different ages draw the notice as they always did;
`test/protocol/content-vectors/notice-why-content.json` lists the cases. The app draws `Not run: the device that sent
it was removed.` and `Stopped: the device that started it was removed.` where it drew `Not run` and `Interrupted`.

`quiet` leaves out the lines that tell the owner there was nothing to stop, and `close` ends the session even when
it is idle. A request that the app's panel has in flight is not stopped.

## Epochs and history seals

The outbox takes its epoch decisions from the keeper (`src/protocol/keeper.ts`), the function the app runs
too, so the two never disagree. At each rest it asks `startOf` of each channel whether it needs a new epoch: none yet,
closed by the relay, no key held for the current one, 30 days old by the clock the store keeps, or a sender
out of counters (`rollover`, reported by the build). The bot builds the entry, submits it and reads the answer
back; an epoch another device started first is refused at its position, and the bot then answers in that one.

The person's space is a channel of its own (its entry 0 carries a nonce derived from the person). At a rest that
finds none, the bot creates it: entry 0 is a function of the person and this device, so asking again places the
same bytes, and a relay that answers 2 has another device's space. A refusal in the space is never a channel fault:
a message is dropped, an epoch entry is owed again at the next rest, and a fault stored on the space is dropped at
the first rest that names it.

The bot also gives history seals. For each epoch, the current one included, whose key it holds, and each active device of its
owner and the owner's current recovery key, it makes one seal when no seal counts: an epoch entry's seal or a
history seal counts only while the device that made it is not removed. So a device added after an epoch gets
that epoch's key from the bot, and after the owner removes a device the bot seals again what only that device
had sealed. The seals go through `Connection.giveSeal` at each rest. One seal is given at a time, and what is owed is
worked out again after each answer, so a removal read meanwhile stops the seals to that device. A seal
is not given again while its answer is pending; after any answer, or none, it is owed again at the next
rest unless the relay's list of seals, which every pass brings up to date, holds it, and the relay
answers a repeat `accepted`. The bot logs `relay: a history seal was answered with <code>` for any
answer but `accepted`.

## The bot's profile, usage and channel states

What the bot writes about itself and each channel is in [Profile and state](relay-provider-profile.md).

## Pushes to the owner's phones

`Pushes` (`push.ts`) rings the owner's phones for each request the chat writes (`ask`, whatever its type) and for
each mark of a work's end (`workEnded`), once the relay holds the message (`Outbox.landed`), so that the app a tap
opens finds it. It reads what it needs from the sequence and keeps it in memory, so a restart reads it again.

- A phone is an active device of the owner whose latest name message in the person's space holds a `push` field. A
  name message without the field, and a removal, end it. A name message or an arrangement the bot cannot open is
  kept and opened once a history seal brings its key.
- One token is rung once. A phone paired again is a new device with the token of the old one, so among the active
  devices that registered one token the bot rings the one whose registration was written last.
- As the app, `Pushes` takes nothing from a device removed before the message's place in the sequence. What a device
  wrote while it was active keeps its place, so a later arrangement still builds over it.
- `Names.rings` reads the shared toggles: nothing rings while `Notifications` or the event's row is off, or while an
  arrangement waits for its key.
- The words are `src/notification/`'s. The title is the app's. In a thread whose opening prompt mentions this bot it
  is the latest `title` field the bot wrote, or, while none was read, its latest text with `say` `title`. With no
  title, an emptied one included, and in a thread a text opened, it is the first non-blank line of what opened the
  thread: a prompt to this bot or a text, as last rewritten. A thread another bot's prompt opened has none here, so
  its push has no title. A thread whose opening message the bot cannot open when it reads it (no key of its epoch
  yet, as for a bot added after it was written) has no such line, so its push has a title only if the bot gave it
  one. A deletion of a thread or of its channel drops what headed it.
- A file's path is written from the channel's stored folder, and a held message names the thread at work.
- Each phone gets its own envelope, sealed to its push key and signed by the bot (`sealPush`), in a `ring` frame
  with the SHA-256 of the notification's id as collapse id and an expiry of 24 hours. A request's id is the one the
  Mac gives it. Each work's end has an id of its own, which is not the Mac's.

A push waits for the reading to be at rest, so that what the owner changed while the bot was away is read first. A
request is then rung only if it still waits, judged once the inbound side has handled all it has taken
(`Inbound.settled`, a reply whose start is not yet read back included): not once the bot withdrew it, marked it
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

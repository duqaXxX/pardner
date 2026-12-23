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

## A reply

`openReply(onOpenMessage, prompt)` takes the owner's message the reply is for; the core passes it for
every turn of an owner's prompt, `!command` included, and nothing for a report turn. The reply
writes text and the turn's lines. The chat declares `nativeStreaming`, so the core hands the reply each delta of a text. A plain `text` call (no notice, ending, aside or answers) is held; the reply writes what it holds 5 seconds after the first held character (only while the prompt has no answer and the turn has not finished), 1 second after the last held call, and before any other call of the reply (`task`, `finish`, `closeOut`, `settle`, `waitLanded`, a text that is not plain). One chain orders every write of the reply, a flush reading the held text when its turn comes. Before the chat writes anything else into the thread (a request's card, a notice), it flushes the thread's open replies and waits for them, so a question stands below the text that introduces it. When it writes, and while that prompt has no answer, the text becomes parts (kind 4), each at
most 64 KiB of UTF-8 and cut between characters, each naming by `re` the answer the prompt will get;
the text is added to that answer. Text written after the prompt's answer, or by a reply with no
prompt, goes out as texts of the thread (kind 1, "say"), also split at 64 KiB. `rest` draws nothing.

`last` and `overtaken` come from the thread's real order (`src/chat/relay/order.ts`). The chat records each row the app draws at the bottom when it queues it (a part, a line's text, a say, a notice, a tell, a request, a file, a turn-end message that has the work's length, a scheduled run's line, and an answer of the bot's own that has text and no part), and every prompt and text of another sender when it reads it (not the lines another bot writes, which the app draws nowhere). A reply is `last` when its newest row has nothing after it; it is not while it has written nothing. Another sender's rows after a pending row of the bot's land above it, so a row queued and not yet read back stays the newest. Edits, titles, next hints and images are no rows. The outbox tells which rows it dropped (`Outbox.dropped`), which are forgotten when a reply asks and at the next rest; a changed incarnation forgets the rows already read. `overtaken` is true when another reply queued a row after this reply's newest one; the core does not read it.

`showTurnEnd` writes a work's end as one text of its own (kind 1, no `re`, `say` `turn-end`), after whatever the reply still holds and never as part of its answer: its content has the work's length in `markdown`, the session's line in `session` (mode, model, advisor, effort, branch and changes, context, tokens and the folder's last two names, each left out when not known, written by the core's turn-end message formatter), the thread's `settings` and, in a channel whose only member is the owner and for an account the agent reported with no plan, `usage` with `at`, the work's end, and `cost`, the session's estimated cost in US dollars; `usage` is absent otherwise, and never carries the 5-hour and weekly limits, which the app reads from the bot's usage (kind 18). A channel the module has not read yet, or one with a second member, gets no `usage`; no email, plan or account is written, and the cost is also in the `work` field message and the bot's usage (kind 18), and in no `/status` line. The reply keeps the first turn-end message drawn on it: a second call answers true and writes nothing, a lost reply answers false, and a queue that refuses lets the next offer write it. `settings` is `{model, effort, mode, bypass}` (`ThreadSession.settings`) and, while an advisor is set, `advisor`, a text holding the advisor's model name: `model` and `effort` are the values the session uses, `default` or the list's own, `mode` is `normal`, `plan` or `bypass` as in force, and `bypass` is the stored switch that `mode` hides while plan runs. `ThreadChat.tell` writes the same object, in its first piece only, beside the line that answers `/model`, `/effort`, `/bypass-permissions` or `/plan` in a thread (kind 1, `say` `tell`); a refusal carries none, and the app takes it only from a bot's line addressed to its thread. The same lines carry `answers`, an optional field in the first piece too: the id of the owner's message that held the word (the sender's 64 hex digits and then the name's), written for a confirmation, a refusal, a line that says nothing took effect and, alike, the failure line of any word whose handler threw (`wordReport`: a shell command and `/stop` too, not only the settings words) while a session holds the thread; a failure told in the channel names the prompt with `re` and carries none. The app hides the line that confirms a word it sent (the line names that word and its `settings` show the word in force) and draws every other: a refusal, a line that reports another value, a line with no `answers`. A line told for anything else, and one of a bot older than the field, has none. A word typed in a thread that holds no session (`/bypass-permissions` and `/plan` before the thread has one, or a word the agent does not offer) is answered by a text in the channel, not in the thread: it names no word, and carries `re` only when the word was a top-level prompt, so the app draws it as a line of the bot. Vectors in `test/protocol/content-vectors/thread-settings-content.json` and `thread-answers-content.json`. `titleThread` writes the session's title as one text (`say` `title`, `markdown` the title) and a [field message](architecture/field-messages.md#a-threads-field-messages), and keeps the last title written per thread in memory, so the same words are not written again after an idle close; it never calls `keep`, since the root keeps the owner's words. `scheduledRun` (declared as `scheduledRunLine`, and the relay declares no `loopCard`) writes one text (kind 1, no `re`, `say` `run`) with `at`, the run's start in epoch milliseconds, and `markdown` `Running scheduled task`, which an app that does not know `run` draws as it is; the app writes the line with the time in its own zone. `suggestNext` (declared as `nextPromptHint`) writes one text (kind 1, no `re`, `say` `next`) with `next`, the agent's guess at the owner's next prompt cut to 2,000 characters, and no `markdown`: the app reads it for the thread's composer and draws no row. Both write after what the thread's open replies still hold; a refused queue is logged by name and never rejects. The content shapes are in `test/protocol/content-vectors/session-text-content.json`. The app reads the word `footer` for this message too, which a bot of an earlier release wrote.

`image` on a reply (declared as `lineImages`) hands the images a call's result held to the chat, once, after the call's line has its end. For a line the reply wrote, it writes one text (kind 1, no `re`, `say` `image`) with `line`, the hex name of the line's text, and the images as its files, named `image-<n>.<ext>` (`png`, `jpeg`, `gif`, `webp`, else `img`) and each at most `fileLimit`; a larger image is dropped and logged by its size, and so are the images of a call whose line was not written. On the reply's chain it only seals the text and keeps the sealed item aside (`Outbox.queueFile`); the blob files, the puts and the append run beside the chain and nothing waits for them, so a put the relay does not answer holds no later line, `settle` or request. The text is no part of the reply's names: a refused put is logged by the call's id and the image is dropped. An image text whose blob file is gone at a start, or whose put the relay refuses after the append, is dropped whole and logged, where any other message with a file goes without it and says so. The shape is in `test/protocol/content-vectors/session-text-content.json`.

A tool call is a line, written for as long as the reply lives: `task` and `finish` write whatever the
prompt's state, after its answer and after `finish` too, so a task that ends after the turn closes its line
and its end text and card follow where it ended. A reply with no prompt (a scheduled run, a report turn that
opened a reply of its own) writes its lines with no `re`. `task` writes a text (kind 1, `re` the prompt when
there is one, content `say` `task` and
the line) when it first sees a call, and an edit (kind 11, `re` the line's text) when the line's status,
output, model or preview differs from what was last written (the model arrives with an agent's launch result, after the line was first written); `finish` writes an edit for each line it closes that
differs in any field. The line is the core's `TaskUpdate` without `id`, `name` and `folded`, with `startedAt`
in wall-clock milliseconds. A content past the room of a message has its longest field (the preview's body,
the details or the output) cut at a line end with `… +N lines`, a single line past the room between
characters with `…`. A line is not counted in what the reply waits to land, so a line the outbox refuses
never makes the reply unlanded. The name of every line the process writes goes into a set (`Inbound.mine`)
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

The chat declares `fileUpload` and a `fileLimit` of 31,457,280 bytes (30 MB), and has no provider `openFile`.
A line carries `path` when the core's `TaskUpdate` has one; a path over 4096 bytes is left out, never cut.
A prompt whose content has `open: true` and whose header has a thread is a click on a line: it goes through the reader as any
prompt, sets no latest prompt, and is handed to `ChatInbound.openFile` beside the inbound's chain, so a slow read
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

The answer to a word that set a channel's defaults (`ChannelChat.notice`'s fourth argument) adds `"defaults": { "model", "effort", "mode" }` to the first piece in the same way, `mode` being `normal`, `plan` or `bypass`, plan with bypass after it written as `bypass` with `"plan": true` (`wireDefaults` of `src/protocol/bot-state.ts`, so that a reader that does not know `plan` shows bypass), and `advisor` (a text, absent for none) when the agent has an advisor, which a reader refuses when it is not a text or is empty; only the channel state of kind 8 bounds it, to 1 to 128 code points; a refusal has none (vectors: `test/protocol/content-vectors/defaults-content.json`). A prompt that opens a thread can carry a `start` key: the settings the owner chose for that thread alone, in the shape of `defaults` above, plan with bypass written as `bypass` with `"plan": true`. `defaultsOf` and `startOf` of `src/protocol/bot-state.ts` read it (`startOf` is the inverse of `wireDefaults`: it gives the core's `Choice`, plan with `bypass: true`), by the rule of the channel state's `defaults`: `model` 1 to 128 and `effort` 1 to 32 code points, `mode` one of the three, `plan` only beside `bypass`, `advisor` optional and 1 to 128 (vectors: `test/protocol/content-vectors/prompt-start-content.json`). The relay's inbound reads it only in a prompt with no `thread`, never in a prompt inside a thread or in a reply (kind 10), and hands it to the core as `InboundMessage.start`; the thread then starts with it over the channel's defaults, which do not change. A `start` that is there and does not read is not run with other settings than the owner chose: the prompt is not handed on and is answered `The bot did not run this prompt.`, as a prompt without text is. A key the reader does not know, in the body or inside `start`, is skipped, and a `settings` key in a prompt of an older app is ignored. A prompt, at the top of a channel or in a thread, can carry `beside: true`: the owner does not want to be asked before it is written beside another thread at work in the same folder. The app writes it while its setting for that question is `No`, and the inbound hands it on as `InboundMessage.beside`, with which the core skips the same-folder hold, a `!command`'s included. Any other value of the key stops the prompt as a `start` that does not read does. A bot older than the key skips it and asks. The check of who sent the prompt is the one every prompt passes before its body is read.


At a stop the daemon waits on `flushed`, which resolves once everything queued so far was taken by the relay or its
signal aborts. At the run's first rest the inbound tells the core each thread left in plan mode
(`ChatInbound.planLost`, [read back](architecture/field-messages.md#a-threads-field-messages)), ahead of any prompt's hand-on;
nothing of it is stored.

## A removed device

The reading reports a `remove` or a `reset` entry of the device log that takes devices out of the active ones
(`Out` `removed`, with the devices and the entry's position). The inbound acts on it before it hands on another
prompt. A pass reads the log from its start, so it reports the same entry after a restart or a change of the relay's
incarnation, and the bot acts only on a device it had not already seen removed.

- A prompt of a removed device that the bot had not handed on is decided `removed` and answered as not run (kind 7).
  The hand-on checks the sender once more, so a prompt that was waiting on a blob, on the chain or on a stop is
  refused too. The decision is stored, and a later start of an earlier run does not turn it into a cut as it does
  for `unread`.
- A run of a removed device that is waiting in the bot's own queue or is running is cut (kind 6).
- Every thread where the device handed a prompt to the core is stopped and its session closed, with
  `ChatInbound.stop(ref, { quiet: true, close: true })`. The provider then writes one line,
  `Stopped: the device that started it was removed.`, in each thread where a session was stopped. A `reset` that
  removes several devices stops a thread once. A prompt of a device that stays, sent while the thread closes, waits
  for the close and then resumes the thread's session.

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

## The bot's profile

`configuredProfile` reads `PARDNER_BOT_HANDLE` and `PARDNER_BOT_ICON` before the store opens, and a
value that fails stops the start. A configured handle is stricter than what a device takes: NFC, no
character of the categories Cc, Cf, Zl or Zp, and none of the agent's `AgentWords.brand`, compared
without case, spaces, `-`, `_` and `.`; the daemon passes them as `ChatContext.brand`. The default
handle is the host's up to its first dot, then `-<instance>` (`ChatContext.instance`), stripped of
what a profile refuses and cut to 32 code points, or `bot` when nothing is left or it holds a brand.

`ProfileWriter` (`profile.ts`) takes every `Out` after the outbox and the inbound. It reads the
profiles of the sequence (kind 13) with the package's `Profiles`, taken from the person's space alone
(`reading.space()`), and at each rest decides whether to write one in the space's current epoch: only while it holds that epoch's key, when
its newest profile there is absent or differs from what it would write, when the newest of this run's
there is absent or differs too (another copy's profile never counts for this, so two copies of one
bot with two configurations write each change once and come to rest), when no profile of this run
was written into that epoch in the last 60 seconds, when none waits in the outbox, and when no
profile of this run left the outbox without landing (`Outbox.profileDropped`). A write the 60
seconds hold back is made when they end, with what the bot would write then; a change back to what
the run wrote makes none. The account arrives through `ChatProvider.agentAccount` and the agent's
models through `ChatProvider.agentModels`, which the core calls when a session connects and which the
daemon's `ModelWatch` (`src/core/model-watch.ts`) calls once at the start, with the account, from a read
of the agent that sends no prompt (a read that fails is tried again after 5 minutes, then at doubling waits up to 1 hour, while no list is
known, and a list a session told is never replaced by it); until then
a missing account or model list is no difference, and the one written is that of the bot's newest
profile, so a restart never wipes either. The account goes into every profile, since the space is the
owner's alone. While the agent holds no valid login (its read at a session start or in `ModelWatch` says `signedOut`, which `ChatProvider.agentLogin` hands over right after `agentAccount`, or a turn's request fails to authenticate), the account is written with `login: "signed-out"`, carried from the newest profile of any run of this bot that names an account; a bot that never named one writes none. A read that names an account clears the mark. A reader accepts `login` exactly as `signed-out` and refuses the profile for any other value; an older reader skips the field. `ChatProvider.agentLoginEnds` hands over each usage read's account name and login end date; the account is written with an optional `loginEndsAt` (milliseconds, a safe integer of 0 or more) only when its name is the read's, carried from the newest profile while no read of the run gave one, and dropped alone before the account when the codec refuses it. The models are the profile's `models` field: for each entry of the agent's list its
`value`, its display `name`, the `effort` levels when the model takes any, and `default: true` on the
agent's default entry, at most 64 entries in the agent's order; an entry the codec refuses (a value
or a name over 128 code points, a hidden character, more than 16 levels) is left out, so one bad entry
never makes the profile unreadable. Nothing is stored.

The panels the bot serves are the profile's `panels` field: `["files", "github", "issue-templates", "commit", "github-item", "updates", "usage"]` (`PROFILE_PANELS` in
`profile.ts`; `github` covers `/issue` too, which ships with it and has no name of its own; `issue-templates` is the New issue window's read of the repository's templates; `commit` is a commit opened from the panel's list, a value of `panel` that a bot without it never gets asked; `github-item` is an issue or a pull request opened from the panel's lists or from a reference; `updates` is the bot's update state and, with the word `update`, installing the latest, neither taking `about`; `usage` is a read of the account's usage made now, with no `about` either), 8 names at most of 1 to 32 code points, which the app checks before it sends a panel request. A
reader skips a field it does not know, so an older app reads the profile as before, and a bot that learns a
panel writes a new profile, since the newest one differs from what it would write.

The profile's `start` field says that the bot reads a prompt's `start` ([One answer per prompt](#one-answer-per-prompt)). It is written as `true` and only then, after `panels`. A reader refuses the whole profile when the key is there and is not `true` (`false`, a number, a text, `null`), as for any known field; an absent key reads as a bot that does not read `start`, and a reader that does not know the key skips it. The app lets its owner choose a new thread's settings only for a bot that says so (vectors: `test/protocol/vectors/profile.json`).

The version is the profile's `version` field (`0.17.0` or `1.0.0-rc.1`, 3 numbers and an optional pre-release, at most 64
characters) and the build its `build` field (7 to 40 lowercase hex digits). The module takes the version from the package's
`package.json` and the build from `dist/build.json`, read once at the start: `prepack` writes that file, `{"commit": "<short
commit>"}`, the commit at HEAD when the pack runs in a git checkout (edits not yet committed are not shown, and a folder inside another repository is none), and
`.github/scripts/npm-package.mjs` leaves it out of the release package, so a bot that sends a `build` runs a pack from a
checkout and one from the registry sends none; a run from the sources has no `dist` and sends none. The codec has its own rule
for each, so the protocol package imports nothing outside itself; a reader refuses a profile whose `version` or `build` it
refuses, and the writer leaves out one the codec refuses (`readableVersion`, `readableBuild`), so a bad one never costs the bot
its models, folders and panels. A bot older than the fields sends neither. A new version is a new profile.

The folders are the profile's `folders` field, with `root` beside it (the resolved `ALLOWED_ROOT` the paths are relative to, 1 to 1,024 code points, written exactly when `folders` is, so a list carried over a failed scan keeps the root it was listed under; a bot older than the field writes none, and a reader refuses a `root` that comes without `folders`), for the app's folder list: the folders under
`ALLOWED_ROOT` that Claude Code trusts, to three levels, never inside a git repository, as paths
relative to the root (the root itself is not listed), in case-insensitive alphabetical order (ties by
code point), at most 500 and at most 256 KB as JSON, cut at the end of the sorted list; a path the
codec refuses (a control character, an empty or `..` part) is left out before the 500 are counted
(the provider tells the scan its limit and its test of a path, `ChatProvider.agentFolderRules`). The daemon's folder watch (`src/core/folder-watch.ts`)
tells them through `ChatProvider.agentFolders`: a scan at the start, which the run's first profile
waits for, for a minute at most (a scan that hangs holds back the bot's name and models no longer), and another a few seconds after a change under the root (a recursive `fs.watch`) or to the
record of trust (a watch on its directory, filtered on its name, which survives the record being
replaced by a rename); a rewrite of the record that leaves the agent's fingerprint of its trusted set
as it was starts no scan, since the agent rewrites it for its own reasons and a scan re-checks the
trust of every folder. A change deeper than three levels, in a hidden folder or inside a git
repository starts no scan, nor does a file written under the root, an editor's temporary file or a
deleted file: a path that is gone, or is no folder now, counts only if the last scan saw a folder
there, so a listed folder deleted, or replaced by a link or a file, does start one, and so does a
`.git` that appears or goes in a folder of the list. A burst of changes is one scan. A watch that could
not open is tried again a minute later (a record whose directory is not there is not read again until
it is). Stopping the daemon ends a scan between two folders of its walk or two batches of trust
checks, and one that waits for the agent's fingerprint starts none. A root that cannot be read is told as
unknown: the profile keeps the list it had and the watch tries again a minute later. A list that does
not differ from the newest profile's writes nothing, so a restart with the same tree writes none.

At start the outbox drops a profile it holds that is not built yet: built now it would count as this
run's and hold a changed name or a newly learned account back for the 60 seconds, so the writer decides
again. The outbox drops a profile the relay refuses (result 1) with `relay: the relay refused the bot's
profile`, and the channel goes on: a relay of an earlier version does not know the kind. At rest
the writer logs `relay: another process is writing as this bot` once, when a profile of another run
is placed after one of this run's, and at its first rest `relay: another bot of this owner is also
named <name>` for another active bot whose profile holds its name.

## The bot's usage and each channel's state

`BotStateWriters` (`bot-state.ts`) writes two kinds beside the profile: kind 18 on the profile's rule, kind 8 at every change. Kind 18
is the bot's usage, into the person's space: `at`, the `session` and `week` limits as the app
draws them (`percent` and `resetsAt`), and a `cost` only for an account with no plan: the latest
estimate a turn's end carried, the number the turn-end message carries, so such an account gets a usage with
a cost and no limit, its `at` being when the cost was noted. Kind 8 is a
channel's state, into each channel the bot is bound in, and into one whose folder it removed with `/unbind`: the bound `folder` (the last one, for a channel with none), the bind check's word
(`usable`, `untrusted`, `missing` or `unreadable`), the channel's `defaults` (model, effort, mode, `plan: true` beside the mode `bypass` for plan with bypass after it, and `advisor` when one is set) and
`working`, the roots (sender and name) of the threads where the agent works beyond what a prompt's
own turn says (a background task that lives, a task that ended and waits for the turn that reports it, or a turn it started itself), at most 64. A channel whose folder was removed carries `unbound: true`, written only then and after `working`, with the last folder and its check; a JSON boolean is the only value a reader takes (`1` and `0` refuse the item), and a reader that does not know the field shows the bot as bound. The core gives the writers a
source through the optional `ChatProvider.botState` (`BotStateSource`: `usage`, `channels`, and
`channel`, which hands a channel's state over in the step that read its stored folder) and tells
them when a bind, an `/unbind`, a defaults word, a usage read or a thread's work may have changed something.

A writer decides at each rest and at each such word. It writes when what it would write differs from
the newest item of its kind in the place (the space, or the channel) and from the newest of this
run's, with at most one item of a kind waiting in a channel's outbox: what changes meanwhile is
decided again when that item is read back. A channel's state has no interval, so a thread's work
shows and goes as it happens. The usage has one: none while this run wrote one in the last 60
seconds of the epoch, and a write the minute holds back is made when it ends, with the usage of
that moment. A usage whose `at` alone changed is no difference. Nothing is stored: a restart, or a store gone back, writes one again at
worst. The folder is checked again at the run's start, when the relay's incarnation changed and at a
bind; between those the check's last word stands, and a bind's request to check stands for its
channel until a decision takes it, though it was told while the reading was between an item and its
head. A store that rejects a write is asked again once at the next tick, then once a minute, with one
line for each attempt of the minutes: `relay: the store did not write the bot's usage` or `a channel's
state`, and the error's name.

Each field is cut to what the codec reads, as the profile's folder list is: a limit or a cost that
does not read is left out, a model or an effort that does not is `default`, a root that does not is
left out. What cannot be cut stops that item alone, with one line for the kind and channel,
`relay: the bot's usage is not written: its date does not read` or `relay: a channel's state is not
written: its folder does not read` and the first eight digits of the channel; the other items go on.

The outbox drops a usage or a state not built yet at start, as it does a profile. A relay that
refuses a usage (result 1) is logged as `relay: the relay refused the bot's usage` and the run writes
no other; a refused state is logged as `relay: the relay refused a channel's state` and stops that
channel's writer alone. Neither is a fault of the channel.

## A start that cannot dial

A put-back or a fault the store holds is final: the bot would never dial. The start refuses with
`the relay must be recreated: it was put back from an older copy or is at fault, and the bot dials it
no more; once it is, move the instance's .env away, then run setup again`. A `RELAY_ADDRESS` that
is not `host:port` stops the start too, with the setup's own wording.

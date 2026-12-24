# Architecture: configuration and state

Back to [Architecture](../architecture.md).

The sections of this page:

- [Configuration](#configuration)
- [State and the single-instance lock](#state-and-the-single-instance-lock)

## Configuration

`config.loadConfig` reads the `.env` of the instance's configuration folder without copying anything
into the process environment. It refuses a file that is not a regular file, belongs to another user, or grants any
permission to group or others. The ownership and the mode are not checked on Windows.
[setup.md](../setup.md) lists the variables.

Several daemons may run on one machine, one per instance (`src/core/instance.ts`). An instance is a
name, or none for the default instance, and everything that is its own derives from the name by one
rule on every system: its configuration folder (`instance.configDirOf`: `~/.config/pardner`, or
`~/.config/pardner-<name>`), the scratch folder handed to the chat in `ChatContext.scratchDir`
(`instance.scratchDirOf`: `$TMPDIR/pardner`, or `$TMPDIR/pardner-<name>`), and, on macOS, the
LaunchAgent's label, plist and log (`launchd.labelOf`, `launchd.plistPath`, `launchd.logPath`). A
name is 1 to 32 characters of `a-z`, `0-9` and `-`, starting with a letter or a digit, and
`default` and `pardner` are refused (`instance.parseInstanceName`: the first would read as the
default instance, the second would share its log); the length keeps the lock socket's path inside
`sun_path`. The command line (`src/cli.ts`) takes the name from `--instance`, else from
`PARDNER_INSTANCE`; it is the only reader of that variable, and the host layer, which imports
nothing of the core, receives the name as a string. `daemon.run` takes the instance and derives the
two folders from it; `RunOptions.configDir` and `RunOptions.scratchDir` replace them in a test.
It also writes the name to `PARDNER_INSTANCE` in its own environment, and removes the variable for
the default instance (`RunOptions.environment` replaces `process.env` in a test): the sessions
inherit that environment, so a `pardner` command one runs is about its own instance.
`state.json` is the same for every instance, in its own folder.

`PARDNER_AGENT` names the agent, a key of the registry
(`registry.REGISTRY`, the one file outside the two modules that names them). Absent, it means the
registry's `defaults`. The chat is not named: the registry holds one. A name the registry does not hold stops the start with a `ConfigError` that
lists the valid ones. Each module names the variables it reads (`required` and `optional` on its
entry), and `config.loadConfig` hands it their values when it is built (`Config.agentVariables`,
`Config.chatVariables`); a required one that is missing stops the start. What a value must look like
is the module's to check when it is built, before it calls the chat or the agent (the relay chat
refuses a `RELAY_ADDRESS` that is not `host:port`).

The file is parsed by Node's `util.parseEnv`, after a leading byte order mark is removed.
`config.expandEnv` then expands `${NAME}` and `${NAME:-default}` in every value, quoted or not. A
name resolves from the values the file defines above it, else from the process environment, where a
variable set to nothing counts as set, else to its default, else to nothing. An expanded value is
not expanded again, and `$NAME` without braces stays as written. A value is trimmed, and a variable
left empty counts as missing. A `PARDNER_SHELL` the file wrote that expands to nothing is not read as missing: it is refused, since a missing one means on. `ALLOWED_ROOT` takes a leading `~` as the home directory and must then be
absolute (`config.loadConfig` refuses a relative path, which `paths.resolvePath` would read from
the working directory); it is stored with its symlinks resolved and must be a directory. The two modules' variables are non-enumerable
fields of the `Config`, and each holds only non-enumerable properties, so a log line or a
`JSON.stringify` of either never shows a token.

## State and the single-instance lock

`StateStore` (in `state`) keeps, for each channel, its directory and, for each of its threads,
the folder it was opened in, its Claude Code session id, its bypass choice (on, off, or never
chosen), the effort level set with `/effort`, the advisor set with `/advisor` (`advisor`, written only while one is set, so that a restart passes it at the start) and `ended`, the status of its root once it is done or
in error (cleared when the root turns working or waiting again; read only by the session index), the cut of a rewind no prompt has followed yet (`pending_cut`: the prompt's id and the agent's token), what a restart cut of the thread's work (`restart`, written only when set: the background tasks counted by kind, the ids of the cut prompts, the devices whose prompts made the thread work as words the chat gives, and, for a session in plan mode, the bypass that waited for the approval), the terminals the owner chose **Send here** for (`terminals_allowed`: ids of the agent's processes, which hold the start time besides the pid so that a reused pid is another terminal; written only when some are set, replaced at each answer, cleared when the thread's session id changes, and gone with the thread), whether the session's title was given to the chat to hold apart from the thread's messages (`title_published`: a flag, written only when true and kept when the session id changes; a start gives the title of a thread without it), what the thread starts with when the owner chose it with the message that opened it (`start`: `model`, `effort`, `mode` and, beside plan, `bypass: true`, and `advisor` while one is set, as a channel's `defaults` are written; kept until the thread's first session id is stored, so that a message sent after a hold's Cancel, a stop or a restart still starts the thread with it, and removed then, and with the thread when it is pruned), the text of its root as the owner wrote it, kept when the root is replaced by the session's title (`root_prompt`), and for a thread `/fork` opened the session its own is a copy of and when the copy was made (`fork_of`, `session_id` and `at`, written only when set; a copy made with no prompt adds `ran` and `named`, each written only while false: no turn has started in it, and its first message has not named it), in
`state.json` in the instance's configuration folder (version 3, which names the agent
and the chat that wrote the file). `bypass` is `true` for on and `false` for not on; an
explicit off also writes `bypass_off: true`, and a thread with `bypass` false and no `bypass_off`
has never chosen. A reader that does not know `bypass_off` takes an off as not on. `/unbind` removes a channel's folder: the record keeps the last folder in `directory` and gains `unbound: true`, which `bind` clears; a thread keeps its own folder, and `openThread` refuses a new thread for a channel with no folder (`ChannelRecord.directory` is `null` in memory, `last` the folder it had). An older daemon ignores the flag, reads the channel as bound to its last folder, and drops the flag at its first write. The file also holds, beside `channels`, `update_notice`: the version of an update the owner was last told of (`StateStore.updateNotice`, `StateStore.setUpdateNotice`). It is written only once one was told, and a reader that does not know it ignores it, which is why the file stays at version 3. A second such key, `restart_notice` (`StateStore.restartNotice`, `StateStore.setRestartNotice`, `StateStore.clearRestartNotice`), holds `channel`, `message` and `version` of the message a restart asked from a channel leaves to rewrite (`version` is null for a plain restart, else the version an update asked for). It is written before the stop is asked and removed by the next start whatever the outcome; one that is not whole reads as absent. `restart_card` (`StateStore.restartCard`, `StateStore.setRestartCard`, `StateStore.clearRestartCard`) holds `channel`, `thread` and `message` of the card of the question before a restart while it is open: the repair at the next start removes the message a process left when it ended, in a thread that may have no entry here. `waiting_pid` (`StateStore.waitingPid`, `StateStore.setWaitingPid`) is the process id of the daemon whose stop waits for its work, written at its first `SIGTERM` and cleared at the next start; `pardner service restart` and `pardner update` compare it with the id of the process that runs. Every change is
written to a temporary file beside it, synced, and renamed over it, so a crash leaves either the old
file or the new one; the directory is synced after the rename. A file that cannot be read, or has an
unknown version, stops the daemon with a `StateError` instead of being replaced, and so does a
version 3 file written for another agent or another chat than the ones selected: a session id and a
thread's name mean nothing to others, and the message names both pairs. A file with version 1 or 2, or with
no version, was written by an older version before the relay chat: the daemon reads version 3 alone, refuses it the same
way with a message that says to move the file aside, and never converts, deletes or rewrites it.

Each thread also carries three fields for crash repair, ids only, never message content:

- `open_replies`: the id of every message of a reply that a crash would leave
  unfinished. More than
  one can be open at once, since a background task's own reply can outlive the turn that started it.
  Each `ReplySink` owns the entries of its own messages (ReplySink.retrack): one is added the
  moment a message is written whose stream is open, whose card still runs, or that is the reply's
  last while its end has not landed, and removed once nothing of it is left for a repair to close.
  The sink reports each change through the callback `ThreadChat.openReply` was given, and the
  session writes it (`StateStore.replaceOpenReply`).
- `requests`: the id of every approval, question, same-folder hold and shell confirmation
  message still carrying buttons (added on post, removed on delete or answer), and `request_kinds`,
  one word for each id: `approval`, `question`, `hold` or `shell` (a word, never the
  content; `setup`, the form an older daemon asked, is still read and withdrawn like an entry with no
  kind). The repair reads the word
  to tell a request that stands for a turn from one that waits before the owner's message is sent.
  An entry written before the kinds existed has none and is read as a request to delete.
- `status`: the root's status while it is ⏳ or ✋ (cleared once ✅ or ❌ is requested). The session
  asks the chat for a status by one of four words (`SessionStatus`), and the file keeps that word:
  `working`, `waiting`, `done` or `error`, whatever the chat draws it as.

All three are optional: a file without them reads as "nothing open", and a reader that
does not know them ignores them, so they did not change the version. A graceful close (`ThreadSession.close`)
clears all three for its thread once it is done, whatever the fields looked like partway through
(`StateStore.clearRepair`). The exception is a close that could not land a reply's end in the chat: the
open replies and the status stay, with `ended` set to ❌, so the next start's repair closes the reply
and says so. Otherwise only a crash leaves them set.

The writes of these fields are best-effort: a write that fails (a folder that cannot be
written, a full disk) is caught, logged as one line naming the error and no content, and the
session goes on. `ThreadSession` does that for the status (`ThreadSession.recordStatus`, which
every change of the status goes through, from `ThreadSession.setStatus`), for the
requests and for the clearing at a close; the reply sink does it for the open replies. So a
prompt still reaches the agent, a permission request is still posted and a close still ends.
`StateStore` keeps its map ahead of the file after a failed write, until a write succeeds; a
crash in that time leaves repair less to find.

On start, before the chat's connection opens, `repair.repair` (a flow of the core, over the chat
seam) repairs every thread `state.json` still shows as left open, in this way:

- an open reply is ended where it stands with `texts.STOPPED_BEFORE_ANSWER` (`ThreadChat.endReply`);
- a request is withdrawn (`ThreadChat.withdraw`), or, when it is a question or an approval of a
  thread with no open reply, rewritten into the same stopped line (`ThreadChat.rewrite`, an edit
  that notifies nobody), so the thread does not show the owner's message alone;
- a root left working or waiting gets the error status, only where the chat has `rootStatus`;
- an entry is cleared when its repair was made or the chat said its message is gone, and stays
  when the chat did not make it: the next start asks again, for as long as the thread is in
  `state.json`;
- one thread's failure, or a failed `state.json` write, is logged and does not stop the others.

Which request is rewritten and which withdrawn, the one-line limit per thread, and what a status
the chat did not show keeps in the file are in the doc comment of `repair.repair`.

`ThreadChat.endReply` ends a reply's message where it stands, `withdraw` removes a request's
message and `showStatus` draws the status through the path a live session uses. Each answers false
when the chat did not do it and the message is still there, and true when the message is gone, which
counts as done; a message that cannot be read back is left as it is. 

`lock.singleInstance` takes the lock of the instance's configuration folder by the mechanism of the
platform, and a second process of the same instance fails to start with `AlreadyRunning`. Two
instances have two folders, so they hold two locks and run side by side. macOS is the only supported host.

A second lock keeps two instances from dialling the relay as the same bot device: two daemons on
one identity would both act on what the relay sends it, and an `.env` copied for a new instance
with the old key in it would do it with no error. After the
chat is built and before it starts, `daemon.run` takes `lock.chatIdentityLocks` on
`ChatProvider.identities`, a list of strings opaque to the core, each stable for one pairing (the relay chat's is the bot's device). A copied `.env` that
keeps a credential collides on its key. Each lock is the same mechanism of the platform
(`lock.singleInstance`, table below) on the folder `lock.identityDirectory` names:
`~/.config/pardner_identities/` and the first 16 hexadecimal digits of the SHA-256 of the key,
created at mode `700`. The keys are taken in order, and a refusal releases the ones already taken. The underscore keeps it apart from
every instance's folder, since an instance name cannot hold one. Another process holding it fails
the start with `lock.ChatIdentityTaken`, whose message tells it from the instance lock's:
`another pardner instance is connected to this chat identity (lock on <folder>): give each instance
its own chat identity`. It is released at the end of the shutdown, with the instance lock. `RunOptions.home`
replaces the home folder in a test.

| Platform | The lock | Its limits |
|---|---|---|
| macOS | the configuration directory itself, opened with `O_EXLOCK` and `O_NONBLOCK`: the exclusive lock `flock` takes, held by the open directory | none stated: it adds no file, the kernel releases it when the holder exits, a killed one included, and removing or renaming a file in the directory changes nothing |
| Linux | a listening Unix socket `lock.sock` in the directory (`lock.socketLock`), with a claim file beside it, the socket's name plus `.claim`, created exclusively around every start, so that two starters never both replace a socket a dead process left. A socket that refuses a connection is stale and is replaced; one that accepts is a live holder | removing `lock.sock` under a live holder lets a second start in, since the new socket is another file; a claim file left behind blocks a start for at most `lock.CLAIM_STALE_MS`; the socket's path must fit a Unix socket address (107 bytes) |
| Windows | a named pipe whose name is derived from the directory's real path; the system drops it with its process and refuses a second one of the same name | none stated; no claim file is involved |

Node's `fs.constants` does not export `O_EXLOCK`, so `lock` passes its number, `0x20`, as
`sys/fcntl.h` of the macOS SDK defines it. Measured on macOS on 2026-10-10, on Node 22 and 26: the
open conflicts in both directions with a `flock(LOCK_EX | LOCK_NB)` another process holds on the
same directory, and fails with `EAGAIN`.

### Cleaning `state.json`

`cleanup.clean` runs on start, then every `cleanup.CLEAN_EVERY_SECONDS` (`daemon.cleanEvery`), and
when the owner asks for it (a session index's Refresh, through `CorePort.cleanup`). All three go
through `cleanup.Cleanups.request`: one pass runs at a time, requests made while one runs share the
single pass that follows, and nothing starts once a stop has begun (`sessions.draining` or a
signal). A pass caught by a stop asks about no further channel (`cleanup.forgetGoneChannels`),
forgets nothing and does not prune, and the shutdown waits for it (`Cleanups.settled`) before the
chat stops. It removes only what an answer makes certain:

- `cleanup.forgetGoneChannels` asks about each bound channel through the lookup it is given
  (`ChatProvider.channelState`), which answers `gone`, `there` or `no answer`
  (`seam.Presence`; a lookup that rejects counts as `no answer`, and the log names the
  reason), and removes, with `StateStore.removeChannel`, each one that is `gone`, threads included.
  When the chat finds none of the bound
  channels (a channel it gave no answer about is not one it found), nothing is removed and a warning
  says so:
  that is what a credential of another tenant of the chat looks like.
- `cleanup.forgetGoneThreads` then asks about each thread of the channels `forgetGoneChannels`
  found in the same pass (`ChatProvider.threadState`, answering as `channelState` does) and
  removes, with `StateStore.removeThread`, each one that is `gone`: its first message no longer
  exists, and its session shows in `/resume` again because no thread holds it. A channel that gave
  no answer or was just forgotten has none of its threads asked about, and a thread with a live
  session is kept.
- `StateStore.prune` then drops a no-session thread that the chat (`ChatProvider.openedAt`) says
  was opened more than a day ago; one it cannot date is kept. A thread with a session id is never
  dropped here, whether or not the agent still lists the session (#148): its messages remain in the
  chat, and the session index lists it from `state.json` as `Session <id>`, with Delete. The pass
  does not read the agent's session lists. It returns each thread removed with its reason, and
  the pass logs one line per thread (`pruned thread <channel>/<thread>: ...`, ids only).

A pass leaves alone every thread and channel with a live session object
(`SessionManager.liveThreads`), which a stop would otherwise close under the pass; the next pass takes them
once the session has closed. `clean` never throws: a pass that fails is logged and the next one
tries again.

### A first message deleted by hand

The cleanup finds such a thread at its next pass; a chat that is told when it happens says so at
once through `ChatInbound.rootGone(ref)`. The provider alone checks that the event is from the
owner's own tenant of the chat, that the ref is a thread `state.json` keeps, and that the deleted message was
the owner's (the event names its author and not who deleted it); a reply's deletion, a root the
core does not keep and a root someone else wrote never reach the call, and the core checks nothing
again. The core (`flows/gone.rootGone`)
does what a thread delete does without touching the chat: it holds the thread (`SessionManager.hold`, which refuses a thread
already held or in use, so a caller that gets false took no hold and frees none), closes the idle
session (`closeHeld`), removes the entry with `StateStore.removeThread`, and frees the hold it
took. A thread already held by a delete under way is
left to that delete, which removes the entry and frees its own hold; the event is that delete's own
deletion coming back. A thread whose turn is running (`hold` answers false) is left as it is,
with one log line: the cleanup forgets it at its next pass, within 6 hours, since it finds the root
gone. After a stop the call does the same. A root the chat reads back as a tombstone of its deleted
message is refused for good by the provider's root edit, so a turn that ends after the deletion
neither stores the tombstone's text as the prompt nor edits it ). Nothing the daemon wrote in the thread is deleted.

### When a thread leaves `state.json`

A thread's entry is removed in the cases below, and in the daemon's own code no other removes one
(`StateStore.removeThread`, `removeChannel` and `prune` are called from `cleanup.ts`, `flows/gone.ts` and
`flows/deleted.ts` alone). Beside them `CorePort` hands a chat that declares `threadDelete`
`StateStore.removeThread` (`ThreadsState` in `src/core/port/threads.ts`), for a delete the provider itself
carries out; the relay chat declares `threadDelete` false, so it removes none that way. An idle close,
`/stop` and a restart keep it.

| Case | What removes it | Described in |
|---|---|---|
| The chat no longer has its channel | `cleanup.forgetGoneChannels`, which removes the channel with all its threads | "Cleaning `state.json`" |
| The chat no longer has its first message, found at a pass | `cleanup.forgetGoneThreads`, with `StateStore.removeThread` | "Cleaning `state.json`" |
| It has no session and was opened more than a day ago | `StateStore.prune`, at every pass of the cleaning | "Cleaning `state.json`" |
| The chat tells that the owner deleted the first message | `flows/gone.rootGone` (`ChatInbound.rootGone`), once the idle session is closed | "A first message deleted by hand" |
| The chat tells that the owner deleted a thread or a channel | `flows/deleted.deleted` (`ChatInbound.deleted`): `StateStore.removeThread` for each thread of `Gone.threads` whose session closed, `StateStore.removeChannel` for each channel of `Gone.channels` with no failed close (a thread that closed in a channel with a failed close is removed alone) | `src/core/flows/deleted.ts` |

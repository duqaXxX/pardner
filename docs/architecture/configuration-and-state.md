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
in error (cleared when the root turns working or waiting again; read by the channel's `/status`, by `threadsAtWork` and by the crash repair), the cut of a rewind no prompt has followed yet (`pending_cut`: the prompt's id and the agent's token), what its sessions did on git (`register`, [below](#the-register-of-a-thread)), what a restart cut of the thread's work (`restart`, written only when set: the background tasks counted by kind, the ids of the cut prompts, the devices whose prompts made the thread work as words the chat gives, and, for a session in plan mode, the bypass that waited for the approval), the terminals the owner chose **Send here** for (`terminals_allowed`: ids of the agent's processes, which hold the start time besides the pid so that a reused pid is another terminal; written only when some are set, replaced at each answer, cleared when the thread's session id changes, and gone with the thread), whether the session's title was given to the chat to hold apart from the thread's messages (`title_published`: a flag, written only when true and kept when the session id changes; a start gives the title of a thread without it), what the thread starts with when the owner chose it with the message that opened it (`start`: `model`, `effort`, `mode` and, beside plan, `bypass: true`, and `advisor` while one is set, as a channel's `defaults` are written; kept until the thread's first session id is stored, so that a message sent after a hold's Cancel, a stop or a restart still starts the thread with it, and removed then, and with the thread when it is pruned), the text of its root as the owner wrote it, kept when the root is replaced by the session's title (`root_prompt`), and for a thread `/fork` opened the session its own is a copy of and when the copy was made (`fork_of`, `session_id` and `at`, written only when set; a copy made with no prompt adds `ran` and `named`, each written only while false: no turn has started in it, and its first message has not named it), in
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
- work the crash cut that no restart takes up is told ended ([the mark of a work's
  end](turn-end.md#the-mark-of-a-works-end));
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

`cleanup.clean` runs on start, then every `cleanup.CLEAN_EVERY_SECONDS` (`daemon.cleanEvery`).
The start's pass ends before the schedule begins and the schedule waits for each of its own, so two
passes never run at once. No pass starts once a stop has begun (`sessions.draining` or a
signal). A pass caught by a stop asks about no further channel (`cleanup.forgetGoneChannels`),
forgets nothing and does not prune, and the shutdown waits for it before the chat stops. It removes
only what an answer makes certain:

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
  chat. The pass does not read the agent's session lists. It returns each thread removed with its reason, and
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
does what a thread delete does without touching the chat: it holds the thread (`SessionManager.holdGone`, which refuses a thread
already held or in use, the owner's question of a same-folder hold aside, so a caller that gets false took no hold and frees none), closes the idle
session (`closeHeld`), removes the entry with `StateStore.removeThread`, and frees the hold it
took. A thread already held by a delete under way is
left to that delete, which removes the entry and frees its own hold; the event is that delete's own
deletion coming back. A thread whose turn is running (`holdGone` answers false) is left as it is,
with one log line: the cleanup forgets it at its next pass, within 6 hours, since it finds the root
gone. After a stop the call does the same. A root the chat reads back as a tombstone of its deleted
message is refused for good by the provider's root edit, so a turn that ends after the deletion
neither stores the tombstone's text as the prompt nor edits it ). Nothing the daemon wrote in the thread is deleted.

### When a thread leaves `state.json`

A thread's entry is removed in the cases below, and in the daemon's own code no other removes one
(`StateStore.removeThread`, `removeChannel` and `prune` are called from `cleanup.ts`, `flows/gone.ts` and
`flows/deleted.ts` alone). An idle close, `/stop` and a restart keep it.

| Case | What removes it | Described in |
|---|---|---|
| The chat no longer has its channel | `cleanup.forgetGoneChannels`, which removes the channel with all its threads | "Cleaning `state.json`" |
| The chat no longer has its first message, found at a pass | `cleanup.forgetGoneThreads`, with `StateStore.removeThread` | "Cleaning `state.json`" |
| It has no session and was opened more than a day ago | `StateStore.prune`, at every pass of the cleaning | "Cleaning `state.json`" |
| The chat tells that the owner deleted the first message | `flows/gone.rootGone` (`ChatInbound.rootGone`), once the idle session is closed | "A first message deleted by hand" |
| The chat tells that the owner deleted a thread or a channel | `flows/deleted.deleted` (`ChatInbound.deleted`): `StateStore.removeThread` for each thread of `Gone.threads` whose session closed, `StateStore.removeChannel` for each channel of `Gone.channels` with no failed close (a thread that closed in a channel with a failed close is removed alone) | `src/core/flows/deleted.ts` |

## The register of a thread

A thread's entry holds `register` (`work/register.ts` in the core) once its sessions made a commit
or wrote on a code host. For each repository it keeps the folder of its main checkout and the
`place` (host and path) its `origin` names (absent with no `origin`, with one that names no host, or
with a remote helper's `<helper>::<address>`). For each commit it keeps the hash, branch, time in
seconds, whether it is pushed, `held: false` once no branch holds it, and `change`, the number of
its change request. These are references alone: no commit subject, title, address, command text or
output. A thread keeps the newest 100 commits, those no branch holds dropped first (a commit of a
merged change request counts as held), and `total` counts all of them. A thread `/fork` opens
starts with none, a rewind keeps them, and they leave with the thread. [What the chat is
told](#what-the-chat-is-told) says how the register reaches the app (issue #709).

A repository's `items` are the change requests and issues the thread worked on. A repository known
only by what a command named (`gh issue close 5 -R owner/other`) has no `folder` and no commit.

| Key of an item | What it holds |
|---|---|
| `kind`, `number` | `change` or `issue`, and the number |
| `did` | what the thread's commands did to it, each once: `opened`, `edited`, `commented`, `reviewed`, `made ready`, `closed`, `reopened`, `merged`, `transferred`, `deleted` |
| `open` | whether the host last said it is open; an item not answered for yet is open unless deleted |
| `merged` | present on a merged change request |
| `unchecked` | a `merged`, `closed` or `reopened` a command said that no read has checked yet |
| `touched` | when the thread last did something to it, pushed to it or found it by a branch, in seconds |
| `event_at` | when it was last pushed to, opened, reopened, made ready or found by a branch, in seconds |

A thread keeps the 50 items last touched, and `items_total` counts all of them; `issues_dropped` counts the
issues among those that left. While the reads of its items fail, the repository has `stale`: the time
of the last read that gave them, or `null` when the bot has none since its start. The next read that
gives an open item of it, or one with a claim unchecked, takes the mark away, and so does the loss of
the last such item (deleted, or past the 50 kept). A read of a closed item's title, or of a merged
request for its commits, leaves it.

### The thread's mark

Git itself says which commits are a thread's. Each thread has a Unix socket, and the shell commands
of its sessions and its `!` commands carry the variables of git's
[Trace2](https://git-scm.com/docs/api-trace2): `GIT_TRACE2_EVENT=af_unix:stream:<socket>`, the
smallest event stream, no warning when nobody listens, and names that match nothing for the two
settings that would send values. Every git process they start, from a script too, reports to that
socket. At start the daemon removes from its own environment every `GIT_TRACE2_*`, and a
`CLAUDE_ENV_FILE` that names a thread's script, as a bot started from a thread's shell inherits.

The sockets are in `trace/` of the instance's configuration folder, mode 700, or in
`/tmp/pardner-<hash>` when that path is too long for a socket. The daemon marks no thread, and logs
it, when the folder is not its own account's alone. A socket's name derives from the thread, so a
process that outlives a restart reports to no other one. A socket whose file was removed or
replaced listens again when the thread is next marked (a session's start, a `!` command). At its
start the daemon empties `trace/` and `shell/` of what an earlier run left. A worker thread reads
the sockets (`work/trace-worker.ts`), since git's write waits for its reader; a failed one is
replaced and listens again. Of each process it keeps the command and those above it, the work tree,
the start, the end and the exit code, and drops the arguments and error messages as it reads them.
A command can write to its thread's socket, so the stream is input: what it makes the reader throw
ends that connection alone, at most 64 children of a process are kept, and a process with a work
tree longer than a path can be, or with no start or end time, is not read.

The core hands the variables to the agent as `StartOptions.shellVariables`. The Claude module
writes them to a script in `shell/` of the configuration folder and names it in `CLAUDE_ENV_FILE`
through the `env` of the session's settings overlay; the script first runs the `CLAUDE_ENV_FILE`
of your settings files, else the one the daemon inherited. A managed setting that names `CLAUDE_ENV_FILE` wins,
and the module logs that the thread's commits will not be seen. The overlay also adds the socket to
`sandbox.network.allowUnixSockets`, which adds up with your own entries, and says nothing else of
the sandbox.

### What is read

| The process's command | What the daemon reads |
|---|---|
| `commit`, `merge`, `pull`, `rebase`, `cherry-pick`, `revert`, `am` | the new commits of its work tree, then what still stands and what is pushed |
| `push`, `fetch`, `branch`, `reset`, `switch`, `checkout`, `update-ref` | what still stands and what is pushed |
| `remote` that writes, `init`, `clone` | nothing in git: the chat checks the channel's repository again (`channelChanged(channel, true)`), with one check of a channel running at most and one waiting |

Every other command starts nothing. A work tree is read when the agent trusts it, and a repository
with no `origin` only for a thread of a channel it is the own one of. What concerns the whole
repository (its `origin`, its branches) is asked of its main checkout, so that a linked worktree
removed before it is read loses its own commits alone. An `origin` that could not be read, unlike
one that is not there, fails the reading, and the stored `place` stays. In it (`WorkRecorder`):

- `git reflog show` gives the entries of the work tree's `HEAD` whose time is between the process's
  start and end, in whole seconds, that made a commit: `commit`, `cherry-pick`, `revert`, `am`, a
  merge commit, or a step of a rebase. An `am --abort` and a `cherry-pick --ff` that only moved
  make none.
- A `commit` process takes one, the first: the oldest whose action is `commit` or whose step is
  `(continue)` or `(reword)`, else the oldest of its own command's. It takes none when it failed, or
  was killed while a hook, the editor or the signing program it waits for before writing ran. Any
  other command takes the entries of its own action, and a `merge` those of `commit (merge)` too.
- `git name-rev` says which branches hold the recorded commits of the repository, for all the
  threads. A commit keeps its branch while that branch holds it, else takes the nearest. Once a
  remote-tracking branch has held it, it stays pushed. `git for-each-ref` lists the branches
  first, and only the commits a moved branch can have changed are asked about again: with none
  moved and no new commit, `name-rev` does not run. The first reading after a start asks about all.

A commit gets the number of the change request that holds it (`linksOf`, `work/requests.ts`), at
each reading and at each new head, base or state the host gives. A request holds the commits its
host lists for it (`commitsHeld`), so one pushed to the default branch before the request's branch
was cut is not in it. The host is asked only about the commits git cannot rule out (`unlisted`): those the
request's head is or comes after, and, when the repository does not hold that head, the pushed ones
and those linked to the request. The question runs beside the readings of git, one at a time for a
repository, and its answer stays in memory until the head or the base changes. Commits that come up
while one is out are asked after it. One with no answer is asked again at the next reading of the
folder that holds those commits, which the bot makes every 10 minutes while the request was touched
in the last 30 days. Where the host cuts a request's list
([Code hosts](modules.md#code-hosts)), a commit the list lacks is not told: it gains and loses no link
to that request, and is not asked again until the head or the base changes.

Of several requests that hold a commit, an open or merged one wins over one closed without a merge,
and then the one whose head the other heads come after. Until the host has answered for a commit it
keeps its link, and no closed request takes it. A merged request is read no more, so the commits it
held stay under it after a squash or a rebase and the branch's deletion. A closed one is not read
after a restart either: a commit of it goes to an open or merged request that holds it. While an open
or merged request has not been read since the start, no closed one takes a commit, and a link to it
stays. A thread whose commits git fails to place keeps its links until the next reading.

A command can write a repository's configuration, so these runs contact no remote
(`turn-end.NO_FETCH`: no lazy fetch of a partial clone, no transport) and run no program the
configuration names. Nothing is written in a repository.

One reading runs at a time for a repository, in the order the processes ended; those that end while
it runs are read together in one more. At most 4 runs of git are under way at once, over every
repository (`GIT_CHAINS`). Each has 20 seconds; a process whose reading passes them is kept, 50 at
most, and read with the next. The processes not read yet are held in memory: a restart loses them.
A stop waits 20 seconds at most for the readings under way, then stops the sockets.

### Change requests and issues

An item comes from two places.

- A command of a session or a `!` command whose line runs the host's program (`gh`): when it ends,
  the module's `writesIn` reads its text and output ([Code hosts](modules.md#code-hosts)). The
  repository it ran in is the one that holds the session's folder, when the agent trusts it. A
  command the agent runs in the background records nothing: its result is the text of its launch,
  and the event of its end carries no output. An output that is not all the command printed (a
  large result Claude Code gives as a preview, a middle it cut out, an end it left off, a `!`
  stream past 30,000 characters) is read as a failed command's: only what it shows of an item
  counts.
- A pushed branch: for the commits with no `change`, the module's `changesOf` is asked for the branch of
  `origin` with the commit's branch name when it holds the commit, else the nearest one of `origin`. A request
  counts when it is no fork's and holds one of the commits its branch was asked for. It is asked when a commit
  becomes pushed, and at the end of that turn and of the next. A try in which the host gives no answer, to
  the lookup or to the question about the commits, is made again at later turn ends and every 10 minutes, for
  30 days after the push. These pending lookups are in memory: a restart loses them.

### When the host is read

`HostReads` (`work/reads.ts`) asks the module's `states` for the open items, and for those with an
unchecked claim. A claim the answer contradicts is dropped, and an item left with nothing done to it
and no commit goes with it. An item the answer leaves out keeps its state.

| When | What is read |
|---|---|
| A command added to an item, a branch's request was found, or a commit was pushed | that thread's items |
| Every 60 seconds | change requests pushed to, opened, reopened, made ready or found in the last 5 minutes, and up to 2 hours after while their checks are pending |
| Every 10 minutes | items touched in the last 30 days, and those of a `stale` repository however old; their repositories, and each folder with a commits question unanswered, are read again with git; the lookups by branch left unanswered are tried again |
| The app asks for a repository's lists | that repository's open items the lists do not hold |

One read asks each host for `statesAtOnce` items at a time, 50 on GitHub. When a request fails, the answers of
the others are applied and only the repositories of its items become `stale`; a program that is missing or
signed out ends the read there. After a restart a merged request is read too, while a pushed commit of its
repository in the thread has no `change`. The requests to a host, those about the commits and the lookups by
branch included, go one at a time and run in the instance's configuration folder. With nothing to ask there is no timer and
no request. Titles, addresses, heads, checks and lists of commits stay in memory, and those of a deleted
thread's items are dropped unless another register names them. A read is ended when the threads it is
for are deleted, and at a stop, which also ends the timers; after a restart the timers start again from
the register.

A push starts the checks of a change request again when the thread opened it, or one of the
thread's recorded commits is under it.

### What the chat is told

`work/thread-git.ts` composes a thread's [`git`](field-messages.md#what-a-thread-did) and hands it to
`ChatProvider.threadWork`, where the chat has one. It composes after a change of the register, after
a host's answer about one of the thread's items, after a command that changes a repository's
remotes, at each turn's end, and once after a start for every thread.

It lists the newest 30 commits, by time, and the newest 30 items, by when the thread last touched
them, over all repositories, with the counts of all. A commit no branch holds is left out unless its
change request was merged. Subjects are read with git; titles, addresses, checks and reviews are
what the host last said. A subject and a title are cut to 200 code points, and none is written to
`state.json`. Where the host has not answered since the start, what the chat was told before stays.
A title neither holds is asked of the host after the start.

The channel's GitHub view serves a repository when it would list it: the one that holds the channel's
folder, or one in a direct subfolder of it. A commit's card is read in the view's own clone, so
another clone of the same remote is not marked as served. The folder is looked at again after a
command that changes remotes and at each turn's end.

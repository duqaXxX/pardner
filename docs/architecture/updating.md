# Architecture: updating pardner

Back to [Architecture](../architecture.md).

The sections of this page:

- [Updating pardner](#updating-pardner)

## Updating pardner

The owner can update the copy the daemon runs from the chat (`/pardner update` and the choice in its
offer) and from a terminal (`pardner update`). The
owner's view is in [Updating pardner](../setup/updating.md); This section is the machinery and the measurements it rests on.

### The pieces

| Piece | Holds |
|---|---|
| `host/run.runAsync` | `RunAsync`: spawns a command with its arguments as an array, no shell, and leaves the event loop free for the 30 to 60 seconds an install takes. Given an `AbortSignal` it sends the command SIGTERM when the signal aborts and returns once the command has ended, with the status the command chose. `runCommand` stays for the short commands |
| `host/npm` | what pardner asks of the owner's npm, never over HTTP of its own, so the owner's registry, proxy and credentials apply: `latestVersion` (`npm view pardner version --json -g`), `publishedVersion`, `updatableCopy`, `installVersion`. An answer that is no version (`semver.isVersion`) is a failure, and a version is checked before it reaches a command line |
| `host/npm.declaredRequires` | what a release declares it needs of the other parts: `npm view pardner@<exact version> pardner --json -g`, stdout read only when npm exits 0, then `requires.readDeclaration`. `none` (no field), `declared` or `unknown` for every other way of not knowing (a gone version, a failure, a range, a minimum that is no version or above the release's own) |
| `host/npm.updatableCopy` | whether the copy that runs is the one `npm install -g` replaces: `<npm root -g>/pardner`, compared by real path with this process's `dist/main.js`, not a link made by `npm link`, its version published. Else a `Refusal`: `not-global`, `link`, `unpublished`, or `npm` when npm could not say |
| `host/npm.installVersion` | `npm install -g pardner@<exact version>`, then the copy's version read again (`program.copyVersion`): `installed`, `mismatch` (npm ended well and the copy holds another version, `found`, or none that can be read) or `failed`, classified by `npm.classifyFailure` from npm's words (`network`, `permission` with its path, `other` with the exit status). npm's stderr goes to the log, never to the chat |
| `host/service/seam.ServiceManager` | `instances()` returns every instance's service as data (`InstanceRow`: loaded, pid, the copy it starts and its version), which `host/service/listing.listReport` prints as `service list` and `host/service/listing.loadedOn` filters by copy; `running()` returns the pid the service of this instance runs, or why that cannot be read, and `runningPid()` the same with a failure read as none |
| `core/lock.updateLock` | one update at a time on the machine: a lock in `~/.config/pardner_update`, beside the chat identities' locks and by the same mechanism, taken by a click and by `pardner update`, so two instances on one copy never run two installs into one npm prefix. [More](#corelockupdatelock) |
| `core/lock.updateHeld` | whether the update lock is held now, asked without holding it. [More](#corelockupdateheld) |
| `updates-host.updatesHost` | the daemon's `UpdatesHost` over `UpdateMachine` (npm, the entry file, the service manager of an instance, the other jobs that run a copy as `host/service/seam.CopyJobs`; `updates-host.realMachine` is the real one and a test replaces it through `RunOptions.machine`) |
| `core/port/updates.UpdatesHost` | what the core sees of the machine: `installed`, `latest`, `declaration`, `updatable`, `copyVersion`, `supervised`, `sharing`, `byHand`, `jobs(fresh?) -> ListedJobs` (kept 30 s unless `fresh`), `lock`, `updateHeld`, `install`, `restartOthers` (instances only), `restart`, `restartNow`, `logFile`, `changelog`. `latest`, `declaration`, `updatable` and `install` take the `AbortSignal` that ends npm |
| `core/updates.Updates` | the state in memory: the latest version and when it was checked, why a check failed, what the newer version declares (`declaration`, kept with its version and read again only while `unknown`), whether the copy updates, and the phase of an update (`idle`, `installing`, `restarting`, `failed`). [More](#coreupdatesupdates) |
| `core/updates.updateNeeded` | whether installing a version moves on from the one found in its place: false for the same or a newer one, true when that one cannot be read. The click asks it of the running version and of the copy, both under the lock; `pardner update` of its own version before the question, without the lock, and of the copy under it |
| `core/updates.repairOf` | the version a failed install's sentence names in its repair command, in the chat and the terminal: the one the copy held before the install when it reads, else the one that runs |
| `host/program.startedAfterReplaced` | whether a process certainly started after the copy was replaced: the change time of the copy's `package.json` against now less `ps -o etime= -p <pid>` (`processStart`, `elapsedSeconds`). False when either cannot be told |
| `core/updates.npmReason` | why npm failed, as the clause both the chat and the terminal put in their own sentence, for reading a version or for installing one |
| `core/updates.checkEvery` | the check at start and every `UPDATE_CHECK_SECONDS` (6 hours), or after `UPDATE_RETRY_SECONDS` (30) when a check could not finish, on the signal that ends the cleanup, and none once a drain has begun |
| `core/flows/update.updating` | the `PardnerFlow`: `show` (`/pardner`), `update` (the offer), `restart`, `picked` (the click on an offer), `start` (the same update with no offer) and `notice` |
| `core/sessions/manager.SessionManager.blockStarts` | blocks every start of an agent process until the function it returns is called |
| `core/sessions/deps.SessionDeps.updating` | whether any process of the machine holds the update lock (`UpdatesHost.updateHeld`): `ThreadSession.ensureConnected` and the usage probe wait on it as on `blockStarts`, and so do a message that opens a thread (`SessionManager.refusesStarts`) and `/pardner restart` |

The daemon reads its version at the start of `run` (`version.installedVersion`), not at first use:
an install replaces the copy's `package.json` while the process goes on, and what `/pardner`
reports is the version it started as.


#### `core/lock.updateLock`

one update at a time on the machine: a lock in `~/.config/pardner_update`, beside the chat identities' locks and by the same mechanism, taken by a click and by `pardner update`, so two instances on one copy never run two installs into one npm prefix. `UpdateUnderWay` when it is held, after `UPDATE_TAKE_TRIES` tries `UPDATE_TAKE_PAUSE_MS` apart (about 200 ms), so that a probe never makes a take fail

#### `core/lock.updateHeld`

whether the update lock is held now, asked without holding it. macOS: a shared lock on the directory (`O_SHLOCK | O_NONBLOCK`, `directoryHeld`) taken and closed at once, which an exclusive take meets for microseconds and answers by trying again. Linux and Windows: a connection to the socket or the named pipe (`socketHeld`), read-only: no claim file, no removal of a dead holder's socket; a reset before the connection (a holder closing) is asked again, `PROBE_TRIES` times `PROBE_PAUSE_MS` apart. A folder that does not exist is a free lock

#### `core/updates.Updates`

the state in memory: the latest version and when it was checked, why a check failed, whether the copy updates, and the phase of an update (`idle`, `installing`, `restarting`, `failed`). `check` runs one at a time, never rejects, and resolves false when the copy was being replaced by another process (the previous answer about the copy stands); `firstCheck` waits for the first check while it is under way and starts none, so that the Updates panel's read and `update` of a daemon just started are answered from what that check found; `noticeDue` gives the version the owner is still to be told of (none for a copy that does not update or a daemon no service runs). `track` runs a click so that a stop can wait for it (`settled`) or end its install (`cancelInstall`); `endChecks` ends the questions to the registry
### A stop during an update

`service stop` and `service uninstall` refuse while the instance's daemon runs and the update lock
is held (`cli.answer`), since launchd kills the daemon `ExitTimeOut` after a `bootout`. `service
restart` asks nothing then and sends its one `SIGTERM`, which waits for the install; from a terminal
it sends none to a daemon whose stop already waits (`cli.answerCommand`), since a second signal
cancels the install.

An install under way is work the drain waits for: after a `SIGTERM` the drain ends when the turns
and the click (`Updates.track`, `Updates.settled`) have ended, so the daemon that exits has the
new copy in place and the others restarted. A click inside `Updates.validate` (it is still
asking npm whether the copy updates) is ended when the drain begins and tells the owner that
pardner is stopping or restarting, since a question that hangs would hold the drain for its whole limit; the
same holds for a click that finds the install cancelled before npm starts. Any other click, the
install and what follows it, is waited for. A stop with no drain (`SIGINT`, a failure), or a drain
cut short by its limit, ends the install: `Updates.cancelInstall` aborts the signal npm was given,
`host/run.runAsync` sends it SIGTERM, and npm finishes the step it is in and puts the old folder
back (measured 2026-10-17, npm 11.17.0, exit status 1). Windows has no POSIX signals, and Node
ends the process there at once, so npm rolls nothing back: pardner does not run on Windows yet,
and a Windows service will need its own answer. The shutdown waits for npm to end
(`daemon.endInstall`) and reports progress every second while it does, since the limit of 30
seconds without a completed step would otherwise end the process in the middle of the rollback,
and a SIGKILL of npm leaves a half-written copy for every instance on it. The wait gives up after
`ROLLBACK_LIMIT_SECONDS` (120). A stop that a failure asked for has one fixed deadline of 30
seconds that no step moves; while the shutdown waits for the click to end (`RunOptions.waitingForInstall`, which
covers any call the click is at, the restart of another instance as well as npm)
`daemon.main` gives that deadline `ROLLBACK_LIMIT_SECONDS` more, and the rest of the stop gets its 30 seconds
from the end of the wait. A question to the registry (`npm view`, `npm root -g`) is aborted
when the shutdown begins (`Updates.endChecks`), so a hung one does not hold it.

### What decides that the daemon may stop

A daemon stops to update only if the service of its instance runs this very process:
`manager !== null && manager.runningPid() === process.pid` (`updates-host.updatesHost`,
`UpdatesHost.supervised`), asked of the manager once it reports a pid and kept for the life of the
process: which process started this one cannot change, and the pages ask on every redraw. A daemon started in a terminal fails the test even when a service of its
instance exists, since that service runs another pid; a system with no service manager fails it too.
The rule is written once, outside the backends. What it relies on is that the service starts the
daemon again after any exit, and `test/host/service/supervision.test.ts` holds every backend's
`install` to a definition that does (launchd: `KeepAlive` true). Only launchd exists today; how
systemd and Windows report the pid of a service is not verified.

Whether the copy updates is asked again at each click (`Updates.validate`), not only at a check.

### The click, in order

`flows/update.updating.picked`, from the offer in a channel (`ListPick` `update`, with the channel
and the offer). The version is the choice's value, untrusted like every pick's.

1. Refused, with a message only the owner sees under the offer and nothing changed, when an update is installing or
   waiting to restart (`An update to <version> is already under way.`) or the daemon is already
   draining. A value that is not a version is ignored. Else `Updates.begin` claims the update,
   before the first `await`, so a second click finds it taken; it refuses once a stop has
   cancelled the install.
2. The machine's update lock is taken (held by another process: `An update of pardner is already
   under way.`, which names no version because the holder's is not known), and the
   daemon is checked for draining once more. Then, one by one: the version is newer than the one
   that runs, the copy still updates (`Updates.validate`), the daemon is supervised, no job of the
   copy is listed (`UpdatesHost.jobs(true)`, read from the machine and never from the listing the pages keep: a relay is updated by hand, so a listed job, or a listing that
   failed, refuses with `by-hand` or `by-hand-unlisted`; the sentences come from `CopyJobs.byHand`, since
   the core knows no relay, and a system with no service manager has none), and the copy
   does not already hold the version or a newer one (`updateNeeded`; it would only need `/pardner restart`,
   and the sentence names the version the copy holds). Each of these
   refusals rewrites the offer into its sentence and changes nothing else; a refusal because of a relay
   leaves no `failed` phase (nothing was started), the panel's `blocked` carries it.
3. `SessionManager.blockStarts`: for as long as the install runs, `ThreadSession.ensureConnected`
   throws `StartsBlocked`, which answers `texts.RESTARTING`, and so do the words that connect a
   session and the usage probe. A session already connected goes on, and so does a start that had
   begun. The offer is rewritten to `Installing pardner <version>…`. Every other daemon of the
   machine refuses the same starts for as long as the lock is held (`SessionDeps.updating`), the
   terminal's `pardner update` included.
4. `UpdatesHost.install` runs the install and reads the copy back. On `failed` or `mismatch` the
   phase becomes `failed` with the sentence, the offer is rewritten into it, the block lifts and
   the daemon goes on with the old code: there is nothing to undo, and no drain was started.
5. On `installed`, `UpdatesHost.restartOthers` sends the restart (`ServiceManager.restart`) to every
   other loaded instance whose service runs the same copy and has a pid, except one whose stop
   already waits (`core/state.stopWaits`), which starts the new version when its work ends; a failure there is logged
   and does not stop the update, and the instance that was not reached is named on the offer (`Instance <name> did not restart: <reason>. ...`), since it keeps running
   the old code over the new copy until restarted. A relay is never restarted here: a relay is updated by hand, and `decide` has refused the update while a job of the copy is listed (step 3). The phase becomes `restarting`, the offer reads
   `Installed pardner <version>. Restarting once running turns finish.`, the offer's channel,
   message and the version asked are written to `state.json` (`StateStore.setRestartNotice`; a write that fails is logged and
   the restart goes on), and `UpdatesHost.restart` calls `StopSignals.request`.
6. `StopSignals.request` counts as a `SIGTERM` (the drain of "Shutdown": running turns finish, up
   to 29 minutes, no turn starts) and does nothing once a stop has been asked, so it never cuts a
   drain short the way a second signal does. The block of step 3 stays up until the process ends,
   so no agent starts in this daemon between the swap and the exit. The instances restarted with it
   are draining, which starts no turn either. The service starts the new copy.

Steps 1 and 2 are the decision (`decide` in `flows/update.ts`) and steps 3 to 5 the install it hands on: the
decision answers a value, `started` with the sentence of the install under way or `refused` with a reason (`under-way`,
`draining`, `elsewhere`, `already-runs`, `outside`, `unknown`, `not-a-service`, `by-hand`, `by-hand-unlisted`, `copy-holds`) and the sentence the owner
reads, and the click writes that sentence on the offer or aside for the owner alone, as before. `PardnerFlow.start(version)`
runs the same two parts with no offer: it resolves with the decision as soon as it is made and the install goes on after it,
tracked as a click is, so a drain waits for it. With no offer nothing is rewritten and no `restart_notice` is recorded.

The click installs first and drains after. Entering the drain before the install would leave a
failed install with a drain the owner was already told about and no way to cancel it.

### The message after the restart

`/pardner restart` posts its line through `Talk.postInChannel`, which resolves with the id
`ChannelChat.notice` returns (null when the chat cannot say, and then nothing is recorded). The
flow writes `restart_notice` before it calls `UpdatesHost.restart`, so a crash between the two
leaves a record whose message is still rewritten. `run` takes the record before
`ChatProvider.start`, while no inbound is live; once the chat has connected,
`rewriteRestartNotice` (`src/core/flows/notices.ts`) rewrites that message with
`ChannelChat.rewrite`: `texts.UPDATE_RESTARTED` for a plain restart, `texts.UPDATE_DONE` when
`Updates.installed` is the version asked, else `texts.UPDATE_NOT_TAKEN`. It then removes the key,
after a rewrite the chat refused or for a message deleted since (the log line carries the error's
name only), but only while the key still names that message (`StateStore.clearRestartNotice`): a
`/pardner restart` typed meanwhile has recorded its own, which stays for the next start. With work
running (`SessionManager.restartHolds`), the flow first asks on a card
(`src/core/flows/restart-question.ts`): a question of `Approvals` that no agent asked, one at a
time, posted in the thread of the word's message and not waited for by the word's handler, so that
the prompt is answered at once. The answer runs the same checks again; `Restart now` asks
`UpdatesHost.restartNow` (`StopSignals.restartNow`, two signals' worth, so that the drain cuts at
once). The daemon withdraws an open card when a stop begins, and takes the last one away before
the chat stops. The flow
answers a second `/pardner restart` while the first is being asked as it answers one during a
drain, and records nothing for it. A restart asked from a
terminal, a `SIGTERM` from the service manager and the instances `UpdatesHost.restartOthers`
signals write no key, and neither does an offer that names an instance that did not restart: the
rewrite would replace the whole text of the offer, and that sentence, which says what to run by
hand, stays on it.

The terminal command (`cli.answerUpdate`) follows the same checks without a daemon behind it: the
copy, the latest version, the list of services on the copy, the question, the update lock, the
version the copy holds now, the install, the copy read back, then `service restart` for each service
of the copy that runs a process. No supervision test applies, since the command restarts services and
is not restarted itself.

The version the copy holds is read with the lock held, with no `await` between that read and the
start of npm, since the question may have waited for hours. When it is the version asked or a newer
one, nothing is installed, and a service gets the restart unless its process started after the copy
was replaced. A new pid is no proof of that: a daemon may restart on the old code while the question
waits, and an `npm install -g` by hand come after. The copy was replaced at the change time of its
`package.json`, which every `npm install -g` makes anew, the same version again included (measured
2026-12-24, npm 11.21.3, macOS 27.3), and no program can set that time back. A process started now
less the elapsed time `ps` gives, in whole seconds, so only a start more than a second after the
change counts as new: one within that second, or one `ps` cannot date, gets a restart it may not have
needed. The services are every one loaded from the copy, listed with a process or not
(`CopyJobs.jobsOn` answers a job with none too); one with no process under the lock gets nothing,
since its next start is on the new copy. After an install of its own, a service listed with a process
is restarted as before, and one listed with none is restarted if it has one by then.

The restarts that wait for running turns are sent with the lock held, so that a second terminal comes
after them and finds each stop waiting, or a process started after the copy was replaced. One case
is left: a daemon writes that its stop waits a moment after the signal, and a second terminal that
reads in those few milliseconds sends it a second one, which cuts the work; the next start takes it
up again. The pids to cut are read with the lock held too, and the cuts are sent after it is
released, to those pids: a cut pauses a second, and a daemon that is already back starts no session
while the lock is held. A cut is every daemon after `r`, and with `--yes`, after an install of its
own, a daemon whose stop already waits.

### The notice of a new version

`PardnerFlow.notice` runs first for each message of the owner and decides, before it awaits
anything, whether to tell him (`Updates.noticeDue`: a newer version found by a check, the copy
updates, no update under way, a service runs this daemon, not the version `StateStore.updateNotice` holds). It records the version
then, so a second message sent right after finds it told, and so does a restart of the daemon. A
message that is itself `/pardner` records the version and adds nothing, since its answer says it.
The line goes to the thread of the message through `ThreadChat.tell`; for a message of the channel,
whose thread has no reply yet, to the channel through `ChannelChat.tell`, because a chat may show a
line for the owner alone in a thread only once that thread is active.
A state that cannot be written, or a chat that refuses the line, holds nothing back: the message is handled as before.

### Measured on 2026-10-17

npm 11.17.0, Claude Code 2.1.301 of SDK 0.3.301, macOS 27.0 on APFS, in a throwaway prefix, from
npmjs, never the owner's. The behaviour of npm was read first in its source (`@npmcli/arborist`,
`lib/arborist/reify.js` and `retire-path.js`).

`npm install -g` of release 0.2.0, published under the package's earlier name, over 0.1.1 does not
replace the package folder in one step. It renames the folder aside to a hidden `.<name>-<hash>`
folder (385 ms), creates a new one beside it (391 ms), fills it for about 2.4 seconds, then deletes the old
one (2,753 ms). For those 2.4 seconds the folder exists and is incomplete.

| Failure during the install | What is left | npm's exit |
|---|---|---|
| SIGTERM to npm while unpacking | npm finishes the unpack step, then renames the old folder back (same inode): the copy is as before | 1 |
| SIGKILL to npm while unpacking | the new folder half written (376 of 10,471 files, no `package.json`, the 239 MB binary at 32 KB) and the old one kept as `.<name>-<hash>`; the next `npm install -g` repairs it | 137 |
| registry unreachable (`--registry http://127.0.0.1:9/`) | nothing touched, `npm error code ECONNREFUSED` | 1 |
| `lib/node_modules` not writable | nothing touched, `npm error code EACCES` and `npm error path <folder>` on the first rename | 243 |

A session started with the daemon's options from the SDK of an installed copy (0.2.0) ran a
40-second foreground Bash command while the copy was replaced. The command ended with its output,
and the session kept its process, still mapped on the old binary's inode, which npm had deleted.
After the replacement Read, Bash and a background subagent worked; the copy was replaced again while
the session was idle, the next turn worked, and the stream ended cleanly. Both copies pinned SDK
0.3.301, so the new binary had the same content under a new inode: what a running session does
when the Claude Code under it is a different one is not measured yet.

What the design takes from these:

- The install is checked after it ends. The copy's `package.json` must hold the version asked, else
  no restart (`InstallResult` `mismatch`).
- Between the start of the install and the exit, no agent process starts in the daemon that installs
  (`SessionManager.blockStarts`), and none in any other daemon of the machine while the update lock
  is held (`SessionDeps.updating`): it would run the new copy's Claude Code under the old SDK, or a
  half-written copy. An `npm install -g` typed by hand does not take the lock and is not covered.
- A stop during the install waits for it or ends it with SIGTERM (see "A stop during an update").
- The version the daemon reports is read at its start.
- A terminal command and a click can both run an install; the update lock keeps them from running
  at once.

# Architecture: startup and shutdown

Back to [Architecture](../architecture.md).

The sections of this page:

- [Startup](#startup)

## Startup

`daemon.run` starts the daemon in this order. It is the one module that wires all three layers, and
every store and clock the layers use is built here and handed down; the registry is the only way it
reaches an agent or a chat.

1. It checks the instance's configuration folder (`config.privateConfigDir`): one that belongs to
   another user, or is a link or not a folder, is refused, and one of the user's own that grants
   any group or other permission loses it, with one log line. Then it loads the configuration
   (`config.loadConfig`) from the folder, for the modules the registry holds, so a bad `.env` or a
   name it does not hold fails before anything else.
2. It takes the single-instance lock of the instance's configuration folder
   (`lock.singleInstance`), so a second daemon of the same instance fails before the chat connects
   (`ChatProvider.start`, step 9).
3. It reads `state.json` (`StateStore`, given the names of the agent and the chat selected) and
   builds the selected agent from the registry (for Claude, the `ClaudeBackend`).
4. It builds the selected chat from the registry (`ChatEntry.build`, which reads the core only once
   it is used, since the sessions do not exist yet). The provider's `ChatProvider.identities` are
   known from here, and `daemon.run` takes the second lock on each of them (`lock.chatIdentityLocks`,
   see "State and the single-instance lock") before anything else starts. The identity's lock
   folder gets the check of step 1 first (`lock.chatIdentityLock`). A daemon that finds one
   held lets go of what it built (`ChatProvider.stop` and `close`, `AgentBackend.close`; nothing is
   connected yet, since `ChatProvider.start` is what opens the chat's connection) and ends with
   `lock.ChatIdentityTaken`, the same status as `lock.AlreadyRunning`, which it extends. The
   relay chat's key is the bot's device ([relay-provider.md](../relay-provider.md)).
5. It builds the `UsageCache` over `AgentBackend.usageLimits` when the back end has one (for Claude,
   `UsageProbe` is the back end's own and `AgentBackend.close` ends it), then `Approvals`, `Holds`
   and the `SessionManager`, and the flows over them (`flows.buildFlows`), whose `Inbound` the
   chat is given at its start. `SessionManager`, `StateStore`, `Approvals`, `Holds` and the agent
   together are the core the provider reaches through `CorePort`, which is set last.
6. It installs the `SIGTERM` and `SIGINT` listeners (`daemon.StopSignals`), so a signal that arrives
   during a long repair is caught and not left to the default disposition, which would end the
   process at once.
7. With the connection not opened yet, it repairs what a crashed daemon left open
   (`repair.repair`, see "State and the single-instance lock") and then cleans `state.json`
   (`cleanup.clean`, see "Cleaning `state.json`"). Cleaning runs only after repair, so a thread
   it prunes has its leftovers repaired first, and it runs again every
   `cleanup.CLEAN_EVERY_SECONDS` until a stop begins (`daemon.cleanEvery`). Every pass is requested
   through `cleanup.Cleanups`, which the chat reaches as `CorePort.cleanup` (see "Cleaning `state.json`").
8. It sets `StateStore.onSessionsChange` and, for a chat that has a session index
   (`ChatProvider.index`), asks for the first one.
9. It starts the chat (`ChatProvider.start`, given the `Inbound`), which opens the chat's connection. Once
   connected, the daemon rewrites the message a restart left (`notices.rewriteRestartNotice`), if one was kept.
   For a chat that holds a thread's title apart from its messages (`ChatProvider.publishTitle`), it also
   gives it the titles not given yet (`title.publishTitles`), beside the run.

`daemon.main` is the daemon's entry point. A `ConfigError`, a `StateError` or `AlreadyRunning` is logged with
its message, any other failure of `daemon.run` by its name alone, and the process exits with 1. A
rejected promise or an exception nobody handled is logged by its name
(`daemon.installProcessHandlers`). After a rejected promise the daemon goes on. An uncaught
exception stops it the way a `SIGINT` does, with the shutdown below and no drain, and the process
exits with 1, so that launchd, which keeps the service alive, starts a clean daemon and the crash repair runs: Node documents the process as
unsafe to resume after one, and letting Node end it there would skip the shutdown and leave open
replies and a Claude Code process per session. One rejection leaves the daemon running and deaf: a connection
library can reject inside its own listener, where nothing awaits it, and the daemon then needs a
working credential and a restart.

Logs are lines on standard error (`log.getLogger`), which the LaunchAgent writes to
`~/Library/Logs/pardner/pardner.log` (`~/Library/Logs/pardner/<name>.log` for a named instance). A line reads `<time> <LEVEL> <name>: <message>`, the time
local, the name that of the module (`pardner.core.state`); lines below `INFO` are not written, and
nothing in `src` calls `log.setLevel`, the only way to lower the threshold. A line carries ids, counts and error names, never the
text of a prompt or of a reply. A chat's libraries are given loggers that never write their own
text, since it can quote a message; the daemon logs the states of the connection itself.

### Shutdown

`SIGTERM`, which `launchctl kill TERM` and `launchctl bootout` send, starts a drain
(`SessionManager.drain`):

- It lets the turns already sent finish, each up to its reply's end (the stream's stop), and the background tasks with the turns that report them. A task whose end came without
  its notification is waited for `constants.INJECTED_TURN_WAIT`, since the CLI can suppress the
  notification. No other turn is sent.
- A new prompt gets `texts.RESTARTING` and, under it, the threads the stop still waits for
  (`Talk.refuseRestarting`, from `SessionManager.restartHolds`).
- A card of the question before a restart still open is withdrawn as the stop begins, and
  `/pardner restart` during the drain can put one that offers to cut the wait
  (`flows/restart-question.ts`, [the update from the chat](updating.md)).
- A queued turn is dropped without a reply of its own (`ThreadSession.dropQueued`). One note
  (`turn.notSent`, `N messages were not sent because pardner restarted: send them again.`, with the
  start of each) is added to the end of the thread's running reply, or posted as a message of its
  own when nothing runs. A `/stop` drops the turns not sent yet the same way, with the note
  `N messages were not sent because you stopped it: send them again.`, the one a worker has taken
  while the process starts included. A prompt of the daemon's own that takes up cut work is in
  neither note (`turn.owners`).
- Approvals and questions stay open: the chat's connection closes only after the drain. A
  same-folder hold still open is cancelled, as `/stop` would.
- A thread left with only background tasks says that a restart waits in its activity line
  (`ThreadSession.threadActivity`, an `Activity` of kind `restart-wait`, brought up to date by `ThreadSession.showRestartWait` at every poll
  of the drain), naming them by their counts (`1 shell`, `2 agents`), since the daemon cannot tell whether a task (a
  dev server, a watcher) ever ends. A status line does not notify and goes with the restart, where a
  message would do both. Where the chat draws no activity line (it declares none, or refuses it:
  `ThreadChat.activityRefused`), one message says it (`texts.RESTART_WAITS_MESSAGE`), once per stop
  and never while a turn runs; the session keeps the id `ThreadChat.withdrawableNotice` resolves with and withdraws the message when it closes, since it no longer holds after the restart (on the relay the withdrawal reaches the relay at the next start; the id is in memory only: a crash leaves the message). `/stop` while a turn runs interrupts
  it and ends the tasks with `AgentSession.stopTask`; Claude Code starts no turn to report a task
  stopped this way (measured: "Stopped task, no report turn"), so neither the drain nor the
  thread's next prompt waits `constants.INJECTED_TURN_WAIT` for one. `/stop` with no turn running
  does not use `stopTask`: Claude Code opens a turn of its own 1 to 2 seconds after such a stop,
  to react to the tasks, and the agent goes on (measured 2026-10-18, CLI 2.1.302).
  `ThreadSession.stop` closes the agent's process instead
  (`dropClientLocked`, the path of an effort change), which ends every task of it (measured: none
  survives), and draws each task's end itself. It does the same when no task the core saw runs but the thread is still worked on (`ThreadSession.workingAside`: a task in the agent's live set, a report awaited, a task's end being written): what waited on that report ends as when none comes, and a turn that started while the stop waited for the connect lock is interrupted instead. Before it closes, it starts the read of the context usage
  the turn-end message needs, without waiting for it: the turn-end message names the model and context of that read
  when it answered before the process ended (the SDK rejects a request still pending when the
  query closes, sdk.mjs 0.3.302, and has no timeout for one). Otherwise it names those of the
  last live read the session made (`lastContext`, kept by every turn-end message and `/status`, and by one read made when a
  turn ends while its turn-end message waits for background work, since the stop's own read loses the race
  against the close with the real CLI (measured 2026-10-18, Claude Code 2.1.302; `keepContext`:
  one request per turn, delaying nothing, voided by a model switch or compaction that comes
  before its answer); a resumed
  process's first read replaces it, and a model switch or a compaction drops it, since its share
  no longer holds), and none when the session never made one; a warning is
  logged when the read did not answer. It denies and withdraws the approvals a background agent waits on, as a stop
  of a running turn does. It holds the connect lock until the ends are drawn, so no process
  resumes in the middle of them. The session keeps its thread, id, bypass and effort, and
  `ensureConnected` resumes it at the next message. `/stop` typed in the channel stops its
  sessions together (`SessionManager.stopChannel`), since each close waits for its process to exit (2.0 s until the stream ended, measured 2026-10-18 on SDK 0.3.302). The
  resumed process reports each lost task as `stopped` and ends a turn with `num_turns` 0 and no
  text (`test/fixtures/sdk/stop-close-resume.jsonl`). Nothing about the stop is stored, so a
  session object made after an idle close or a restart must treat it alike: until the first turn
  of a process that resumes a session (`resumedAtStart`), `dispatch` drops the events of a task
  the session does not track, and the core opens nothing for the empty turn (`saidNothing`), so
  the prompt sent as the process opens is answered in a reply of its own. The same rule means a
  background task cut by a forced restart of the daemon is not reported on resume: a restart that
  marked the thread names its kind in the prompt that takes the work up, and any other restart that
  cut work leaves the root's ❌.
- The signal names no sender, and the session that sent it has a turn running when it arrives. Every
  session with a turn running then gets `ThreadSession.mayHaveOrderedRestart`. A background task it
  starts after the signal, most likely its own wait for the new process, which could only end once
  this one has exited, is left out of `ThreadSession.restartReady` (the idle test the drain uses)
  and of the restart wait line. The drain still waits for that session's turn and for every other
  task.

When the drain of a `SIGTERM` ends and no `SIGINT` or failure ended its wait, the daemon first
writes, in one write of `state.json`, what the stop cuts (`SessionManager.markCut`): for each thread
with a stored session, a turn of the agent's that the owner is not stopping, a background task, or a
task's report still due (`ThreadSession.restartMark`). An owner's `!command` alone, a turn being
stopped and a first prompt whose session has no id yet are not marked.

When no session is working, after `daemon.DRAIN_LIMIT_SECONDS`, or on a second signal (at once when
it came before the drain began, and on `SIGINT` or a failure), the daemon stops the scheduled cleanup and waits for
`title.publishTitles` to end, which the same stop has told to take no further thread. It then tells
every thread whose session would lose plan mode with its process, and waits for those lines to be
taken by the chat (`ChatProvider.flushed`), 5 seconds at most: a line posted later, from a session's
close, would wait in the outbox until the next start. A daemon that died instead says it at its next
start, from the settings its own messages carry (`ChatInbound.planLost`). After that the daemon
stops the chat (`ChatProvider.stop`: the provider closes its connection and tells its listeners it
is stopping), closes
every session, all together (`SessionManager.closeAll`), closes the chat (`ChatProvider.close`: a provider with a
session index publishes it a last time), closes the agent
(`AgentBackend.close`: Claude ends its usage probe) and releases the lock. A step that fails is
logged and the rest still runs.

A thread this stop marked is one whose work the next start takes up again. Its session ends the agent's
process before it settles the open requests, the step `/terminal` uses
(`ThreadSession.endProcessThenSettle`): a live process would take the denial for the owner's refusal.
Its running reply ends with `pardner restarted: the work goes on below.`, no end of work is written,
and the thread is told no line that plan mode ended. A turn that ends while the chat still sends is
answered and the mark follows it (`ThreadSession.judgeMark`): it keeps the background work alone, or
goes. A turn can also begin there, from a prompt sent before the marks: right before the chat stops,
`SessionManager.keepMarks` judges every thread once more and writes what is at work then, and from
that point the marks no longer change. A mark this stop wrote keeps its devices and its plan mode. A
thread whose mark an earlier stop left, and every thread of a stop by `SIGINT` or a failure, ends as
with no mark.

At the next start the chat calls `ChatInbound.caughtUp` once, when it has read what was written
while the daemon was away (`src/core/flows/after-restart.ts`). For each marked thread the core asks
`ChatProvider.resume`, which refuses or returns `handled`, then sends the thread
`texts.RESTART_PROMPT` through the path of a message of the owner's, without waiting for it, so that
a thread that waits for an answer holds no other. The mark is removed when the prompt reaches the
agent (`ThreadSession.markSent`), and the cut messages are answered when that turn ends
(`Turn.end`). An expired login fails that turn and not the start, so a turn it fails with no call
and no word of the agent's gives the mark back and leaves the messages cut; any other failed turn
keeps the mark spent, so that a turn that brings the bot down is not resumed again. A mark with plan mode puts plan and the waiting bypass back on the new process before
the send; the `planLost` line the chat asked for is kept, and told only if the mark goes with nothing
sent (`ThreadSession.dropMark`). A chat with no `resume` gets no mark: its threads end as with any
restart.

A listener or a flow that was in flight when the stop ended goes on at its next step, since Node
does not cancel it with the loop. From `ChatProvider.stop` it does nothing the owner can see: the
flows end silently (`Talk.stopped`), the provider's listeners refuse, and nothing posts, sets a status, opens a form, submits a
prompt or deletes a request. From the
first line of `SessionManager.closeAll` the manager hands out no session (`get` answers null),
and `open`, `resume`, `bind` and `unbind` throw `SessionClosed` before they read or write `state.json`;
`release` answers false. A session started then would never be closed, and with the real back end
its Claude Code process would keep Node alive after the lock was released. Once `daemon.run` has
returned, `daemon.main` ends the process with the code `run` gave. Node would otherwise stay alive
while anything holds its event loop, and a chat's connection can do that after a stop, with the lock already free. A shutdown that completes
no step for `daemon.SHUTDOWN_LIMIT_SECONDS` ends the process with 1, on a timer that does not keep it
alive (`daemon.deferred`). For a signal's stop the limit starts once the drain is over, so the drain
keeps its own limit, and it runs from the last step that completed: `daemon.run` reports through
`RunOptions.shutdownProgress` when the shutdown begins, after each of its steps and after each
session `SessionManager.closeAll` has closed, and `daemon.main` arms the timer again at each report.
A shutdown with many replies to end takes longer than the limit (each costs two acquires of the
shared update limiter, 1.5 seconds a token past a burst of 5: 20 sessions took 53 seconds on
the fake clock) and is not cut. A start of the agent that a word of the daemon made (`/status`, the
start of a thread) and that does not answer completes no step: `ThreadSession.close` waits for it
and does not abandon it, so the process ends 30 seconds after the last step. What that end leaves
is ended by the next start's repair, the replies still open and the status of the threads; the
note of the prompts that were not sent lives in memory only and is not written. A stop that a
failure asked for has one deadline, 30 seconds from the failure, that no step moves but the
wait for an update's click to end (see "A stop during an update"); a failure during a signal's
shutdown replaces the deadline of progress with that one. After `bootout` launchd kills the daemon once the LaunchAgent's `ExitTimeOut`
passes (60 seconds at most), whatever the drain is doing. `SIGINT` skips the drain: from a terminal
it also reaches the Claude Code processes, which share the daemon's process group. A signal that
arrives before the daemon waits for one, during a repair for instance, is kept and starts the stop
as soon as the start is over.

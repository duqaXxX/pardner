# Architecture: sessions

Back to [Architecture](../architecture.md).

The sections of this page:

- [Sessions](#sessions)

## Sessions

`SessionManager` (in `manager`) keeps one `ThreadSession` per open thread, across every bound
channel. A top-level message opens one in the channel's current folder (`SessionManager.open`); a
reply inside a thread hands back its existing one, rebuilding it first if a restart, an idle close
or a refused resume closed it (`SessionManager.get`); a Resume click or `/resume <id or title>` opens
one already set to a chosen session id, in the thread of the owner's `/resume` message
(`SessionManager.resume`); the resume flow of the core (`resume.resuming`) posts the confirmation,
then removes the list the pick came from; when the confirmation did not post, or the removal
fails, the list is edited into a line that says what was resumed, so buttons never outlive a
resume and a failure there never blocks the confirmation. Each thread keeps the folder it was opened
in for as long as it exists: `/bind` changes only where the *next* thread starts, and refuses while
any of the channel's threads is not idle (`SessionManager.bind`).

A `ThreadSession` knows neither library. It starts its agent through `AgentBackend.start`, reads
`SessionEvent`s, and writes its thread through `ThreadChat`. Its worker, its reader and its timers
are tasks with an `AbortSignal` each (`tasks.Task`); a cancel aborts the signal, and every wait a
cancel could interrupt takes it. A task that fails with nothing waiting for its result is logged
by the failure's name and the place it was thrown, never its words. A call that has begun is never
cut: a write to the chat, the
agent's start, a git call. The signal releases whoever waited for it, and where the result of such a
call would be lost an explicit cleanup picks it up: an agent session whose start was given up is
closed when the start returns (`ThreadSession.connect`).

### Starting and resuming the agent session

- The agent session is started on first use (`ThreadSession.ensureConnected`), and only in a folder
  the owner has trusted in Claude Code, since an SDK session never shows Claude Code's trust
  dialog. The core asks `AgentBackend.folderTrusted`; for Claude, `trust.workspaceTrusted` reads
  Claude Code's own record (`projects["<path>"].hasTrustDialogAccepted` in `~/.claude.json`) by its
  rules, without running git: a repository's root decides, a trusted parent does not cover it, and
  outside a repository a trusted folder covers its subdirectories. The daemon's own git (turn-end message,
  `/status`, the app's Files panel and GitHub view) runs only in a repository whose key is trusted
  (`trust.trustedRepository`).
  An untrusted folder starts nothing, and the reply says to open `claude` there in the terminal
  once and accept the dialog; `/bind` runs the same checks (`directory.checkDirectory`: missing,
  unreadable, untrusted) and gives the reason instead of promising a session. What the owner does
  is in [How trust applies to git](../setup/reference.md#how-trust-applies-to-git); how a folder's repository
  and key are found, and what the daemon has not verified on Windows, is in the header of
  `src/agent/claude/trust.ts`.
- The session asks the back end for a start with the thread's own directory, the thread's stored
  session id to resume and its stored effort level: the `StartOptions` built in
  `ThreadSession.connect`. `ClaudeSession` makes the SDK's options of them
  (`ClaudeSession.#options`), adds the owner's own settings sources (user, project and local:
  `THREAD_SETTINGS_SOURCES`, which a probe's `ClaudeStartOptions` can replace), and four more make the session start as a terminal
  session does: the `claude_code` system prompt, `askUserQuestion.previewFormat` set to
  `markdown`, `CLAUDE_CODE_FORK_SUBAGENT=1` and `CLAUDE_CODE_WEB_SEARCH_REFILLS_PER_HOUR=100`. The
  environment is the terminal's defaults, then the daemon's own, then the Claude Code variables
  the owner's file sets (`VARIABLES` in `src/agent/claude/module.ts`), then
  `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, which nothing overrides: the back end passes the
  `session_state_changed` record on as `state_changed` (`working`, `idle`, `waiting`). The session
  the usage probe starts gets none of this. The reason for each option, with the measurement and
  the date, is the comment above its constant in `src/agent/claude/session.ts`.
  Of the two servers built into Claude Code, computer use is never there in an SDK session and the
  Chrome integration is there only when the owner chose "Enabled by default" in `/chrome`
  (`chrome.chromeEnabled`, read at every start; measured: "Built-in servers"). The daemon adds no
  rule of its own to the browser tools: a call Claude Code asks about goes through the permission
  callback like any other (measured: "Chrome in an SDK session"). The MCP servers the owner
  configured load as in the terminal.
- After the start, `AgentSession.info` gives the commands the session offers, with their aliases
  (for `/help` and `/`), its models, and the permission mode Claude Code started in
  (`PermissionModes.nativeMode`, kept as reported). All three are read from the SDK's initialization
  result, which carries the aliases and the mode (measured: "Initialization result"). `/bypass-permissions off`
  returns to that mode, or to `default` when the folder's own settings start it in
  `bypassPermissions`. An agent that reports no mode (`AgentInfo.permissionMode` null: a release can
  drop the field, which the SDK's types do not declare) is read as `default` and, for a thread whose
  stored choice is off, sent `default` anyway, since the process may have started in bypass; the log
  says once, with the channel and thread ids, that the agent reported no permission mode.
  `PermissionModes.bypass` is the one answer to "does this run in bypass": the
  owner's choice when there is one, else `PermissionModes.nativeMode`. The turn-end message's `⚡ bypass permissions on`,
  `/status` and the channel list both read it.
- The daemon never chooses the mode a thread runs in with bypass off: it is the one the owner's
  Claude Code settings give (`permissions.defaultMode`). `PermissionModes.mode` holds the mode the
  session runs in: what the agent said it started in, then each mode a call or an approval set and
  each one the agent moved to by itself, which the back end tells through `ModeMoved` from the
  `permissionMode` of Claude Code's `status` records (measured: "Permission mode status"), and, when a
  client in plan goes away, the mode the next one starts in. The `Mode:` line of `/status` shows it,
  read under the setup lock; the turn-end message and the channel list mark bypass alone. When
  Claude Code refuses the mode `/bypass-permissions off` returns to (auto mode on a model that has
  none), `default` is set instead, since the refusal leaves bypass running.
- If the thread's stored session cannot be resumed (its transcript was deleted), the back end's
  start fails with `ResumeRefused`: Claude Code answers the start with an error result, and
  `ClaudeSession.ready` reads the stream to its end to tell that from a process that failed to start
  (measured: "Resume of an unknown session"). The thread's entry stays (#148: its messages remain in
  the chat, and a transcript that comes back is used again), the session ends
  (`SessionGone`), and its reply, and every reply still waiting in it, says so
  (`texts.SESSION_GONE`). The next message in that thread builds a new session from the entry and tries the
  resume again, 1 to 5 seconds to a refusal. Any other failure of a start leaves the thread as it is, and its next
  message tries again. If the thread's directory no longer exists, nothing starts and the reply says
  so (`texts.DIRECTORY_MISSING`). If macOS privacy protection denies the daemon the directory (a
  launchd service does not inherit Terminal's access to `~/Documents`), nothing starts and the reply
  says how to grant access.
- If the Claude Code process exits or its stream fails, the back end ends the session's events with
  `process_lost`, whose reason is its own words for a process that exited or the name of the
  failure, never its message. The SDK throws a plain `Error` for a process that ended, so the back
  end names it by the start of that message, as the SDK's troubleshooting page says to:
  `ProcessExited` for an exit with a status other than 0, `ProcessKilled` for a signal,
  `ErrorResult` for an error result reported before the exit. A start or a request the SDK
  rejects with one of those errors fails under the same name (`ProcessLostError`). The requests the thread had open are denied and their messages
  deleted, as a close does it (`OwnerRequests.settleRequests`), so none keeps buttons nobody can
  answer and the session stops counting as waiting for the owner: the idle close can fire and
  `/stop` has nothing left to deny. The open reply ends with an error line, every waiting message
  is told, and the next message starts a new process, once the lost process's reader has ended.
  A failure of the chat while a reply is written never stops the session or the running turn.
### Messages, the same-folder hold and the thread start

- Messages are sent to the agent at once when it declares `promptDuringTurn` (it takes them into the running turn or runs them next), else queued and run one at a time; each turn gets its own reply in the thread. A `!command` waits until no turn runs and nothing is sent (`ThreadSession.untilIdle`). `/stop`
  interrupts the running turn, denies its pending approvals and stops the thread's background tasks
  (`AgentSession.stopTask`), those the agent says live and the core never saw start included; with
  no turn running it closes the process whenever the thread is worked on (`ThreadSession.workingAside`); an interrupt or a stop of one task that the agent refuses is logged by
  the error's name and the others go on. It then shows `✅` on the root through `ThreadSession.react`, which clears
  `ThreadSession.errorStanding`: a stop the owner gave is not an error.
- The same-folder hold: before a message would wake an idle session (`messages.messages`), a
  live session of any other thread, of any channel, whose resolved folder is the same and is not
  idle (`SessionManager.workingIn`) makes the daemon ask first, unless the message says
  `InboundMessage.beside` (the owner turned the question off in the app):
  `Another session is working in this folder: <link>. Send anyway?`, with the buttons `Send anyway`
  and `Don't send`; the link is labelled with the busy session's title as the agent lists it
  (`SessionManager.sessionsIn`), `Session` while it has none (`hold.holdFlow`, which puts it to the
  owner as a `HoldRequest`; the wait is kept
  in `hold.Holds`, memory only). The wait runs
  inside the thread's own arrival lock (`messages.messages`), so a later message of the same thread
  queues behind it and opens no second hold. `/stop` inside the held thread or a top-level `/stop`
  of its channel cancels the wait the same way `Don't send` does (`Holds.cancel`); so does
  `SessionManager.drain`, which also cancels every hold still open when a restart starts (a hold
  opened after that point checks `SessionManager.draining` itself, since the drain never revisits
  it). Either way the owner gets `Not sent.`; a hold a message could not post is cancelled and told
  `texts.HOLD_UNPOSTED`, failing closed: nothing is sent into a folder another session is using.
- A shell command (`!<command>`, `commands.Shell`): routed before the words, in the thread's
  arrival lock as a prompt is (`messages.messages`), so a later message of the thread waits for
  it. It is refused when `PARDNER_SHELL` is off (`Config.shellCommands`), when the agent does not
  declare `shellCommands`, outside a session's thread and in a session that never ran. Otherwise
  it passes the guards a typed message passes, in the same function (`deliver`, which runs inside
  the arrival lock its caller holds): the restart refusal, the same-folder hold and the terminal
  that holds the session. Then `askOwner` puts a `ShellRequest` to the owner, kept in `hold.Holds` with the kind `shell`, so
  an answer of another kind never resolves it; `Cancel`, `/stop` and a drain end it as `Don't send`
  ends a hold. After `Run` the hold and the terminal are looked at again, since the owner may
  have taken minutes to click: a session that started working since, or a terminal turn, is asked
  about; one the owner already sent beside, or a terminal already allowed, is not. Then `Run`
  queues a `Turn` that carries the command (`ThreadSession.submit`). The worker
  runs it before it sends anything (`ThreadSession.runShell`, over `shell.runShell`: Bash in the
  session's folder, in the environment and with the timeout of the agent's `ShellMode`, the
  command leading a process group that a stop or the timeout ends whole; its output is kept to a
  head and a tail while it streams, and a process it leaves in the background goes on once Bash
  exits), then replaces the turn's prompt with `ShellMode.prompt` of the run and keeps
  `shell.shellHead` on the turn (`Turn.head`). `startTurn` writes it before the agent's answer;
  when the agent takes the prompt into a turn already running, `ThreadSession.headTaken` writes it
  there; a turn that fails shows it before the error, and one a drain drops is named in the note
  with how it ended. After the run the worker connects again and checks `settled` and the drain
  once more, in the same step as the send. A `/stop` during the run ends it and stops the rest as
  any `/stop` does: the reply shows the run as stopped and the agent is sent nothing.
- `/stop` and the context read of a turn's end (`ThreadSession.readTurnEnd`, for a reply and for
  a run's card), which may never answer: a stop ends the wait of a read that is out, and the end is
  drawn as for a process that is not asked, with the context last read. The process stays.
- Thread start: a session's first prompt is held before the same-folder hold and before anything is
  sent, and asks the owner nothing. It runs for a top-level message that opens a session (a prompt,
  files, or a `/name` passthrough), and for a reply in a thread where nothing was ever sent
  (`ThreadSession.neverRan`: no turn queued and no stored session id), as after a stop or a
  same-folder hold's `Don't send`. `start.startSession` connects the agent session, then applies
  what the thread starts with: the choice the session kept (`ThreadSession.startChoice`, which a
  top-level message's own `start` sets when the thread opens, and the thread's `start` in `state.json`
  restores), else the channel's `defaults` in `state.json`, else `default` and `normal`. `start.startChoice`
  reads it against the live model list (`setup.choiceOf`: a model or level the agent does not list
  reads as `default`; an agent that lists no model takes a level from its own `effortLevels`) and
  against the modes the agent has (a `plan` or `bypass` it has no word for reads as `normal`).
  `ThreadSession.start` applies it, and the start is authoritative: effort and bypass are
  written from the choice whatever `state.json` held (a restart can have left either). Before the
  start (`ThreadSession.beforeStart`) `/bypass-permissions on` and `/plan` are refused
  (`texts.BYPASS_BEFORE_START`, `texts.PLAN_BEFORE_START`) and a bypass off goes into the kept start
  choice, where it also cancels a bypass on still being made; a word typed while the start is applied waits for it. A start that reads its choice again
  after the connect lays the switches the words named over the one it began with, so a switch no
  word named follows the channel's defaults. The modes
  are written before the start waits for the setup lock (`PermissionModes.startChoosing`) and made
  under it (`startModes`). The mode `normal` applies and stores nothing, so the owner's own Claude
  Code settings decide, a folder that starts in bypass included; `bypass` is stored and applied as
  `/bypass-permissions on` does, also in a folder that starts in plan; `plan` is set before the first
  turn and is not stored (measured: "Plan set before the first prompt"). A channel's plan with bypass
  after it (`Choice.bypass`, only beside `plan`) stores the switch off and keeps the owner's word for
  the approval before plan is asked, so bypass is never set at the start; when plan is not taken, what
  waited is dropped, a session in bypass is moved to the normal mode (the start fails if it stays in
  bypass) and the thread is told `PLAN_START_NOT_SET`. `startChoice` keeps it only for an
  agent that has both modes: with no plan it is `normal`, with no bypass plan alone, and an off the
  owner said (`bypass: false`) is kept with any mode. An effort the live session does not run at is
  stored and set on the live session with `AgentSession.setEffort`: the Claude back end declares
  the capability `liveEffort`, and no session is reconnected for it (measured: "Effort set on a
  live session"). A back end without that capability would get a fresh session, which loses
  nothing since no prompt has been sent. A non-default model is `AgentSession.setModel` on the live
  session (not stored: it survives a resume and leaves the owner's default alone, measured: "Model
  survives resume"). The Claude back end types `/model <model>` into the idle
  session, under a uuid of its own, and reads that turn itself: the thread shows nothing of it,
  though the command stays in the session, so the model sees it and its transcript holds it. Every
  record from the push to the `command_lifecycle` `completed` that names the uuid (the replayed
  command, its states, its output, its `result`, a status, the hooks that fire in it) stays in the
  back end and no event of it reaches the core, the records of background tasks excepted: the
  command runs beside tasks that were there, and a task can end meanwhile; the caller resolves at the `result`, or at that
  `completed` when no result came; a `cancelled` naming the uuid ends it too and rejects the caller
  that had no result. The transcript lines of the command's turn are hidden with its records, which
  each carry the mark taken as they came. When the mark of the command's end is null, or the file
  was found elsewhere since it was taken (a transcript folder hashed otherwise), one more hidden
  read follows with a mark taken in line (`ClaudeSession.#dropCommandLines`); a valid mark is kept,
  since the caller is resolved at the `result` and the next turn may already be writing. The in-line mark, on the two paths that take it, can cover next-turn lines already written, and those are dropped. A line
  flushed after that read, or a `stat` that keeps failing past the command's end, is read with a
  later record. The `idle` the session says after it is read as any state: the activity line
  does not change. An `interrupt()` while the command runs (`/stop`, which `ThreadSession.stop` forwards while a
  start is applied) makes `setModel` reject and closes the session, so `ThreadSession.start`
  undoes the start and the owner gets `Not sent.`; the first prompt of a start that went through
  runs on the chosen model. It does not call the SDK's `setModel`: on Claude Code 2.1.301 it left an override that a
  later `/model` to the model the settings name did not undo, and on 2.1.347 it no longer does
  (probe claim P27, 2026-12-15). The command's turn stays out of the thread, but the session
  holds it: the model sees it (measured 2026-10-16, SDK 0.3.301, Claude Code 2.1.301) and it enters
  the session's transcript, so a terminal `--resume` of the session lists `/model <model>` and
  `Set model to <name>`. The choice stays on
  the session until its first prompt is queued: whatever an unsent start applied (stored effort,
  bypass, the agent session with its effort and model) is undone by `ThreadSession.forgetSetup`,
  called when the start fails, when a stop comes before the prompt is sent, when the same-folder
  hold cancels after the start, and before each new start, but `startChoice` is not, so the thread's
  next message applies the same choice again. A choice from the channel's defaults is read again
  after the connect, where a plan or bypass switch that a word or a `set` chose meanwhile is left
  as it is, and at the next start; a restart before the first turn keeps none. The choice the owner made
  with the thread's first message (the app's `Send Message` window) is kept in the thread's entry in
  `state.json` as `start`, in the shape of the channel's `defaults`, written when the message
  opens the thread (`routeRead`, only for a thread that never ran and holds no choice yet) and
  removed when the agent gives the thread its first session id (`StateStore.setSession`). Until
  then `SessionManager.session` seeds a new session object with it, so a hold's Cancel, a stop
  or a restart leaves it for the next message. The channel's `defaults` are not touched, and a
  thread pruned for never starting takes its `start` with it.
### Status and the activity line

- Each `ThreadSession` asks its `ThreadChat` for one of four statuses (`working`, `waiting`, `done`,
  `error`; for a chat that declares `rootStatus` only), and the provider shows it on the thread's own root message: a
  top-level owner message, or the owner's own `/resume` message. Every change of the status goes through `ThreadSession.setStatus`, which sets the
  word asked last, its copy in `state.json` and the root together. `ThreadSession.react` asks for a status at once and does not await it, since a status
  must never delay a turn, and the chat makes the changes in the order asked; the one exception is
  `✅`, awaited right after the end of the reply it follows, so it never shows first. `⏳` working: a
  turn is submitted or sent, or a report turn starts. `✋` waiting: an approval or a question is
  open, back to `⏳` once it is answered and the turn continues. `✅` ended: the reply to the latest
  prompt ends with nothing else of the session running, queued or owed (`ThreadSession.idle`); a
  second prompt queued behind the first keeps it `⏳` until everything has ended. `❌` error: a turn
  fails, a restart's drain drops a queued or taken turn, `SessionGone`, or a shutdown's drain cuts
  short a busy session that the next start does not take up again (one it does keeps `⏳`). A session whose only unfinished work at the shutdown is a task the drain
  left out (`TaskBook.mayHaveOrderedRestart`) gets `✅` instead. `🔄` restarting: while a
  stop waits for the thread, the root shows it in place of `⏳` (`ThreadSession.rootStatus`, the
  chat seam's `RootStatus`), so the channel's own view says why the session has not ended; it is
  never written to `state.json`, and the close that ends the wait replaces it with `✅` or `❌`. A
  `❌` stands until new work
  starts (a submit or a report turn, both of which clear `ThreadSession.errorStanding`), never
  flipped back to `✅` by some unrelated task's own idle sweep in between
  (`ThreadSession.reactDoneIfIdle` reads that flag, not the provider's record of what it drew,
  which can lag a quick turn). A close of an idle session (the idle close, a
  restart's drain) aborts the reader's wait for a change of the status, and the call in flight still
  runs to its end; `ThreadSession.close` calls `ThreadChat.settleStatus`, which makes the change
  asked for last and makes no call when the root already shows it. A session rebuilt on the same
  root (a restart, a resumed thread) starts from a fresh state of the provider's, so an earlier
  session's leftover status never sits next to the new one. A status the chat refuses for good is logged once for the whole process and the provider stops asking for the
  rest of the run. A top-level word (`/status`, `/stop`,
  `/bind`) is not a session and gets no reaction of its own.
- `ThreadSession.workingAside` says whether the agent works in the thread beyond what a prompt's
  own turn says, which a chat that keeps the bot's state tells its app (`botState`). It is true from
  the submit to the end of a prompt with no message of the owner's (the one after a restart),
  with or without a process, and while the agent has a process and one of these holds: a background task lives (the last
  `tasks_live` is not empty; for an agent without `declaredTasks`, a task that outlived its turn
  runs or ended less than 30 seconds ago with no notification yet), the report of a task is
  awaited, the line of a task's end is being written, or a turn the agent started itself runs. The
  plain turn of an owner's prompt does not count: its messages say it. `/stop` and `/terminal` ask the same
  value to decide whether there is work to end. The chat is told at each change, from
  `ThreadSession.showThreadStatus`.
- `ThreadSession.runningStep` is the file the thread writes now, which the same `botState` carries: the newest
  call still open of a tool in `ToolVocabulary.writes` whose line a reply holds, taken from `call_preparing`
  or else `call_started` (`RunningSteps`, `running-step.ts`, in memory alone). It goes at the call's end, at the
  turn's end, at the session's end and, for a call that never started, at the next start or end of a top-level
  message. The chat is told at each change.
- Each `ThreadSession` also has the thread's activity line (`ThreadChat.showActivity`; for a chat
  that declares `activityLine` only), which the provider draws as the chat's line under the thread's last message, saying what
  `ThreadSession.threadActivity` gives in the chat's own words . `Working…`
  while a prompt of the owner's is owed its answer: queued, taken, sent and not yet started, or
  its turn running (`ThreadSession.promptOwed`), and while the agent says it
  works (the event `state_changed`, for an agent that declares `declaredState`): a turn it
  starts to report a task, from before that turn's first event, and the wait for a subagent
  left in the background. A turn that ends under `Working…` keeps it, a stop excepted, until
  its ✅ and turn-end message are drawn (`ThreadSession.turnEnding`), which `reactDoneIfIdle` draws side
  by side, so the line gives way to the turn-end message with nothing blank between them. The last state
  is forgotten when the agent's process is lost. The
  line never counts what still runs: the list under the last reply at rest does. `Compacting conversation…` from the event `compaction_started` to
  `compaction_ended` (beside the compaction's line in the reply, which every chat gets), a report turn included: Claude Code
  opens a compaction with a `status` system record that says `compacting`, repeats it while it
  lasts, and ends it with the `status` record that carries `compact_result`, and the back end says
  each once. The first event also starts the turn it belongs to, when one is due. During a stop
  that only background tasks hold, the line says `RESTART_WAITS` whatever the turn-end message shows.
  Nothing while an approval, a question or a hold waits on the owner, while `/stop` winds a turn
  down, and once the session is closed. `ThreadSession.showThreadStatus` brings the status to that
  line after anything that can change it (every `ThreadSession.react`, the start and the end of a
  turn, a failed or dropped prompt, `ThreadSession.abandon`, every change of the running tasks
  through `ReportWait.showRunning`). `ThreadChat.showActivity` never waits on the chat: the provider makes its calls in order, so two
  quick changes end on the last one and a turn that ends at once sets nothing. 
  An answer to a word typed in the thread (`/stop`, `/bypass-permissions`) is posted outside the session:
  `Answers.deliver`, the one function those posts go through, tells `SessionManager.wrote`, which
  reaches the live session's status the same way (`ThreadChat.written`). `ThreadSession.close`
  clears the status after it has cancelled its tasks (`ThreadChat.close`). Nothing about it is
  stored.

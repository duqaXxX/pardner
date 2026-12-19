# Architecture: turns, the title and bypass

Back to [Architecture](../architecture.md).

The sections of this page:

- [Turns and background tasks](#turns-and-background-tasks)
- [A prompt taken into a running turn](#a-prompt-taken-into-a-running-turn)
- [Idle close](#idle-close)
- [Scheduled runs and the loop card](#scheduled-runs-and-the-loop-card)
- [Bypass](#bypass)
- [The title on the root](#the-title-on-the-root)
- [A thread's field messages](#a-threads-field-messages)

## Turns and background tasks

- One reader task follows `AgentSession.events` for the life of the agent session
  (`ThreadSession.read`). A turn has no start event: it starts at the first event of
  `constants.TURN_EVENTS` that arrives with no turn running (a message's start, a text, a call, an
  error message, another session's message, a subagent's message, a turn's end), or earlier at a `task_started` with no call id that comes while a
  message is sent and no report turn is expected: a skill with `context: fork` typed as a command
  runs its agent before the turn's first message, and streams none of that agent's calls, so its
  line shows the command while it works. A task event that names a call held by a reply whose
  background subagent still works goes to that reply, as the subagent's calls do (their
  `parentCallId`). A subagent's own event that no reply holds, while no turn runs (an agent
  continued with `SendMessage` in a daemon that never saw the call that first started it: its events
  name that call), starts no turn. The session id is stored as soon as a `session_started` event
  reports it, and again on each `turn_ended` (so `/clear`, which starts a new session, is recorded);
  on `turn_ended` the reply is closed, and the turn-end message follows once the session has ended. The turn stays active until the reply is
  closed. A close that does not drain (`SIGINT`, a second signal, the drain's limit) cancels the
  reader: when that comes before the reply was closed out, `ThreadSession.finish` leaves the turn
  active and unsettled (`ThreadSession.cutBeforeClose`), so that `ThreadSession.abandon` ends the
  reply. The turn's result had arrived, so its answer is whole: the reply's stream stops without
  the line of a reply cut short, and the turn-end message follows as at any forced end.
  The prompts that result released get the note of a normal end, once (`turn.takenNote`); an
  owner's prompt whose turn a report's result ended is named among the prompts not sent. The root's
  status is the one of a turn that ended when no prompt was dropped, no error already stood and no
  task of any reply still ran.
- A background task that finishes between turns sends its notification while the session is idle,
  then Claude Code starts a turn of its own to report it. That turn renders into the reply that
  started the task only while that reply is the last thing in the thread
  (`ThreadSession.openingTarget`, keyed by the task id through `ThreadSession.taskReplies`),
  appended after that reply's own body with one line per task it reports, the tasks that had ended when the agent began the turn (a `session_started` with no prompt queued sets their lines aside; a task that ends after it waits for the next report), as the terminal prints it (`ThreadSession.endedLine`), except for a command that has a line in the reply that started it (the line closes in place and the app writes `✓ Done · 5m 00s` or `× Failed · 5m 00s` on it, so its end line is an entry with no words that still names the reply, and keeps the words in `EndLine.said`: a report that renders into another reply than the one that holds the line gets them back, before the agent's words, because the line is out of sight there; the turn of a message of the owner's that waits while the command ends writes them first in its reply, from `endedAhead`): a command's notification
  `summary`, which already reads `Background command "..." completed (exit code 0)`, or
  `Agent "<description>" finished` built from the task's `task_started` event, since an agent's
  `summary` can be its result or a note for the model, except for an agent that failed, whose summary is the reason and follows the words, and for a completed agent that a task it started still outlives (`ThreadSession.waitsOnOwnWork`, from the `parentTaskId` of each task it starts): it is not done, and the line is the terminal's `Agent "<description>" is waiting on its own background work` (`texts.AGENT_WAITING`, Claude Code 2.1.299 on), written with no mark; plus the duration when the notification's `usage` reports `duration_ms` and, for an agent, the count of its calls when `usage` reports `tool_uses` and the agent made some (` · 7m 1s · 23 calls`); an agent's end is that line with its card under it, in the reply it renders into, also when the end falls inside the turn that started it, and also for an agent the owner's `/stop` stopped while the stopped reply is still writing
  (`constants.TASK_WORDS`, `constants.SUMMARY_IS_END_LINE`, both keyed by the `kind` of `task_started`). No new message follows for it; when
  that reply is no longer tracked (a restart or an idle close dropped it) or is not last, the
  report renders into the thread's last reply when that one is at rest (tracked, not ended, and
  last: `ThreadSession.restingLast`), also when the turn names no task; with no such reply it gets a reply of its own at the bottom. A message sent meanwhile is not held back (an agent without `promptDuringTurn` still waits for the report turn).
  With no task end seen, no line opens it (`ThreadSession.openingTarget`). A background
  subagent's end also gives its words a card under its end line, as the terminal's message
  from it that `ctrl+o` opens: titled `Message from <type>`, the words its body, up to
  `texts.MESSAGE_LIMIT` characters (`texts.MESSAGE_FROM`, `ThreadSession.messageOf`,
  `TurnRenderer.feedCard`, a `TaskUpdate` with `message` set, which a chat shows open on its
  output). They are the event's `report`: in the Claude
  back end the notification's `handback_report.text` when the subagent handed its report back
  (auto mode; the summary is then a note for Claude), else its `summary`. A report it sent
  (`reportSent`) shows at once, while it waits on its own work too; what it only said last shows
  once nothing of its own runs; the same words are not shown twice for one task.

  A background task that ends while a turn runs is reported either by that turn or by a turn the
  agent opens by itself once it has ended (recorded 2026-10-15 on Claude Code 2.1.300:
  `task-end-in-turn-folded`, `task-end-in-turn-unfolded`). The agent tells them apart in the
  stream: a notification the running turn takes is replayed as a user record whose origin names
  the task's run, and the back end says so as `notification_folded`; one that is not replayed
  before the turn's result is owed a turn of its own. For an agent that declares
  `foldedNotifications`, `ThreadSession.unfolded` holds every such task whose `task_ended` has
  `foldNamed` from its end, with the reply that shows it, until `notification_folded` clears
  it. For a command whose line says its end the entry also holds that end, the words of
  `endedLine` in `EndLine.said` (`inReply` puts them back only for a reply other
  than the line's): `notification_folded` writes them into the reply of the turn that took the
  notification, and the report turn of one never folded opens with them (`openingTarget`), so
  they are said once, above the agent's words. An agent that does not declare
  `foldedNotifications` takes the task as reported by the turn it ended in, and the words go into
  that turn's reply when it ends. A stopped task is never held there: none gets a notification of its own, and a Monitor past
  its deadline reaches the turn as one of its lines, with no run (recorded 2026-10-20
  on Claude Code 2.1.303: `monitor-expired-in-turn`, `monitor-ended-in-turn`). A task still there
  when the turn ends keeps its reply at rest with no turn-end message (`ThreadSession.stillOwed`) and is
  waited for as a task that ended between turns is (`ThreadSession.expectUnfoldedReports`,
  `injectedExpected`, `constants.INJECTED_TURN_WAIT`); the report turn renders into that reply
  (`ThreadSession.openingTarget`), and if none comes the sweep closes the reply out with its
  turn-end message. A turn that does not end with `done` waits for nothing. Without the capability the
  reply closes with its turn-end message when the turn ends. A replay that comes after the turn's result is
  not handled: none was seen, and a notification replayed once the wait has begun is cleared by
  the wait's end. When a message was already sent
  and waits for its turn, that turn comes first, so nothing waits; the turn that reports the task
  follows it on its own (measured: "Prompt sent before a notification"; an older observation,
  "Report inside a queued turn", saw none follow). If no turn follows within
  `constants.INJECTED_TURN_WAIT` (30 seconds), the queue moves on; a notification for a task no
  reply tracks is then posted on its own, and one for a task a reply still tracks ends that reply
  instead, since nothing more is coming for it either. When a queued message and a notification
  cross, the prompt's replay tells whose turn starts, before its first word
  (`ThreadSession.whoseTurn`). Where no replay settles it, `turn_ended` tells who started the turn,
  and the queue is put back in order (`ThreadSession.settle`, which logs it); that one reply can
  then carry the other's label. A message a `/stop` in the gap may have cut with its turn is in
  doubt (`Turn.inDoubt`) until its replay shows it runs or the wait drops it: no turn that shows
  something before its end, no compaction, refusal or task end is put on its account
  (`ThreadSession.owed`), while the thread's status still counts it. A turn that a further stop
  cuts at its start is still the turn of the first message sent, in doubt or not, when its end
  names that message among those it answered (`turn_ended.answers`): a scheduled run that fails
  before its first step names none, and the message stays in doubt for the wait to drop. Such a
  turn is guessed to be the next message owed, if any; when its end says the agent started it
  (`turn_ended.startedBy`, which the Claude module reads from the run's start, #270), the message
  is never told not sent (`ThreadSession.cutAtStart`) and gets its own turn back (`settle`).
- A task a subagent started and left running (`ThreadSession.ownedBySubagent`, a command
  promoted through `TurnRenderer.takePromoted`, or one whose `parentTaskId` is a subagent the
  session knows) gets no end line: its end is told to the subagent, whose own end is the one the
  conversation reports. The parent covers a subagent continued after a restart, whose records
  name a call this process never saw.
- An end line is written `aside` (`ReplySink.text`): a line about the work, which a chat may draw
  smaller, as it draws the count of a run of calls. The list of what still runs counts the tasks in
  the background alone (`TurnRenderer.backgroundTasks`): a task whose call still waits for it
  shows on that call's line.
- A task that outlives its turn keeps its line in the reply that started it: the session maps the
  task id to that reply, and every later task event for it updates that line only, never another
  reply. A subagent or a command in the background has no line there: when it ends while
  a turn runs, its end line is written into the reply of that turn, as the terminal prints it
  among the turn's calls (`TurnRenderer.lineless`); when it ends while a message of the owner's
  waits for its turn, the line opens that message's reply; between turns it opens the report, as
  below. A background subagent's own calls (a `parentCallId` pointing at a call of an ended turn) belong
  to that reply the same way (`TurnRenderer.owns`), write nothing and never open a reply. A notification for such a task still makes the
  next queued message wait for the turn Claude Code starts to report it.
- The report of such a task renders into the task's reply only while that reply is the last thing
  in the thread (`Reply.last`): no message of the owner's and no other reply's message below it. The
  relay chat answers it from the thread's real order (`src/chat/relay/order.ts`): it queues each row
  the app draws at the bottom (a part, a line's text, a notice, a say, a tell, a request card, a file,
  a turn-end message, a scheduled run's line, an answer the bot writes with text and no part) with a name, and
  reads every message of the other senders in the thread (a prompt, a text), so a reply is last when
  its newest row has nothing after it. `overtaken` follows the queue order of the replies' rows; the
  core reads neither it nor the tracker's other state. Edits, titles, next hints and images are no
  rows, and the closing answer of a reply is drawn inside its own parts.
  `ThreadSession.openingTarget` takes the first of the ended tasks' replies, then the reply of the
  task the agent named, that is still tracked, not ended and last. With none, the report renders
  into the last reply at rest (`ThreadSession.restingLast`), and only with no such reply does it
  open one of its own at the bottom, a message of the owner's below the last reply being such a case.
  To keep one there, `ThreadSession.stillOwed` also counts, for the reply that is last, the tasks
  of tracked replies that are no longer last (`ThreadSession.owesItself` is the reply's own part).
  A reply that rests only for that wait owns no task, so `restingLast` finds it in `ThreadSession.resting`. A reply that ends with a message of the owner's or another reply below it (`Reply.last`) because the
  task's notification never came is logged at INFO (`a reply ended with no report under it in
  <where>`) by `expireInjectedTurn` and `expireUnreported`; nothing is posted for it.
- What is still running is counted by each task's `kind`, which the back end sets from the type
  Claude Code names (`constants.TASK_WORDS`; the kind `other` counts as a task) and said once, as a
  list: a title (`2 agents · 1 shell still running`) and a line per task, in the order they started
  (`ThreadSession.runningList`, handed over by `ThreadChat.showRunning`). The chat draws it under
  the thread's last reply once it rests, above the turn-end message if that reply has one; a newer reply takes it off at its first message and shows it once it rests, and
  goes when nothing runs. The thread's status line never says it.
- When the Claude Code process goes away (shutdown, an idle close, a process that exits), its tasks
  go with it: their lines close with `Stopped` and the list empties. The map lives in memory only.
## A prompt taken into a running turn

Claude Code can take a prompt sent during a turn into that turn: the turn ends with one result
for both and the prompt gets no reply of its own. The core sends every prompt at once
(`promptDuringTurn`), so the replays below are how it learns which turn answers which prompt.

- Every prompt goes out under a uuid of the daemon's own, and Claude Code replays it with that
  uuid (`--replay-user-messages`); the back end turns the replay into `prompt_taken`
  (`ThreadSession.acknowledge`).
- A replay after a turn's `init` and before its first stream event names the prompt that turn
  answers. Several can come between turns (measured 2026-11-09, two prompts sent during the last
  words of a turn): `ThreadSession.announced` is an ordered list, the first is the turn's own and
  the others are taken into it. A replay inside a running turn means the agent took the prompt into it
  (`ThreadSession.whoseTurn`; measured: "Prompt replay", "Prompt sent before a notification").
- A prompt taken in is released (out of the queue, its wait over) and answered by the turn's
  reply, an owner's turn included (the turn's own prompt is not counted), which ends with the note `texts.TAKEN_INTO_REPLY_ONE` (`ThreadSession.finish`).
- Where no recording covers the turn (it opens with a compaction, a command, a prompt with an
  image, a failure before its first word) the session takes the first waiting prompt's and
  corrects the guess at the turn's end (`ThreadSession.settle`).
- `AgentSession.interrupt` with such a prompt queued ends the report turn with
  `error_during_execution`, and the prompt then runs as a turn of its own. What Claude Code does
  with a prompt taken in when `/stop` interrupts is not measured.
- A session abandoned first (a lost process, a close, a restart) gives a prompt taken in the same
  note as at a normal end, and lists among the messages not sent only those not taken in (a
  prompt dropped with the process is not in the transcript a resume reads, measured 2026-11-09).
- `/stop` with prompts sent and no turn running still interrupts, but leaves `interrupting`
  down: the turn that starts afterwards reacts `⏳` as any turn does, and its stopped end puts
  the root back on `✅` (`ActiveTurn.afterStop`). The channel's stop drops the goal after that turn's
  end, as after any stopped turn (`stopTail`). An interrupt 50 to 300 ms after a send from idle
  cuts the turn before the model: `init`, then `error_during_execution` with `num_turns` 0 and no
  replay (measured 2026-11-09). The prompt then gets the note that it was not sent, in place of an
  empty `Stopped the current turn.` (`ActiveTurn.replayed`); an interrupt at 0 ms is ignored and
  the prompt runs. A command of the agent is never sent into a running turn: it waits for
  `ThreadSession.untilIdle` like a `!command`.

The order of replays, the cases above and what is released when are in the doc comments of
`ThreadSession.acknowledge`, `ThreadSession.whoseTurn` and `ActiveTurn.taken`.

## Idle close

- A thread's process closes on its own after `constants.IDLE_CLOSE_SECONDS` (an hour) with
  nothing running, sent, taken or queued, and no approval, question or background task pending
  (`ThreadSession.idle`). The next message starts it again with the stored session id to resume,
  silently (`ThreadSession.closeWhenIdle`).
- The timer is armed or cancelled wherever that state could change, and re-armed before a lookup
  reaches a caller, so it cannot fire between a lookup and the caller's next `await`
  (`ThreadSession.idleTimerCheck`, `ThreadSession.touch`).
- A thread whose agent lists a scheduled job is not closed: the wait goes on hour by hour for
  `constants.LOOPS_BELIEVED_SECONDS` (7 days, the time Claude Code keeps a job) after the agent
  last listed it, since the list is reported only when a turn ends. The list is kept in memory
  only, and `/status` shows it (`ThreadSession.scheduledJobs`).

## Scheduled runs and the loop card

- A turn the agent opens with no owner prompt behind it and no task end to report, while a
  scheduled job is believed (`ThreadSession.opensRun`), is a scheduled run. Nothing marks its
  start for the core; Claude Code marks it on a record the SDK does not declare
  (`command_lifecycle` `started` with `wakeup_source`, measured 2026-11-13), from which the Claude
  module reports the run's end as the agent's (`turn_ended.startedBy`). It runs through the same start and end of a turn as any other, with a `LoopReply`
  (`core/reply/loop-card.ts`) as its reply: the renderer feeds it, it keeps the words and drops
  the calls, and it writes them with `ThreadChat.showLoop` when the turn's body ends. A run moves
  no status reaction, owes no turn-end message of its own and starts no timing of work, and its end releases
  no prompt (`ActiveTurn.run`). Its result builds the turn-end message for the card instead
  (`ThreadSession.dateRun`: the same turn-end message an ordinary reply gets, with the run's own duration
  and end time), carried in `LoopCard.turn-end message` and dated by `LoopCard.at`. An approval or a question a run asks goes the normal way.
- A turn is not taken for a run when a prompt of the owner's was replayed since the last turn
  started (`promptReplayed`: Claude Code runs it in a turn of its own after a cron took the turn
  that was guessed to be its), when a background task runs, or when a report was given up on
  since the last turn (`reportGivenUp`: it may arrive late): it is an ordinary reply, the safe
  way to be wrong.
- A prompt Claude Code folds into a running run makes the turn the owner's: the prompt is released
  at the run's end, its answer is written to a reply of the owner's own with the turn-end message owed
  to it, the card is not written for that run, and the run is not counted.
- A run that left the root at work (it asked for an approval) settles the status at its end as a
  turn does.
- The report turn of a task a run started (a subagent the run's prompt handed work to) renders
  into that run's `LoopReply` (`ThreadSession.openingTarget`), while the card is still the newest
  message of the thread (`LoopReply.newest`, from `ThreadChat.loopCardLast`): the card is
  rewritten with the report's final words and a turn-end message that times the run from its start to the
  report's end, and nothing notifies. The report replaces everything the run showed, its launch
  line too (`LoopReply.rest` marks the run's end with a task still running). With anything below the card (a message of the owner's, a
  reply), the report is an ordinary reply at the bottom, as for any task whose reply is no longer
  the last. `LoopReply.last` stays false, so no other report (a Monitor's event, a task of an
  owner's turn) renders into the card.
- One card per session, whatever the jobs. The first run posts it and each later run rewrites the
  same message (an edit). Its label is
  `Scheduled run · <cadence> · run N` when exactly one job is believed and `Scheduled run · run N`
  with several, since a run names no job. `ThreadSession.loopRuns` counts the runs.
- The card shows the run's final words (the result's text, else what was written), then the
  daemon's own lines of the run (a launch line, an error) after a blank line, the end of them
  when they are too long. Its body is written once, when the turn's body ends.
- The loop ends when the believed list is empty and no turn is active, a run or an owner's
  (`ThreadSession.endLoopIfOver`, called at every turn's end and when the list arrives):
  `ThreadChat.endLoop` posts one new message, `Scheduled loop ended · N runs`, the only push of the
  loop, and lets the card go. The same message ends it when the session closes after the believed
  list expired. When the process goes away while a job is still believed (a close, a restart, a
  stop that ends the process, a lost process) and one of them is recurring, which Claude Code
  restores on resume (scheduled tasks documentation, read 2026-10-23), the message is `Scheduled
  loop paused · N runs: it resumes with your next message in this thread` instead. When the
  believed jobs are all one-shot it is `Scheduled task stopped with the session: Claude Code may
  restore it with your next message`: the documentation restores a one-shot task whose time has
  not passed and not a self-paced loop's wakeup, and the daemon cannot tell the two apart. The
  jobs and the count are forgotten in each case (`ThreadSession.leaveLoop`). The paused and ended
  messages leave out ` · N runs` when no run was shown. After a lost process the message is said
  once the lost run's card is closed, even if closing it failed, so it is the thread's last
  message. Neither the card nor the count is stored: after a restart
  the next run posts a card and counts from 1.
- A chat that declares no `loopCard` shows a run as an ordinary reply. A run that arrives while
  an owner prompt is queued is taken for that prompt's turn.
- A level set with `/effort` does not survive Claude Code's own `--resume` by itself, unlike the
  model (`/model`), so the daemon stores it per thread and passes it back as the effort of
  `StartOptions` at every start (`ThreadSession.connect`). It is read from `state.json` before each
  start and shown at once as the session's effort, until Claude Code's own report, which every turn
  ends with, corrects it; with no stored level the effort is unknown until Claude Code reports one.
  A stored level that is not among the back end's `effortLevels` is never sent, with a line in the
  log. The session stores the level of an `effort_changed` event (the back end reads it from the
  output of the command that set it); the agent's word for its default (`Capabilities.effortDefault`,
  `"auto"` for Claude) is stored as unset.
- Shutting down, once the drain has ended, closes every session (`SessionManager.closeAll`). A
  thread's own session also closes on its own: from the idle close, or at once when its stored
  session id can no longer be resumed (`SessionGone`). Either way, every reply still waiting in it
  (running, sent or queued) ends with `This reply ended before an answer:` and the reason. A closing
  session denies its open requests and takes them back, and denies without showing it a request
  the agent makes from then on (`ThreadSession.askOwner`). A closing
  session waits for an agent session that a daemon word (`/help`, `/bypass-permissions`, `/status`) is still
  starting, then closes it, and starts no other: the word gets `SessionClosed`, which tells the
  owner to send it again, and `/bypass-permissions` stores nothing. It waits the same way for a start its own
  worker gave up when the close cancelled it: the session keeps that start, and `close` returns,
  and `doneClosing` fires, only once the agent process is closed (`AgentBackend.start` takes no
  signal, so a launching process is closed when it is there). A session rebuilt to replace one still
  closing (an idle close, or a fresh lookup after a gone resume) waits for the old one to finish
  tearing down before its own first start (`ThreadSession.doneClosing`): `AgentSession.close`
  resolves once the process's stream has ended, and resuming the same session id any sooner would
  race the old process (measured: "Close, then resume").
- Logs carry channel and thread ids and error names, never prompt or reply text.

## Bypass

Bypass is a thread's own `ThreadState.bypass` in `state.json` (on, off or never chosen). An idle
close and a restart of the daemon keep it, and the next Claude Code process of the thread gets it
back when it starts (`ThreadSession.ensureConnected`), because Claude Code's own `--resume` never
restores `bypassPermissions` (documented: "Resume and bypass"). An explicit off in a folder whose
own settings start in bypass is set back to `default`, so the folder's bypass does not return
silently; never chosen leaves Claude Code's own mode. Bypass and the `/effort` level belong to the
thread, not to the Claude Code session id, so a session `/resume` opens starts with both unset
(what the owner sees: [Answers and limits of the words](../setup/using-it.md#answers-and-limits-of-the-words)).
How each case reaches the agent is in the doc comment of `ThreadSession.bypassChoice`.

Bypass is never in force while the session plans. Plan entered where bypass was in force, by `/plan on` or by the model's own move into plan (a `mode_changed` to plan with bypass in force), keeps it for after the approval: the session holds it in memory (`ThreadSession.afterPlan`, with the switch's choice, on or never chosen) and the stored switch reads off meanwhile, so a `/fork`, a restart, `/status` and an older daemon see no bypass. A `/bypass-permissions` word during plan only sets or drops that memory and sends the agent nothing. The answer to the plan's approval names the mode the session goes on in (`PermissionAnswer.mode`, which the Claude module sends as a session-only `setMode`): bypass when it waited, else the thread's normal mode, and the default mode where the folder's own settings start in plan. The approval stores the choice back and drops the memory before the answer goes; from then until the agent reports the mode, the turn ends or the process goes, `/plan` and `/bypass-permissions` are refused (`PlanJustApproved`). An approval read while a word's mode call is under way carries the mode that call sets (`ThreadSession.modeSetting`), plan never. A report of a mode may be one read late while the agent plans, so it never sends the agent a mode and never stores the switch on. A report of plan makes bypass in force wait for the approval only when the switch gives it, and an approval's answer never names bypass the stored switch does not give: it names the mode the plan leads to. After a report out of plan that pardner did not send (the owner's own allow rule or hook approved the plan, or the agent did not take the mode an answer named), the session runs the mode reported: a bypass that waited is dropped and the switch stays off, so the owner's `/bypass-permissions on` typed during plan is lost, and a bypass the agent goes back to after a `/bypass-permissions off` stays in force. `/bypass-permissions on` is refused while a request to approve a plan is open. Every report of a mode other than plan, and every loss of the process (`takePlanLoss`), drops the memory: a plan lost before its approval tells the thread `PLAN_LOST_BYPASS_OFF` (`PLAN_STAYS_BYPASS_OFF` where the folder's own settings keep plan on), and the crash repair reads a switch stored off under a logged bypass the same way (`flows/plan-lost.ts`).

## The title on the root

A chat that cannot or need not replace the root gives the thread its title beside it: the relay chat writes the title as a text of its own (`say` `title`) that the app reads as the thread's name and as the thread's [title field](#a-threads-field-messages), which the app reads first. It keeps the last title written per thread in memory so a session object rebuilt after an idle close writes nothing again, and never calls `keep`, so `root_prompt` stays empty and `/status` shows no `Prompt:` line. The rest of this section describes a chat that replaces the root.

At the end of every turn (`ThreadSession` calls `title.ThreadTitle.refresh` after the status is
shown, and does not await it), at the end of each of the agent's own messages until the agent has
answered a title or a read or a send has failed (`ThreadTitle.settled`), so the first turn's title does not wait for
that turn's end, at a `/status` that read a title, and once more after an idle close
(the agent may write its title a moment after a turn's end, which that turn's read missed), the
session asks the agent for its title
(`AgentBackend.sessionTitle`) and, for a new one, has the chat make the root read it and nothing
else (`ChatProvider.titleThread`). Both capabilities must be declared (`sessionTitles` and
`threadTitles`) and the thread must have a session id; otherwise nothing happens. A null title
(the agent has none yet) asks the chat for nothing. The last title handed over is kept in memory
for each session object, so an unchanged title costs one read of the title and no call to the
chat; after a restart the first turn hands it over again and the chat skips an edit that would
change nothing. Reads of one thread queue behind one another.

The title replaces the owner's own words in the root, so before the first replacement the core
keeps them. When the thread has no `rootPrompt` yet (`root_prompt` in `state.json`) it passes
`titleThread` a `keep` callback; the chat reads the root once, in one queued task, hands `keep` the
words in the form the agent receives a message (the root's text as plain text, the tag left out;
the chat's entities and links are turned to text first), waits for it to finish and only then edits. `keep` stores
the text (`StateStore.setRootPrompt`, which stores only if nothing is stored by then, so a second
session object for the thread cannot overwrite it); when it throws nothing is edited. If the edit
is then refused for good, the root still holds the words and the stored text is cleared
(`StateStore.clearRootPrompt`). A crash between the steps
leaves the prompt stored and the root untouched. A stored prompt, empty ones included (a root with
only a file has no words), means the root was replaced already: the core passes no `keep` again, so
a prompt is never overwritten and a title is never kept as one. A thread titled by a build that did
not keep the prompt would keep its title as the prompt; that happened on a development workspace
only. A root that cannot be read stops that replacement: it is logged and tried again at the next
turn's end (the same turn's, when the read that failed was at a message's end), unless the chat says
the refusal is permanent. `root_prompt` is the one piece of
message content `state.json` holds, because the daemon deleted it from the chat; it goes with its
thread when the thread is removed.

A root opened with a lead (`ChannelChat.open(markdown, { lead, words })`, used by `/fork` for
`Fork of <link>`) keeps the lead in front of the title. The chat remembers the lead, the rest of the
root's words, the title and `words` (what the owner typed that the root shows, one line, in the form
the agent receives a message) in the message's metadata, and
composes the root from that and the tag alone. The
chat hands `keep` the `words` before the first edit, so a fork's `root_prompt` is that one line and
the rules above (stored before the edit, cleared after a refusal for good) apply unchanged. The
channel's line names the thread by the metadata's title.

A title that resolves after a stop began (`SessionManager` closed) touches neither the chat nor the
state. A `ChatError` with `permanent` set (the chat will refuse the same call again) marks the title as
handled, so it is offered again only when it changes; any other failure is tried again at the next
turn's end, which is the same turn's for a failure at a message's end. A failure of either call is
logged as one warning with the error's name and no title or text, and the turn goes on: no refresh is
waited for, at a message's end or at the turn's.

`/status` in a thread reads the agent's title again (`sessionTitle`, before the check that the
session was not closed meanwhile, the last await of `ThreadSession.status`) and shows it on a
`Title:` line after the session lines. As the last line it shows `Prompt:` and the stored
`rootPrompt`, as the owner wrote it in the form the agent receives a message; an empty one is left
out. Each piece goes through `ChatProvider.escape` as `words`. A chat escapes its control characters there and leaves the owner's marks live. The text is
wrapped first (`quote.quoted`, lines past 1000 characters, cut after the last whitespace of a
piece, else at a grapheme boundary) and each piece is prefixed with `> `. The quote is last
because a line after it would read as part of it, and every piece carries its own mark because
`ThreadChat.say` splits a message past the chat's limit at line breaks. A value that is not known
leaves its line out, and a failure to read the title is logged and leaves that line out alone. A
thread not titled yet has no prompt. With Claude Code the title
is `SDKSessionInfo.customTitle` (see `docs/sdk-surface.md`).

## A thread's field messages

The relay chat keeps four values of a thread as messages of their own, called field messages: the
title, the settings, the work line with the cost, and the note. The app loads a window of a thread,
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
bot and the note from an app device. A field message draws no row and counts as no reply. A bot
slot with a readable field message wins over the thread's ordinary messages, and a slot with none
is read from them. When the newest note does not open or does not read, the note is locked and the
app offers no way to write over it.

The bot reads its own settings field messages back for one thing, the plan mode of an earlier run.
At the run's first rest the inbound tells the core each thread whose newest settings field says
plan mode without `planStays` (`ChatInbound.planLost`). A newer text of the bot's own that says
plan wins over a field that says otherwise, and a thread with no settings field is read from the
newest `settings` of the bot's texts.

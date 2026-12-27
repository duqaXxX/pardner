# Architecture: rendering and approvals

Back to [Architecture](../architecture.md).

The sections of this page:

- [Rendering](#rendering)
- [Approvals](#approvals)

## Rendering

`TurnRenderer` (in `renderer`) reads the session events of the agent seam only, never tool names, so
a tool Claude Code adds later shows in the reply with no code change. The table says "line" for what
the model holds per tool (the chat seam's `TaskUpdate`); the sink draws the lines on task cards, two
for a run of calls and one for a line with a view of its own (see below). For a chat that declares
no `nativeStreaming` the renderer holds the pieces of a text and hands the sink each text whole.

A wire record becomes events in the back end, in `Translator.translate`. A record is one object of
the SDK's stream, read as `unknown` and narrowed field by field; its kind is its `type`, with the
`subtype` of a `system` record and the event type of a `stream_event` (`translate.kindOf`). The
inputs of the two hooks the daemon registers become events in `hooks`. Every kind of record in the
recordings is either translated (`translate.TRANSLATED_KINDS`) or named as not read
(`translate.UNREAD_KINDS`), and a test fails on a recording that carries a kind in neither list; at
run time a kind in neither gives no event. The `Translator` keeps, for one session, what the core
must not need to know about the stream: which messages a `message_start` announced, since Claude
Code sends a streamed text again whole in the message's own record and a text reaches the core once;
the ids of the prompts the daemon sent, so only a prompt of its own is `prompt_taken`; whether a
compaction is under way; and the input of a file's call while the model writes it, which comes in
pieces (`written-path.ts`). A turn's `result` clears all but the prompts' ids, so a stream an interrupt
left unfinished does not hide the next turn's text.

| Event | Made from | What the owner sees |
|---|---|---|
| `text_delta` | a top-level `stream_event` of type `content_block_delta` carrying a `text_delta`; a subagent's gives none | the text, as it is written |
| none | a top-level text block in an `assistant` record whose message id a `message_start` announced | nothing more: the same text already arrived as deltas |
| `text` | the same in a top-level `assistant` record whose message id no `message_start` announced; a subagent's gives none | the text, where it arrives, a paragraph apart from text before it (note 1) |
| `call_preparing` | a top-level `content_block_start` of a `tool_use` block of a tool in `writes`, then its `input_json_delta`s, once the string of its path is whole; a subagent's gives none | nothing in the reply. For a call whose line a reply holds, the app's row reads `Writing <file>` |
| `call_started` with no parent call | a `tool_use` or `server_tool_use` block | a new tool line, in progress, titled `Name: first string argument`, or with its description for a command (`Previews.described`), as the terminal titles its line. [More](#call_started-with-no-parent-call) |
| the same with `parentCallId` set, from the record's `parent_tool_use_id` (a subagent, or a skill run in a forked context) | the same blocks | the parent's line counts the subagent's calls and holds its latest ones; for a subagent in the background the line only counts them, its steps are not shown while it works (note 2) |
| `call_ended` for a line | a `tool_result` or `advisor_tool_result` block; `images` are the base64 image blocks of the result's `content` list with an `image/` media type; `model` is `resolvedModel` of the Agent call's `tool_use_result`; `background` is set when its `tool_use_result` has a `backgroundTaskId`; `cut` when Claude Code cut the result's text | the line completes, or shows an error with the output's first line when `isError` (a failed command's line: its first and last lines that hold text); a line whose task already ended as stopped keeps `Stopped` |
| `task_started` | a `system` record of subtype `task_started`; `agentType` is its `subagent_type`, `background` its `is_backgrounded` | for a tool call, nothing yet; a task's line once the call's result arrives with the task still running (note 3). For a task in the background, its call's line becomes the task's, `Running in background`, and for an agent it carries `agent`, the task the agent was given (note 2) |
| `task_progress` | subtype `task_progress` | the line shows the task's description |
| `task_ended`, a terminal `task_updated` | subtype `task_notification`; subtype `task_updated` whose patch names the status `completed`, `failed`, `stopped` or `killed` | the line completes, shows an error when the task failed, or completes with `Stopped`. The status is a `TaskOutcome` of the seam (`completed`, `failed`, `stopped`, `killed`); the Claude translator maps any other word of a notification to `completed` |
| `agent_error` with `parentCallId` set | an `assistant` record that carries `error` | nothing in the reply's text; its words become a nested line of the call's card, when the call has one (note 4) |
| `agent_error` of kind `authentication` | the same, with `error` `authentication_failed` | a note asking to run `claude` and `/login` on the host. Claude Code sends this category for a 401 and for a 403 alike |
| any other `agent_error` | the same, with any other `error` | the text of the message, as a notice (note 5) |
| `model_refused` | a `system` record of subtype `model_refusal_fallback` (with a `model_changed` to `fallback_model` after it, unless `scope` is `local`) or `model_refusal_no_fallback` | a quoted warning (`> ⚠️ ` and the record's `content`, or `<model> refused this request (<category>); no other model answered.` when `content` is empty), and when `retracted_message_uuids` holds any, `> ↩ Retracted: the <model> attempt above.`. What the refused attempt wrote stays: the reply only grows. Written as a line, so it does not stand in for the turn's final text |
| `compaction_started` | a `system` record of subtype `status` with `status` `compacting` | a line of the reply, `Compacting conversation`, `in_progress` with its start, where the compaction comes: before a turn's first words, among its calls, or the whole reply to `/compact`. A line still open when the turn ends on its own closes as an error; the owner's stop closes it `Stopped` |
| `compacted` | a `system` record of subtype `compact_boundary` | the compaction's line turns `complete` and reads `Conversation compacted`, with `15.0k → 2.0k tokens` from its `compact_metadata` as its details, whether the owner asked (`/compact`) or Claude Code compacted on its own (note 6); a boundary whose start the turn did not see is a closed line of its own |
| `turn_ended` | a `result` record | its text, when nothing else was written (note 7) |

Notes on the table:

1. Claude Code writes its own output for a command this way: `Goal set: <condition>` before the
   first inner turn of a `/goal`, the output of `/usage` and of a skill run in a forked context
   (recorded: `goal.jsonl`, `usage.jsonl`, `skill-fork-command.jsonl`). A message with no id is left
   to the row above, and so is every such message at the top level while a streamed one has had no
   `message_stop`, or once a `message_start` named no id. A subagent's reply arrives the same way,
   as one whole `assistant` record with `parent_tool_use_id` and no stream event (measured:
   "Subagent reply is one record"); the back end emits no text of a subagent.
2. A call of a tool that starts an agent (`ToolVocabulary.launchers`) is kept from the sink until its
   task starts, since a stream cannot take back a card. A task that starts in the background
   (`background` true: every subagent Claude Code starts with fork mode on, a command or a
   Monitor left running, a task of any other kind) keeps its call's line, which becomes the
   task's: `task` true and `details` `Running in background` (every line whose work runs or ran in the background also carries
   `TaskUpdate.background`, for as long as the line lives), one line under the call as the terminal
   draws it (captured on Claude Code 2.1.296). A held call is written at that moment, with
   `agent` set to the task the agent was given (`TaskUpdate.agent`, set whenever the task is a
   `subagent`, on the line and on the card of its reply) and with the call's start as
   `startedAt`; the line carries the agent's type (`agentType`) and the effort the call asked
   for, and the call's result, which comes after, sets its `model` and no output, since it names a path of the bot's machine. A
   command's call is written as any call and becomes the task's line at its result. Each task has
   its line, as the terminal draws a line per call. A task's end closes its line in place
   (`terminalStatus`, its summary as `output`). A subagent that ends while a task of its own still
   runs is not done: neither of its end events reaches its line, which stays running with its
   record in the session, and the session writes `Agent "<description>" is waiting on its own
   background work` where the conversation is; its final end closes the line. A subagent's report
   is a card, `message` true and `agent` set, written when its end comes whether or not the reply
   shows the task on a line, and the session writes its end (`Agent "<description>" finished · 7m 1s · 23 calls`, a step or a text behind `✓`: see [Finished steps and the daemon's notices](#finished-steps-and-the-daemons-notices)) with the card under it. Where the reply draws steps, a completed agent whose words come with its end has one row for both, `Report from <type>(<task>)`.
   A task that starts again under another call (a subagent a message continues) writes no second
   line when the reply saw it start before, or the session did, which counts each task's starts
   past its end: a resumed task keeps its id, and nothing else says it is one. A message to an
   agent whose task has ended (`Previews.continued`, `SendMessage` naming the task in `to`) draws
   no line of its own: the reply writes `⎿ Resuming agent <id>` about the work, a line of text
   (`previews.resuming`), as the terminal does (captured on Claude Code 2.1.301), or a step titled
   `Resumed <type>(<task>)` where the reply draws steps and the session still holds them, and the task that
   starts again under it gets no card and no line; such a message that fails shows its
   error as any failed call. A message to an agent still running, or one the session never saw
   start (after a restart), keeps its card. A subagent the call waits
   for (a skill run in a fork) gets its card when its task starts: the count reads
   `Skill: review · 12 calls`, the line holds its latest calls (`renderer.CHILD_LINES`) as the
   card's `details`, and it keeps a card of its own once it ends. A call that ends with no task
   shows as any other call. A task in the background whose call the reply does not hold (a
   subagent that starts again after that reply ended, a task a subagent started) gets no line.
3. Claude Code starts a task for a long command in the foreground too, which ends before the call's
   result. When the call's result arrives with its task still running, a command's call ends as
   any other and is counted in its run: the command goes on with no line of its own
   (`TurnRenderer.lineless`), and its end is the session's end line. For any other kind of task
   the line becomes a task's line, notes "Running in background" on its nested line and stays in
   progress. A task started by a
   call inside another call (a long command a subagent runs) is held aside while that call is open:
   it gets no line and the session does not track it. If it ends before the call's result, it was
   the subagent's foreground work and stays off the reply; if it is still running at the call's
   result, it outlives the call and becomes a task of the reply, like a top-level one
   (`TurnRenderer.nests`, `TurnRenderer.takePromoted`): a command with no line, any other kind
   with a line of its own. A task with no call in the reply gets a new
   line, unless it is a command or an agent in the background, which have none; one started by a call the reply never saw, while such a task (a command's) runs, is an
   agent inside that command and shows on the command's line, counted as a call with its
   description, as a subagent's calls show on its line.
4. A background subagent's own failed request stays out of the reply's text, as a subagent's other
   text does, and there is no card to carry it. The task's `task_ended` event, with status
   `failed`, gives the agent's end its reason (`TaskBook.endedLine`, cut at
   `constants.FAILURE_LIMIT`): the `output` of its step, or, where the end is text, the words the
   terminal prints, `✗ Agent "<description>" failed: Agent terminated early due to an API error:
   ...`. For a subagent run in the foreground Claude
   Code forwards no such message: the card gets the error from the task's notification and the
   call's own result. The session logs `Claude Code reported a subagent's error` with the channel,
   the thread and the category.
5. The text is the one Claude Code wrote itself (for a 529, `API Error: 529 Overloaded.` and what to
   do next). With no text block the turn's result speaks, and `Claude Code reported an error` with
   the error code shows only when the result has no text either. The category is never matched
   against a list: any word but `authentication_failed`, such as `model_not_found`, shows its text
   the same way. The session logs a warning with the channel, the thread and the code.
6. It can be the first event of its turn that shows anything (`/compact`, a compaction as a turn
   begins): the turn then starts with it.
7. In the recordings a local command's text (`/usage`) arrives first in an `assistant` record no
   stream event announced, so the result is the fallback for a turn whose only text is its result.

A turn that ends with no text and no tool line says `Done. Claude Code returned no text.`, or
`Stopped the current turn.` when it was interrupted, so no reply is left empty. When the turn ends,
every line still in progress is closed first (with `Stopped` when the turn was interrupted), then
the reply ends. A task that started and has not ended is the exception: its line, when it has
one, stays open with "Running in background", and the reply rests instead of ending (`Reply.rest`). `TurnRenderer.runningTasks` lists them. Only the task events decide this,
because a subagent can move to the background with no second `task_started`.


### `call_started` with no parent call

a new tool line, in progress, titled `Name: first string argument`, or with its description for a command (`Previews.described`), as the terminal titles its line. A call to an MCP tool carries the event's `verb`, `<server> - <tool> (MCP)`, which stands for the name (`src/agent/claude/mcp.ts`). A command's line also carries `$ <command>` as its `details` (`Previews.commandLine`) and when it started (`TaskUpdate.startedAt`), for a chat that shows its seconds. The line also carries the call's input as its step keeps it (`detail.input`, [What a step opens to](#what-a-step-opens-to)). A call of a tool that starts an agent is held until its task starts, and a message that continues an agent that has ended is no line (note 2)

### Finished steps and the daemon's notices

A call's line carries the words a chat folds it by (`TaskUpdate.fold`) and its kind
(`TaskUpdate.kind`). The words are the module's for the tool (`ToolVocabulary.words`, the
terminal's own), else the daemon's for the kind (`texts.SKILLS_USED`, `texts.AGENTS_STARTED`,
`texts.FILES_WRITTEN`), else `Called {n} tool(s)`. The kind is `ToolVocabulary.kinds`, else
`write` for a tool in `writes` and `agent` for one in `launchers` (`Previews.kindOf`). A line
carries both from its start, so that a chat draws a running step by its kind and a line closed
after a restart still folds; a chat folds finished lines alone. A question's record, a
compaction's line and a hook's card carry neither. A call the owner denied also carries `denied`.

A reply whose sink has `step` (`ReplySink.step?`; the relay chat's has) takes the daemon's own
notices as lines, each closed when written, with no tool name and no `agent`: a task's end (an
agent finished, stopped or waiting on its own work, a background command, a task of another
kind), a message from a subagent or from another session, and a resumed agent. The end's
status says how it went and an agent's failure reason is its `output`. The renderer keeps none of
them among its calls' lines. A resume takes its call's id, so that a call that fails edits the
step to an error. A sink with no `step` (the loop card of a scheduled run) gets the same words as
text, as the notes above say. Goal, stop-hook, refusal and compaction lines, hook cards and the
answer to `/stop` stay as they are in both.

Each of these steps also carries `step: true` (`TaskUpdate.step`): its title is a whole
sentence, so a chat draws it as it is and adds no words for how it ended. No other line carries
it: not a call's, an agent's card, a compaction's, a hook's card, nor the line of an ended task
that had none.

### What a step opens to

`TaskUpdate.detail` holds what a call was given (`input`, with `prose` for words to read) and what
it answered (`output`); which kind of step keeps which is in
[Replies](../features/replies.md#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then).
`Previews.detailInput` writes `input` when the line opens, so every later writing of the line
carries it. `Previews.keepsResult` and `detailOutput` add `output` at the call's end. A preview
replaces the whole `detail`, a question's record has none, and a call whose work went to the
background gets no `output` (`call_ended.background`, or a task the renderer saw still running).
Both texts are cut by `cutLines` (`src/text.ts`), which the relay chat's `fitLine` also uses to
fit a line in a message.

The model an agent's line names is `versionedName` (`src/core/models.ts`): the model list's
`fullName`, which the module sets where its listed name has no version, else the listed name.

### A subagent's transcript

The line of an agent's launch carries `TaskUpdate.run`, an opaque string the agent module puts on the task's start event
(`<session id>/<task id>` for Claude). A call made inside a subagent names its run too, from the message's `agent_id`.
The app sends the string back in a [panel request](../relay-provider-panels.md#a-subagents-transcript), and
`ChatInbound.panelAgent` (`src/core/flows/agent-panel.ts`) answers with `AgentBackend.agentRecord(folder, run)`, read
under the folder the thread's session started in. The Claude module reads
`<project>/<session>/subagents/agent-<task id>.jsonl` (`src/agent/claude/agent-record.ts`) and accepts as `run` only a
UUID, `/` and at most 64 characters of `[A-Za-z0-9_-]`. The SDK's `getSubagentMessages` is not used, since it returns
only what follows the last compaction. The entries become lines through `src/core/reply/call-line.ts`, which
`TurnRenderer` builds its lines with too, so titles, fold words, previews and cuts are the same. A prompt, an
instruction, a text and the report are cut at 64 KiB each. An `Edit` whose result holds no patch shows its old text as
removed lines and its new text as added ones, with no line numbers; one that changed every occurrence (`replace_all`)
says `Replaced every occurrence` and gives no count. A call to an MCP server is named by the names the session's `init`
listed, which the back end keeps in memory: after a restart of the daemon, and until the thread's session says its
`init` again, the window names the server as the call's own name writes it (`claude_ai_Docs`).

The answer is `{base, have, facts, entries}`. `facts` says whether the run has ended, its outcome when the session saw
it, and its calls, tokens, first and last times, model, effort and folder. `have` names the answer: the next request
sends it back, and `entries` starts at `base`, the first entry that may have changed since. That is never past a call
with no result, a launch whose agent has no record yet or a report handed back, whether the run is over or not.

While the answer would be the one `have` names, the request waits, the run over or not. Two things wake it:

- A change of the record. The record is written after the event that reports it (measured 2026-12-23, CLI 2.1.352: a
  call 117 to 145 ms later, a text up to 406 ms later), so the Claude module watches the record file with `fs.watch`
  (`AgentBackend.watchAgentRecord`). The file is watched and not its folder: on macOS a folder watch loses writes while
  another folder watch of the process opens or closes. Each turn of the held request closes its watch and opens a new
  one before it reads.
- An event of the run: a call inside it starts or ends, it starts again, or it ends (`AgentRuns`,
  `src/core/sessions/agent-runs.ts`). A run of the thread that starts, takes its first step or ends wakes every held
  request, so that a nested agent launched in the background can be opened from its parent's view while it runs. A
  nested agent its parent waits for can be opened once it has ended.

A run ends as its line closes, so an agent that waits for its own background work is still running. The end of the
agent's process, or the start of its session's close, ends every run it held: as stopped, unless the run was already said
over, which keeps that outcome. A request for a run that does not run and has no record is refused when it carries no
`have`, and otherwise held. A second request for the same run from the same device answers the first.
No timer is involved. The end of a run carries the words it reports as its own, which are added when the record does not
hold them yet; the end of a failed or stopped run carries none, and a report it handed back is read from the record. A report handed back with
`SubagentHandback` is the last entry of an ended run, also when the subagent wrote after it.

## Approvals

When Claude Code asks for permission, the SDK calls the `canUseTool` callback the back end
registered. `requests.toRequest` makes a request of the seam of it, a `PermissionRequest` or, for a
call of `AskUserQuestion` whose input holds questions in the measured shape, a `QuestionRequest`,
and the session answers it (`OwnerRequests.askOwner`). The session posts the request through
`ThreadChat.ask` as a message of its own, below the reply, with **Approve** and **Deny** buttons,
and waits, for as long as it takes. Any failure on the way to an answer is a deny with a message,
never a rejected callback: the SDK answers a callback that rejects with an error response, which is
not a deny, so `ClaudeSession` catches it, logs the error's name and tells Claude Code that the
request could not be shown. The request shows the tool's whole input, since Approve hands Claude
Code the whole input: it runs over as many code blocks as it needs, and past one message it keeps
the start and the end with a line saying how many characters are not shown
(a provider's cut).

A request names its call (`callId`) only once that call's `call_started` is on the session's events
(the contract of `RequestHandler`). The back end waits for the records the SDK delivered before it
asked (`ClaudeSession`'s `canUseTool` runs in line with them) and passes `callId` null for a call the
translator never started (`Translator.started`); the core then shows the request at once and marks
nothing. For a named call, `OwnerRequests.askOwner` waits until `read` has dispatched the call's
start, then asks the reply's renderer to mark the line waiting (`TurnRenderer.hold`: a drawn line
that runs turns `pending` with no `startedAt`; a call that asks before its line is drawn is drawn
`pending`, through `asked`), posts the request below the line, and on an allow marks the line running
again (`TurnRenderer.release`, with `startedAt` set then) before the decision returns to the agent.
A call the renderer holds, or one inside a subagent, has no line to mark.

A clarifying question (Claude Code's `AskUserQuestion` tool, 1 to 4 questions)
arrives the same way and is posted as one line naming the questions, with a way to answer and a way to skip.

The picked labels,
with the text typed under Other as the answer itself, go back as the tool's answers, a
multi-select's as a list (measured: "Multi-select answer as a list"). In a single select Other
is one option among the others, so an option and a text never stand together; a multi-select
adds the text to the labels when Other is ticked. Notes travel to the agent as that question's `notes`, in the tool's `annotations` beside
the answers (`requests.questionResult`); with a single-select option that has a preview, the
annotation carries the preview too, as the terminal does. The record of the answers does not
show notes, as the terminal's does not. Each request has a random id that only its buttons carry
(`Approvals.open`). The listener reads a click or a form into an `OwnerAnswer` and, after the
identity and channel guards, gives it to `ChatInbound.answer`; the answers flow
(`answers.answersFlow`) resolves the request once, only from the channel and thread it was posted
in (`Approvals.resolve`), and tells the owner when the request is gone (`texts.APPROVAL_GONE`).
What the request shows and which controls it has are the provider's drawing of a
`PermissionRequest` or a `QuestionRequest`; what an answer means is the core's. Once decided, the
request message is deleted: the tool's line in the reply records the call. For an answered question that
line is the record of the answers, as the terminal keeps it: one block whose first line is
`✓ User answered Claude's questions:` and whose next lines are `⎿ · question → answer`, one per
question, (`previews.answered`, a `Preview.record`; a chat draws it as one record, with no card, so no gap opens under the heading). The reply holds the
call's line while the question waits (`ToolVocabulary.askers`, as it holds an Edit or a Write), because a
stream cannot take a card back: while the owner decides, the reply shows nothing for the call and
the request message is the only sign. A call that ends with no answer kept (skipped, denied,
failed, stopped) writes its card then. The record sits in the reply where the question was asked,
so what Claude does next shows below it. The
session hands the answers to the reply itself (`OwnerRequests.keepAnswers`,
`TurnRenderer.answered`), keyed by the call id the permission request carries, and then deletes the
request. When the reply has no line of its own for that call (a question asked inside a subagent
shows on the subagent's line), the request is rewritten instead, with no buttons, into the same
record, with the same `✓ ` first line (`ThreadChat.keepAnswers`, requests.answeredBlocks); if the chat refuses that rewrite, the
request is deleted, so no button is left that no longer works. `/stop` denies every request still
pending in the session's own thread and deletes its message, and a request still waiting when the
session closes or loses its process is answered as refused (`Approvals.denyAll`): a denial for a
permission, a skip for a question. The back end passes the callback's `signal` to the handler
(`RequestHandler.permission` and `question` take it as their second parameter); when the agent
aborts it, the session refuses that one request (`Approvals.giveUp`) and deletes its message, with
no text for the owner, and the root's status leaves `waiting` as after an answer. A signal that
aborts after the answer does nothing, and one already aborted when the request arrives posts
nothing. A request the chat does not accept is denied at once, with a message telling Claude Code that
it could not be shown (`texts.APPROVAL_UNPOSTED`), and the tool's line records the denial.

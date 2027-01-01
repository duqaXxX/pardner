# Architecture: what an agent and a chat must do

Back to [Architecture](../architecture.md).

## What an agent must do that the types do not say

The types of `src/agent/seam.ts` give the members. These are the rules the core relies on beside
them. A rule the conformance suite checks names the check; one it does not check is marked, and a
module that breaks it fails only in use.

| Subject | Rule | Checked by `test/conformance/agent.ts` |
|---|---|---|
| A thread's variables | `StartOptions.shellVariables` goes to the session's shell commands, the background ones and the subagents' included, and to no other process of the agent's; a sandbox around them lets them connect to `socket`. Without it the thread's register records no commit | Not checked |
| A tool the terminal words | `AgentBackend.tools` names, by the agent's own tool names, the tools the terminal shows in words or a preview, and the input keys a call is titled, timed and given its file by. [More](#a-tool-the-terminal-words) | not checked: the plain agent (`PLAIN_TOOLS`) and `test/core/reply/vocabulary.test.ts` prove the core draws a vocabulary of another agent |
| A command | The owner types `/name args`. [More](#a-command) | `a command's output arrives whole, once, and uses no model`; nothing checks the text that arrives as typed |
| The effort | `effort_observed` and `effort_changed` come before the `turn_ended` of their turn: `ThreadSession.showTurnEndIfEnded` builds the turn-end message once the session has ended, from what it has by then. Null is the agent's default | Not checked: only that a level is one of `Capabilities.effortLevels` |
| The model | `model_changed` carries the id of the model the agent runs after a switch (a command, `setModel`, a fallback, a resume) and comes before the `turn_ended` of the command's turn, ahead of a `contextUsage` that after a command still names the model before it. Needs `models` | `a command that switches the model says so before the turn ends`; a back end without `models` emits none (`assertDeclared`) |
| A goal | `goal_changed` says what became of the goal the owner set with the agent's command: `set`, `not_met` (the agent goes on working for it), `achieved` with the counts it gives, or `cleared`. [More](#a-goal) | a back end without `goals` emits none (`assertDeclared`) |
| What the stop hooks said | `stop_hooks_ran` says what the owner's stop hooks said at a turn's end: how many ran, why one stopped the session, what each that refused to end the turn said and what each added for the agent. [More](#what-the-stop-hooks-said) | Not checked |
| A hook that failed | `hook_failed` says a hook of the owner's failed: its name (`PreToolUse:Bash`), the id of its call (null when none), all it said and its last line. Outside a hidden command the agent module sends it after the record that starts its call; for a call the core does not know it makes a card, and for a known one a row on its line | Not checked |
| Who started a turn | `turn_ended.startedBy` is `owner` for a prompt's turn and `agent` for one the agent starts by itself, to report a task or to answer another session's message. `report_started` names the task before such a turn's words, and needs `backgroundTasks` | `startedBy` is checked for a prompt's turn only |
| A notification folded | An agent that declares `foldedNotifications` emits `notification_folded` with the task's id when the running turn takes that task's notification, after the task's end and before the turn's `turn_ended`; it emits none for a task whose report the agent opens a turn for, and needs `backgroundTasks`. `task_ended.foldNamed` says per task whether it can: false when the SDK gave the run no id | Only that a back end that lacks `foldedNotifications` emits none (`assertDeclared`, run on the turns of the suite) |
| A prompt taken | An agent that declares `promptDuringTurn` emits `prompt_taken` with the `Prompt.id` of each prompt it accepts, before that turn's words, whether it took the prompt into the running turn or as the next one | `a prompt taken is named by its id, before the turn's words` |
| `interrupt` | The running turn ends with `turn_ended` whose `ending` is `interrupted`, and the session stays usable. With no turn running it resolves and ends nothing. The core has no timer for a turn that never ends after it | `interrupt ends the turn as interrupted, and the session goes on` |
| `stopTask` | The task's line closes only when the agent then sends `task_ended`, or `task_updated` with `terminal` and a status. Until then the reply that holds the line stays open | Not checked |
| `setEffort(null)`, `setModel(null)` | Null is the agent's default. The core calls `setEffort` only with `liveEffort` and `setModel` only with `models`, and never `setModel(null)` | `setEffort takes a declared level or null, and refuses another`, `setModel takes a listed model or null` |
| The default model | The entry of `AgentInfo.models` with `ModelInfo.isDefault` stands for the model the agent picks when none is chosen. A start reads it as the default choice (`setup.DEFAULT`) and sends nothing to `setModel` for it; the names of the core skip it (`models.modelName`) | `the default entry is the one the list marks, whatever its value` |
| `setPermissionMode` | A mode the agent refuses rejects. A bypass the owner turns on is stored once the call answers it; an off is stored as it is asked, and a process that will not leave bypass is ended. A mode the agent moves to by itself is no event: `start`'s `moved` callback (`ModeMoved`) tells it, never for a call or an allow | `a permission mode the back end names is taken, another is refused` |
| `session_started` | Emitted only once a start that resumes that id would succeed: the core stores the id when the event arrives, and a thread's start may resume it before any prompt | `an id that session_started names can be resumed at once` |
| A request | `RequestHandler.permission` and `RequestHandler.question` each resolve once. [More](#a-request) | `a request the agent gives up aborts the signal it passed, and the turn goes on to its end`, `a request names a call only once the reader has that call's start` |
| A start that fails | `ResumeRefused`, the one error class of the seam, when the session a start names cannot be resumed: the turn fails and the thread keeps its entry, so the next start tries again. Any other rejection is shown to the owner by its name and the next message tries again. Neither leaves a process running | `a resume the agent refuses rejects with ResumeRefused and leaves no process` |

Members that serve a capability are optional on the type and present exactly when the module
declares it (a conformance check asserts that): `listSessions` and `datedSessions` with
`sessionListing`; `folderTrusted`, `trustRecord` (the file the record of trust lives in, which the daemon's folder watch
reads the directory of) and `trustFingerprint` (a fingerprint of the trusted set, so that a rewrite of the
record that changes no trust starts no scan), `trustedRepository` and
`untrustedRepository` with `folderTrust`; `AgentSession.setEffort` with `liveEffort`;
`AgentSession.stopTask` with `subagents` or `backgroundTasks`; `AgentBackend.usageLimits`,
`AgentBackend.sessionTitle` and `AgentSession.loaded` with theirs. The
core checks the capability and the member before it calls one; a module that declares
`folderTrust` with no `folderTrusted` has no folder trusted. `AgentInfo.models` is an empty list
without `models`. `AgentWords.terminal` is null for an agent with no terminal to continue in: the
core answers `/terminal` with `texts.TERMINAL_UNAVAILABLE`, leaves the terminal line out of
`/status` and does not look for terminals that hold a session. `SessionEvent.peer_message` and `SessionEvent.subagent_message` need
no capability: an agent whose sessions cannot message each other, or whose subagents send no message, never emits them.
Neither does `SessionEvent.call_preparing`: an agent that cannot tell of a call before it starts never emits it.


### A tool the terminal words

`AgentBackend.tools` names, by the agent's own tool names, the tools whose calls the terminal folds in words, whose file changes it previews (the title for a change to an existing file; a created file shows its content under the tool's name), whose calls a reply holds until they end (`askers`, `launchers`), the input keys it titles or times a call by, the input key of each tool that names a file (`files`, which gives a call's line its `TaskUpdate.path`), the one input a tool's step shows in place of every input, with no result (`inputs`; `prose` marks words to read), and the kind of a tool's step where nothing else says it (`kinds`; a tool of `writes` is `write` and one of `launchers` is `agent`). The core draws exactly what is declared and shows any other tool as its name and its line; `plan` names the tool whose approval asks for a plan, and the core hands the chat the plan as `ApprovalRequest.plan`. `subjects` names the inputs a permission shows, for a call of any tool, in the order they are tried, each with what it is (a command or a file) and the other inputs that change nothing of what runs. The core hands the chat the first one the call's input holds as text as `ApprovalRequest.subject`, null when it holds none, and a chat passes it on with the request. `AgentEntry.toolNames` lists every tool name the agent is known to offer; none of them, and none of the vocabulary, appears as a string literal under `src/core/` or `src/chat/`, but in a constant `test/vocabulary.test.ts` lists by name (a task kind's label, a button's)

### A command

The owner types `/name args`. When `name` is the `name` of an entry of `AgentInfo.commands`, the agent receives the prompt `name args` behind `AgentWords.commandPrefix` (`/` for Claude Code; the message flow, `messages.messages`); an alias does not match, and any other `/text` arrives as typed. A name in `AgentWords.newSession` is refused inside a thread, and the names in `AgentWords.login` and `AgentWords.logout`, and those in `AgentWords.notOffered` that the session's own list does not have, are answered by the core (`commands.notOfferedAnswer`): none of them reaches the agent

### A goal

`goal_changed` says what became of the goal the owner set with the agent's command: `set`, `not_met` (the agent goes on working for it), `achieved` with the counts it gives, or `cleared`. A check and an achievement come before the `turn_ended` of the turn they belong to; the core draws them in that turn's reply and keeps the condition of a set goal in memory for `/stop`, which names `AgentWords.goalClear` when the agent has one. The agent's own command says when a goal is set or cleared. `clearGoal` is called on an idle session only, after a channel's stop, and shows no event. Needs `goals`

### What the stop hooks said

`stop_hooks_ran` says what the owner's stop hooks said at a turn's end: how many ran, why one stopped the session, what each that refused to end the turn said and what each added for the agent. It comes before the `turn_ended` of the turn it belongs to, after the words written before it; the core draws `Ran N stop hooks`, then the reason for stopping, a `Stop hook error:` line for each refusal and a `Stop hook feedback:` line for each added context, as a line of that turn's reply (`stopHookLines`), every further line indented under the first and passed through `ChatProvider.escape`, so it shows as the hook wrote it. A goal's failed check is a `goal_changed`, never this event

### A request

`RequestHandler.permission` and `RequestHandler.question` each resolve once. The agent passes a signal and aborts it when it no longer waits: the core takes the request back from the owner and resolves it as refused. A request names a call (`callId`) only once that call's `call_started` is on `events` and while its `call_ended` is not; a back end that cannot say so passes `callId` null, and the core shows the request at once and marks no line
## What a chat must do that the types do not say

| Subject | Rule | Checked by `test/conformance/chat.ts` |
|---|---|---|
| The owner check | Every inbound path checks that the owner acted before it calls `ChatInbound` (except `planLost`, which a provider calls from what the bot itself wrote), and the core never checks. What "the owner" means is the provider's: the relay chat requires the person id the bot was paired with | The checks send a message, a click, a form and a pick from somebody else, and from the owner's own user id in another workspace (`ChatRig.ownerElsewhere`); the memory chat stops all of them |
| Start and stop | `ChatProvider.start`, `stop` and `close` are called once each, in that order. Before `start` the daemon already calls `thread`, `endReply`, `rewrite`, `withdraw`, `showStatus`, `channelState`, `threadState` and `openedAt`, for the crash repair and the cleanup. `ChatEntry.build` must not read the core | `nothing arrives before start`, `nothing arrives after stop` |
| A reply | `text` and `task` come while the turn runs. [More](#a-reply) | The tests of `test/conformance/chat.ts` that check a reply, from `carries text, a task line and a turn-end message to its end` to `an ended reply with the owner below it is not last`. [More](#a-reply) |
| A task line | `task` with an id already sent updates that line | The same id is sent twice; nothing checks that one line results |
| A line of the daemon's | `text` with `notice` is a line of the daemon's own, and with `ending` the line that says how a reply was cut short | Not checked |
| Markup | The core writes a notice (`tell`, `rewrite`, `ChannelChat.notice`) and a reference (`say`) and names which one (`Markup`). [More](#markup) | `leaves a plain word alone when it escapes it`, `link is a string or nothing` |
| Ids | `MessageId` and `ThreadRef` are strings the core stores in `state.json` and hands back after a restart: the crash repair ends a reply and withdraws a request by the ids a previous process stored | Not checked across a restart |
| A request | `ThreadChat.ask` resolves with the id of the message that shows the request, or rejects with `ChatError`; the core then refuses the request. `withdraw` answers true for a request that is already gone. A click on a withdrawn request may still reach `ChatInbound.answer`, which answers false after telling the owner | `ask rejects with ChatError when it could not show the request` |
| A status | The core hands `showStatus` one of four words and stores the same word, with `notify` on the change that ends the session's work (`status.endsWork`) unless the owner's own act made it. What the word looks like, and how the owner is told, is the provider's | Skipped for a chat without `reactions` |

Not settled by the seam, by the core or by a check: who drops an event the chat delivers twice
(neither a provider so far nor the core does), and what a provider does with a click on a
request it already withdrew.

### A reply

Rule: `text` and `task` come while the turn runs. `finish` ends the body, and may come more than once for one reply, since a report turn writes into the reply that started its task when that reply is last. The core calls `turnStarts` (optional) when a turn of the agent's starts writing into a reply, a finished one too: a chat that tells turns apart counts that reply's work as the turn at work. `rest` says the reply waits for work its turn started: from then on it changes by rewriting its message, so that the list of what still runs can show under it; its stream stops with no turn-end message. A reply counts as at rest once `finish` ran and `rest` was called or its end landed, and not before. `closeOut` ends the reply once, with no turn-end message, and answers whether the end landed. `Reply.showTurnEnd` draws the session's turn-end message under the reply once the session has ended, and answers whether it landed; a reply whose end did not land takes none, and drawing it again changes nothing. A reply that has another reply's message below it (`Reply.overtaken`), or that rested, is not `last` and got no text of the agent's since it rested, ends in the message it is in, by edit, and opens no message. `waitLanded` is asked only after a `closeOut` that answered false. `settle` brings the reply to its true form now, at a close. A signal given to any of the four releases the caller only: the write goes on

Checked by `test/conformance/chat.ts`: `carries text, a task line and a turn-end message to its end`, `a reply at rest shows no turn-end message; the session's turn-end message goes under its report`, `the session's turn-end message is drawn once, under the reply it is drawn on`, `a turn-end message drawn earlier stays above the owner's later message`, `reports an end that did not land`, `a reply knows when the owner or another reply wrote below it`, `a reply with another reply below it ends where it is, by an edit, with no turn-end message`, `an ended reply with the owner below it is not last`

### Markup

The core writes a notice (`tell`, `rewrite`, `ChannelChat.notice`) and a reference (`say`) and names which one (`Markup`). Its texts use Markdown emphasis, and a value the owner or a stranger typed (a folder, a file name, a branch) is written by `ChatProvider.code` as one inline code span that nothing in it can end, so the texts put no backticks around such a field. The span writes a control character or a line break as `\n` or `\u{..}`, so a folder named with a real line break and one named with a backslash and an `n` are drawn alike. `ChatProvider.escape` makes a name safe for one markup (a third kind, `words`, is the owner's own text drawn in a reference: the relay chat writes only `&`, `<` and `>` as character references and its formatting marks stay live), `ThreadChat.link` writes a link to a thread or answers null, and `ChatProvider.channelName` writes a channel

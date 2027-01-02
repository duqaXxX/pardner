# Architecture: overview

Back to [Architecture](../architecture.md).

The sections of this page:

- [Overview](#overview)
- [The app's code on a host](#the-apps-code-on-a-host)

## Overview

One chat thread is one agent session, which is one `ThreadSession` in the daemon holding one live
`AgentSession`: for Claude, a `ClaudeSession`, a single `query()` of the Claude Agent SDK with
streaming input. A message in a thread goes to that thread's session, and what the session sends
back is written into the same thread. Threads of different channels run side by side on the one
event loop, and each thread keeps the folder it was opened in.

A module is a directory of the source that implements one seam and exports one entry for the
registry. The agent module (`src/agent/claude/`) implements the agent seam; the chat module
(under `src/chat/`) implements the chat seam; the GitHub module (`src/code-host/github/`)
implements the code host contract. The source is three layers, the code hosts and a registry, wired by
`daemon.run` (`src/main.ts` loads it). Fifteen files sit above them that any layer imports: `src/clock.ts`, `src/log.ts`,
`src/typed-command.ts` (how a typed `/word` or `!command` reads, for daemon and app),
`src/relay-address.ts` (the relay's address as a person types it, and as it is written back),
`src/text.ts` (Python's whitespace and string order, where JavaScript's differ, a number's
decimals, a file's size, the time to a reset or since a start, a path from a folder, the order of two names, a template's `{name}` fields and a Markdown code block),
`src/waiting.ts` (a wait with a time limit on the injected clock), `src/remote-url.ts` (the host and the path of a git remote's URL), `src/shell-commands.ts` (the simple commands of a shell command line, their words, which of them a shell of their own runs, and the programs they run with the variables the line gives them and the program each runs in place of after a `||`),
`src/values.ts` (reading a JSON text, a parsed value or a caught error by what it is, a list put in words, and a change request's checks in words), `src/serial.ts` (a queue of one task at a time), `src/process-group.ts` (a signal to a whole process group), `src/private-folder.ts` (whether a folder is its owner's alone), `src/sibling.ts` (the module beside another, run from `src/` or `dist/`), `src/semver.ts` (whether a text is a version and which of two is newer) and `src/version.ts` (the
version that runs, `version.installedVersion`, and the address of a section of its setup guide on
GitHub, `version.setupGuide`, for the texts that send the owner there). Beside the layers,
`src/host/` holds what concerns the machine pardner is installed on: none of the layers imports it
and it imports none of them; the entry files (`src/daemon.ts`, `src/cli.ts`, `src/updates-host.ts`) do.
`src/relay-link/` is the one dial to a relay (TLS 1.3 with no certificate checked: the relay proves its key in its first frame, signed over this connection), used by the relay
chat and the app's link: it imports `node:tls` and `src/protocol/` alone.
The protocol's platform (keys and cryptography for bot, relay and app) is in two directories. `src/platform-js/`
composes it from a host's primitives (`primitives.ts`): HPKE, with P-256 or with the hybrid `MLKEM768-P256` of
draft-ietf-hpke-pq-05, the derivation of a key's parts from one 32-byte secret, the choice between the key store and the keys held in memory for each
name, and the recovery path. It imports its own files and `src/protocol/` alone and uses no API of Node or of a browser. `src/platform-node/` gives it the primitives of `node:crypto` and the key file on `node:fs`.
A device signs with ML-DSA-65, and a bot signs its messages with a P-256 key of its own. Each person has one reading key, a
32-byte secret: the entry of their device log that makes it seals it to each of their devices and to the recovery key, and
holds the earlier ones encrypted under it (`src/protocol/generations.ts`).
`src/notification/` is what a device composes of a request: its body read, what its row shows of it, the text of
a notification, what a device calls it, and which delivered ones are stale. It imports its own files, `src/text.ts`
and `src/values.ts` alone, and uses no API of Node or of a browser, since an iPhone notification extension runs it in
JavaScriptCore. The app and the relay chat
import it, the core and the two seams take from it the shape of a tool's subject
(`subject.ts`), and the core's texts the words that say bypass follows a plan.
`test/imports.test.ts`
reads the imports of every source file and fails on one the table does not allow. The rules are
written by layer, so that they hold for a module that is not there yet: the core imports no
module, a module imports no other module, a code host imports neither the other layers nor the core, only `src/daemon.ts` imports `src/registry.ts`, only
`src/main.ts` imports `src/daemon.ts` and nothing imports `src/main.ts`, the host layer and the three layers do not import each other, and
a package is imported only by the module that lists it in
`LIBRARIES` (`@anthropic-ai/claude-agent-sdk` for `agent/claude`; `host` lists none).
The scan reads a specifier written as a string or a plain template, and fails on an `import()` or
`require()` whose specifier is not a literal and on `createRequire`, which it cannot read.

| Layer | Holds | Imports |
|---|---|---|
| `src/agent/` | the agent seam (`src/agent/seam.ts`) and the Claude back end (`src/agent/claude/`): the SDK's query with its options, hooks and permission callback, the translation of its records into events, folder trust, the session listing, the usage probe | the back end is the only code that imports `@anthropic-ai/claude-agent-sdk`; nothing of the core or of the chat layer |
| `src/core/` | the sessions, the flows (`src/core/flows/`: a message, a word, a request to the owner, a list, the crash repair), the port a provider imports (`src/core/port.ts`), `state.json`, the model of a reply, the pending requests and holds, the daemon's words and texts, the configuration and the wizard that writes it (`wizard.answerWizard`), the lock, a thread's register (`work/`) | the two seams and the code host contract; neither library, and nothing under `src/agent/claude/` or of the chat module |
| `src/chat/` | the chat seam (`src/chat/seam.ts`) and the relay chat provider: the connection to the relay, the reading of the owner's messages, the outbox, the pairing | the agent seam's types and, of the core, the port alone; never the back end |
| `src/code-host/` | the code host contract (`src/code-host/seam.ts`) and the GitHub module (`src/code-host/github/`): the runs of `gh` and the reading of what they print | the files above the layers and `src/module-setup.ts`; none of the layers. The core and the chat seam import the contract alone |
| `src/registry.ts` | the agents the daemon can run, by name, its one chat and its code hosts | the modules: the one file outside them that names them |
| `src/host/` | the machine pardner is installed on: the program a service starts, the service behind `host/service/seam.ServiceManager`, the commands it runs, npm, the terminal `pardner setup` asks on, and the relay's program and LaunchAgent [More](#srchost) | Node's built-ins, `src/log.ts`, `src/semver.ts` and `src/version.ts`; none of the layers |
| `src/cli.ts` | the command line: no argument runs the daemon; `--version`, `--help`, `service install\|uninstall\|status\|restart\|stop\|start\|list`, `update [--check] [--yes]`, `setup [--instance <name>]` and `relay init\|serve\|push-key` and `relay service install\|uninstall\|list` answer and end; any other argument is refused with status 2 (after `relay push-key`, by the relay, with status 1) | the host layer (`host/prompter` among it), `src/version.ts`, `src/values.ts`, `src/sibling.ts`, `src/platform-node/relay-folder.ts`, and `instance`, `lock`, `state`, `updates` and `wizard` from the core |
| `src/module-setup.ts` | the types of what `pardner setup` asks for a module (`ModuleSetup`, `SetupQuestion`, `Check`), of what its last step says and asks (`SetupTerminal`) and of a module's own words (`ModuleWords`), which the seams use | imports nothing; `src/agent/seam.ts`, `src/agent/claude/module.ts` and `words.ts`, `src/code-host/seam.ts`, the chat module, `src/core/port.ts` and `src/core/wizard.ts` import it |
| `src/updates-host.ts` | the daemon's adapter from the host layer (npm, the service manager, the update lock) to the questions the core asks of the machine (`core/port/updates.UpdatesHost`) | the host layer, the core's port and lock; one of the entry files, since it imports both sides |
| `src/main.ts` | the entry the package's `bin` and the LaunchAgent name: it has no static import, checks the Node against `node-version.MINIMUM_NODE`, prints a refusal and ends with status 1 on an older one, else loads `src/daemon.ts` | `src/node-version.ts`, `src/log.ts`, `src/daemon.ts` (dynamic imports) |
| `src/daemon.ts` | the startup order and the shutdown | the registry, the core, the command line; neither module |

The core talks to the two libraries through the seams alone. No type of the Agent SDK appears in
`src/agent/seam.ts` and no type of a chat library in `src/chat/seam.ts`. The same holds for
words: `test/vocabulary.test.ts` fails on an identifier or a string outside the module directories
(`src/agent/<name>/`, `src/chat/<name>/`, `src/code-host/<name>/`, read from the disk) and `src/registry.ts` that names an
agent, a chat, a code host or what only one of them has (`src/protocol/`, `src/relay/` and `src/relay-link/`, the
relay chat's protocol, its server and the dial to it, may name `relay` and nothing else, and so may `src/cli.ts`, `src/host/relay-child.ts` and `src/host/service/relay.ts`, which
start the relay's program and are listed by path; the names of GitHub that messages already carry, listed in the test, stay in the core and the chat seam): the name of each module directory, and the words of
`MODULE_WORDS` in that test (library names and what a chat calls a thread, a message or a
workspace; comments are exempt). A text of the core that names the agent or the chat takes the name from the
module (`texts.Named`, `texts.named`, `texts.namesOf`).

What crosses the agent seam:

| Crossing | Direction | What |
|---|---|---|
| commands | core to back end | on `AgentBackend`: `start`, `listSessions`, `datedSessions` and the other methods the core calls on it [More](#commands) |
| events | back end to core | `SessionEvent`, read in order from `AgentSession.events`, from the session's id and version to a lost process [More](#events) |
| requests | back end to core, which answers | `RequestHandler.permission` and `RequestHandler.question`: each resolves once, for as long as the owner takes, with a `PermissionAnswer` or a `QuestionAnswer`; the allow of a plan's approval names the mode the session goes on in (`mode`) |
| declarations | read by the core | `AgentBackend.name`, `AgentBackend.words`, `AgentBackend.tools`, the names of the commands the core treats on its own, and `AgentBackend.capabilities` [More](#declarations) |

What crosses the chat seam, in both directions:

| Crossing | Direction | What |
|---|---|---|
| a reply | core to provider | `ReplySink`: `text`, `task`, `step` (optional), `finish`, `closeOut`, `waitLanded`, `settle`. A session holds a `Reply`, adding `rest`, `last`, `overtaken`, `showTurnEnd`, `turnStarts`. A tool's line crosses as a `TaskUpdate` (`path`: the file it names, `ToolVocabulary.files`; `detail`: what its step opens to), the turn-end message as `TurnEndFields`, which the provider formats |
| a thread | core to provider | `ThreadChat`, one per thread from `ChatProvider.thread`: what the core draws and asks in a thread, from `openReply` to `close` [More](#a-thread) |
| a channel | core to provider | `ChannelChat`, from `ChatProvider.channel`: `notice`, `say`, `open`, `tell`, `rewrite` and the lists a word posts [More](#a-channel) |
| the provider | core to provider | `ChatProvider`: `name`, `capabilities`, `escape`, `code`, `channelName`, `openedAt`, `channelState`, `threadState` and the other members the core calls on it [More](#the-provider) |
| a request | core to provider | typed by what it asks, never by how it is drawn: `OwnerRequest` is a `PermissionRequest`, a `QuestionRequest`, a `HoldRequest`, a `ShellRequest` or a `TerminalRequest`; a list is an `OwnerList`, of folders, of sessions or the update of pardner |
| an owner's act | provider to core | `ChatInbound`: `message`, `answer`, `picked`, `openFile`, the calls of the Files panel, the GitHub view and the agent panel, `unbound`, `rootGone`, `deleted`, `stop` and `set`; beside them `planLost`, called from what the bot itself wrote [More](#an-owners-act) |
| a failure | provider to core | `ChatError`, whose name is the provider's code for the failed call |

The core decides what is asked, which choices exist and what follows an answer; the provider
decides how each is drawn, and checks that it was the owner who acted before it calls
`ChatInbound` (`planLost` alone follows no act of anybody). Of the core a provider imports
`src/core/port.ts` and nothing else, and it acts on the core through `ChatInbound`.

| Part | Owns |
|---|---|
| `daemon.run` (`src/daemon.ts`; `src/main.ts` only checks the Node and starts it) | the startup order, the instance's folders, the single-instance lock, the build of both modules from the registry, signals and the shutdown drain |
| `registry.REGISTRY` | the agents and the chats by name, and the two names taken when `.env` selects none |
| `flows.buildFlows`, `Inbound` | the core's side of `ChatInbound`: what a message, an answer, a pick and an unbound channel mean and what follows each (`src/core/flows/`: `messages`, `words`, `status`, `asking`, `lists`, `open`, `resume`, `bind`, `repair`, `notices`), all answering the owner through `Talk` |
| `ChatContext` | what a provider is built with: its variables, the folders it may use, two clocks, the instance's name, and of the agent the brand words and what it reads as images |
| `SessionManager` | the live `ThreadSession` objects, one per open thread, and what spans them: `/bind`, `/resume`, the drain |
| `ThreadSession` | one thread: its agent session, prompt queue, turns, requests, status and idle close |
| `SessionMeter` | a part of `ThreadSession` (`src/core/sessions/meter.ts`): the model, the effort and the read of the usage limits the thread's session runs with, the last context read, and the turn-end message's values |
| `PromptQueue` | a part of `ThreadSession` (`src/core/sessions/prompt-queue.ts`): one prompt's life, queued, in the worker's hands, caught by a `/stop`, sent, and in doubt after a cut |
| `RestartMarks` | a part of `ThreadSession` (`src/core/sessions/restart-marks.ts`): the thread's restart mark, written as a stop cuts its work, spent or given up at the next start |
| `OwnerRequests` | a part of `ThreadSession` (`src/core/sessions/owner-requests.ts`): the approvals, questions and plans open in the thread, each from the agent's call of the handler to its answer, and the hold on a prompt |
| `TaskBook` | a part of `ThreadSession` (`src/core/sessions/task-book.ts`): the background tasks and subagents of the thread's session, each task's record and starts, each subagent's step, and their runs |
| `PermissionModes` | a part of `ThreadSession` (`src/core/sessions/permission-modes.ts`): what the owner asked of bypass and plan, the mode the agent runs in, the one function that brings it there, a plan's approval and the line owed on a plan that ended with its process |
| `ReportWait` | a part of `ThreadSession` (`src/core/sessions/report-wait.ts`): the wait for a background task's report, from what each event of a task records and writes, through the replies whose tasks outlived their turn, the end lines not yet said and which tasks still run, to the reply a report renders into, the report turn and when such a reply is closed |
| `RunningSteps` | a part of `ThreadSession` (`src/core/sessions/running-step.ts`): the file the thread's write call is on while no line says it, which the channel's state tells the app ([Sessions](sessions.md)) |
| `ClaudeBackend`, `ClaudeSession` | the Claude Code process of a session and everything read from Claude Code's own records |
| `Translator` | turns the records of the SDK's stream into session events |
| `TurnRenderer` | turns the session events into a model of one reply |
| `RelayProvider`, `Inbound`, `Outbox` | the relay chat as the seam sees it: the connection, the reading of the owner's messages (they call `ChatInbound`), the writing of a reply as parts, the turn's lines, a file and an answer, and the epochs the outbox takes from the keeper ([relay-provider.md](../relay-provider.md)) |
| `keeper` (`src/protocol/keeper.ts`) | what one device owes after reading its person's logs: the epochs it starts; the bot's outbox and the app's link (`src/protocol/app-keeper.ts`) run it at each rest. The app's also writes a new reading key where its own seal does not open or the newest one lacks an earlier key it holds |
| `commands` | the daemon's own words: their help and suggestions, over the parser of `src/typed-command.ts` |
| `Approvals`, `Holds` | the questions the daemon puts to the owner and keeps while it waits: tool permission, a same-folder hold, a shell command's confirmation |
| `StateStore` | `state.json`: the channels, their threads and what crash repair needs |

One message's way from the chat to the agent and back, with Claude Code:

1. The chat delivers the event to the provider's listener.
2. The listener checks that the owner acted, and reads the payload into an
   `InboundMessage`. A provider hands over the messages of one thread in the order it received them,
   although its checks take longer for one than for another.
3. The listener calls `ChatInbound.message`. The message flow (`messages.messages`) reads a message
   that starts with `/` or `!` with `commands.parseCommand`, as one of the daemon's words (`words.wordFlow`)
   or as a passthrough to a command of the agent. Anything else is a prompt. A prompt and a command hold an in-flight ticket
   (`InFlight`, `src/core/flows/in-flight.ts`) until they reach the session's queue; a stop of their
   thread or channel aborts it and the message says `Not sent.`. A message refused
   before it reaches the session (`hostOnly`, a thread that is not a session's, a file that could
   not be read) says its refusal, not `Not sent.`. A top-level message
   opens a session (`SessionManager.open`); a reply in a thread gets that thread's session
   (`SessionManager.get`), rebuilt when a restart or an idle close dropped it. Before the prompt is
   sent, it can wait for the owner: a prompt that would wake an idle session for the same-folder hold,
   when another session is working in that folder (a first prompt starts the session with its
   settings first and asks nothing).
4. `ThreadSession.submit` queues the prompt. The session's worker sends each to its `AgentSession`
   (`ClaudeSession.send`) at once for an agent that declares `promptDuringTurn`, and one at a time,
   after the previous turn ended, for one that does not. One reader task follows `AgentSession.events`.
5. In the back end, `Translator.translate` makes session events of each record the SDK's stream
   yields. The reader gives each event to a `TurnRenderer`, which keeps the model of the reply. The
   `ReplySink` the session got from `ThreadChat.openReply` writes that model into the thread and
   ends the reply. The turn-end message is the session's: once the session has ended everything, it goes
   under the reply that holds the session's latest work (`Reply.showTurnEnd`).
6. When Claude Code needs permission, the SDK calls `canUseTool`. The back end makes a request of it
   (`requests.toRequest`) and asks the session's `RequestHandler`; the session posts it through
   `ThreadChat.ask`, as a message with Approve and Deny buttons. The click comes back through
   steps 1 and 2, read into an `OwnerAnswer` and given to `ChatInbound.answer`, where the answers
   flow (`answers.answersFlow`) checks it against the request it names and settles it.

```mermaid
flowchart LR
    Chat["Chat"] -->|"event"| App["provider listeners"]
    App -->|"owner checks"| Guards["guards"]
    App -->|"ChatInbound"| Flows["flows (src/core/flows/)"]
    Flows --> Manager["SessionManager"]
    Manager --> Thread["ThreadSession (one per thread)"]
    Thread -->|"AgentSession.send"| Client["ClaudeSession (one per thread)"]
    Client -->|"SessionEvent"| Thread
    Thread --> Renderer["TurnRenderer"]
    Renderer --> Sink["ReplySink"]
    Sink -->|"writes"| Chat
    Client -->|"RequestHandler"| Thread
    Thread -->|"ThreadChat.ask"| Provider["ThreadChat"]
    Provider -->|"Approve and Deny buttons"| Chat
    Thread <--> Approvals["Approvals, Holds"]
    Thread <--> State["StateStore (state.json)"]
```

Terms used throughout:

| Term | Meaning |
|---|---|
| module | An agent or a chat: a directory that implements a seam and exports an entry the registry holds under a name |
| entry | What the registry holds for a module: the variables it reads and the function that builds it (`AgentEntry`, `ChatEntry`) |
| capability | A way modules differ that the core adapts to, declared by the module (`Capabilities`, `ChatCapabilities`); a feature a module does not declare is not offered |
| flow | Behaviour of the core outside a session's turns, in `src/core/flows/`: what a message, an answer or a pick means, and the repair after a crash. It reaches the owner through the chat seam |
| port | What a chat provider may import of the core: `src/core/port.ts` |
| thread | A thread of the chat, named by a `ThreadRef` that only the provider can read: what a top-level message opens, named when the provider delivers that message (`InboundMessage.topLevel`), and by the id of the opening message or by a name of its own. The core assumes neither, and the chat conformance suite runs a memory chat of each kind. |
| session | An agent conversation, named by a session id. `ThreadSession` is its live side in the daemon |
| turn | One prompt sent to the agent, and what it does until its result arrives |
| reply | What the daemon writes in the thread for a turn |
| report turn | A turn the agent starts by itself to report a finished background task |
| bypass | The permission mode that skips permission requests (`bypassPermissions` in Claude Code), kept per thread and set with `/bypass-permissions` |
| root status | The session's state as the chat shows it on the thread's root message: working, waiting for the owner, ended, error, or a restart waiting for it. |
| drain | The wait at shutdown for the turns already sent to finish |
| record | One object of the SDK's stream, as Claude Code wrote it |
| event | A `SessionEvent` of the agent seam, which the back end makes from records and hook inputs |

To learn what the daemon does and what it refuses, read this overview, then "Who may talk to it",
"Approvals", "Rendering" and the opening of "Sessions". To add or read a module, read "Modules".
The other sections are internals for someone changing the code: "Startup", "State and the
single-instance lock", "Turn-end message" and the rest of "Sessions". The limits those sections quote from
the SDK are gathered, with their dates and versions, in "Measured platform behaviour" at
the end. For when a channel or a thread leaves the state file, read "When a thread leaves
`state.json`".

The relay chat's page, [relay-provider.md](../relay-provider.md), says how the bot writes a reply as
parts and an answer, and when the core is done with a prompt.

### `src/host/`

the machine pardner is installed on: the program a service starts (`host/program.programOf`), the service itself behind `host/service/seam.ServiceManager`, implemented for launchd (`host/service/launchd.Launchd`: the LaunchAgent `local.pardner`; its plist and the relay's are written, checked, loaded and put back by `host/service/launch-agent.LaunchAgent`, and listed by `host/service/launch-agent.listAgents`), the commands it runs (`host/run.runCommand`, and `host/run.runAsync` for npm), what it asks of npm (`host/npm`, see [Updating pardner](updating.md#updating-pardner)), the terminal `pardner setup` asks on (`host/prompter.askTerminal`, `host/prompter.chooseTerminal`), the relay's program as a child process with the relay's folder (`host/relay-child.runRelayChild`, `host/relay-child.relayDirOf`), and the relay's LaunchAgent `local.pardner-relay` (`host/service/relay.RelayLaunchd`)

### commands

on `AgentBackend`: `start`, `listSessions` and `datedSessions` (with `sessionListing`), `folderTrusted`, `trustedRepository` and `untrustedRepository` (with `folderTrust`), `usageLimits`, `touched` (optional: whether a call of a session named a file and ended with no error; Claude reads the session's transcript and its subagents' in `src/agent/claude/touched.ts` and matches absolute paths), `agentRecord` and `watchAgentRecord` (both optional: a subagent run's record, and a watch of it; `src/agent/claude/agent-record.ts`), `changedBy` (optional: the absolute paths a successful call of a writing tool, `ToolVocabulary.writes`, named in the session's transcript and its subagents', or null when the record cannot be read; the same file holds the reader, which keeps the set of the last 16 sessions keyed on the size and time of each file and the subagents' listing, taken before the read), `sessionPlace` (optional: where a session works now, the newest `cwd` of its transcript that still names a directory, and when it began, the SDK's `createdAt`, left out when the call says `startedAt: false`, and null when the session has no start; when the SDK rejects the read it is null with `startRead: false`, which makes the panel's list partial; `src/agent/claude/place.ts`), `sessionTitle` and `close`. On the `AgentSession` a start returns: `send`, `interrupt`, `stopTask` (with `subagents` or `backgroundTasks`), `setPermissionMode`, `setModel`, `setEffort` (with `liveEffort`), `contextUsage`, `loaded` (with `loadedContext`), `info`, `close`

### events

`SessionEvent`, read in order from `AgentSession.events`: the session's id and version, a message's start and end, text as pieces or whole, a call's start and end, a call whose input is still being written (`call_preparing`), a task's life, a compaction, a change of effort or folder, a prompt the agent took, word that the coming turn reports a background task (`report_started`), word that the running turn took a task's notification (`notification_folded`), a message from another of the owner's sessions (`peer_message`), a message a background subagent sent while it ran (`subagent_message`), usage limits gone stale, a turn's end, an error message of the agent's, a lost process. A turn has no start event, and `turn_ended` is an event like the others, never the answer to `send`

### declarations

`AgentBackend.name` and `AgentBackend.words`, which the texts take, and `AgentBackend.tools`, the `ToolVocabulary` of the tools the terminal shows in words or a preview of its own (also on the `AgentEntry`, readable without a back end; `NO_TOOL_WORDS` for an agent with none), which `Previews` of `src/core/reply/previews.ts` draws and every other tool shows generically (its `files` names the input key of each tool that names a file, and its `subjects` the inputs a permission of any tool shows, in the order tried), with the names of the commands the core treats on its own (`AgentWords.newSession`, `AgentWords.login`, `AgentWords.logout`: an agent with none leaves a list empty or a name null, and the core refuses and answers nothing for it); `AgentBackend.capabilities`, what the back end supports (`capabilities.CAPABILITIES` for Claude), listed under "Modules"

### a thread

`ThreadChat`, one per thread from `ChatProvider.thread`: `openReply`, the root's status (`showStatus`, `clearStatus`, `settleStatus`), the activity line under the last message (`showActivity`, which takes an `Activity` and leaves its words to the provider, `activityRefused`, `written`), the list of what still runs (`showRunning`, optional), the loop card of scheduled runs (`showLoop`, `endLoop`), the daemon's own lines (`notice`, `withdrawableNotice`, which resolves with the message's id or null and is for the one line the session takes back, `tell`, `say`, `rewrite`, `acknowledge`, `link`), the settings alone after a mode the agent reported (`settingsChanged`, optional), the end of the thread's work, told once (`workEnded`, optional: [the mark of a work's end](turn-end.md#the-mark-of-a-works-end)), a request put to the owner (`ask`, `withdraw`, `keepAnswers`), a shared file (`share`, with `fileUpload`), a reply a stop left open (`endReply`) and `close`

### a channel

`ChannelChat`, from `ChatProvider.channel`: `notice` (which resolves with the id of the message posted, null when the chat cannot say; it also takes `bind`, the folder a `/bind` answer reports and its state, which only the relay chat writes) and `say`, each taking the top-level prompt of the owner's it answers when there is one, `tell`, `rewrite` (a list, or a line `notice` posted; the relay chat writes a `change` with no thread), and the lists a word posts (`offer`, `withdraw`)

### the provider

`ChatProvider`: `name`, `capabilities`, `escape`, `code` and `channelName` (what a core text relies on to write a name, a value shown as typed and a channel for the chat's markup, beside `ThreadChat.link`), `openedAt`, `channelState`, `threadState`, `titleThread` and `statusMark` where declared, `threadWork` (optional: takes [what a thread did](configuration-and-state.md#what-the-chat-is-told) on git and on a code host, and gives back what it was last told), `agentAccount` (the account a session's agent reported when it connected, for a chat that shows its bot's account), `agentLogin` (told right after it when the agent holds no valid login, or a request failed to authenticate), `agentLoginEnds` (the account name of a usage read and the date its login ends, for the profile's `account.loginEndsAt`), `agentModels` (the models it listed, for a chat that tells its app) and `agentFolders` (the folders under the allowed root, kept current by the daemon's watch, for a chat that tells its app) with `agentFolderRules` (how many it takes and which paths; the daemon scans only for a chat that has both) where present, `flushed` (optional: resolves once everything queued so far was taken or its signal aborts; the daemon waits on it before it stops the chat, when it has just told a thread that plan mode is lost), and `start`, `stop` and `close`

### an owner's act

`ChatInbound`: `message` (an `InboundMessage`), `answer` (an `OwnerAnswer` to the request `requestId` names), `picked` (a `ListPick` from an `OwnerList`), `openFile` (an `OpenedFile`, or a refusal, for the owner's click on a call's line: the core always provides it, and answers `texts.OPEN_UNAVAILABLE` when the chat has no `fileUpload` or `fileLimit`), `panelFiles` and `panelOpen` (the owner opened the Files panel of a channel or thread, or a file from it: a `FilesPanel` or an `OpenedFile`, or a refusal, served from `state.json`, the live sessions and `sessionPlace` for the channel and thread `about` names, with no session or turn; `src/core/flows/files-panel.ts`), `panelWord` (optional: the owner typed a word that answers with a text, to read it alone: the core answers what the channel or thread would show and posts nothing; undefined for any other line), `panelGithub`, `panelIssueTemplates`, `panelIssue`, `panelCommit` and `panelGithubItem` (the GitHub lists of a channel's repository, the issue templates of its New issue window, a new issue made from it, from a template or not, one commit of its list with its files and diffs read by git alone, and one issue or pull request with its fields and comments read by gh: a `GithubPanel`, an `IssueTemplates`, a `CreatedIssue`, a `GithubCommitDetail` or a `GithubItemDetail`, or a refusal; `src/core/flows/host-panel.ts`, the commit's parser in `commit-detail.ts`, the item's in `src/code-host/github/item.ts`), `panelAgent` (optional: the owner's app asked for a subagent's transcript; `src/core/flows/agent-panel.ts`), `unbound` (the owner wrote in a channel bound to no folder: the core tells how to bind), `rootGone`, `deleted` (optional: what the owner deleted, a `Gone` of threads to stop, threads to forget and channels to forget; `src/core/flows/deleted.ts`) and `stop` (the owner used the chat's control that stops a thread's session, answered as `/stop` is; true when something was stopped), `set` (optional: a control changes settings; `src/core/flows/set.ts`) and `planLost` (optional: no owner act; a thread whose settings, as the bot wrote them before this run, say plan mode without `planStays`, told once before any prompt is handed on; [which settings count](field-messages.md#a-threads-field-messages); `src/core/flows/plan-lost.ts`). The provider calls the others for the owner alone, and hands over the messages and stops of one channel in the order the owner sent them (a typed `/stop` is a message); a stop acts on every message handed over before it that has not reached the agent (`InFlight`, `src/core/flows/in-flight.ts`)

## The app's code on a host

`app/` holds the code of the app that does not depend on the machine it runs on. A host gives it
the rest, through two interfaces:

| Half | Interface | What the host gives |
|---|---|---|
| the link (`app/link/`), started by `serveLink(host)` | `LinkHost` (`app/link/host.ts`) | the primitives, the Secure Enclave, the files, the TLS connection to the relay, the clock and timers, the network's changes, the log and the port to the main half |
| the main half (`app/main/`) | `MainHost` (`app/main/host.ts`) | the data folder and the device's name, its files, the link's context, the pages, the system's clipboard, browser and code scanner, and the app's return |

The rules of a call between the two are at the top of `app/link/host.ts`. Neither half imports a
`node:` module, `src/platform-node/` or `src/relay-link/`: `test/imports.test.ts` fails on one. Nor
does either use a global that a JavaScriptCore context lacks, such as `Buffer`, `TextEncoder` or
`setTimeout`: `npm run typecheck` compiles both with the language's types alone
(`app/tsconfig.phone.json`), and `test/desktop/sources.test.ts` fails on the two names those types
still allow, `globalThis` and `SharedArrayBuffer`. The messages between the halves are those of
`app/link-wire.ts`. On the Mac they pass between the two processes as objects. The iPhone's two
contexts share no value, so there a message crosses as text in the codec of `app/codec.ts`, JSON
that carries bytes as base64 and keeps a `Map` and `undefined`. An array of bytes of 64 KiB or more
stays out of the text, which holds its number: the shell copies it once out of the sending context
into memory of its own (`Carried`, `ios/Shell/Values.swift`), and the receiving context views that
memory as its array. How the iPhone's page hands such an array to the shell is in `ios/README.md`,
under "The page and the main context".

On the Mac, `desktop/link-node/` gives `LinkHost` over Node, and each link is a utility process
whose entry is `desktop/link-node/main.ts`. Each app wires one main half and one link for each
person through `createPersons` (`app/main/persons.ts`), and each half is made by `createMainHalf`
(`app/main/main-half.ts`), which also ends it for a removal: each app gives what else writes for the person, what it
still shows of them and when the link has ended. The first person's files are in the data folder itself, every other
person's in `persons/<n>/` under it, and `person.json` in the data folder says who is in use, names every person and
the removals not finished. Each folder can hold `who.json`, the name and picture the persons' menu shows. On the
iPhone it can also hold `push.json`, which names the device's folder in the App Group: there the link keeps the note keys
a notification is encrypted under, sealed to a key of the Secure Enclave, and the names it shows (`entry.json`), written
by the link alone (`app/link/push.ts`). A removal
(on the iPhone, after its link takes push back) writes the person's name in `person.json`, then ends their half and their link, takes their notifications away and then
deletes their folder of the App Group, where `push.json` names one, and their files. A start finishes a removal that was cut before it forks any link. The Mac starts every link at
once; the iPhone, whose links share one thread with the main context, starts the person in use first. The desktop's
main process builds no `MainHost`: it gives `createMainHalf` its windows, the clock and timers of
`desktop/link-node/time.ts` and the process it forks.

A switch of person on the Mac is `swap` in `desktop/main/app.ts`. The new person's main window is made
off screen and, once its page has loaded, takes the place of the old one, in full screen where that
was. It goes in the Dock where the old one was there, unless the switch asks for a thread or a channel. Every other window of the
person left closes. Their thread windows are saved, and open again with no question when you return to
that person; a thread that a press asked for then comes in front of them. With the main window in full screen they wait until you
leave it, and the thread the main window then shows stays in front. Each person's menu bar panel is made at start, or when
the person is added, and stays loaded, hidden, so that its page goes on reading and notifying. The menu bar item, the app menu and
the secure keyboard entry follow the person in use alone. With two persons or more a notification
says whose it is, and a press on it switches to that person.

A switch of person on the iPhone is the `swap` in `app/main/phone.ts`. The phone has one page, and each web view of it belongs
to the person in use when it is opened, so a switch makes another web view (`page.renew()` of `MainHost`). The old view and
the screens it drew end as at a reload, and the shell takes the old view off the screen and refuses what its page still
posts. The new person is written to `person.json` once the new view has loaded. The phone's page tells the main context
each person's name and picture, and asks it to add, switch or remove a person, from the picture in the list's header. A
removal of theirs there also waits one turn of a timer after the link's context is ended, which tells no exit, before
their files are deleted.

A page reaches its main process through `window.host`, which holds one method for each message of its
window's kind and no other, as `WINDOWS` in `app/host-interface.ts` lists them. The Mac's preload and the
iPhone's page build it with one function, `windowHost` of `app/window-host.ts`.

What several pages use is in `app/pages/shared/`. A page starts with `page.ts` and `host.ts` and keeps its
state in a store of `store.ts`. It takes its icons from `icons.tsx`, a button's reset, a cut line and the focus
ring from `base.css`, and a sentence that another screen says too from `sentences.ts`.
`test/desktop/sources.test.ts` refuses a second copy of these but the sentences.

`node ios/build-contexts.ts` builds the three scripts of the iPhone app, which is in development, as
`link.js`, `main.js` and `push/push.js` in `ios/out/contexts/` (git-ignored). Each reads its host
from a global, `linkHost`, `mainHost` or `pushHost`. `test/desktop/link/contexts.test.ts` runs the
first two in contexts with no Node global against a stand-in host and a real relay, and
`test/desktop/link/host-contract.test.ts` holds the rules on the Mac's implementation. `push.js` is
the notification extension's (`ios/README.md`, `Notifications`).

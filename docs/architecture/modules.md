# Architecture: modules

Back to [Architecture](../architecture.md).

The sections of this page:

- [Modules](#modules)
- [Code hosts](#code-hosts)

## Modules

An agent and a chat are modules: the agent is chosen by a name in the instance's `.env` (`~/.config/pardner/.env` for the default instance) and
built at start; the chat is the relay chat, registered as `relay`, which is in development (see [relay-provider.md](../relay-provider.md)).
A code host is a third kind of module ("Code hosts" below), not chosen in `.env`.

`registry.REGISTRY` (`src/registry.ts`) maps a name to an agent entry and holds the one chat.
`Registry.agents` holds `AgentEntry` values (`src/agent/seam.ts`), `Registry.chat` the
`ChatEntry` (`src/core/port.ts`, its `name` is what `state.json` records), `Registry.codeHosts` the
`CodeHost` values (`src/code-host/seam.ts`) and `Registry.defaults`
the agent taken when the file selects none. `PARDNER_AGENT` selects; absent, it means `claude`. `config.loadConfig` stops the start with a `ConfigError`
that lists the valid names when one selects a name the registry does not hold. `daemon.run` builds
the selected entries and imports neither module; a test passes its own registry in
`RunOptions.registry`, and what a test replaces inside a module is an option of that module's
entry (`claudeAgent`).

An entry names the variables its module reads (`required` and `optional`) and builds it.
`AgentEntry.build` returns an `AgentBackend` from an `AgentContext` (the module's variables and a
clock). `AgentEntry.executable`, when a module gives it, names the agent's own command (`claude`):
`pardner service install` receives the commands of the registry's agents, and
`host/program.programOf` keeps the ones its terminal's `PATH` finds, whose folders
`host/program.servicePath` puts on the service's `PATH`. `AgentEntry.scriptVariable`, when a module
gives it, names the variable by which the module hands its agent a thread's script
(`CLAUDE_ENV_FILE`): at its start `daemon.run` drops one it inherited that names a thread's script
of an instance's configuration folder (`work/marks.isThreadScript`). `ChatEntry.build` returns a `ChatProvider` from a `ChatContext`: the variables, the folder
sessions may start under, the instance's scratch folder (`ChatContext.scratchDir`), two clocks, the instance's name (`ChatContext.instance`), the agent's `AgentWords.brand` (`ChatContext.brand`) and what the agent reads as images (`ChatContext.images`, its
`Capabilities.images`) and the code hosts' names (`ChatContext.hosts`), for the sentences about their lists. `ChatEntry.setup` and `AgentEntry.setup`, when a module gives them, are what `pardner setup`
asks for that module; the chat's takes the picked agent's `AgentEntry.brand`, the names a bot may not carry, so that the setup checks the bot's handle as the start does (`ModuleSetup`, in `src/module-setup.ts` since both seams use it: intro
lines and questions, each with its check and the variables it may set, `sets`); the core runs the
flow and writes the file. It takes `SetupModules` (`chats` and `agents` by name, as the registry
holds them, and the `defaults`), asks which chat and which agent through `Prompter.choose` (a
list, the default first and preselected, shown even when it holds one name), and writes the two
selectors as picked. A chosen chat with no `setup` is refused; a chosen agent with none asks
nothing more. The chosen chat's questions come first, then `ALLOWED_ROOT`, then the agent's. The
service question is a list too (Yes, No). `test/setup-coverage.test.ts` fails
for a wizard that does not ask a selector or leaves out a variable the core requires, and for a registry entry that declares a variable its setup neither asks nor sets. A check that sets a variable its
question did not declare in `sets` is refused by the wizard when it runs (`test/core/wizard.test.ts`). `config.loadConfig` gives a
module the values of its own variables only, and a required one that is missing stops the start.
The Claude entry requires none and reads `BASH_DEFAULT_TIMEOUT_MS` and `CLAUDE_CONFIG_DIR`, variables
of Claude Code that it hands to each thread's session. `CLAUDE_CONFIG_DIR` is the folder of a login
of its own: the entry expands it (`~` is the home), refuses a relative path with an
`AgentConfigError`, which the daemon logs as it logs a `ConfigError`, and gives it to the trust,
Chrome and listing code that read Claude Code's records. It also writes it into the daemon's own
environment once, when it builds, because the Agent SDK's `listSessions` has no option for the
folder and reads the environment alone. The variables of the relay chat are in [setup.md](../setup.md#part-2-configuration). A module reads each of its variables by
name: `loadConfig` gives them readable by lookup and not enumerable, so that nothing prints them.

A capability names a feature that the core offers only when the module supports it. A module
declares what it supports; for a feature it does not declare, the core does not offer the feature
and never calls what serves it. The core invents no substitute. What every module does
alike needs no capability. `effortLevels`, `effortDefault`, `permissionModes` and `images` are
values, not switches, and their rows say what the core reads them for.

`/guide` is made of parts (`src/core/guide.ts`, `guideText`), and the words `/help` lists follow
the same capabilities. A part appears when the pair declares what it describes: the input of
`guideText` is filled in `src/core/flows/words.ts` from the agent's and the chat's capabilities.

| Agent capability | What the core does without it |
|---|---|
| `effortLevels` | the levels `StartOptions.effort` and `AgentSession.setEffort` take; a stored level outside them is dropped, with a line in the log, and a thread's start reads a level from them when `models` is not declared |
| `effortDefault` | null, the agent has no word for the model's default: a reported level is never read as a reset, the channel defaults' `/effort` takes no word of the agent's for `default`, and the turn-end message shows the effort the agent reported, or `default`, when no override is set. With a word, a level equal to it is stored as no override and the turn-end message shows the word |
| `liveEffort` | a thread's start starts a fresh agent session to change the effort, since no prompt has been sent |
| `permissionModes` | the modes by role (`default`, `auto`, `bypass`); with `bypass` null a start reads the mode `bypass` as `normal` and `/bypass-permissions` answers that the agent has no such mode (`texts.BYPASS_UNAVAILABLE`). The optional `names` gives the owner's word for each mode, which a thread's settings carry as `runs`; a mode with none is named by none |
| `subagents` | an event that runs under a call of its own, or a task that is a subagent's, is ignored, with a warning in the log |
| `backgroundTasks` | a task that outlives its turn, and the turn the agent starts to report it, are ignored; the session tracks and waits for none |
| `foldedNotifications` | a task that ends inside a turn counts as reported by that turn; the reply is closed out, with the turn-end message, when the turn ends, and a report turn the agent opens afterwards gets a reply of its own. With it, such a task is owed a report turn until `notification_folded` names it (see "A report turn after the turn a task ended in") |
| `compaction` | the compaction events are ignored |
| `declaredState` | a `state_changed` event is ignored, with a warning in the log; the thread's activity line says `Working…` for the owner's prompts alone, so a turn the agent starts by itself shows none |
| `declaredTasks` | a `tasks_live` event is ignored, with a warning in the log; which background tasks live is known by pairing each task's start with its end, so a task whose end is never said counts until its process goes |
| `questions` | `/guide` leaves out the sentence about the question form and titles its approvals section "Approvals"; no other code of the core reads it, and the conformance suite runs its question checks only for a back end that declares it |
| `usageLimits` | `AgentBackend.usageLimits` is absent and the turn-end message shows no limit |
| `sessionTags` | `AgentBackend.tagSession` is absent and `/tag` and `/untag` change the chat's tag alone; a thread whose session has no id yet is tagged in the chat alone as well. A rejection of `tagSession` leaves the chat's tag and is told to the owner (`texts.TAG_AGENT_FAILED`) |
| `sessionTitles` | `AgentBackend.sessionTitle` is absent: the core shows no title on the root and `/status` has no `Title:` |
| `sessionForks` | `AgentBackend.forkSession` is absent and `/fork` answers that the agent cannot copy a session (`texts.FORK_UNAVAILABLE`); it is left out of `/help` and `/guide`, as it is for a chat with no `threadOpen` |
| `sessionRename` | `AgentSession.rename` is never called: a copy `/fork` made with no prompt is not named after the owner's first prompt |
| `fileRestore` | `AgentSession.restoreFiles` is absent and `/rewind` does not offer to restore the code; with neither this nor `conversationRewind` `/rewind` is not offered |
| `conversationRewind` | `StartOptions.rewindTo` is never passed and `/rewind` does not offer to restore the conversation |
| `goals` | a `goal_changed` event is ignored, with a warning in the log: a reply shows no goal line, `/stop` never says a goal is still set, and a channel's `/stop` drops no goal (`AgentSession.clearGoal` is never called) |
| `scheduledJobs` | a `scheduled_jobs` or `scheduled_run_started` event is ignored, with a warning in the log: the session knows of no loop, `/status` lists none and no loop card or scheduled-run line is drawn |
| `shellCommands` | `AgentBackend.shell` is absent and a `!command` answers that the agent cannot be told of it (`texts.SHELL_UNAVAILABLE`); the word is left out of `/help` and `/guide` (the `.env` switch of the instance turns it off as well) |
| `sessionHolders` | `AgentBackend.sessionHolders` is never called: the core cannot tell that a session is open in a terminal and says nothing about one |
| `foreignTurns` | a `message_saved` event is ignored, with a warning in the log, `AgentBackend.turnsAfter` and `lastTurn` are never called: a turn written in a terminal is not shown in the thread, a live session is not resumed to see it, and a copy shows nothing of its original |
| `advisor` | `/advisor` is no word of the daemon's (`AgentWords.advisor` is not read), `StartOptions.advisor` and `AgentSession.setAdvisor` are never used and `AgentSession.advisor` is never read: the turn-end message and `/status` name no advisor |
| `models` | `AgentInfo.models` is ignored: a start reads every model as `default` and `AgentSession.setModel` is never called |
| `commands` | `AgentInfo.commands` is ignored: a `/name` that is no word of the daemon is sent as typed, and `/help` lists no command of the agent |
| `promptDuringTurn` | every prompt is sent at once: the agent takes it into the running turn or runs it next (the contract is on the seam) |
| `sessionListing` | `/resume` answers that the agent keeps no list of its sessions (`texts.RESUME_UNLISTED`), and the cleanup never reads the agent's session list |
| `folderTrust` | every folder counts as trusted, `/bind` offers every folder under the root (`texts.BIND_LIST_ANY`; the notice of an unbound channel, `texts.UNBOUND_ANY`, and the `/bind` line of `/help`, `texts.HELP_WORDS_ANY`, say nothing of trust either), and the daemon's own git runs in no folder, so the turn-end message shows no branch and no changes |
| `loadedContext` | `AgentSession.loaded` is absent: `/memory` and `/skills` answer that the agent does not list what a session loaded (`texts.LOADED_UNAVAILABLE`), and neither `/help`, the suggestions nor `/guide` offer them |
| `nextPrompts` | no `next_prompt` event is read, and `/next` answers that it is not offered (`texts.NEXT_UNAVAILABLE`); neither `/help` nor `/guide` offers it |
| `daemonActions` | the third argument of `start` is ignored: the model is offered no tool for an action of the daemon's own (`DaemonActions`) |
| `images` | optional: the types, the bytes of one image, its side, the images and the bytes of one message the agent reads (`ImageLimits`). The relay chat is built with it (`ChatContext.images`) and, when a prompt has files, applies it to the owner's files; absent, every image is refused with the refusal of an unreadable type and no limit is read |

| Chat capability | What the core does without it |
|---|---|
| `nativeStreaming` | the renderer holds the pieces of a text and hands the reply sink each text whole |
| `rootStatus` | the session asks for no status on the root, the crash repair sets no error status, `ChatProvider.statusMark` is absent and a channel's `/status` writes each session's status as a word |
| `acknowledgement` | `ThreadChat.acknowledge` is absent and a word that took effect is not marked on the owner's message |
| `activityLine` | `ThreadChat.showActivity` and `activityRefused` are absent, the session shows no activity line, and one message says that a restart waits (`texts.RESTART_WAITS_MESSAGE`) |
| `fileUpload` | `ThreadChat.share` is absent, `/open` and `ChatInbound.openFile` (which the core always provides) answer that the chat cannot show a file (`texts.OPEN_UNAVAILABLE`), and `/diff` is not offered |
| `threadLists` | `ThreadChat.offer` is absent and `/diff`, `/rewind` and `/next` are not offered: `/help`, `/guide` and the suggestions leave them out, and typing one answers `texts.DIFF_UNAVAILABLE`, `texts.REWIND_UNAVAILABLE` or `texts.NEXT_UNAVAILABLE`. The picks of such a list reach the core as `diff-file`, `diff-view`, `rewind-point` and `rewind-action` (`ListPick`) |
| `channelLists` | `ChannelChat.offer` is absent: `/bind`, `/resume` and the update notice answer with a line that says what each needs (`texts.BIND_NO_LIST`, `texts.RESUME_NO_LIST`, `texts.UPDATE_NOTICE_NO_LIST`), and `/pardner` does not offer the update from the chat |
| `lookups` | `ChatProvider.channelState` and `threadState` are never called: the cleanup forgets no channel or thread on the chat's word (`cleanup.clean`'s `lookups` option) |
| `threadTags` | `ChatProvider.tagThread` is absent, `/tag` and `/untag` answer that the chat cannot tag a thread (`texts.TAG_UNAVAILABLE`), and `/help` and `/guide` leave them out |
| `threadPins` | `ChatProvider.pinThread` is absent, `/pin` and `/unpin` answer that the chat cannot pin a thread (`texts.PIN_UNAVAILABLE`), and `/help` and `/guide` leave them out |
| `threadTitles` | `ChatProvider.titleThread` is absent and the core reads no title for the root, whatever the agent declares |
| `threadOpen` | `ChannelChat.open` is absent and `/fork` answers `texts.FORK_UNAVAILABLE`, whatever the agent declares; the word is left out of `/help` and `/guide` |
| `commandSuggestions` | `ChatProvider.suggestCommands` is absent: a `/word` that is no command goes to the agent as typed, and `/` alone is a prompt. [More](#commandsuggestions) |
| `loopCard` | `ThreadChat.showLoop`, `loopCardLast` and `endLoop` are never called: a scheduled run is an ordinary reply, with the `scheduledRunLine` line before it when the chat declares that |
| `scheduledRunLine` | `ThreadChat.scheduledRun` is absent and a `scheduled_run_started` event draws nothing; a chat with a `loopCard` gets no call either, since the card shows the run |
| `nextPromptHint` | `ThreadChat.suggestNext` is absent: the guess is held for `/next` alone |
| `lineImages` | `ReplySink.image` is absent and a call's images (`call_ended.images`) reach no chat; the renderer hands them over once after the call's line has its end, for a call of the turn's own and not a subagent's |

Two members a chat may lack have no flag, since their presence says it. With no `ThreadChat.fold`,
and so no `Reply.posted`, `/rewind` still goes back and a line says the replies after the prompt
were not marked as removed (`texts.REWIND_NO_FOLD`). With no `ThreadChat.showRunning` the core
builds no list of what still runs, and keeps no subagent's steps, which only that list reads.

A chat is required to receive a message, to write a reply it can edit, and to put a request or a
form to the owner, and a session is a thread: none of these has a capability. Showing a line to
the owner alone has none either, because the core does nothing differently without it: a chat that
cannot posts what `ThreadChat.tell` and `ThreadChat.say` hand it as messages of the thread, which
show the same text.

A provider imports `src/core/port.ts` and nothing else of the core. The file holds `ChatContext`,
`ChatEntry` and the values of the core that a provider's own code works with. No object of the
daemon's sessions, state or requests reaches a provider: what the owner does in the chat goes to
the core through `ChatInbound`.

Two tests hold the boundary. `test/imports.test.ts` allows a chat provider to import the chat seam,
the agent seam's types and the core's port, and refuses any other import of the core, an import of
any other module, of the registry or of `src/daemon.ts`, and an import of a package outside the
module that lists it. `test/vocabulary.test.ts` refuses a word of one module outside it: the module's name, which comes
from its directory, and the `words` its registry entry declares (`ModuleWords`: `names` matched
anywhere in an identifier or a string, whole-string `literals`, and `patterns` for a family of
names such as a library's method names; a code host declares them as `moduleWords`). A new module adds its package to `LIBRARIES` in the
first test and declares its `words`, a required field of its entry (`src/agent/claude/words.ts`). The same test fails on a name of the agent's SDK in the core, the chat
or the entry files (every name of `docs/sdk-surface.md` that is not a plain English word, apart
from the seam's own), on a model alias of the recorded model list, and on a string of
`AgentWords` behind the command prefix (`/clear`, `/compact`) there; the entry files are `src/host/`
and the files at the top of `src/` but the registry.

A conformance suite per seam runs the same checks against both implementations of that seam:
`test/conformance/agent.ts` against the Claude back end (over the recorded SDK streams) and the
plain agent, `test/conformance/chat.ts` against the memory chat. The plain agent (`test/support/plain-agent.ts`) declares few capabilities: no
subagents, background tasks, compaction, usage limits, model list, bypass mode or record of trust,
and one permission mode. The memory chat (`test/support/memory-chat.ts`) declares none unless a test asks for one (command suggestions). A scenario under
`test/scenario/` runs the daemon with the two selected by name.

Tests keep to the same layers. `test/core/` and `test/scenario/` use the plain agent and the memory
chat and never reach `src/agent/<module>/` or `src/chat/<module>/`, directly or through a file of
`test/support/` or of `src/` (`src/registry.ts` imports the modules; a scenario reaches it only
through the daemon, with a registry of its own); `test/chat/` never reaches `src/agent/<module>/`
and uses the plain agent, while `test/chat/<module>/` is where a chat module's provider is run
through the core. `test/vocabulary.test.ts` follows every relative import, bare ones included, and
fails on a timestamp or an id shaped like a chat's in `test/core/` and `test/scenario/`.
A test of the configuration the daemon ships (`test/config.test.ts`) names the registry and lives at
the top of `test/`. A test that runs the core or a chat provider
over Claude's recorded streams, tool vocabulary, trust record or model list is a test of the Claude
module and lives under `test/agent/claude/`: the sessions (`sessions/`), the reply over the recordings and the golden files (`reply/`), the folder trust
under the turn-end message's git and the folder listing (`files/`, `turn-end-git.test.ts`). `test/conformance/` runs every
module the registry names against the checks of its seam; the scenarios run the plain agent and
the memory chat.

Not tested: a second real agent or a second real chat. The seams were shaped on the test modules
and the modules that ship, so a first second one may need a seam change.

### Code hosts

A code host is the site that holds a repository's change requests (GitHub's pull requests) and
issues. Git itself, the commits and the branches, is the core's. `src/code-host/seam.ts` is the
contract: `recognise` says whether an `origin` URL is the host's, with no process and no network,
`capabilities` what one repository offers, and `lists`, `item`, `issueTemplates` and
`createIssue` answer the panel's requests. The first module of `Registry.codeHosts` that
recognises a repository's `origin` serves it; with none, the channel's view holds the commits alone,
and a request for an item or a new issue says the folder has no remote of theirs. No method rejects for what a host or its program does: a failure comes back with its
kind and the sentence the owner reads, in the host's own words. A missing program or a signed-out
one (`stopsEveryRequest`) refuses the whole view; when `capabilities` fails in another way, the
view keeps the change requests and the commits and gives that sentence as the error of the issues, the closed ones included.
The length an issue's title may have is the host's (`CodeHost.titleLimit`). The sentences the core writes
take the host's name, its program and its word for a change request from `CodeHost.words`,
joined with `or` when a sentence is of no one repository and the bot has several hosts. `HostWords.sign`
is what the host writes before a change request's number, as `#` in `#42`.

Four methods serve the [register of what a thread
did](configuration-and-state.md#the-register-of-a-thread). `states` reads several items in one
request, `statesAtOnce` at most, and leaves out one the host does not know or refuses to show.
`changesOf` finds the change requests of some source branches, each with its head commit and whether
it is a fork's. `commitsHeld` says which of the commits looked for each change request holds, leaves
out a request it cannot tell of, marks with `cut` one whose list the host cuts short, and says with
`unread` that a part of the question failed, which the core logs. `writesIn`
says which writes a shell command made on the host, from its text and its output, with no process
and no network; it is asked only of a line that runs the host's program (`HostWords.program`).
`sharedNumbers` says whether issues and change requests share one series of numbers, as on GitHub,
`samePlace` whether two places name one repository, and `placeKey` gives a repository one string,
whatever its spelling. A request that nobody waits for any more is ended through `HostRun.signal`.

In the GitHub module `states` and `changesOf` are each one GraphQL query. `statesAtOnce` is 50: about
100 open pull requests took GitHub 6 to 9 seconds and 200 an HTTP 504 (measured 2026-12-27), and it
ends any query [after 10 seconds](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api).
An issue's number is
asked as `issueOrPullRequest`, since a pull request written through the issues' side is recorded as
an issue. An item asked for twice is answered once. GitHub gives 100 entries of a list at a time. One
more query reads the second 100 checks of all the pull requests that have them. `states` leaves the
checks out when GitHub refused them, has more than 200 or moved the head between the two queries, and
the approvals when it refused them or has more than 100, since counts of a part would mislead.

`commitsHeld` reads `PullRequest.commits`, which GitHub's
[schema](https://docs.github.com/en/graphql/overview/public-schema) describes as "A list of commits
present in this pull request's head branch not present in the base branch" (read 2026-12-27). The list
ends at 250 commits with no next page: nodejs/node#38507 gave a `totalCount` of 597 and no page after
the 250th commit (observed 2026-12-27). One query asks for up to 50 pull requests, and the next one for
a further page of those whose commits are still to be found, until all are or the list ends. A list
that ends with a commit still to be found and fewer commits than `totalCount` is answered with `cut`.
A pull request with no commit listed, or with a page that failed, is left out. When `gh` is missing or
signed out, no further query is run.

`writesIn` reads the line with `src/shell-commands.ts` and counts `gh pr` and `gh issue` with a verb
that writes, and `gh api` with a writing method on an issue or a pull request. The number is the
command's argument or the one of an address `gh` printed on a line of its own (for `gh api`, also
the `html_url` of its JSON). `gh`'s own sentences count too (`printed.ts`): `✓ Closed issue
owner/name#5` says the write was made and in which repository, and `X Pull request …` or
`! … is already closed` says one was not. Other errors name no item: GitHub's answers, a refused
flag and the usage or help `gh` prints after it, no connection, no sign-in, a missing file, a
`gh` the shell did not find. With one of those, when the command failed, or when the output is not
all it printed, only what `gh` printed of an item counts.

A command that names an item has one sentence for each time it stands on the line, so a log shown
after it adds nothing. One with no number (a loop's variable, a branch, nothing) takes the
sentences of its verb that no numbered command claims: the first outside a loop, all of them in
one. Its address follows the rules of [a section below](#the-address-of-a-command-with-no-number).
A sentence of another repository than the
caller's counts when the line has a `cd` or gives the repository as a variable, or when the caller
knows no repository. In each case one of the caller's own goes first, and the other counts beside
it only when the command stands twice on the line.

A comment is in the repository of its address. An item's address belongs to the command that names
its repository when that command can print one, as `gh pr view 5 -R owner/name --json url` can.

Where the text and the output leave open whether a write was made, or on which item, it records
nothing. A change request missed this way is found by its branch. It records nothing for:

- `merge` and `review` with a branch, a variable or no argument, since they print neither an address
  nor a sentence with no terminal;
- `rtk gh pr comment` or `rtk gh pr edit` with no number, which print `ok commented` or
  `ok edited` in place of the address;
- a command with no number, where the line leaves open which address is its own;
- a command with no number that prints an address and follows, on the same line, a read whose output
  is shown and can hold one: the `--json` fields say it, a `gh api` request always can, and a `view`
  with no `--json` can by the item's text. When the read comes after it, each command before the
  read takes one address, in order. Two views hold none. One has no `--json` and stands left of the
  `||` before a command that makes an item, in an output with no line of a view or a comment (`gh`
  starts one with `author:` when not on a terminal): that command ran because the view failed. The
  other is a `pr view` with no number where `gh` says a branch has no pull request, when it is the
  line's one `gh pr` command that looks a branch's request up and no loop runs it;
- a `close`, `reopen`, `ready` or `pin` in a fork's clone, where `gh` works on the parent and its
  sentence names that repository;
- a write that prints nothing, on a line where another program printed one of the errors above;
- a `gh api graphql` mutation;
- `gh` run from a script, through `xargs`, `sudo` or `bash -c`, or through an alias.

A `cd` into another repository before a `gh` write that prints neither an address nor a sentence
leaves the write on the repository the caller named.

`src/shell-commands.ts` follows the variables a line sets for `gh` (`GH_REPO`, `GH_HOST`): `export`,
`declare -x`, `typeset -x`, `set -a`, `unset`, and what `env` adds or takes away. One set inside
parentheses, a substitution, a part of a pipeline or a background command ends there. zsh runs the
last part of a pipeline in the shell itself, where bash does not, and the reader follows bash.

#### The address of a command with no number

`gh pr create`, `gh pr edit` on the current branch and a loop's `gh issue edit $n` name no item, so
the address `gh` prints is what tells which one they wrote. Other programs on the line can print
addresses too. `writesIn` looks for those whose output is shown and may be one: any program but
the shell's own words, a short list of silent ones (`cd`, `mkdir`, `sleep`), the `git` commands
that print no text of a commit, and an `echo` or `printf` whose text cannot begin a line with an
address. A program inside `$(…)` or writing to a file shows nothing, and a filter at the end of a
pipeline (`| tail -3`) counts as what feeds it. `gh`'s own reads follow the list above. In the
table, "another program" is one of those found.

| The line | What is recorded |
|---|---|
| No other program | one address for each command, in order; all of them for a loop, or for `gh issue edit` with a variable, which can hold several items |
| Another program after the command | the first address, for a loop too: how many times it went round is not known |
| Another program before the command | one address, when there are no more items than commands and no fewer addresses; else nothing |
| Another program, and an error of `gh` that names no item, or `gh pr create` saying that the request is there already | nothing |
| Commands that do different things (`gh pr edit \|\| gh pr create`), and fewer addresses than commands, or as many with a read after them | nothing |
| Commands that do different things, another program, and addresses of several items | nothing |
| Commands that do different things, one of them a loop, and an error of `gh` that names no item | nothing |
| Loops that do different things, and more addresses than loops | nothing |

A command whose output goes to a file or a variable that nothing after it shows is not counted.

One case records an item that is not the thread's: the line fails with no error of `gh` that the
module knows, and another program before the command printed the only address. Recording nothing
there would lose the request of `npm run build && gh pr create && npm test` with the tests failing.

The panel's requests and the types they answer keep their names in the chat seam
(`panelGithub`, `panelGithubItem`, `GithubPanel` and the rest), which installed apps already
use. `test/support/plain-host.ts` is a second host made to differ (a path three levels deep, no
issues, no reviews), and the panel's flows run on it in `test/core/flows/plain-host.test.ts`.
No second real code host exists.

### `commandSuggestions`

`ChatProvider.suggestCommands` is absent: a `/word` that is no command goes to the agent as typed, and `/` alone is a prompt. With it, and with the agent's `commands` capability, `deliver` stops, inside a session's thread only, a word the session does not list (name or alias) right after `ensureConnected`: before the start and the same-folder hold when the session is connected or never ran, after the hold when it ran and was closed (so a Cancel starts no process). It ranks the candidates (`commands.commandPool`, `commands.rankCandidates`) and hands them over; nothing reaches the agent. What the owner sends from the suggestion comes back through `ChatInbound.message` as an ordinary message

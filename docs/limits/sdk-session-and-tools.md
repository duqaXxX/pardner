# Limits of the Claude Agent SDK: a session and its tools

Back to [Limits](../limits.md).

## The rows

| What differs | In the terminal | From the chat | Checked by | Looked into | Rests on |
|---|---|---|---|---|---|
| A session open in the terminal and in a thread at once | One terminal per session, which reads every message of it | A terminal left open reads nothing written from the chat, and a message written there branches the session: close it and run `claude --resume <id>` again first. [More](#a-session-open-in-the-terminal-and-in-a-thread-at-once) | by hand: needs a terminal | none |  |
| A command left running in the background | Runs until it ends | Stopped after 30 minutes, or after the time Claude asked for, 2 hours at most; Claude is told and can start it again. `BASH_DEFAULT_TIMEOUT_MS` in `.env` replaces the 30 minutes, and the 2 hours when it is longer, up to 24.8 days ([setup.md](../setup.md)) | `L1` | none |  |
| A mod made with `/plugin-authoring` | A pane beside the chat, a band above the prompt, a status line entry or a toast shows in the terminal at once | The command runs and Claude writes the mod, but a pane, a band, a status line entry or a toast shows only in the terminal; a slash command or a hook it makes works in a thread too | by hand: needs a mod built and the terminal open beside the thread | none |  |
| What the advisor said | The advisor is a second model Claude consults at key moments; its guidance opens with `Ctrl+O` | `/advisor <model>` and `/advisor off` are the daemon's own words: they set the advisor of a channel's next threads or of one thread and write none of your settings files, unlike the terminal's global `/advisor`. A consultation shows as an `advisor` line in the task card: its guidance reaches the SDK encrypted, so the chat cannot show it (measured 2026-10-28, SDK 0.3.312) | by hand: needs an advisor set | none |  |
| The scope of `/advisor` | The terminal's `/advisor <model>` is global: it writes your user settings, and every session of the machine reads them | In a channel or a thread `/advisor` is the daemon's own word and changes that channel's new threads or that thread alone; a channel with none chosen runs with no advisor, also when your settings name one. An advisor that ranks below the session's model is not attached, and the thread's session details still name it; [More](#the-scope-of-advisor) | by hand: needs an advisor set and a model that ranks below it | none |  |
| Fast mode | Faster output on Opus 5.5, switched on and off by its command | Not available: `/fast` answers `Fast mode unavailable: Fast mode is not available in the Agent SDK` (measured 2026-10-28, SDK 0.3.312) | by hand: send `/fast` in a thread | none |  |
| Focus view and the prompt bar's color | Change what the terminal draws | `/focus` answers that it is not available here yet; `/color` answers `Session color set to: …` and changes nothing the chat shows (measured 2026-10-28, SDK 0.3.312) | by hand: send `/focus` and `/color` in a thread | none |  |
| The MCP servers' details | Its command opens a panel of the servers, their tools and their state | `/mcp` answers with one line of counts (`2 MCP server(s): 0 connected, …`) and sends you to the terminal for the rest; `/mcp reconnect` and `/mcp enable` or `disable` take a server's name (measured 2026-10-28, SDK 0.3.312) | by hand: send `/mcp` in a thread | none |  |
| A project's MCP server you have neither approved nor rejected | Claude Code asks before it starts it (`New MCP server found in this project`), except in a session started in bypass with `skipDangerousModePermissionPrompt` set in user or managed settings | Started with no question when the session starts, and its tools are offered: a server added to `.mcp.json` of a folder you already trusted (a pull, a branch switch) starts with the next session there. [More](#a-projects-mcp-server-you-have-neither-approved-nor-rejected) | by hand: needs a server nobody has approved, and the terminal's question beside it | [#327](https://github.com/duqaXxX/pardner/issues/327) |  |
| A tool of the daemon's own | None | A session started from the chat has the tool `mcp__pardner__share_file`, which shares a file of the session's folder (an absolute path, or one relative to the folder Claude works in) into the thread as `/open` does; [More](#a-tool-of-the-daemons-own) | by hand: ask Claude in a thread to show you a file of the folder | none | `createSdkMcpServer` |
| The name of an MCP tool's call | `<server> - <tool's title> (MCP)`, as `claude.ai Claude Docs - Read content (MCP)`: the title is the one the server declares for the tool, when it declares one | `<server> - <tool's name> (MCP)`, as `claude.ai Claude Docs - read (MCP)` (measured on Claude Code 2.1.332, 2026-11-27). [More](#the-name-of-an-mcp-tools-call) | by hand: a server's title for a tool shows only in the terminal, which no session event carries | none | `SDKSystemMessage` |
| What a failed shell command shows | `Error: Exit code 3`, then the whole output in its expanded view (`ctrl+o`); its collapsed line counts the failures (`2 failed`) | The row's mark is red, and a click shows the command and at most 30 lines of output, its first line and its last ones. A command that failed with no output shows `Exit code 1`, where the terminal words a `grep` with no match as `No matches found` (not measured whether that wording comes from the result the SDK gives) | by hand: run a failing command in a thread | [#611](https://github.com/duqaXxX/pardner/issues/611) | |
| How long Claude Code waits for a command in the foreground | 2 minutes by default | The same, unless `BASH_DEFAULT_TIMEOUT_MS` is set: its value replaces the 2 minutes too | `L1` | none |  |
| Publishing a page as an artifact | The tools of the `claude-artifacts` server | Not offered: the session has neither that server nor an `Artifact` tool. The Agent SDK leaves the feature off by default and its documentation names no way to turn it on (read 2026-12-04); `enableArtifact: true` in `settings` changed nothing | `L3` | none |  |
| The sign that Claude is working | A spinner with a word while a turn runs, and `Waiting for 1 background agent to finish` between two turns that report | In the Mac app, the step that runs with its time under the thread while Claude Code says it is running, `Working…` while no call runs, and `N tasks ▾` while N lines of background tasks are open, which a click lists, oldest first, with the time each has run. The iPhone app says `Working…` or `Working · N tasks running`; [More](#the-sign-that-claude-is-working) | `L2` | none |  |
| What a shell command of a thread carries, and which commits are the thread's | Your shell's own variables, and no record | The command and `!` also carry `GIT_TRACE2_*`: your own Trace2 event target gets nothing from them, and git waits while the bot's process is stopped (a debugger, `SIGSTOP`). The commits recorded leave some cases out. [More](#which-commits-are-recorded-as-a-threads) | by hand: needs a thread that commits | [#709](https://github.com/duqaXxX/pardner/issues/709) |  |
| A hook of yours that fails | `⎿ PreToolUse:Bash hook failed` in red under the calls, then all the hook printed, once for each failing hook | A red row under the call, inside its summary line once it has ended (the closed line only counts the failures): `✗ PreToolUse:Bash hook failed: <last line>`, one line cut at 300 characters, which a click opens in a window with all of it. A repeat is one row, `×N`; [More](#a-hook-of-yours-that-fails) | by hand: needs a hook that exits 1; claims P52 and P53 see that a call's and a subagent's call's hook failures are still told with the hook's own words | none |  |
| When a turn's transcript reaches the disk | Claude Code writes the session's transcript through a queue it drains every 100 ms | A session is started with `CLAUDE_CODE_EAGER_FLUSH=1`, which a terminal session is not, so Claude Code also writes the transcript out before each turn's result: pardner reads a goal's and the stop hooks' lines there. The variable is in Claude Code 2.1.312's own source and on no page of its documentation | by hand: the flush happens inside Claude Code, where no session event shows it; claims P33 and P42 see that a goal's and the stop hooks' lines still come before a turn's end | none |  |

### Which commits are recorded as a thread's

The thread's Git view shows the record (issue #709). A commit is left out when git's log does not hold it or
git did not run it for the thread:

- one whose date is forced (`GIT_COMMITTER_DATE`), and one made with `git commit-tree`, with the
  reflog turned off, or in a worktree removed before the bot has read it, as one a command commits
  in and removes at once;
- one made by a program that does not run git, or by git run from an MCP server;
- every one of its sessions' commands while a managed setting names `CLAUDE_ENV_FILE`, which the bot logs;
- one made while the bot is off, or restarting before it has read it;
- one made after the thread's socket file was removed, until the thread's session starts again or
  you run a `!` command in it;
- one made in a session continued in the terminal;
- one in a repository you have not trusted, or with no `origin` and not the channel's own.

Where two commits cannot be told apart, the record can differ from what you would say:

- You commit by hand, in the same worktree, in the same second in which a git command of a thread
  started: that commit can be recorded as the thread's, since git's log counts whole seconds.
- A thread commits while the `post-commit` hook of another thread's commit still runs: the two
  commits can be swapped between them.
- A commit and `git switch -c other` in one command: the commit can take the new branch's name.
- An amend of a pushed commit shows both until the forced push.
- A rebase of another thread's branch makes the new commits this thread's; a backup branch made
  before a rebase keeps both sets.

A commit that a `post-merge` hook makes is not recorded. A process a command leaves running, such
as a development server, keeps the thread's mark: what it commits is the thread's while the bot
runs.

### Which pull requests and issues are recorded as a thread's

The thread's Git view shows this record too (issue #709). The bot records what a thread's `gh` commands
wrote, and the pull requests of the branches it pushed. To keep their state it runs `gh` on its own,
with the bot machine's sign-in, while a recorded item is open. These writes are not recorded:

- those of a command Claude Code runs in the background, since the bot is not told what it printed;
- those an output cut short does not show: of a large result, or a `!` command past 30,000
  characters, only the items it names count;
- those of a command that names no number, such as `gh pr create`, when another program on the line
  can have printed the address in its place: `cat notes.md; gh issue create` records nothing when
  two addresses are shown, and a loop followed by `npm test` records its first item alone. A `for` loop
  of `gh` writes names no number, its words written out or not, so `cat notes.md; for n in 271 153; do
  gh issue comment $n; done` records nothing in the thread's Git view;
- those of two such commands that do different things, when fewer addresses than commands are shown
  (`gh pr edit || gh pr create`);
- those of a command that names no number, after a `gh pr view` or `gh issue view` on the same line
  that can have printed the address. With no `--json` a view prints the item's text, which can hold
  another item's address, so `gh pr view; gh pr create --fill` records nothing.
  `gh pr view || gh pr create --fill` is recorded when the output shows no view. A `gh pr create`
  after a view of the branch is also recorded when `gh` says the branch has no pull request, the line
  runs no other command that looks that pull request up (a `gh pr` command with no number, such as
  `checks` or `merge`) and no loop runs the view;
- those a script, `xargs`, `sudo`, `bash -c` or an alias makes, and those of an MCP server;
- those the command's text and output leave open, such as a `gh pr merge` of a branch name with no
  terminal ([the list](../architecture/modules.md#code-hosts));
- those you make on the web or in a session continued in the terminal.

A pull request missed that way is still found by its branch, unless it comes from a fork. The
branch is looked up when its commit is first seen as pushed and at the end of that turn and of the
next; one opened later than that by other means is not found. While GitHub gives such a lookup no
answer, the bot tries it again at the thread's later turn ends and every ten minutes, for thirty days
after the push. A restart of the bot drops the lookups still pending, and their pull requests are not
found.

On a line that fails, an address printed before `gh` runs can be taken for the one `gh` prints. In
`cat notes.md && gh pr create`, when `notes.md` holds one address and `gh pr create` fails with
words the bot does not know, that item is recorded as opened by the thread.

A pull request found by a branch can be one the thread did not open, when its branch holds one of
the thread's commits. A commit is under a pull request when GitHub lists it there, so while GitHub
does not answer, a new commit shows with no pull request. GitHub lists 250 commits of a pull request at
most (observed 2026-12-27). Of a commit that is not among them the bot cannot tell whether the pull
request holds it, so it neither puts the commit under that pull request nor takes it from there.

### A hook of yours that fails

The row is the last non-empty line of stderr, where the terminal prints the whole output; the window holds all of it, cut at 1,500 characters, where a longer text keeps its last 1,499 so that the error line at its end stays. The same failure on one line again is one row with `×N`, five distinct failures at most, then a row `+N more hook failures` that opens nothing, where the terminal repeats the failure each time. A failure that arrives while no reply is open waits for the next reply, which opens with it; the bot keeps 100 such failures at most. A hook that fails on a call a subagent makes shows under the agent's head, which has no line for its calls. A `PreToolUse` hook that exits 2 on a call of the main session gives no row, because the call's result already says it; inside an agent it gives a row under the agent's head.

The hook outcomes of a call are in the session's transcript, each with the id of its call, which the stream's own hook messages never name (measured on Claude Code 2.1.352, 2026-12-19). The bot reads them there with the next record the stream sends, so a row shows a moment after the call, and after your answer when the hook ran before a permission request. A hook that fails on a call a subagent makes is in the subagent's own file; the bot reads that file while the agent runs, so a failure written after the last read of it (the agent's last 100 milliseconds, or after the bot restarted) is lost. A `Stop` hook's failure is the summary line the thread already shows, and the terminal's toast `stop hook problem · ctrl+o to see` is not shown.

### A session open in the terminal and in a thread at once

A terminal left open reads nothing written from the chat, and a message written there branches the session: close it and run `claude --resume <id>` again first. `/resume <id>` inside it does not reload a session started from the chat. Background work still running on one side splits the session when the other writes, and so does a report the thread's own process starts by itself once the terminal wrote. pardner waits for a terminal's running turn, asks once before writing beside an open terminal, asks before stopping background work here that the terminal wrote beside, and shows what the terminal wrote (measured 2026-10-27, SDK 0.3.310 beside Claude Code 2.1.311; [setup.md](../setup.md))

### A project's MCP server you have neither approved nor rejected

Started with no question when the session starts, and its tools are offered: a server added to `.mcp.json` of a folder you already trusted (a pull, a branch switch) starts with the next session there. The `.mcp.json` of the folders above the session's folder counts too: with a session in a subfolder, the servers of the subfolder's file and of its parent's file both started, connected, with no question, where the terminal asked about both (measured 2026-12-05, SDK 0.3.335, Claude Code 2.1.335, outside a git repository, in a folder trusted through an ancestor not identified). Only one parent level was measured; how far up Claude Code reads, and what it reads inside a git repository, was not. A server you rejected (`disabledMcpjsonServers`) stays off; for a server of a parent folder's file this was not measured. Claude Code does this for every SDK session ([MCP](https://code.claude.com/docs/en/mcp))

### A tool of the daemon's own

A session started from the chat has the tool `mcp__pardner__share_file`, which shares a file of the session's folder (an absolute path, or one relative to the folder Claude works in) into the thread as `/open` does; it is deferred behind tool search, so Claude finds it before the first call. Offered only when the chat can upload a file. In a mode that asks for every tool call (`defaultMode` of `default`) each call asks in the chat, like any tool; the project adds no allow rule, and you may add the tool to your own `permissions.allow` (measured 2026-11-11, SDK 0.3.322)

### The name of an MCP tool's call

`<server> - <tool's name> (MCP)`, as `claude.ai Claude Docs - read (MCP)` (measured on Claude Code 2.1.332, 2026-11-27). The server's name is read from the session's `init` record; the title a server declares reaches the daemon in no field the SDK documents (`McpServerStatus.tools` carries a name, a description and annotations), so the tool's name stands. A call to a server the `init` did not list shows the server's name as the tool's own name writes it (`claude_ai_Docs`), and so does a subagent's view after a restart of the bot, until the thread's session starts again. The daemon's own tool keeps `mcp__pardner__share_file`. The approval for an MCP call is titled with the same words

### The sign that Claude is working

In the Mac app, a row under the thread names the step that runs, with the time it has run, or says `Working…` with the turn's time while no call runs. The line of an edit or a write of a file is sent when the call has ended, so until then the bot names the file in its state of the channel and the row reads `Writing <file>`. A subagent's edits are not named. A `NotebookEdit` is named only while it runs, not while Claude writes it. A write that waits for your approval counts its time from when Claude wrote the file's path, the wait included. The sessions board's line does not name the file. With a bot or an app older than this the row says `Working…`, and such an app counts each state the edits add among the messages of a page of history, so it shows fewer threads a page under `Done`. `N tasks ▾` stands while N lines of background tasks are open, and a click lists them, oldest first, with the time each has run. The iPhone app's row says `Working…` or `Working · N tasks running`. The row stays while any line of the thread is open or the bot names the thread as one it still works on (unless the newest prompt to that bot waits to be taken), so after the answer too, and goes when neither holds. A session is started with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` for this, which a terminal session is not

### The scope of `/advisor`

The terminal's `/advisor` is global. In a channel it sets the advisor that channel's next threads start with (the bot's set-up window and Channel Settings offer it as `Advisor`, under `Effort`); in a thread it changes that thread alone, on its live session. Neither writes a settings file, and a terminal or another thread keeps its own. A thread handed to the terminal runs the advisor your settings name there, while the app keeps showing the thread's own.

A channel with none chosen runs with no advisor, also when your settings files name one: the bot sends the session's advisor every time, `"off"` included, so a settings file never decides it. If you relied on an advisor in your settings, pick a model for the channel. A thread opened by `/resume` gets no start choice and runs with the advisor it stored, none if it had none. A channel's default that changes while a thread works reaches new threads only.

Claude Code leaves out an advisor that ranks below the session's model or that it does not recognise, and refuses nothing (its advisor page, read 2026-12-14). The picker lists the bot's models, so it can offer one that does not run, and the thread's session details name the advisor the thread was given. The hint under the picker says so. When an advisor was refused in a conversation and then changed, Claude Code applies the change after `/clear` or `/compact`, while the session details show the new value at once.

# Setup: reference

Back to [Setup](../setup.md).

The sections of this page:

- [Reference](#reference)

## Reference

Detail that the install sequence links to, kept out of its way.

### The config directory and `state.json`

| File | Written by | Holds |
|---|---|---|
| `.env` | you | the relay's values and the settings of Part 2 |
| `state.json` | pardner | the names of the agent and the chat that wrote it; [More](#statejson) |
| `card.json` | pardner | the picture, name and description you gave the bot in the desktop app, once you gave it one |
| `trace/`, `shell/` | pardner | the sockets through which the git of a thread's commands reports to the bot, and each thread's script with the variables that name them ([more](../architecture/configuration-and-state.md#the-threads-mark)). A folder whose path is too long for a socket puts the sockets in `/tmp/pardner-<hash>` |
| `store.json` | pardner | what the bot keeps of the relay between runs: the answers not sent yet, the last position the relay signed, the channels it stopped writing to, and how many records of the three files below count |
| `store-ids`, `store-items` | pardner | a record of 32 and one of 65 bytes for each item of the relay, a message or an entry of its logs: its id, its kind, its channel and a digest. No text |
| `store-decided` | pardner | a record of 49 bytes each time a prompt starts or ends: the prompt's id and its state, such as started or done. Kept for good, so that no prompt runs twice |

`state.json` looks like this; you never need to edit it:

```json
{"version": 3, "agent": "claude", "chat": "relay", "channels": {"chan-1": {"directory": "/home/dev/code/project", "threads": {"thread-1": {"directory": "/home/dev/code/project", "session_id": "...", "bypass": false, "effort": null, "open_replies": [], "requests": [], "request_kinds": {}, "status": null, "ended": null}}}}}
```

`state.json` belongs to the agent and the chat named in it, since a session id and a thread's name
mean nothing to another. A file of version 1 or 2, or one with no version, was written by an older version
before the relay chat: pardner does not start and the message says to move the file aside. It never
converts, deletes or rewrites such a file. If
the chat or the agent running is not the one the file names, pardner does not start and the
message names both pairs. When the chat changed, move the file aside and bind the channels again;
when only the agent changed, choose the agent the file names, or move the file aside.

pardner keeps `state.json` clean on its own: when it starts and every 6 hours. It forgets only
what an answer from the chat makes certain: a channel the chat says is gone, with its threads; a
thread whose first message is gone; a thread with no session opened more than a day ago. Anything
it cannot tell for certain stays (a rate limit or a server error removes nothing), and so does a
thread or a channel with a session open at that moment. Each thread the cleanup prunes gets a log
line with its ids and the reason. The rules are in
[Cleaning `state.json`](../architecture/configuration-and-state.md#cleaning-statejson).


#### `state.json`

the names of the agent and the chat that wrote it; for each channel, its directory and, once you set them with `/model`, `/effort`, `/bypass-permissions` or `/plan` at its top, the `defaults` a new thread starts with (`model`, `effort` and `mode`: `normal`, `plan` or `bypass`; `bypass: true` beside `plan` when bypass follows the plan's approval; and `advisor`, written only while one is set and typed with `/advisor` at the channel's top); for each of its threads, the folder it was opened in, its Claude Code session id, its bypass choice, the `/effort` level, its advisor (only while one is set), the status of its root message, the ids and kinds of the replies and requests a crash repair needs, and the text the root message had before pardner replaced it with the session's title (`root_prompt`, the only message content in the file), and for a thread `/fork` opened, the session it copies and when (`fork_of`; for a copy made with no prompt, `ran` and `named` while false: whether a turn has started in it and whether its first message has named it), and for a rewind no message has followed yet, the prompt it cut at and the agent's token for it (`pending_cut`: two ids), and the terminals you chose **Send here** for (`terminals_allowed`: one id of a process and its start time each, replaced at the next answer, cleared when the thread's session id changes), and whether the thread's title was given to the app as a value of its own (`title_published`: a flag, never the title), what its sessions did on git and on the code host (`register`: folders, `origin`'s host and path, hashes, branch names, the numbers and states of pull requests and issues, and times; never a title, a commit's subject or a command), and, until its first session id is stored, the settings you chose for it with its first message (`start`, written like a channel's `defaults` and removed once the thread has a session), and, for work a restart cut and the next start takes up, `restart` (the background work by kind, the ids of the cut messages and of the devices that wrote, and whether it was in plan mode: no text); at the top of the file, `update_notice` and `restart_notice`. The fields one by one and how they are written are in [State and the single-instance lock](../architecture/configuration-and-state.md#state-and-the-single-instance-lock)
### Restarts and shutdown

On `SIGTERM` pardner stops starting turns and lets everything already running finish: the
turns, the background commands and agents, which end with the Claude Code process, and the turn in
which Claude reports each one. Then it exits, and `KeepAlive` starts it again. Meanwhile a new
message gets `pardner is updating, stopping or restarting; unless it is stopping, send this again in a moment.`, a queued one ends with
the same request. Under that sentence the refusal lists each thread the restart still waits for,
with a link to it and what holds it there (a turn, an approval or a question waiting for you,
background tasks), so you know where to answer or send `/stop`; `/status` typed in a channel
lists that channel's threads the same way and counts those of other channels without naming
them, since its answer is a post every member of the channel reads. An approval or a question Claude asks meanwhile stays open and can be answered, so
a session that restarts the daemon can still finish its turn. The daemon's `/words` keep working:
`/stop` ends a long turn so the restart goes on. `/pardner restart` with work running asks
first whether to cut it, to wait for it or not to restart, and typed while a restart already waits
it offers to cut the wait ([the card](../features/threads-and-sessions.md#with-work-running-pardner-restart-asks-first-restart-now-cuts-the-work-and-resumes-it-wait-restarts-once-it-has-finished-cancel-does-not-restart)).
`pardner service restart` and `pardner update` in a terminal [ask the same in one line](updating.md#a-restart-from-a-terminal-with-work-running). A thread left with only background tasks says so,
in one message in the app (``pardner stops or restarts once these background tasks end: 1 shell. `/stop` ends them now.``), since
pardner cannot tell whether a task such as a dev server ever ends; `/stop` there stops
them and the restart goes on. A restart posts nothing in a thread that has nothing running, bypass on or not, since
bypass outlives it. The signal does not say who sent it, and a session that sends it
has a turn running at that moment: for every session with a turn running when the signal arrives,
pardner waits for the turn but not for a background task the session starts after the
signal, such as a loop waiting for the new process, which could only end once this one has exited.
The shutdown ends those tasks. After 29 minutes pardner stops waiting and ends what still
runs. Sending the signal a second time stops without waiting. In both cases the cut replies end with
`pardner restarted: the work goes on below.` and the next start takes the work up again ([A restart
that stops waiting](../features/threads-and-sessions.md#a-restart-that-stops-waiting-for-running-work-takes-it-up-again-at-the-next-start-the-session-gets-one-prompt-and-goes-on)).
`SIGINT` (Ctrl-C in a terminal) stops without waiting too, because the terminal sends it to the
Claude Code processes as well. It takes nothing up again: the cut replies say that pardner stopped. Once it has stopped waiting, the shutdown itself goes on for as long as it completes steps (the connection, each session, the chat). If 30 seconds pass with no step
completing, for instance on a start of Claude Code that never answers, the daemon ends the process
with exit status 1 and `KeepAlive` starts a new one. The next start's repair ends the replies the
stop left open; the note that lists the messages that were not sent is not written.

How long a turn can take to finish depends on who sends the signal. `launchctl kill TERM` only
sends it, so a restart waits up to those 29 minutes. `launchctl bootout` and `launchctl
kickstart -k` stop the job themselves and kill it `ExitTimeOut` seconds later; on macOS 27.0
launchd caps `ExitTimeOut` at 60 (row "ExitTimeOut cap" of [Measured platform behaviour](../architecture/measured.md#measured-platform-behaviour)). A turn still running
then ends with its reply cut short.

`launchctl kill TERM` returns at once, so a Claude Code session running from the chat can restart
the daemon that hosts it and still finish its turn. `launchctl kickstart -k` waits until the old
instance has exited, which from such a session means waiting on its own turn, until launchd
kills the daemon and that turn with it after `ExitTimeOut`.

### What a session takes from Claude Code

The models a new thread offers are the ones Claude Code lists, older versions included. To offer
fewer, set Claude Code's `modelPicker` with `replaceBuiltInOptions: true` in
`~/.claude/settings.json` (Claude Code reads it only from user or managed settings); it changes
the terminal's `/model` picker the same way. Rows naming an alias (`opus`, `sonnet`, `haiku`)
follow the newest version of that model.

When Claude Code is logged out, a message in the chat replies with a note asking you to run `claude`
and `/login` on the machine; the login is never done from the chat. `/login` and `/logout` typed in
the chat get the same pointer to the machine and are never sent to Claude Code.

If you turn on Claude Code's Bash sandbox, do it in your own settings, where it applies to the
terminal and to the chat alike. With it on, Pardner adds each thread's socket to the allowed Unix
sockets of that thread's session (`sandbox.network.allowUnixSockets`), so that its commits are
recorded; your own entries stay. Its auto-allow mode runs sandboxed Bash commands without asking,
so they would not reach the chat for approval.

The MCP servers you set up in Claude Code are available to a session started from the chat. A
server that needs you to sign in is signed in on the machine: run `claude mcp login <name>`, or
`/mcp` in the terminal. Computer use, and the commands Claude Code keeps for its interactive
terminal, are not available from the chat: [limits.md](../limits.md) lists what differs from the
terminal and whose limit each is. Commands, scripts and command-line tools run from the chat as
they do in the terminal.

Claude Code's [Chrome integration](https://code.claude.com/docs/en/chrome) follows your choice in
Claude Code. When `/chrome` shows **Enabled by default: Yes** in the terminal, a session started
from the chat has the browser tools too, and Claude opens its tabs in the Chrome running on the
machine, with your sign-ins. Nothing about it is set in pardner: turn it on or off with
`/chrome` in the terminal, and a thread follows the change from its next start or resume. The
permissions are Claude Code's own: when it asks before a browser action, the request reaches
the chat as an approval request, and the sites Claude may act on are the ones the
extension allows. Chrome has to be open, with the extension signed in to the account Claude Code
uses.

### How trust applies to git

A worktree is covered by its main checkout while git registers it there: after moving a
worktree's folder by hand, run `git worktree repair` in it. The turn-end message and `/status` show the
branch and the uncommitted lines, and `/diff` lists the changed files and their diffs, only where git may run: in
a repository you trusted in Claude Code. A trusted folder does not stand for a repository inside
it. A bound folder that is not a repository itself and holds one a level or two below it shows
them for that repository once you open `claude` in it and accept the trust dialog. Without that
trust the turn-end message says `git: not trusted` in place of the branch and the lines, and `/status` shows
`Git: not trusted` and names the repository with the line that asks for the trust. Nothing is posted
in the thread for it. This also covers a folder that becomes a repository mid-session (after `git init`) when
Claude Code trusted it only through a parent folder: a folder trusted at its own path becomes a trusted
repository and shows its branch at once. Once you open `claude` in the folder and accept the trust dialog,
the next turn-end message shows the branch again with no restart. Without the trust `/diff` is refused
there, and the app's Files panel reads that repository from disk, the files its `.gitignore` names included.

The answer to `/bind`, and `/status` inside a thread, name the repositories one or two levels
below the folder that have no trust of their own yet, at most ten, each with the line to run in
the terminal: `cd <repository> && claude`, with `CLAUDE_CONFIG_DIR` before `claude` for an
instance with its own login. Accepting the dialog there gives the trust, and the next `/status`
no longer names that repository. Read a repository's `.claude/` settings and hooks before you
accept: they run without asking once it is trusted. A bound folder inside a repository you
trusted names none.

### Upgrading from one session per channel

A channel bound by a version that held one session per channel keeps its directory, loses its old
session pointer and bypass switch, and gets this message once, posted top-level, not as a reply:

> pardner now runs one Claude Code session per thread. Send a new message in the channel
> to start a session; reply in its thread to continue it. The session this channel had is still
> in the folder: /resume brings it into a thread. Bypass is now set per session: send /bypass on
> inside a thread.

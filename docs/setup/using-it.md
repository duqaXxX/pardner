# Setup: using it

Back to [Setup](../setup.md).

The sections of this page:

- [Using it](#using-it)

## Using it

A message the owner sends in a bound channel opens a new thread and starts a session there; a
reply inside that thread continues the same session, even days later. Each thread keeps the folder
it was opened in: `/bind` only changes where the *next* thread starts. A thread's Claude Code
process closes on its own after an hour with nothing to do; the next message sent to it resumes
the session, as `claude --resume <id>` would. How a message reaches the daemon, and how the chat
shows a reply, are the chat's own: the relay chat's are in
[relay-provider.md](../relay-provider.md) and [limits.md](../limits.md).

### Continuing a session in the terminal

A thread's session and the terminal share one session id, so you can move between them and back
as often as you like:

1. In the thread, `/status` gives the command that opens the session in the terminal. During a
   turn, `/terminal` gives it too, and takes the running turn with it.
2. In the terminal, run it and work there. When you are done, type `/exit`.
3. Back in the thread, write as usual. What you did in the terminal shows first, then the reply,
   which knows it.

A session you started in the terminal comes to the chat the other way, with `/resume` in the channel.

Claude Code leaves a session created through the Agent SDK out of the terminal's session picker
and out of `claude --continue`; it resumes one only by its id
([sessions reference](https://code.claude.com/docs/en/sessions)). Every session started from
the chat is such a session. `/status`, typed in the session's thread, shows the command to run:

```
Terminal: `cd <folder> && claude --resume <session id>`
```

Write from one side at a time. Two processes on one session do not see each other's messages,
and the second to write splits the conversation; a later resume continues one side only
(measured 2026-10-27, Claude Code 2.1.311). Opening the session in the terminal and closing it
without writing changes nothing.

Before a message you send in the thread reaches the session, pardner asks Claude Code which
processes hold it open (`claude agents --json`, run with the instance's `CLAUDE_CONFIG_DIR`):

- A terminal running a turn: your message waits, under `⏳ This session is running a turn in a
  terminal. Your message waits here until that turn ends.` with a way to cancel it. When the
  turn ends the notice reads `The terminal's turn ended.`, and the message goes on, after the
  question below if the terminal is still open. While your message waits, a terminal that is idle
  when the list is read is looked at once more 2 seconds later: a process that ended its turn is
  listed idle for a moment before it exits, and one gone by then is not asked about.
- A terminal open and idle: pardner asks once per terminal process (the answer is kept in `state.json`, so a restart of pardner or an idle close does not ask again; the next answer replaces it, a new session id clears it, and it goes with the thread), `⚠️ This session is also open in a
  terminal. If you send this here, that terminal will not see it: before writing there, close it
  and run <command> again.`, with a choice to send here or to cancel. The question becomes `Sent here.`
  or `Not sent.` A `/stop` sent while either is shown removes it.
- The turns the terminal wrote since the thread's last message come first, one message each:
  `🖥 In the terminal:`, your prompt as a quote, then Claude's last reply of that turn. A turn
  `/terminal` moved, which the terminal went on with by itself, comes first as
  `🖥 In the terminal, the turn went on:` with its last reply, or as
  `🖥 In the terminal, the turn went on, and you interrupted it.` when you stopped it there. The
  session's process is then started again, so that it reads them.
- Background work running in the thread while the terminal wrote: the process that runs it never
  reads what the terminal wrote, and starting it again stops the work. pardner asks first,
  `⚠️ This session was continued in a terminal while work runs here: <tasks>. To send this here,
  that work stops first.`, with a choice to stop them and send, or to cancel. The question becomes
  `Sent here.` or `Not sent.`

Another of your Claude Code sessions can write to a thread's session (`SendMessage`, which lists
it among the sessions it can reach). Its message shows in the reply as a step, `From another session`,
whose row opens on the text, whether it starts a turn or arrives during one, and Claude answers
it. A message Claude Code holds for your approval (seen with bypass off in the thread and on in
the sender) cannot be approved from the chat, and is dropped when the approval expires.

A terminal left open does not read what you write in the chat: close it and run the command again
before writing there. `/resume <session id>` inside it does not reload a session started from
the chat, which the picker does not list.

`/terminal`, sent in the thread, moves the session to the terminal and answers with the command:

- During a turn, the turn is cut there without an interrupt and continues in the terminal by
  itself: the command adds `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1`, the command that was running
  stops (its card in the thread shows it stopped) and Claude decides there whether to run it
  again, and the reply ends with `Moved to the terminal, which continues this turn.`
- With no turn running, the thread's process is closed and the answer is `Continue in the
  terminal with:` and the plain command.
- Background work running in the thread stops with the process, so `/terminal` first asks
  `⚠️ Moving to the terminal stops what still runs here: <tasks>.` with a choice to stop them and move, or to cancel (`Not moved.`). Opened in the terminal, the session then says
  `Background shell command didn't finish before the previous session ended`: Claude Code's own
  line, since a background command does not move from one process to another.

While a turn or background work runs, `/status` says under the command that writing in the
terminal now splits the session.

The line shows as soon as the thread has a session id, which Claude Code reports when the first
turn starts. It is left out when the thread's folder is missing, unreadable or not trusted, with
the reason at the end of the status. `claude --resume <session id>` finds the session from any
folder (Claude Code 2.1.223 or later); the `cd` makes it work in the thread's folder.

### Copying a session into a new thread

`/fork <prompt>`, sent in a thread, copies its session into a new thread of the same channel, as
the terminal's `/fork` copies a session into a new one: the copy holds the whole conversation,
runs the same model, effort and bypass, and starts on the prompt, while the thread you sent it
from goes on as it was. Use it when a session finds a problem that is not its task.

- pardner posts the new thread's first message in the channel, `Fork of <link>: <prompt>`, the
  link going back to the thread you sent it from. That thread gets one line:
  `Forked into <link> · running · session <id>`.
- The new thread's next message is the original's last turn, `Last in the original:`: your prompt
  as a quote and the start of the final reply, each cut at 300 characters, with the rest left in
  the original's thread, and `(stopped)` under a turn you interrupted. Commands such as `/model` are not turns and are skipped. Nothing is posted when the original has no turn yet or its record cannot
  be read.
- With no prompt, `/fork` opens the new thread and the copy waits for your first message there. No
  process runs for it until then, and its first message in the thread names it: the `/resume` list
  shows that message, not the original's title with `(fork)` after it. A command, a `!command` or a
  message with only files does not name it; the first message with text after them does. The
  thread's first message shows no status until the copy's first turn. When the original has no
  title, the link back reads `the original thread`.
- Sent while a turn runs, it waits for the turn to end, so the copy holds the whole conversation.
- A thread that works in an earlier folder of the channel, after a `/bind` to another, cannot be
  forked: the copy's thread would start in the channel's folder, where the session does not exist.
- Sent while pardner waits to restart, it is refused, and nothing is copied.
- The copy is told it was forked from a session that still runs, and can message it, as the
  terminal's copy is; a command the original left running in the background stays the
  original's, and the copy is not told it stopped. The original is not told of the copy.
- The new thread asks no setup: it starts from the copy's settings. It is a thread like any other
  afterwards, in `/status`.
- The copy works in the same folder as the original. The terminal's `/fork` tells its copy to make
  a worktree of its own before editing; a copy made here gets no such instruction
  ([limits.md](../limits.md)).
- `/resume` lists the copy among the folder's sessions, under its prompt or first message as a
  title, or the original's title with `(fork)` after it for a copy no message has named yet.

### Commands

A message is a command when its first character is `/`, and a shell command when it is `!`. In a
chat that reports a message's plain text beside what was typed, inline code, a code block, bold,
italic and strikethrough are read through, so a word pasted from a place that showed it as code
still acts; the relay chat reports none, so there a formatted word is plain text. The word ends at
the first space or line break, and what follows is sent as you wrote it. To send Claude a text
that starts with `/` or `!`, put any character other than a space or a line break before it:
`\/goal`, `"/goal"`, `\!ls`. A `/` followed by a space is plain text; a `!` followed by one is
still a shell command (`! ls`). In a chat that reads through formatting, a message that starts
with a command you only meant to quote runs that command: `/stop` or `/bypass-permissions on` alone in inline
code acts as the word. Inside a quote or a list
a `/` or `!` is never a command.

An argument that is a name, an id, a path or a keyword (`/tag`, `/resume`, `/open`, `/bind`,
`/help`, `/bypass-permissions`, `/plan`, `/pardner`) is read without inline code marks, so
`` /tag `CVE-0000-00000` `` tags the thread as `/tag CVE-0000-00000` does. Bold, italic and
strikethrough are not removed there, since their marks may be characters of a name. An argument that is
text for Claude (the prompt of `/fork`, and any other `/name args` command) is sent as you wrote
it, code spans included. A word typed with arguments it refuses (a tag that breaks the rule, `/diff
now`, `/bypass-permissions maybe`) answers with its own line of the list and the rule it broke, instead of the
whole list; a word that this instance does not offer still gets the whole list.

| Word | At the top level | Inside a session's thread |
|---|---|---|
| `/guide` | Explains in a few lines how pardner works | Same |
| `/bind` | Lists the folders you can bind | Refused |
| `/bind <folder>` | Binds the channel to a folder under `ALLOWED_ROOT` | Refused |
| `/unbind` | Removes the channel's folder; threads keep theirs, a new thread waits for `/bind` | Refused |
| `/bypass-permissions on` / `off` | Turns bypass on or off for new threads of the channel; plan stays as it is | Switches that session's bypass |
| `/plan` / `/plan off` | Turns plan on or off for new threads of the channel; bypass stays as it is, and with both on a new thread plans first and runs in bypass once you approve the plan | Switches that session to plan mode and back |
| `/model <name>`, `/effort <level>` | Set the model and the effort level new threads of the channel start with; `default` leaves the choice to the agent. The answer names the three values, and the word with no value answers the current ones; a model or level the newest model list does not hold is refused; a new model that does not take the stored level resets it to `default` | Claude Code's own commands, sent as typed |
| `/advisor <model>`, `/advisor off` | Set the advisor new threads of the channel start with, for an agent that has one: `off` (none, the default) or a model of the newest model list, the one `/model` takes, without its `default` entry. The answer always names the advisor (`advisor off` too), and the word with no value answers the current defaults; a model the list does not hold is refused with the list | Sets that thread's advisor alone, once the session is idle, and answers with the thread's settings; with no value it answers what the thread runs with. Neither writes a settings file or touches another session, unlike the `/advisor` of a terminal, which is global |
| `/status` | The channel's directory and its threads that hold a session | That session's details |
| `/stop` | Stops every running session of the channel | Stops that session |
| `/memory` | Refused | The memory files that session loaded, with their sizes |
| `/skills` | Refused | The skills that session can use, with what each does |
| `/terminal` | Refused | Moves that session to a terminal, a running turn with it, and gives the command to run there |
| `/fork [prompt]` | Refused | Copies that session into a new thread of the channel, which starts on the prompt or waits for your first message there |
| `/help [text]` | Lists pardner's own words | Lists them and the session's commands |
| `/open` | Refused | Offers the recent changed files and a search; `/open <path or words>` shares that file into the thread |
| `/diff` | Refused | Lists the files that differ from HEAD in the session's git repository |
| `/rewind` | Refused | Lists the session's prompts, to go back to one: restores its code, its conversation or both |
| `/next` | Refused | Shows the prompt Claude Code suggests after a turn, to send or cancel |
| `/tag <name>` | Refused | Tags the thread's first message and the session in Claude Code |
| `/untag` | Refused | Takes the tag away |
| `/pin` | Refused | Pins the thread's first message |
| `/unpin` | Refused | Takes the pin away |
| `/delete-thread` | Refused | Asks you to confirm, then deletes the thread |
| `/clean-channel` | Asks you to confirm, then deletes the channel's threads and what sits outside them | Refused |
| `!<command>` | Refused | Asks you to confirm, runs the command in the session's folder, and Claude answers its output |
| `/resume` | Lists the sessions you can resume | Refused |
| `/resume <id or name>` | Resumes that session in a new thread | Refused |
| `/pardner` | Shows the version, the latest one and the update state | Same |
| `/pardner update` / `restart` | Offers an update, or restarts pardner | Refused |
| `/clear` (or `/reset`, `/new`) | Opens a new session (harmless: nothing to clear yet) | Refused: `One thread is one session: send a new message in the channel to start a new one.` |
| `/login`, `/logout` | Answered with how to do it on the host | Same |
| any other `/name [args]` | Opens a session (`/model`, `/effort` and `/advisor` are the three above); runs `/name args` if the agent offers it, else sends the text as written. A command [limits.md](../limits.md) lists as not offered is answered and opens no session | Runs `/name args` if the session offers it, else suggests the commands it could mean |
| `/` alone | Opens a session, then sends `/` as written | Shows every command |
| a message | Opens a session and sends the message, with no question from the bot: the session starts with the channel's model, effort and mode, or with the ones chosen in the app's `Send Message` window when the message mentioned the bot from the app; the reply grows in the thread | Continues that session |

A message you send while a turn runs goes to Claude Code at once, which takes it into the running
turn or runs it next.

The bot asks nothing before a thread's first message. The thread starts with its channel's model,
effort, advisor and mode (`/model`, `/effort`, `/advisor`, `/bypass-permissions` and `/plan` typed at the
top of the channel, each `default`, `off` or `normal` until you set it). The values chosen in the app's
`Send Message` window take the place of all of the channel's defaults for that thread alone, and an advisor
left out there is off. The mode `normal` is the one your Claude Code
settings give; `bypass` is kept for the thread like `/bypass-permissions on`; `plan` lasts for the running
session only, so a restart of pardner or an idle close returns the thread to its normal mode.
With plan and bypass both on, the thread starts in plan with bypass kept for after the approval,
as `/bypass-permissions on` followed by `/plan` does, and the switch stays off until then; when plan does not
turn on, the thread says so and runs in your normal mode, with bypass off.
After a stop or a Cancel on the same-folder question before the first turn, the thread's next
message starts it again with the same choice, also after an idle close of the session. A choice made
in the `Send Message` window also survives a restart of pardner, until the session's id is stored. A
restart loses a choice taken from the channel's defaults, and the thread starts from the defaults as
they are then. A model or level that Claude Code does not list is read as `default`.

A word that depends on what the agent can do exists when the agent declares that capability, and
the word's meaning is the agent's mapping. In this release the agent is the Claude Code module:
`/bypass-permissions on` sets its `bypassPermissions` mode, `/plan` sets its plan mode, the word `/effort` is its
command, sent as `/effort`, and `/advisor` sets its advisor for the channel or the thread (the daemon
answers it and sends the agent nothing). An agent without a mode that
skips permission requests refuses `/bypass-permissions`, one without a plan mode refuses `/plan`, and a
command the agent does not list is not offered.

#### Answers and limits of the words

What a word does is the core's and the agent's; how its answer looks is the chat's. A word that
needs a feature the chat lacks is not offered on that chat. The relay chat declares several
of the chat's capabilities false today, so some of the words below are refused there and some
lists and marks are not drawn ([limits.md](../limits.md), "Limits of the relay chat").

- `/bind`: lists `ALLOWED_ROOT` itself (shown as `.`) and the folders up to three levels below it,
  never inside a git repository, that Claude Code trusts. At most 20 are shown, in path order;
  when there are more, the higher levels fill the list first. Refused inside a thread.
  The app does not send a `/bind` with no folder: in a channel it opens Channel Settings, whose `Set up…` and
  `Change…` show the folders, and in a thread it says that `/bind` works in the channel.
- `/bind <folder>`: binds the channel to a folder under `ALLOWED_ROOT`, given relative to it
  (`/bind my-project`); an absolute path inside it works too. A typed path may go deeper than the
  three levels the list shows (`/bind clients/acme/api/src`). A new channel does nothing else until
  bound. The answer names the folder each existing thread keeps working in, when it differs from
  the new one. Refused inside a thread.
- `/unbind`: removes the channel's folder and nothing else. Its threads, their sessions and their
  folders stay and a turn at work goes on; a new message in the channel starts no session and
  gets the notice that the channel is not bound, until `/bind`. The answer is `The channel's folder
  is removed. Threads keep working in their own folders; a new thread waits for \`/bind\`.`, or
  `This channel has no folder.` for a channel with none. `/status` then says `Directory: no
  folder`. Refused inside a thread. The folder is kept in `state.json` beside `unbound: true`, so a
  pardner of an earlier release that reads the file takes the channel as bound to it.
- `/bypass-permissions on` / `off`: switches that session to `bypassPermissions` and back, kept in
  `state.json` per thread: an idle close and a restart of pardner keep it, `/resume` starts a
  session with it off. During plan mode it leaves plan on and says what follows the plan's
  approval: with `on`, the approval goes on in `bypassPermissions`, and the switch is stored off
  until then; `/bypass-permissions on` is refused while a plan waits for your approval. At the top level it
  turns bypass on or off for what new threads of the channel start with, and leaves plan as it is.
  `/bypass` is accepted in its place (it is the word the app's buttons send).
- `/plan` / `/plan off`: `/plan` switches that session to Claude Code's plan mode, where it
  proposes a plan and asks you to approve it. While it plans, shell commands can still run
  without asking when auto mode is available (an `rm` included), and an edit you approve is
  written ([limits](../limits/sdk-conversation-and-commands.md#plan-first)). With bypass in force,
  `/plan` keeps it for after the approval and Claude Code plans without it. The approval, or
  `/plan off`, returns to the mode the thread would otherwise have: bypass when it was on. A plan
  lost with Claude Code's process before the approval takes the waiting bypass with it. At the
  top level it sets what new threads of the channel start with.
- `/status`: at the top level, the channel's directory and the threads that hold a session; in a
  thread, that session's directory, session id, the command that continues it in the terminal,
  its title when Claude Code has one, its mode, then the session's values one per line.
- `/stop`: stops the running sessions of the channel at the top level, or that session in a
  thread, with their background tasks, and denies their pending approvals. A stop ends the turn,
  not a goal set with `/goal`. It also drops the messages of the stopped sessions that have not
  reached the agent: those still in the daemon's queue (a `!command` waiting for the running
  turn, a message waiting for the agent's process to start). A message already sent to the agent
  is the agent's.
- `/memory`, `/skills`: list what that session loaded, read only: the memory files with their
  sizes, as the terminal's `/context` gives them, and the skills it can use, as `/skills` does.
  Refused at the top level.
- `/terminal`: moves the session to a terminal and gives the command to run there (see
  [Continuing a session in the terminal](#continuing-a-session-in-the-terminal)).
- `/fork [prompt]`: copies the session into a new thread (see
  [Copying a session into a new thread](#copying-a-session-into-a-new-thread)).
- `/help [text]`: says what makes a message a command, then lists pardner's own words; inside a
  thread it also lists every command that session offers now, and with a text only the lines whose
  name or description contains it.
- `/open`, `/diff`, `/rewind`, `/next`: the terminal's file picker, `/diff`, `/rewind` and the
  suggested next prompt, inside a session's thread, offered when the chat can show them.
- `/tag <name>`, `/untag`, `/pin`, `/unpin`, `/delete-thread`, `/clean-channel`: act on the
  thread's first message or on the channel's threads, and are offered when the chat supports
  them. `/delete-thread` and `/clean-channel` ask before they delete.
- `!<command>`: the terminal's `!<command>`. It asks for confirmation with the whole command,
  then runs it with Bash in the session's folder, with the environment Claude Code would give it,
  and Claude answers its output. Refused at the top level, and when `PARDNER_SHELL` is `off`.
- `/resume`: lists the sessions of the channel's directory that no thread holds, terminal and
  chat alike, and `/resume <id or name>` resumes one, by the first 8 characters of its id or longer
  start, or by its name, in a new thread. One session never runs in two threads at once: a
  session open in another thread is refused with a link to that thread. Refused inside a thread.
- `/pardner`: shows the version that runs, the latest npm published and when npm was last
  asked; `update` and `restart` are allowed at the top level only (see
  [Updating pardner](updating.md#updating-pardner)).
- `/login`, `/logout`: never sent to Claude Code, and no session starts. The answer says to log in
  or out on the host: on that machine, run `claude`, then `/login` or `/logout`. The login is
  never done from the chat.
- any other `/name [args]`, and `/` alone: a name the session lists runs as `/name args`; any
  other word is not sent as a command: inside a thread the answer offers up to 5 commands it
  could mean, and at the top level the text opens a session as written.

A command of Claude Code is typed `/compact`, as in the terminal. A `/word` that is not a command the session offers is sent as a normal prompt, so
`/important: …` reaches Claude as written. `/resume` is the daemon's own word, since Claude Code's `/resume`
is not offered to an SDK session.

A reply in a thread whose session no longer resumes (its transcript was deleted) is answered
`This thread's session no longer exists: Claude Code deleted it or cannot find it. Send a new
message in the channel to start one.` A reply in a thread that holds no session gets ``This
thread holds no session. In the channel, send a new message to start one, or `/resume` to
continue an earlier one.``, except a word, which acts as if typed at the top level.

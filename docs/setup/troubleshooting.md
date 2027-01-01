# Setup: troubleshooting

Back to [Setup](../setup.md).

## Troubleshooting

| Symptom | Cause |
|---|---|
| `Claude Code is not logged in on the host` | Claude Code on the machine is logged out: run `claude`, then `/login` |
| `This thread's session no longer exists: Claude Code deleted it or cannot find it. Send a new message in the channel to start one.` | The stored session id can no longer be resumed (its transcript was deleted); send a new message in the channel to start one |
| ``This thread holds no session. In the channel, send a new message to start one, or `/resume` to continue an earlier one.`` | The thread holds no session (a word's own thread, or one with no entry in `state.json`); send a new message in the channel to start one, send `/resume` there to continue a session Claude Code still has, or type a word, which works as if typed there |
| ``This thread already holds a session: send `/resume` again in the channel to pick another.`` | A `/resume <id or name>` or a choice in the `/resume` list was sent to a thread that already has a session; a new `/resume` in the channel gives a thread of its own |
| `This session is already open in another thread: <link>.` | A `/resume <id or name>` or a choice in the `/resume` list named a session already open in some other thread; follow the link and send the message there instead |
| `Claude Code has not been trusted in ...`, after a message or a `/bind` | Open `claude` in that folder (the repository root) in the terminal, accept the trust dialog, and send the message again. For a worktree whose folder was moved by hand, run `git worktree repair` in it |
| The terminal shows the trust dialog in a folder you already use from the chat, or the chat asks for approvals the folder's allow rules cover | The folder is outside a repository and only a parent folder is trusted, which Claude Code does not count for the `permissions.allow` rules and `additionalDirectories` of the folder's `.claude/settings.json`. Accept the dialog in that folder: it lists them |
| `The directory ... no longer exists` | The thread's directory was moved or deleted: restore it to keep using this thread, or, in the channel, bind another folder with `/bind <path>` and send a new message to start a session there |
| `macOS does not let pardner read ...` | The directory is in a folder macOS protects: see Part 4, "Folders macOS protects" |
| `pardner needs Node 26.5.1 or later and this is Node ...` in the log, or on the terminal | The Node that runs pardner is older than 26.5.1; the process ends with status 1. Install a newer Node, beside yours if you want ([A Node of its own](../setup.md#a-node-of-its-own)), and run `pardner` again. The LaunchAgent names the Node executable in its plist: change it there too |
| `ALLOWED_ROOT must be an absolute path, or one starting with ~/; it is "..."` | `ALLOWED_ROOT` in `.env` is a relative path, which would be read from the folder the process starts in. Write the whole path, or start it with `~/` |
| `another pardner is running` in the log | A second daemon of the same instance tried to start; one daemon runs per instance |
| `another pardner instance is connected to this chat identity (lock on ...)` in the log | The daemon ended at start because another daemon of this user, of any instance, holds the lock of the same chat identity (for the relay chat, the same bot device). Give each instance a pairing of its own: [One daemon per chat identity](second-instance.md#one-daemon-per-chat-identity) |
| `the relay must be recreated: it was put back from an older copy or is at fault, and the bot dials it no more` in the log | The relay holds a state older than the one the bot has seen, or a fault: the bot never dials it again. Recreate the relay, move the instance's `.env` away and run setup again ([relay-provider.md](../relay-provider.md)) |
| `relay: refused: update Pardner: the relay no longer takes this version; run pardner update on this machine` in the log | The relay's release asks a newer bot: run `pardner update` on the bot's machine ([what a release declares](updating.md#what-a-release-declares)) |
| `relay: update Pardner to go on: the relay holds an entry this version cannot read; run pardner update on this machine` in the log | A newer Pardner wrote an entry about your devices or channels: run `pardner update` on the bot's machine, and it goes on by itself |
| `RELAY_ADDRESS: write the address as host:port, for example 127.0.0.1:4433.` in the log | `RELAY_ADDRESS` in `.env` is not `host:port` with a port from 1 to 65535, where the host is a name, an IPv4 address or an IPv6 address in brackets |
| The daemon is down and you need a session's id, which `/status` shows | The id is the name of the session's file, in the folder under `~/.claude/projects/` (or under the instance's `CLAUDE_CONFIG_DIR`) named after the project's path. Continue it in the terminal as in [Continuing a session in the terminal](using-it.md#continuing-a-session-in-the-terminal) |

# Pardner

A self-hosted messenger for your Claude Code sessions, in development: the bot and the relay
exist, and the app you will chat from is released for macOS on Apple silicon
([Installing the app](docs/setup/installing-the-app.md)).

When it is complete, you talk to your sessions in channels and threads, and the messages pass
through a relay you run, encrypted so that the relay cannot read them. A session runs on your Mac
with your Claude Code login; you follow it, answer its questions and approve its tools from a chat
instead of a terminal.

## How it works

- The bot, the daemon `pardner` (this package), runs on your Mac and runs Claude Code sessions
  through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview). It obeys
  only the person it was paired with, and listens on no port: it connects out to the relay. Each
  channel it serves is bound to a project folder, and each thread holds a session.
- The relay (`src/relay/`) stores and passes the messages, which it cannot read. It is meant for a
  machine of yours; `pardner relay init` and `pardner relay serve` start it
  ([setup](docs/setup/relay.md#a-relay-on-this-mac)).
- The app is where you read and write: for macOS on Apple silicon, [installed from a release](docs/setup/installing-the-app.md).
- The protocol the three speak is in `src/protocol/`.

## Status

In development, macOS only. The app is released as a zip for Apple silicon
([Installing the app](docs/setup/installing-the-app.md)); it is signed ad hoc and not notarized by Apple, so macOS blocks its
first open until you allow it in System Settings. On an Intel Mac you can build it from source, see
[CONTRIBUTING.md](CONTRIBUTING.md#building-the-app).
[docs/features.md](docs/features.md) lists what is tested and what is still checked by hand, and
[docs/limits.md](docs/limits.md) what the terminal does and the chat does not.

## Requirements

- For the bot: macOS 13 or later, on a Mac that stays awake. The daemon runs as a LaunchAgent in
  your login session. The app needs macOS 13 or later too.
- Claude Code logged in with a claude.ai subscription, and [Node 26.5.1](https://nodejs.org/) or
  later. It can sit beside the Node your terminal uses: see
  [A Node of its own](docs/setup.md#a-node-of-its-own).
- Projects in a folder macOS protects, such as `~/Documents` or `~/Desktop`, need Full Disk
  Access for the daemon.

The steps from the package to a paired daemon are in [docs/setup.md](docs/setup.md).

## Commands

| Command | What it does |
|---|---|
| `/guide` | Explains how the channel works |
| `/bind <folder>` | Binds the channel to a project folder |
| `/unbind` | Removes the channel's folder; its threads keep theirs |
| `/status` | Lists the channel's sessions; in a thread, shows that session's details |
| `/stop` | Stops every session of the channel; in a thread, that one |
| `/memory` | Lists the memory files a thread's session loaded |
| `/skills` | Lists the skills a thread's session can use |
| `/terminal` | Moves a thread's session to a terminal on your Mac, a running turn with it |
| `/fork [prompt]` | Copies a thread's session into a new thread, as the terminal's `/fork` does |
| `/resume` | Lists the folder's sessions, the terminal's included, to resume one |
| `/bypass-permissions on` / `off` | Switches a session to `bypassPermissions` and back |
| `/plan` / `/plan off` | Switches a session to plan mode and back |
| `/open` | Shares a file of the session's folder into the thread |
| `/diff` | Lists the files the session's git repository changed since HEAD |
| `/rewind` | Goes back to an earlier prompt of the session: restores its code, its conversation or both |
| `/next` | Offers the agent's suggested next prompt to send |
| `/tag <name>` | Tags the thread's first message and the session |
| `/untag` | Takes the tag away |
| `/pin` | Pins the thread's first message |
| `/unpin` | Takes the pin away |
| `/delete-thread` | Deletes the thread, once you confirm |
| `/clean-channel` | Deletes the channel's threads and what sits outside them, once you confirm |
| `!<command>` | Runs a shell command in the session's folder once you confirm; Claude Code answers its output |
| `/pardner` | Shows the version that runs and the latest; `update` installs the newer one, `restart` restarts |
| `/help` | Lists the commands a session offers |

Some of these words need features the relay chat does not offer yet; [docs/limits.md](docs/limits.md) lists which.

Every command with its answers and limits: [docs/setup/using-it.md](docs/setup/using-it.md#using-it).

## Security model

The bot obeys the person it was paired with and nobody else. Every message is checked on its own,
and a session starts only in a folder you have trusted in Claude Code. See
[SECURITY.md](SECURITY.md) and the checklist in
[docs/setup/security-checklist.md](docs/setup/security-checklist.md#part-5-security-checklist).

## Documentation

- [docs/setup.md](docs/setup.md): the setup and every command.
- [docs/architecture.md](docs/architecture.md): how the daemon is built.
- [docs/relay-provider.md](docs/relay-provider.md): how the daemon talks through the relay.
- [docs/features.md](docs/features.md): each feature and what verifies it.
- [docs/limits.md](docs/limits.md): what the terminal does and the chat does not, and why.
- [docs/CHANGELOG.md](docs/CHANGELOG.md): what changed.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).

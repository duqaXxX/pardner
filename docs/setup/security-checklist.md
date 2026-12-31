# Setup: the security checklist

Back to [Setup](../setup.md).

## Part 5: security checklist

The bot obeys one person, and the rest of this list protects what that person owns.

- `~/.config/pardner/.env` is mode `600`. It holds the relay's address and the folder your projects
  live under; the bot's keys and your person id are in other files of the same folder.
- `~/.config/pardner/` is mode `700` and belongs to you. At start, the daemon and `pardner setup`
  take any group or other permission off a folder of yours and say so in one line, and refuse a
  folder that belongs to another user or is a link (replace a link with a real folder). The
  folders under `~/.config/pardner_identities` get the same check.
- The bot obeys the person id it was paired with and nobody else: every message is checked on its
  own, and the core never checks. Whoever controls the device that holds that person id controls
  the machine, and no check in pardner can tell them apart from you.
- A relay that was put back from an older copy, or that is at fault, stops the bot from dialing
  (see [relay-provider.md](../relay-provider.md)): recreate the relay, move the instance's `.env`
  away and run setup again.
- `!<command>` runs a shell command on this Mac from the chat, after you confirm, outside
  Claude Code's permission rules and its sandbox, as the terminal's `!` does. The confirmation
  passes the same owner check as the message, so it guards against your own mistakes and not
  against someone holding your device. `PARDNER_SHELL=off` turns it off for the instance.
- Trust a folder in Claude Code only after reading its `.claude/` settings and hooks and its
  `.mcp.json`, and the `.mcp.json` of the folders above it: trusting it is what lets a session
  from the chat start there. Such a session starts the servers of those `.mcp.json` files without
  asking, one added by a later pull or branch switch too (measured with the folder's own file and
  its parent's, outside a git repository; how far up Claude Code reads, and what it reads inside a
  git repository, was not measured).
  `disabledMcpjsonServers` in your settings keeps off only the servers it names (measured for the
  folder's own `.mcp.json`, not for a parent's), so read the
  `.claude/` settings and hooks and the `.mcp.json` files again after a pull or a branch switch.
- With Chrome enabled by default in Claude Code, a session from the chat acts in your browser with
  your sign-ins, and a thread in bypass may do so without asking. Leave it off in `/chrome` if
  you do not want that reachable from the chat.
- The turn-end message, `/status`, the app's Files panel and its GitHub view run git only in a repository
  you trusted in Claude Code by itself, since a repository's config can name filters git would run outside the approval prompt.
  Accept the dialog only for a repository whose config you know ([How trust applies to
  git](reference.md#how-trust-applies-to-git)).

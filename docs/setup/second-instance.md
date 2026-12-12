# Setup: a second instance

Back to [Setup](../setup.md).

The sections of this page:

- [Part 6: a second instance](#part-6-a-second-instance)

## Part 6: a second instance

One daemon serves one chat identity. A second daemon on the same Mac is a second instance, with a name
and files of its own. Two reasons to run one: a second login for the agent, and a copy of pardner
under development beside the release you use every day. This part adds an instance beside the
default one that Parts 0 to 4 installed. Its steps continue the numbering of Part 4, and its
commands use the name `work`.

Each instance has its own pairing, its own keys and its own owner check. A daemon on another Mac is
not a second instance of this one: it is that Mac's default instance, set up with Parts 0 to 5 and
a pairing of its own.

### Name the instance

9. Choose a name of 1 to 32 characters of `a-z`, `0-9` and `-`, starting with a letter or a
    digit. `default` and `pardner` are refused. Everything the instance owns derives from the name
    (the table under [What an instance owns](#what-an-instance-owns)), and `--instance <name>`
    tells a command which instance it is about.

### Pair it with a relay

10. Collect the values of Part 1 for the instance: the relay's address and key, and the person id
    the instance's bot obeys. They can be those of the first instance's relay, but the instance
    makes keys of its own when it is paired: two instances never share a pairing.

Each instance needs a pairing of its own. A chat identity takes one daemon, so a second daemon on
the same pairing is refused at start ([One daemon per chat identity](#one-daemon-per-chat-identity)).

### Write its `.env`

11. Run `pardner setup --instance work`, which asks for the relay's values and writes the
    instance's `.env` (step 3), then pairs the bot. Or create the instance's folder and `.env` by hand, with the name
    in the folder:

    ```bash
    mkdir -m 700 -p ~/.config/pardner-work
    touch ~/.config/pardner-work/.env
    chmod 600 ~/.config/pardner-work/.env
    ```

    Write the variables of step 4 in it. The instance does not read `~/.config/pardner/.env`,
    and a file written by hand holds no pairing: use the setup for the instance's first `.env`.

### Optional: its own Claude Code login

12. Skip this step to let the instance drive the login of the machine and the folders you trusted
    in step 5. To give it another account:

    - Log in once, in a terminal, with a folder of your choice:
      `CLAUDE_CONFIG_DIR=~/.claude-work claude`, then `/login`.
    - In that same terminal session, trust each project folder the instance will be bound to, as
      in step 5.
    - Add `CLAUDE_CONFIG_DIR=~/.claude-work` to the instance's `.env`, written exactly as you
      typed it for `/login`.

    What this changes, and the rules for the path, are under
    [An instance with its own Claude Code login](#an-instance-with-its-own-claude-code-login).

### Install its service

13. Install and start the instance's service:

    ```bash
    pardner service install --instance work
    ```

    It writes `~/Library/LaunchAgents/local.pardner.work.plist`, loads it, and prints the plist's
    path, the log's (`~/Library/Logs/pardner/work.log`) and the copy of the package the plist
    starts, as in step 7. `uninstall`, `status` and `restart` take the same flag. In a terminal,
    `pardner --instance work` runs the daemon in the foreground, as in checkpoint 2.

### Checkpoint 4: both instances run

```bash
pardner service list
pardner service status --instance work
tail -n 5 ~/Library/Logs/pardner/work.log
```

The first prints a table with one row for `(default)` and one for `work`, each with the state
`running, pid` and a pid. The second prints `local.pardner.work is running, pid` and the pid.
After a few seconds the log holds no `ERROR` line for either instance.

### What an instance owns

Everything that is an instance's own derives from its name:

| What | Default instance | Instance `work` |
|---|---|---|
| Configuration folder (`.env`, `state.json`, the lock) | `~/.config/pardner/` | `~/.config/pardner-work/` |
| LaunchAgent label | `local.pardner` | `local.pardner.work` |
| Plist | `~/Library/LaunchAgents/local.pardner.plist` | `~/Library/LaunchAgents/local.pardner.work.plist` |
| Log | `~/Library/Logs/pardner/pardner.log` | `~/Library/Logs/pardner/work.log` |
| Arguments of the plist after the entry file | none | `--instance work` |

The default instance's plist is the one earlier versions wrote, so the default instance runs the
same under a version that knows instances and one that does not.

### Choosing the instance a command is about

`--instance <name>` picks the instance a command is about, and so does `PARDNER_INSTANCE` in the
environment of the command when the flag is absent; the flag wins. With neither, the command is
about the default instance, which has no name and keeps the paths of Parts 2 to 4. A name that
breaks the rule of step 9 ends the command with status 2 and the reason on stderr. `--version`
and `--help` take no instance.

The daemon sets `PARDNER_INSTANCE` to its name in its own environment (and removes it for the
default instance), which every session it starts inherits. A session of `work` that runs
`pardner service status` therefore asks about `work`, under launchd and in a foreground run
alike, with no flag typed. To reach the default instance from such a session, empty the variable:
`PARDNER_INSTANCE= pardner service status`.

### Listing the instances

`pardner service list` shows every instance's service, whatever `--instance` or
`PARDNER_INSTANCE` say: it takes no instance. It reads each `local.pardner.plist` and
`local.pardner.<name>.plist` in `~/Library/LaunchAgents/`, takes the instance from the plist's
`--instance <name>` argument (none means the default instance), and prints it, whether
`launchctl` has it loaded (with the pid when it runs), the copy of the package the plist starts and
that copy's version:

```
INSTANCE   STATE              COPY                                                     VERSION
(default)  running, pid 4242  /opt/homebrew/lib/node_modules/pardner                  0.1.1
dev        not loaded         /usr/local/share/pardner-dev/lib/node_modules/pardner  0.2.0
```

The default instance is written `(default)`: it has no name, and `--instance default` is refused.
A job `launchctl` has loaded whose plist file is gone (removed by hand) is listed too, with
`its plist is gone` after its state and `-` for the copy and the version; `service uninstall`
stops it.

A plist with no entry file is listed with `unreadable plist` as its copy, and a copy whose
`package.json` is gone with the version `unknown`. A plist that does not agree with itself is not
listed as an instance: the command names the file below the table, as `<file>: not a pardner
instance it can manage: <reason>`. That is a plist that cannot be read, whose arguments are
anything but the entry file with an optional `--instance <name>`, whose name breaks the name rule
(including `default` and `pardner`), whose `Label` is not `local.pardner` or
`local.pardner.<name>` for the instance its arguments start, or whose file name is not that label
with `.plist`. `service install`, `uninstall`, `status`, `restart`, `stop` and `start` could not find such a file by
an instance name. Instances installed from one copy run it
together: `npm install -g pardner@latest` replaces that copy, and each of them needs its own
`pardner service restart --instance <name>` to run the new one. The update from the chat or the app restarts every other instance on the copy and is refused while a relay is loaded from it;
`pardner update` in a terminal also restarts the relay services that run it, see [Updating pardner](updating.md#updating-pardner).

### One daemon per chat identity

Each instance has its own lock, in its own configuration folder. A second lock guards the chat
identity: copying an instance's `.env` and its pairing files to start another would give two
daemons one bot device, and the relay would send each event to one of the two connections. Once
the chat is built, and before the connection opens, the daemon takes a lock named after the bot's
device (the identity the chat reports). It is in `~/.config/pardner_identities/<16 hex digits>/`
(the same folder for every instance of the user, created at mode `700`; no instance name can hold
the underscore, so no instance's folder can be it). The hash of the identity is all that is
stored in the folder name. A daemon that finds the lock held ends with status 1 and this line in
its log:

```
ERROR pardner.main: another pardner instance is connected to this chat identity (lock on <folder>): give each instance its own chat identity
```

The locks are files of one Mac: they stop a second daemon on the same Mac, not one on another
Mac started with a copy of the same pairing. A daemon on each Mac needs a pairing of its own, as
each instance does.

The lock is held for as long as the daemon runs and is released with it. A folder left behind
after a stop is empty and harmless.

### A development copy beside the release

Install a build of a clone in a prefix of its own, never in npm's global one, which holds the
release and which `npm install -g` replaces:

```bash
npm install -g --prefix ~/.local/share/pardner-dev "./$(npm pack --silent)"
alias pardner-dev=~/.local/share/pardner-dev/bin/pardner
pardner-dev service install --instance dev
```

Run from the clone, `npm pack` builds the tarball. The alias (put it in the shell's profile) makes
`pardner-dev` the command of that copy, and `pardner-dev service install --instance dev` writes
a plist that starts it; its output names the copy and its version. The release keeps running as
the default instance from the global prefix.

### An instance with its own Claude Code login

An instance drives the Claude Code login of the machine unless its `.env` names another folder
with `CLAUDE_CONFIG_DIR`. Claude Code keeps a login, its settings, its trust record and its
sessions in such a folder, and on macOS the Keychain entry of the login is keyed to the folder
([authentication](https://code.claude.com/docs/en/authentication), read 2026-10-17). A Claude
Console sign-in made without an API key is stored outside that folder, so two folders do not keep
two of those apart. Step 12 gives an instance a second account. pardner reads the trust record
of the instance's folder, so a project folder trusted only in `~/.claude` is not trusted there.
After changing the line in an existing instance's `.env`, restart the instance.

Write in `.env` exactly the path you used with `/login`. On macOS Claude Code keys the Keychain
entry of the login by the folder's string as it is written, so `~/.claude-work/` (with a trailing
slash) is another entry from `~/.claude-work`, and the instance would find no login. pardner
reads `~` as your home and passes the rest on unchanged. The value must be absolute or start with
`~/`; a relative path ends the start with an error that names the variable. The same rule holds
for a `CLAUDE_CONFIG_DIR` the daemon inherits from its environment when `.env` sets none, and the
error then says it came from the environment.

That instance then reads the settings of `~/.claude-work`, not those of `~/.claude`: your
`CLAUDE.md`, skills, hooks, MCP servers and permission rules are the other folder's, and have to
be set there. Its sessions are written there as well, so in a terminal `claude --resume <id>`
finds them only with the same variable: `CLAUDE_CONFIG_DIR=~/.claude-work claude --resume <id>`.
The command `/status` prints carries it: `cd <folder> && CLAUDE_CONFIG_DIR=<folder of the login>
claude --resume <session id>`, the login's folder quoted for the shell as the
project folder is. The default instance, and any instance whose `.env` does not set it, keep using
`~/.claude`, and its line is the one shown in "Continuing a session in the terminal".

### Renaming an instance

No command renames an instance: its name is in its folder, its label and its log, so moving the
folder between an uninstall and an install renames it. From `dev` to `lab`, at a time when no
session of `dev` is working (the uninstall ends turns still running after 60 seconds), and from a
terminal rather than a session of that instance, which the uninstall would stop. The uninstall
returns before the daemon has exited, so move the folder once `status` says not installed:

```bash
pardner service uninstall --instance dev
pardner service status --instance dev
mv ~/.config/pardner-dev ~/.config/pardner-lab
pardner service install --instance lab
```

`.env`, `state.json` and the pairing move with the folder, so the bound channels and their sessions
stay. The relay and the bot's keys do not change. The new log is `lab.log`; `dev.log` stays where
it was.

### Instances that share a login and a folder

Two instances that use the same Claude Code login and are bound to the same folder list each
other's sessions in `/resume`, since Claude Code keeps the sessions of a folder in one place.
Resuming a session that another process has open gives two branches of one transcript, as it does
with two terminals. Keep the instances' folders apart, or resume only sessions of the instance you
are in.

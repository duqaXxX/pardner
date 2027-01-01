# Setup

The sections of this page:

- [Requirements](#requirements)
- [A Node of its own](#a-node-of-its-own)
- [Part 0: install](#part-0-install)
- [Part 1: the bot's text](#part-1-the-bots-text)
- [Part 2: configuration](#part-2-configuration)
- [Part 3: Claude Code](#part-3-claude-code)
- [Part 4: starting pardner on macOS](#part-4-starting-pardner-on-macos)
- [Pages](#pages)

This guide takes a Mac from installing the package to a daemon paired with a relay. It covers the
text that lets the bot in, the configuration pardner reads, how it starts on macOS, and the security
settings the design relies on.

Status: an early release (0.x); [CHANGELOG.md](CHANGELOG.md) lists each one, and
[features.md](features.md) what is tested and what is still checked by hand. The daemon's one chat
is the relay chat, which is in development: the app that reads its messages is installed from a release
([Setup: installing the app](setup/installing-the-app.md); [relay-provider.md](relay-provider.md)).

The install is one numbered sequence that runs through Parts 0 to 4 ([A relay on this Mac](setup/relay.md#a-relay-on-this-mac)
between Parts 0 and 1 has no numbered steps). Three checkpoints in it say
what to run and what you should see, so a wrong turn shows up where it happened. Part 5 is the
security checklist. [Part 6](setup/second-instance.md#part-6-a-second-instance) adds a second daemon on the same Mac, with
a relay pairing of its own and, if you want, a Claude Code login of its own, and has a checkpoint of
its own. "Using it" describes the daily use, and the reference at the end holds the detail the
sequence leaves out.

## Requirements

- macOS 13 or later, with a user account that stays logged in on the machine that runs the
  sessions. The floor is Claude Code's (its system requirements, read 2026-10-12); pardner
  itself has been run on macOS 27 only. The app needs macOS 26 or later. The Mac has to stay awake: a
  sleeping machine answers nothing until it wakes.
- Claude Code installed and logged in with a claude.ai subscription: run `claude`, then `/login`.
  The 5-hour and weekly usage figures in `/status` exist only with a subscription.
- [Node.js](https://nodejs.org/) 26.5.1 or later, which brings `npm`. It does not have to be the
  Node your terminal uses: see [A Node of its own](#a-node-of-its-own).
- A relay, and the app already in it, to copy the bot's text from (Part 1);
  [A relay on this Mac](setup/relay.md#a-relay-on-this-mac) runs a relay.
- Full Disk Access for the Node executable that runs pardner, only if your projects
  live in a folder macOS protects, such as `~/Documents` or `~/Desktop`. Without it a session
  there fails to start. The step is under [Folders macOS protects](#folders-macos-protects).

## A Node of its own

pardner needs one Node, 26.5.1 or later, and the service of Part 4 runs on it. That Node can sit
beside the one your terminal uses for everything else, so trying pardner changes nothing for your
other projects. On a Node older than 26.5.1, `pardner` ends at once with status 1 and a line that
points here.

The service runs the Node that was first on the `PATH` of the command that installed it: `pardner
setup` and `pardner service install` write that Node's path into the plist (Part 4, "Install the
service"). So the Node to use is the one you install the package and set the bot up with, whatever
your shell's default is.

With [nvm](https://github.com/nvm-sh/nvm), whose README gives `nvm install`, `nvm exec` and
`nvm which` (read 2026-10-17):

```bash
nvm install 26
nvm exec 26 -- npm install -g pardner
nvm exec 26 -- pardner --version
nvm exec 26 -- pardner setup
```

`nvm install 26` installs the latest 26.x beside your other versions. `nvm exec 26 -- <command>` runs
one command in a subshell with that version first on the `PATH`, which leaves your shell as it was.
Global npm packages belong to the Node that installed them (nvm's `NVM_BIN` is where the active
version's Node, npm and global packages live), so `pardner` is installed for 26 only and the
command is not on your default Node's `PATH`. Put an alias for it in your shell profile:

```bash
alias pardner='nvm exec --silent 26 -- pardner'
```

`--` stops nvm reading the arguments as its own: without it, `--help`, `-h` or `help` anywhere in
the command prints nvm's help and pardner never starts (the `nvm` function in `nvm.sh`, v0.39.7
to v0.40.3, read 2026-11-01; nvm's own help documents `--silent` and not `--`). `--silent` drops the
`Running node ...` line from the output of every command.

`nvm which 26` prints the path of that Node, which `ProgramArguments` in the plist names. When 26
is the first version nvm installs, nvm also makes it the default of new shells; `nvm alias default
<version>` sets another.

With nvm that path holds the version folder (`.../v26.x.y/bin/node`). When you remove that version,
or replace it with a newer 26.x, the service stops starting. Run `nvm exec 26 -- pardner service
uninstall`, then `nvm exec 26 -- pardner service install` again, with the version that is installed.

Without nvm, unpack an official archive from [nodejs.org/dist](https://nodejs.org/dist/) (each
release folder lists the macOS archives and a `SHASUMS256.txt` to check them against) into a
folder of your own, and put its `bin` first on the `PATH` of each command. npm's global prefix
defaults to the location where Node is installed (npm's documentation of
[folders](https://docs.npmjs.com/cli/v10/configuring-npm/folders), read 2026-10-17), so the package
goes into that folder too:

```bash
PATH="<folder>/bin:$PATH" npm install -g pardner
PATH="<folder>/bin:$PATH" pardner setup
```

The same warning holds: the plist records the path of that folder's Node, so moving or deleting the
folder stops the service until you uninstall and install it again. A Node installed with Homebrew
is not covered here.

## Part 0: install

1. Install the command from the npm registry:

   ```bash
   npm install -g pardner
   ```

That puts the `pardner` command in the `bin` folder of npm's global prefix (`npm prefix -g`) and
the package beside it, in `lib/node_modules/pardner`; the service of Part 4 runs that copy. When
npm answers `EACCES`, your user cannot write to that prefix: npm's page
[Resolving EACCES permissions errors](https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally)
gives the remedies. To install on a Node other than your terminal's default, see
[A Node of its own](#a-node-of-its-own). To update, see
[Updating pardner](setup/updating.md#updating-pardner). To run a copy built from the repository
instead, see [CONTRIBUTING.md](../CONTRIBUTING.md).

pardner runs the Claude Code CLI that ships inside the Claude Agent SDK it depends on,
not the `claude` on your `PATH`. Both read the same login, so logging in once with `claude` and
`/login` covers both.

### Checkpoint 1: the command is installed

```bash
command -v pardner
pardner --version
```

The first prints the command's path, which ends in `bin/pardner`; the second the version
installed, such as `0.1.0`, without starting anything. If the first prints nothing, the `bin`
folder of npm's global prefix is not on your `PATH`: add `$(npm prefix -g)/bin` to it in your
shell profile and open a new terminal. Running `pardner` now, before `.env` exists, ends at
once with `ERROR pardner.main:` and a line that says `.env` does not exist and gives the address
of Part 2 of this guide, and exit status 1. On a Node older than 26.5.1 the same command ends with
a line that starts `ERROR pardner.main: pardner needs Node 26.5.1 or later and this is Node`,
followed by the version found and the address of [A Node of its own](#a-node-of-its-own), and also
with status 1: install a newer Node, beside the one you have if you like.

## Part 1: the bot's text

The daemon's chat is the relay chat: the bot talks through a relay, and the relay chat is the
only chat this build holds. Nothing selects it. A bot enters by one text that your app makes, so
your first Mac has to be in the relay before the bot is: it enters by the text `pardner relay init`
prints ([A relay on this Mac](setup/relay.md#a-relay-on-this-mac)), pasted in the app
([Setup: installing the app](setup/installing-the-app.md)).

2. In the app, open Settings, Bots, Add a bot, and copy the text. It holds the relay's address, the
   hash of the relay's key, your person id and a secret; the bot obeys the person with that id and
   nobody else. One text lets one bot in, within one hour and while the app stays on that page.
   Leave the app open there: in step 3 you type the bot's code into it.

## Part 2: configuration

pardner keeps its files in `~/.config/pardner/` (a named instance has a folder of its own, see
[Part 6](setup/second-instance.md#part-6-a-second-instance)). `.env` is the one you write;
`state.json` is written by pardner and never needs editing (what it holds is under
[The config directory and `state.json`](setup/reference.md#the-config-directory-and-statejson)).

pardner refuses to start when `.env` is readable by anyone else, is a symbolic link, or
belongs to another user. It also refuses a missing variable, named in the message, a
`RELAY_ADDRESS` that is not `host:port`, and an `ALLOWED_ROOT` that is not an absolute path (or
one starting with `~/`) or is not a directory.

3. Run `pardner setup`:

   ```bash
   pardner setup
   ```

   In a terminal it takes one paste, one folder and one `Yes`:

   ```text
   In the app, open Settings, Bots, Add a bot, and copy the text.

   ? Paste the text: ********   ✔
   ? Folder your projects live under: ~/code   ✔

   Type this code in the app:   7K2M-QX4T-9RWDE

   ? Does the app say that "mac-mini" is added? Yes   ✔
   mac-mini is running, and starts again at every login.
   ```

   - `Paste the text:` takes the text of step 2 and does not show it. A text that no bot enters by
     is refused: `This is not a text of Pardner: copy it in the app.`,
     `This text was cut or changed: copy it again.`, or, for the text `pardner relay init` printed,
     `This text is for your first Mac: paste it in Pardner.`
   - `Folder your projects live under:` is written as `ALLOWED_ROOT`, by the rule the daemon applies
     when it starts.

   A refused answer prints `   ✖` and the reason on its line, and the question is asked again.

   Setup then asks the relay to let the bot in, with new keys, and prints a code of 13 characters.
   Type it in the app and add the bot there. When the app says it is added, answer `Yes` (the list
   has no default, so Enter alone asks again). The bot's name is the Mac's host name up to its
   first dot, followed by `-<instance>` for a named instance; the app changes it and gives the bot
   a picture.

   | What happens | What setup does |
   |---|---|
   | The relay asks a newer Pardner | Says to update, with `pardner update` on this machine, and ends with status 1; after your `Yes` it keeps the keys, so setup run again finds the bot ([updating](setup/updating.md#the-relay-refuses-a-bot-or-an-app-below-its-minimum)) |
   | Setup cannot reach the relay, or the relay refuses this bot | Says `Setup cannot reach the relay at <address>, or the relay refuses this bot. It goes on trying; Ctrl-C stops it.` |
   | The text is closed or already used | Says `This text is closed or was already used: make a new one in the app, and paste it here.` and asks for the paste again |
   | The text closes after the code was shown | Says `If the app no longer asks for this code, press Ctrl-C and run setup again.` and goes on trying |
   | You answer `No`, or press Ctrl-C at that question | Says `Nothing was kept. If the app lists this bot, remove it there.` and ends with status 130 |
   | You answer `Yes` and the relay's log does not hold the bot, or cannot be read | Says `The relay's list of devices cannot be read, or does not hold this bot. Answer Yes to read it again; Ctrl-C stops setup.` and asks the same question again |

   Setup writes no file before your `Yes`: until then the new keys are in memory, and Ctrl-C, or
   Ctrl-D on an empty line, at the two questions above ends it with nothing written. After `Yes` it writes the
   keys and the pairing in the instance's configuration folder (Part 2), then
   `~/.config/pardner/.env`, readable by you only (a named instance writes its own folder:
   `pardner setup --instance work`, see [Part 6](setup/second-instance.md#part-6-a-second-instance)).
   On macOS it then installs the service and starts it, as `pardner service install` does;
   `pardner service uninstall` takes it away. Elsewhere it ends with ``Start it with `pardner`.``
   When the service does not install, setup prints what failed, then
   `<name> is added and .env is written: pardner service install starts it.`

   When the folder already holds the keys of a bot that the relay still serves, made for the relay
   and the person of the pasted text, setup shows no code and asks no `Yes`: it says
   `This is still <name>: nothing to add in the app.`, writes `.env` and starts the bot, which keeps
   its threads and settings. So an `.env` moved away, or a Mac restored from a backup, costs one
   paste. The new `.env` holds only what setup writes, so once the file is written it also says
   `Copy any other setting of your earlier .env into the new one, then run pardner service restart.`
   Where setup installs no service, the line ends after `into the new one.`
   For a named instance, the commands setup names carry `--instance <name>`.
   A bot that you removed in the app, that the relay does not know, or whose `store.json` is broken
   enters as a new bot.

   `pardner setup` refuses before it asks anything when `.env` exists already (it never
   overwrites one), when stdin or stdout is not a terminal, and while the instance's daemon or
   another setup runs. It looks for `.env` again after the two questions and at your `Yes`: a file
   put there meanwhile stops setup before it replaces the bot's keys. On Windows, Node ignores the
   file modes, so the file is not restricted to you there.

4. To change what setup wrote, open the file in an editor (`nano ~/.config/pardner/.env` works):
   one `NAME=value` per line. A first setup writes these:

   ```
   PARDNER_AGENT=claude
   RELAY_ADDRESS=<host:port>
   ALLOWED_ROOT=~/code
   BASH_DEFAULT_TIMEOUT_MS=14400000
   ```

   The daemon reads the file when it starts, so restart the service after a change
   (`pardner service restart`). A file written by hand holds no pairing: the bot refuses to start
   until the pairing exists, so run `pardner setup` for an instance that has no `.env` yet.

The `RELAY_*` and `PARDNER_BOT_*` variables are the relay chat's; the others belong to the daemon.

| Variable | Value |
|---|---|
| `RELAY_ADDRESS` | the relay's address as `host:port`; setup writes the one of the pasted text |
| `PARDNER_BOT_HANDLE` | optional: the bot's handle, the name that tells this machine and instance apart on your devices, 1 to 32 characters (64 bytes of UTF-8 at most) with no `@`, no control character and no invisible one (a zero width space, a directional mark, a variation selector), the rule of a device's name; when absent, the Mac's host name up to its first dot, followed by `-<instance>` for a named instance |
| `PARDNER_BOT_ICON` | optional: the absolute path of the bot's icon, a square PNG or JPEG of 16 to 256 pixels a side and 65,536 bytes at most; none when absent |
| `ALLOWED_ROOT` | the directory `/bind` accepts paths under, for example `~/code` |
| `PARDNER_AGENT` | optional: the agent pardner drives; `claude` when absent, the only one this release has |
| `PARDNER_SHELL` | optional: `on` or `off`, whether `!<command>` runs your shell commands; `on` when absent |

`PARDNER_AGENT` can be set or left out: a file without it works as one with `claude`. A value
pardner does not know stops the start, and the message lists the valid ones. A variable that
belongs to a module you did not select is not read. The chat is not selected by a variable: the
relay chat is the only one.

The bot writes its name, its icon and the account of its Claude Code login into your own space,
in the space's current epoch, encrypted, so the relay reads none of them; the account goes into
every profile, since the space is yours alone. It writes them again when one of them changes and in every new epoch of the space; a
change of `PARDNER_BOT_HANDLE` or `PARDNER_BOT_ICON` takes a restart. The picture, name and
description you set for the bot in the desktop app are stored by the bot too, in `card.json` in its
instance's folder, and written into the same profile: the picture takes the icon's place while you
have one. A name or an icon that does not fit stops the
start, and the message names the variable and the rule. When the relay refuses the
profile, the bot logs `relay: the relay refused the bot's profile`, goes on, and tries again at its
next start.

A relay that was put back from an older copy, or that is at fault, stops the bot's start, and the
message says so: recreate the relay, move the instance's `.env` away and run setup again.

The variables of the Claude Code module, the agent this release has, are read only when it is the
selected agent:

| Variable | Value |
|---|---|
| `BASH_DEFAULT_TIMEOUT_MS` | optional: Claude Code's own variable, in milliseconds, for how long a command may run; see below |
| `CLAUDE_CONFIG_DIR` | optional: Claude Code's own variable, the folder of a login of its own, for an instance that drives a second account; see [Part 6](setup/second-instance.md#an-instance-with-its-own-claude-code-login) |

`BASH_DEFAULT_TIMEOUT_MS` is a variable of Claude Code, which pardner hands to every session as
you wrote it. In a session started through the Agent SDK, Claude Code stops a command left
running in the background after 30 minutes, where a terminal session lets it run. A value above
`1800000` replaces those 30 minutes, up to 24.8 days: `BASH_DEFAULT_TIMEOUT_MS=14400000` gives a
dev server or a long build 4 hours. The same value becomes how long a command in the foreground
may run before Claude Code stops waiting for it, 2 minutes when the variable is absent. Claude
Code reads the value and decides what an invalid one means. `pardner setup` writes `14400000`,
4 hours; the daemon does not check the value in the file.

`CLAUDE_CONFIG_DIR` is a variable of Claude Code too, and pardner reads it as well: it looks in
that folder for Claude Code's trust record, its Chrome setting and the transcripts of the
sessions. It is an absolute path, or starts with `~/`, and a relative one stops the start with
`CLAUDE_CONFIG_DIR must be an absolute path, or one starting with ~/; it is "<value>"` (when
the value comes from pardner's own environment and not from `.env`, the name is followed by
`, set in the daemon's environment and not in .env,`). When the
file leaves it out, the variable in pardner's own environment applies, and when that is absent
too, Claude Code's usual `~/.claude` and `~/.claude.json`.

`PARDNER_SHELL=off` turns `!<command>` off for the instance: the word then answers ``Shell
commands are turned off for this instance (`PARDNER_SHELL`).`` and `/help` and `/guide` leave it
out. Any value other than `on` or `off`, in any case, stops the start with `PARDNER_SHELL must
be on or off; it is "<value>"`, so a mistyped `off` never leaves the commands on.
Any value the file writes that expands to nothing stops the start too: `${V:-}`, and `${V:-off}`
when `V` is set to nothing in the file above it or in pardner's environment. The message is
`PARDNER_SHELL must be on or off; "<written text>" expands to nothing`. A file that writes
nothing for the variable, or leaves it empty, keeps the default.

`ALLOWED_ROOT` guards against a typo such as `/bind /`. It is not a security boundary:
Claude Code can read and run outside its working directory once you approve it.

How the file is read:

- One `NAME=value` per line, with `export ` allowed in front. A value may be in single or double
  quotes. In an unquoted value a `#` starts a comment even with no space before it, so quote a
  value that holds one.
- Inside quotes a backslash is kept as written, except that `\n` in double quotes becomes a line
  break. `\t` and `\\` stay two characters, and a quote after a backslash still ends the value,
  so write a value that holds a quote in the other kind of quotes.
- A value is trimmed, and a variable with an empty value counts as missing.
- `${NAME}` and `${NAME:-default}` inside a value become the value of `NAME` defined above in the
  same file, else the one in pardner's own environment, else the default, else nothing.
  `$NAME` without braces stays as written.
- `ALLOWED_ROOT` is an absolute path, or starts with `~/`, which becomes your home directory. A
  relative path is refused, since launchd starts pardner in `/` and a terminal in its own folder.
  It must name a directory that exists once links are followed; the message shows the path it
  resolved to.
- The `.env` of a repository is never read. `BASH_DEFAULT_TIMEOUT_MS` and `CLAUDE_CONFIG_DIR` are
  handed on to the Claude Code sessions pardner starts. Of the file's values, `CLAUDE_CONFIG_DIR`
  is the one pardner also puts in its own process environment, once, at start: the Agent SDK
  finds a folder's sessions through the environment of the process and has no other way to be
  told where Claude Code keeps them. The other value pardner puts there is not from the file:
  `PARDNER_INSTANCE`, the instance's name ([Part 6](setup/second-instance.md#choosing-the-instance-a-command-is-about)).

### Checkpoint 2: setup added the bot

`pardner setup` ends with status 0. On macOS its last line is
`<name> is running, and starts again at every login.`, and the app lists the bot under Settings,
Bots.

The daemon dials the relay and stays running. Each line of its log starts
with the local date and time, then the level and the name of the part that wrote it. A problem in
`.env`, such as a hand edit, ends a start at once with a
line that holds `ERROR pardner.main:` and ends with what to fix, for example:

```
2026-10-10 09:05:03,042 ERROR pardner.main: RELAY_ADDRESS: write the address as host:port, for example 127.0.0.1:4433.
```

and exit status 1. In a terminal, `pardner` runs the daemon in the foreground, and Ctrl-C stops it:
it logs `shutting down` and exits. `another pardner is running` means another daemon of the same
instance holds the lock, the service among them: `pardner service stop` unloads the service, and
`pardner service start` loads it again.

## Part 3: Claude Code

pardner drives Claude Code through the Claude Agent SDK, with the login already on the
machine. Your own Claude Code settings apply: `~/.claude/settings.json`, the project's
`.claude/settings.json`, and `.claude/settings.local.json`. What Claude Code asks your approval
for before it uses a tool reaches the chat as an approval request. Its card shows the tool's whole input, or a plan approval's plan; a row and a
notification of the app show the command or file and name what else there is.
Some things do not come to the chat: the trust dialog of step 5, the dialog of `/mcp`
([limits.md](limits.md)), and these three. The terminal's question about a project's MCP server: a
server of the project's `.mcp.json`, or of the `.mcp.json` of a folder above it, that you have
neither approved nor rejected starts with the session ([limits.md](limits.md)). The approval of a
message another session sent and Claude Code holds, which cannot be approved from the chat
([Continuing a session in the terminal](setup/using-it.md#continuing-a-session-in-the-terminal)). And an MCP
server's request for input during a call, a form or a link to sign in, which is declined at once
with nothing shown unless an `Elicitation` hook of yours answers it first ([limits.md](limits.md)).

5. Trust the project folder in Claude Code. A session starts only in a folder you have trusted in
   Claude Code. Claude Code shows its trust dialog only in the terminal, and a session started
   from the chat would otherwise run a repository's own hooks and apply its settings without asking.
   Before you bind a channel to a repository, open `claude` at its root in the terminal once and
   accept the dialog. A trusted parent folder does not cover a git repository inside it, such as
   a clone. Outside a repository a trusted parent folder is enough for a session to start, and
   Claude Code then leaves out the `permissions.allow` rules and `additionalDirectories` of the
   folder's own `.claude/settings.json` until you accept the dialog in that folder: the chat asks
   for approvals those rules would cover, and the terminal shows the dialog again there, listing
   them. How trust reaches worktrees and nested repositories is under
   [How trust applies to git](setup/reference.md#how-trust-applies-to-git).

What else a session takes from your Claude Code setup (the models it offers, the Bash sandbox, MCP
servers, the Chrome integration) is under
[What a session takes from Claude Code](setup/reference.md#what-a-session-takes-from-claude-code).

## Part 4: starting pardner on macOS

pardner runs as a user LaunchAgent: it starts when you log in and restarts if it exits.
It has to run inside your login session, because Claude Code keeps its credentials in the macOS
Keychain. After the Mac restarts, it starts again when you log in.

One daemon runs per instance. A chat identity takes one daemon: pardner refuses to start while
another daemon holds its instance's lock, or the lock of its chat identity (for the relay chat,
the bot's device). This part sets up the
default instance; a second daemon on the Mac is a second instance, under
[Part 6](setup/second-instance.md#part-6-a-second-instance).

### Folders macOS protects

6. Give Full Disk Access to Node, only if your projects live in `~/Documents`, `~/Desktop`,
    `~/Downloads` or another folder macOS protects. `pardner setup` starts the LaunchAgent at the
    end of step 3: give the permission before it, or restart the service after
    (`pardner service restart`). Without the permission the first session in such a folder fails.

macOS keeps `~/Documents`, `~/Desktop`, `~/Downloads` and a few other folders private to the
apps you allowed. A program started from Terminal uses Terminal's permission; pardner,
started by launchd, has none, and Claude Code fails to start in a directory there. The permission
goes to the Node executable that runs pardner, the one the service starts:

- Show the executable in Finder (it can sit in a folder Finder does not show, so this is the
  simplest way to reach it):

  ```bash
  open -R "$(readlink -f "$(command -v node)")"
  ```

  The command finds `node` on your `PATH`, resolves the links to the real file, and shows it in
  Finder. That file is what launchd starts, so it is the one macOS asks permission for.
- Open **System Settings**, **Privacy & Security**, **Full Disk Access**, and drag the selected
  file (`node`) from Finder into the list. Alternatively choose **+** and press **⌘⇧.** in the
  file picker to show hidden folders.
- Check that the new entry is turned on. If the service is already running, restart it:
  `pardner service restart`.

The permission belongs to that executable: any other program started outside Terminal with the
same `node` gets the same access. Projects outside the protected folders need no permission at
all.

### Install the service

7. `pardner setup` installed and started the service at the end of step 3. Run this yourself when
    setup reported a failure there, or after `pardner service uninstall`:

    ```bash
    pardner service install
    ```

    It writes the plist `~/Library/LaunchAgents/local.pardner.plist`, checks it with `plutil
    -lint` before it takes the place of an earlier one, and loads it with `launchctl bootstrap` in
    your login session. pardner starts at once, and again at every login. The command prints the
    plist's path and the log's, `~/Library/Logs/pardner/pardner.log`, then the copy of the package
    the plist starts and that copy's version (`Runs the copy in <folder>, version <version>.`), and
    ends with status 0. A failure before the file is replaced prints its reason and changes
    nothing. When the load fails, an earlier plist is put back as it was, or the new file is removed
    when there was none, and the last line of the output says what the file holds, or where the
    earlier one is kept when it cannot be put back. If another install has written the plist or
    loaded the job meanwhile, its file stays and only `launchctl`'s error is printed. If
    `launchctl list` fails too, the new file stays and the earlier one is kept as
    `<plist>.<pid>.earlier`.

launchd does not expand `~` or `$HOME` and gives a service a minimal `PATH`, so the plist names
everything by absolute paths. `ProgramArguments` has two entries: the first `node` on the `PATH`
of the terminal you ran the command from (a link such as `/opt/homebrew/bin/node` stays valid
across Node upgrades; a Node installed under a version folder, as nvm does, stops working when that
version goes), and the real path of the `dist/main.js` the command belongs to. The `PATH` the
service gives Claude Code's commands starts with the folder of that Node, then npm's global `bin`
folder, then the folder of the first `claude` on your terminal's `PATH`, then
`/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`, so a session finds `node`, `npm`, `claude` and
the commands you installed with npm as your terminal does. The folder of `claude` is the one of the
link your terminal runs (`~/.local/bin` for Claude Code's native installer), which stays valid across
Claude Code updates; a terminal with no `claude` on its `PATH` adds no folder, so run the command
from your own terminal. The plist also sets `RunAtLoad`,
`KeepAlive` (launchd starts the daemon again after any exit) and an `ExitTimeOut` of 60 seconds,
and sends both outputs to the log.

Running `pardner service install` again changes nothing while the service is loaded with the same
plist. When the plist it would write differs (another Node, the package moved, `claude` found in
another folder, a plist written by hand before this command existed), it refuses and writes nothing: run `pardner service uninstall`,
then `pardner service install`, once `pardner service status` says not installed. The uninstall
returns at once and stops the daemon, which ends turns still running within 60 seconds; until the
daemon has exited, the install refuses.

### Checkpoint 3: the service runs it

```bash
pardner service status
tail -n 5 ~/Library/Logs/pardner/pardner.log
```

The first prints `local.pardner is running, pid` and the pid, and ends with status 0 (3 when the
service is not running). After a few seconds the log holds no `ERROR` line and the daemon stays up.

A start that fails logs `ERROR pardner.main:` and what to fix; launchd starts the daemon again
after each exit (`KeepAlive`), so the same line repeats until you fix it and restart the service.

The log holds what the service did, never the content of your messages.

To restart it, read its state, stop it and start it again, or remove it:

```bash
pardner service restart
pardner service status
pardner service stop
pardner service start
pardner service uninstall
```

`pardner service list` shows every instance's service on the Mac
(see [Part 6](setup/second-instance.md#part-6-a-second-instance)).

`restart` sends `SIGTERM` to the running daemon (`launchctl kill TERM gui/$(id -u)/local.pardner`):
running turns finish first, then launchd starts it again. In a terminal with work running it
[asks first](setup/updating.md#a-restart-from-a-terminal-with-work-running) whether to cut it, also while a restart already waits. `status` reads `launchctl list`.
`stop` and `uninstall` refuse with status 1 during an update, and `restart` waits for it, see [A stop during an update](setup/updating.md#a-stop-during-an-update).
`stop` keeps the service installed and unloads it (`launchctl disable`, then `launchctl bootout`):
run it with no turn running, since launchd ends a turn still running within 60 seconds, its reply
with it, and a session that runs `stop` itself is such a turn. The command returns at once, while the
daemon may still be exiting: until `status` says not loaded, `status` and `list` still show it
running, `start` refuses, `install` answers that it is loaded though it is about to go, and
`restart` says launchd starts the daemon again though nothing will, so run these only after that. launchd then refuses to load the service until `start` or `install`, across
logins and reboots. It leaves the plist, `.env`, `state.json` and the log. `start` loads the plist again
(`launchctl enable`, then `launchctl bootstrap`), and refuses with status 1 when none is installed
or the service is already loaded. `install` also clears a `stop`. `status` and `list` show a stopped
service as installed and not loaded. `uninstall` unloads the service (`launchctl bootout`) and removes the plist; it leaves
`~/.config/pardner/` (`.env`, `state.json`) and the log folder, and names both; removing
pardner entirely is under [Uninstalling](setup/updating.md#uninstalling). On a system other than macOS, `pardner service` answers that the service exists on macOS only, with status 1.

What a restart waits for, and what each way of stopping does, is under
[Restarts and shutdown](setup/reference.md#restarts-and-shutdown).

### Bind a folder and send the first message

8. A channel is bound to a project folder with `/bind <folder>`, given relative to
   `ALLOWED_ROOT` (`/bind my-project`) and trusted in step 5. The folder must already exist
   under `ALLOWED_ROOT`: for one that does not, the answer starts with the path you typed and
   says why (`does not exist`, `is a file, not a folder`, `is outside`). For one that does, the
   answer starts `Bound this channel to`. A message sent before any `/bind` starts nothing and is
   answered `This channel is not bound to a folder`.

The relay chat is in development. The first message is sent from the app, which
[Setup: installing the app](setup/installing-the-app.md) installs. Go through the checklist in Part 5 next.

## Pages

- [Setup: a relay on this Mac](setup/relay.md)
- [Setup: installing the app](setup/installing-the-app.md)
- [Setup: the iPhone app on your own TestFlight](setup/iphone-app.md)
- [Setup: the security checklist](setup/security-checklist.md)
- [Setup: a second instance](setup/second-instance.md)
- [Setup: using it](setup/using-it.md)
- [Setup: updating and uninstalling](setup/updating.md): Updating pardner; Uninstalling
- [Setup: troubleshooting](setup/troubleshooting.md)
- [Setup: reference](setup/reference.md)

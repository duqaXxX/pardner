# Setup: updating and uninstalling

Back to [Setup](../setup.md).

The sections of this page:

- [Updating pardner](#updating-pardner)
- [Uninstalling](#uninstalling)

## Updating pardner

pardner can be updated from the chat or from a terminal. Both install a version npm publishes
with `npm install -g pardner@<version>`, and neither updates anything by itself: an update
happens when you ask for it.

### From the chat

pardner asks your npm (`npm view`, so your registry, proxy and credentials apply) for the latest
version when it starts and every 6 hours. `/pardner` names the version that runs, the latest one
and the time of the check.

`/pardner update`, typed in a channel, offers the update: `Update pardner <installed> →
<latest>`, with the wait for running turns and the other instances that restart with this one. Once
you accept, it installs exactly the version the offer shows, even if a newer one came out since,
and then:

1. The offer reads `Installing pardner <latest>…`. Sessions already running go on. A message
   that needs a new Claude Code process (a new thread, a session to reconnect, `/status`, the usage
   probe) is answered `pardner is updating, stopping or restarting; unless it is stopping, send this again in a moment.`
   for the install's few seconds, and nothing changes. Every other daemon on
   the machine answers the same while the install runs (it asks the update lock, below), and
   refuses `/pardner restart` with `An update of pardner is already under way.`; so does a
   daemon while `pardner update` runs in a terminal.
2. pardner reads the copy's `package.json` again. When it holds the version asked, the offer
   reads `Installed pardner <latest>. Restarting once running turns finish.`
3. The other loaded instances on the same copy get the restart (see below), then this daemon
   stops starting turns and lets the running ones finish, up to 29 minutes, as
   [Restarts and shutdown](reference.md#restarts-and-shutdown) describes. The service starts the new copy.
   From the start of the install to its exit this daemon starts no Claude Code process, and the
   instances restarted with it are draining, so a session does not run the new package under the
   old code. An instance whose restart did not go through keeps running the old code over the new
   package; the offer then adds one sentence for it, ``Instance `<name>` did
   not restart: <reason>. `pardner service restart --instance <name>` in a terminal restarts
   it.`` (``The default instance did not restart: <reason>. `pardner service restart` in a
   terminal restarts it.`` for the default one). The relay services whose entry is in that copy
   get a `SIGTERM` in the same step, and `launchd` starts them again on the new copy at once,
   without waiting for turns; one the restart did not reach adds ``Not restarted: <the default
   relay | relay `<name>`> (<reason>). It runs the version before the update until it
   restarts.``

Once the new daemon is connected it rewrites the offer in place when the chat can edit a message:
`Updated to pardner <latest>.` when the version that runs is the one asked, and `pardner
restarted on <installed>, not on <asked>: the update did not take.` when it is not.

`/pardner restart` restarts the same way without installing, and its `Restarting pardner once
running turns finish.` becomes `pardner restarted at <HH:MM>.` when the daemon is back. A restart
asked from a terminal, a `SIGTERM` from the service manager and the other instances an update
restarts leave nothing to rewrite. `/pardner update` and `/pardner restart` typed inside a
thread are refused (`/pardner update works in the channel, not inside a thread.`); `/pardner`
alone answers there.

### Which copy updates

Only the copy that `npm install -g` would replace: the package folder `$(npm root -g)/pardner`,
reached by its real path, not through a link, at a version npm publishes. A clone run from its
checkout, a copy installed with `npm link`, a build installed into another prefix (the
[development copy](second-instance.md#a-development-copy-beside-the-release)) and an unpublished version are never
updated from the chat or by `pardner update`. For them `/pardner` says so and why
(`This copy updates outside the chat: <reason>.`).

From the chat, the daemon must also run as a service (`pardner service install`, Part 4): it stops to
update, and only a service starts it again. pardner asks the system's service manager which
process the service of this instance runs and updates only when it is its own; a daemon started in
a terminal answers ``pardner is not running as a service. `pardner service install` in a terminal
makes it one; then it can update and restart from the chat.`` and stops nothing. Services installed
before the update existed qualify as they are.

Every loaded instance whose service runs that same copy is restarted, each after its own running
turns finish (up to 29 minutes), since all of them run the package folder the install replaces. The
offer names them (`Instance <name> runs the same copy and restarts too.`). An instance on another
copy is not touched.

An update restarts a relay service only when it is running from the copy the install replaced, at
once and without waiting for turns (step 3 above). A relay whose service runs from another copy
(the relay of a [development copy](second-instance.md#a-development-copy-beside-the-release), say)
keeps its version. A relay service of the replaced copy that is not running at that moment gets no
restart, and its next start runs the new version. A bot and a relay therefore update together only
when their services run from the same copy, whichever relay the bot is paired with.

### When npm fails

Nothing changes and the old version keeps running. The offer becomes the sentence of the failure
(`/pardner update` makes a new one):

| What happened | What it says |
|---|---|
| npm could not reach the registry | ``The update failed: npm could not reach the registry. pardner keeps running <installed>; `/pardner update` tries again.`` |
| npm may not write to the prefix | `The update failed: npm may not write to <folder>. pardner keeps running <installed>. npm's message is in the log, <log>.` |
| npm ended with another status | `The update failed: npm ended with status <code>. pardner keeps running <installed>. npm's message is in the log, <log>.` |
| npm ended well but the copy holds another version, or none that can be read | pardner does not restart and names the command that puts back the version that runs, `npm install -g pardner@<installed>` |

npm's own message goes to the log (`~/Library/Logs/pardner/pardner.log` for the default
instance), never to the chat. The machine runs one update at a time (a lock in
`~/.config/pardner_update`): a second request on the same daemon gets `An update to <version> is
already under way.`; a request while another instance or the terminal
holds the lock gets `An update of pardner is already under way.` (the version is not known), and
`pardner update` in a terminal during an update from the chat ends with `pardner update: an update of pardner
is already under way on this machine.` Daemons read the lock without holding it, and a take that
meets that reading tries again for about 200 ms before it reports an update under way. A killed npm can leave a half-written copy
(measured 2026-10-17, npm 11.17.0: a SIGKILL during the unpack left the new folder without a
`package.json`); the next `npm install -g pardner@<version>` repairs it.

### A stop during an update

A `SIGTERM` that comes while npm installs waits for it like a turn: the install ends, the other
instances get their restart, and the daemon exits with the new copy in place. A `SIGINT`, a
failure of the daemon, or a drain that reaches its 29 minutes, sends npm `SIGTERM`: npm finishes
the step it is in and puts the old folder back (npm 11.17.0, 2026-10-17: exit status 1, the copy as
before), and the shutdown goes on once npm has ended, for at most 2 minutes (a failure's stop,
which otherwise ends the process 30 seconds after the failure, waits that long too). The log then holds
the failure of the install. A `SIGKILL` of npm would leave a half-written copy, which is why the
daemon does not send one. `pardner service stop` and `pardner service uninstall` refuse with
status 1 while the instance's daemon runs and an update holds the machine's lock, whichever instance
or terminal runs the update. For a hung install this daemon runs, `pardner service restart` ends it
when the drain reaches its limit. A logout cannot be refused, and an update that starts just after the
command read the lock is not seen: `launchctl bootout` makes launchd kill the daemon `ExitTimeOut`
(60 seconds) later, and an install that takes longer than that is cut off the same way and can leave
a half-written copy; the next `npm install -g pardner@<version>` repairs it.

### From a terminal

```bash
pardner update --check
pardner update
pardner update --yes
```

`--check` prints `pardner <installed> · latest <latest>` and changes nothing. `update` checks that
the running copy is the one `npm install -g` replaces, prints what changes and which instances
restart, asks `Update? [y/N]` (without a terminal it refuses unless `--yes`), installs, reads the
copy's `package.json` again, and sends the restart to every running service of that copy, each
after its running turns finish. The relay services whose entry is in that copy get a `SIGTERM` too,
at once, and `launchd` starts them again; the "It restarts:" line names them ("the default relay",
"relay `mini`"), and each failure line on stderr starts with the name of the service it is about. It needs no service: with none running the copy, it ends with
`No service runs this copy, so nothing was restarted.` once installed. It takes no `--instance`,
since it is about a copy. It exits with 0 when it updated or had nothing to do and with 1 when it
failed or could not tell.

To update by hand, `npm install -g pardner@latest` then `pardner service restart` for each
instance on the copy works as before.

## Uninstalling

Remove each instance's service first, then the package, then the files pardner left. Run the
commands with the Node pardner was installed with (`nvm exec 26 -- …` if you followed
[A Node of its own](../setup.md#a-node-of-its-own)).

1. For each instance `pardner service list` shows, stop and remove its service. The uninstall
   ends turns still running after 60 seconds:

   ```bash
   pardner service uninstall                    # the default instance
   pardner service uninstall --instance <name>  # each named one
   ```

2. Remove the package, and a development copy if you installed one in a prefix of its own:

   ```bash
   npm uninstall -g pardner
   rm -rf ~/.local/share/pardner-dev           # only for a copy installed there
   ```

3. Delete what pardner kept on the Mac:

   | Path | What it holds |
   |---|---|
   | `~/.config/pardner/`, `~/.config/pardner-<name>/` | each instance's `.env`, `state.json` and the bot's keys |
   | `~/.config/pardner_identities/` | the empty folders of the chat identity locks |
   | `~/Library/Logs/pardner/` | the services' logs |
   
   ```bash
   rm -rf ~/.config/pardner ~/.config/pardner-* ~/.config/pardner_identities
   rm -rf ~/Library/Logs/pardner
   ```

4. On the relay's side, remove each instance's bot (its device) with the tool the relay gives
   you: deleting the files above does not tell the relay.

What stays is not pardner's: Claude Code's login, settings, sessions and trusted folders
(`~/.claude`, `~/.claude.json`, and any folder you named in `CLAUDE_CONFIG_DIR` for an instance,
which you remove with `rm -rf` once you have run `/logout` in it), and the Full Disk Access entry
of the Node executable in System Settings, if you gave it one.

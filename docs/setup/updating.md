# Setup: updating and uninstalling

Back to [Setup](../setup.md).

The sections of this page:

- [Updating pardner](#updating-pardner)
- [Uninstalling](#uninstalling)

## Updating pardner

pardner can be updated from the chat or from a terminal. Both install a version npm publishes
with `npm install -g pardner@<version>`, and neither updates anything by itself: an update
happens when you ask for it.

### Updating from 0.23.0 or earlier

The releases after 0.23.0 change the keys and the form of every message (issues #772 and #729), and neither
is read beside the old one. Update the relay, every bot and every app at once, and start the relay empty. Your
Claude Code sessions stay on each bot's machine; the channels and messages of the old relay do not come back.

1. Update pardner on the relay's Mac and on each bot's machine, and update the apps.
2. Make the relay again, as [A relay on this Mac](relay.md#a-relay-on-this-mac) says for one that is recreated:
   it prints the text for your first Mac.
3. On that Mac choose `Pair again` and paste the text. Add your other devices with `Add a device`.
4. On each bot's machine run `pardner service uninstall`, move the instance's directory
   (`~/.config/pardner`) away, and run `pardner setup` with the text of `Add a bot`. Copy your own settings
   from the old `.env`, run `pardner service restart`, then give each channel its folder again with `/bind`.

### From the chat

pardner asks your npm (`npm view`, so your registry, proxy and credentials apply) for the latest
version when it starts and every 6 hours. `/pardner` names the version that runs, the latest one
and the time of the check.

The offer below exists in a chat that draws lists. The relay chat does not draw them, so there
`/pardner update` answers `pardner <latest> is available (this copy runs <installed>). Run `pardner update` in a
terminal on the bot's machine to install it.` and `/pardner` ends with the same command. The bot also
answers the app's Updates panel (see [The Updates panel](#the-updates-panel)), which reads this state.

`/pardner update`, typed in a channel of a chat that draws lists, offers the update: `Update pardner <installed> →
<latest>`, with the address of what changed and the other instances that restart with this one. Once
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
3. The other loaded instances on the same copy get the restart (see below), except one whose restart
   already waits, then this daemon
   stops starting turns and lets the running ones finish, up to 29 minutes, as
   [Restarts and shutdown](reference.md#restarts-and-shutdown) describes. The service starts the new copy,
   which takes up again the work still running at that limit.
   From the start of the install to its exit this daemon starts no Claude Code process, and the
   instances restarted with it are draining, so a session does not run the new package under the
   old code. An instance whose restart did not go through keeps running the old code over the new
   package; the offer then adds one sentence for it, ``Instance `<name>` did
   not restart: <reason>. `pardner service restart --instance <name>` in a terminal restarts
   it.`` (``The default instance did not restart: <reason>. `pardner service restart` in a
   terminal restarts it.`` for the default one). A relay service is never restarted by this update:
   a relay is updated by hand, so a copy that also runs a relay is refused before anything is
   installed (see [Which copy updates](#which-copy-updates)).

Once the new daemon is connected it rewrites the offer in place when the chat can edit a message:
`Updated to pardner <latest>.` when the version that runs is the one asked, and `pardner
restarted on <installed>, not on <asked>: the update did not take.` when it is not.

`/pardner restart` restarts the same way without installing, and its `Restarting pardner once
running turns finish.` becomes `pardner restarted at <HH:MM>.` when the daemon is back. When work
is running it first asks, on a card under your message, whether to cut it (`Restart now`), wait for
it (`Wait`) or not restart (`Cancel`); `Restart now` posts `Restarting pardner now.`, and the work
is taken up again after the restart ([what the card shows](../features/threads-and-sessions.md#with-work-running-pardner-restart-asks-first-restart-now-cuts-the-work-and-resumes-it-wait-restarts-once-it-has-finished-cancel-does-not-restart)). A restart
asked from a terminal, a `SIGTERM` from the service manager and the other instances an update
restarts leave nothing to rewrite. `/pardner update` and `/pardner restart` typed inside a
thread are refused (`/pardner update works in the channel, not inside a thread.`); `/pardner`
alone answers there.

### The Updates panel

The bot serves the panel `updates` to an app, in the channel the app asks panels through and never
elsewhere. It is about the bot and not a channel, so its requests carry no `about`. The read, `updates`,
answers `updates.json` and asks npm for nothing (with work running, it reads the titles of the sessions from Claude Code):

| Field | What it holds |
|---|---|
| `installed` | The version this process runs |
| `newer` | The latest version the last check found, when it is newer than `installed`; else `null` |
| `checkedAt` | Wall-clock seconds of the last check, whether it succeeded or not; `null` before one |
| `checkFailure` | Why the last check could not say, as the clause `/pardner` uses (`npm could not reach the registry`); `null` when it could |
| `phase` | `idle`, `installing` (with `version`), `restarting` (with `version` and `note`, the sentence of an instance that did not restart, or `null`) or `failed` (with `version` and `text`) |
| `blocked` | `{kind, text}`: `outside` when the copy updates outside the chat, `not-a-service` when no service runs this daemon, `by-hand` when a relay runs from the copy, `by-hand-unlisted` when the relay services could not be listed (sentences below); `null` otherwise |
| `build` | The commit at HEAD of a pack made from a git checkout (`npm pack` in a clone), uncommitted edits not shown; `null` for a release |
| `relays` | The relay services whose entry file is in the same copy as this bot's, running or not, each `{name, version}`; `[]` when none is |
| `work` | The work running now: `rows`, one per thread of every channel that a restart would wait for, each `{channel, thread, title, hold, call?}`, and `unsent`, the messages not sent yet; absent with none and once a stop is under way |
| `declaration` | What `newer` declares it needs of the other parts, with the `version` it was read for: `{version, kind: "declared", requires}`, `{version, kind: "none"}` (the release declares nothing) or `{version, kind: "unknown"}` (it could not be read); absent when no version is newer or none was read yet (see [What a release declares](#what-a-release-declares)) |

A read or an `update` that comes while the first check after a start is still running is answered when that check
ends. The check has npm's own time limits, so with a registry that does not answer, the answer takes minutes. `checkedAt` is `null`
only when no check has been made or is under way. The app takes such an answer as not checked yet: for the same
installed version it keeps the newer version it knew, with its `declaration` and an `outside` block.

The check is the one at start and every 6 hours, so `newer` can be hours old. The same check reads `declaration`
with one more npm call, `npm view pardner@<newer> pardner --json`, once the latest version is known and is newer, and keeps the newer version back until that call ends, so that `newer` and `declaration` always appear together; it
asks for an exact version only, reads npm's output only when npm ends well, and takes anything else (a release npm no
longer has, a registry that cannot be reached, an output that does not read) as `unknown`. A read that gave `declared`
or `none` is kept for that version and not asked again, since a published version never changes; one that gave
`unknown` is asked again at the next check. Not reading it never makes the check fail.

`relays` has one entry for each relay service loaded from the bot's copy, for the app to show beside the bot: a relay is
updated by hand and the app never restarts it. `name` is the instance as the update's own sentences name it:
`the default relay` or ``relay `<name>` ``. `version` is the version in the copy's `package.json` now. The list is
read from the service manager, which the answer does not ask on every read: the bot keeps what it listed for 30
seconds, so a relay installed since appears within the half minute. A machine whose service manager cannot be read
gives `[]` and `blocked` `by-hand-unlisted`, and the reason goes to the log; a read that failed is not kept, so the
next one asks again. A system with no service manager gives `[]` and no block. A relay no bot runs beside is not listed.

`blocked` says the same as a refusal would, before any press: ``This copy also runs a relay, and a relay is updated by hand.
Run `pardner update` on this machine.`` (`by-hand`) or ``The relay services could not be listed, so nothing was installed.``
(`by-hand-unlisted`). While the bot's own install runs (`phase` `installing` or `restarting`) `blocked` shows neither, and a
refused press returns `phase` to `idle` (a `failed` phase left by an earlier install goes with it): nothing was started, and `blocked` carries the sentence.

The word `update` installs. It carries `expect`, the `newer` the app showed, and `restart`: `now` cuts the work
still running once the install is done and takes it up again after the restart, `wait`, or a request with none,
waits for it to finish. The other instances on the copy get one restart either way, and wait for their own work;
one whose restart already waits gets none, since it starts the new version when its work ends.
The bot installs the newer
version it knows only when that is `expect`; with no `expect`, a different one or no newer version known it
installs nothing and answers the state with `outcome` `stale`. No field of the request names a version, so a
request that waited while the bot was down cannot install a version the owner did not see. Otherwise it makes
the checks a click on the offer makes (an update under way, a stop under way, the machine's update lock, the
copy, a service, a relay on the copy, a copy that already holds the version or a newer one) and answers with the state and an `outcome`: `started`,
or `refused` with the sentence of that refusal as `/pardner update` words it. After `started` the install goes on
as steps 1 to 3 above describe, with no offer to rewrite and no restart notice recorded, so the app is left to
read the state again: the link may drop before the bot's own restart.

#### What the app does with it

The Electron app asks the panel of each bot whose profile names `updates` (a bot that does not is never asked, and
shows its profile's `version`, else `unknown`). It asks once the bot's light turns green, when a new profile with
another `version` arrives and when the owner presses `Update` in Settings, About; after an `update` it asks
again every minute for up to 35 minutes, and stops at `failed` or when the bot is idle on the version it was sent.
A press of `Update` reads the bot again before anything is installed. With `work` in that answer the app asks first,
under the bot in About or Bots: `Restart now?`, a row for every thread at work with its channel, its session's title,
what holds it and the call that runs, ``A command cut in the middle may run twice. Restart now cuts what runs when you press it.``,
the number of messages not sent yet when there are some, and the buttons `Restart now`, `Wait` and `Cancel`, in the
place of `Update`. `Restart now` and `Wait` send `update` with `restart` as `now` or `wait`; `Cancel` sends nothing.
The work may have changed by the time of the answer: `Restart now` cuts what runs then. The app shows 256 rows and
counts the rest. With no `work` in the answer, the press goes to `update` with no question. A bot that reads no
`restart` in it waits for the work.
`update` carries the `newer` the app showed as `expect`. A bot that is not connected keeps its last answer in the
app, marked as old, with no `Update`. An ask that was never queued (the Panels channel or this Mac's device were not read
yet) is made again as the reading changes; one that was queued and ended (the bot's refusal, an answer that does not
read, a request the relay refused) is not, until the bot's light turns green again or the follow asks. A bot with `blocked` set (`outside`, `not-a-service`, `by-hand` or `by-hand-unlisted`)
gets no button and the app shows the bot's sentence; a bot with `build` set gets none and the app shows `dev <commit>`.
Before the button is drawn the app judges `declaration` against the versions it knows (see [What a release declares](#what-a-release-declares)): a part that is too old turns `Update` off and the sentence says which part to update first, and a version that is not known leaves the button on with a warning.
The relay services listed in `relays` are shown in Settings, Relay and About with their version and, when `newer` is
set, that a relay is updated by hand; the app has no button for a relay. The app's own version shows at the sidebar's foot and in About; the release app updates itself from a signed GitHub Release (see About in [Settings](../features/desktop-settings.md)), and `Pardner Dev` does not.

### What a release declares

A release says, in the `pardner` field of its `package.json`, the oldest version of each other part that it works with:

```json
"pardner": { "requires": { "app": {}, "bot": { "app": "0.18.0" }, "relay": {} } }
```

`requires.<part>.<other part>` is that minimum, for the parts `app`, `bot` and `relay` (the relay's own part is the one the app and
the bot talk through). A key that is missing is no minimum, so `{}` for a part means it needs nothing. The field is always present, even
as `{ "requires": {} }`, because the published package keeps it (`.github/scripts/npm-package.mjs`) and refuses a
`package.json` that has none. A minimum that is not an exact version, or is above the release's own version, does not read, so a
typo cannot make a release that nothing can satisfy: the declaration is then `unknown`. The declaration in `package.json` of releases 0.22.0 and 0.23.0 asks one minimum: the bot of those releases needs the app at 0.22.0 or later (it writes
a thread's title, settings and session line as field messages, and an older app downloads each titled thread whole as they arrive); every other
part asks nothing, which is the honest answer for an exchange that did not change or gained only optional fields.

The bot reads the declaration of the version an update would install (`declaration`, above) and the app judges it when it draws
`Update`, against the version of the app (its own), of the bot (its answer) and of the relay (what the relay reported to the app: see below):

| Verdict | When | What the app does |
|---|---|---|
| `too-old` | A part's version is older than the minimum the release asks of it | `Update` is off, and a line under the bot names the part to update first and how |
| `unknown` | The declaration did not read, or a minimum names a part whose version the app does not know | `Update` stays on, and a line says what could not be checked |
| no verdict | No minimum, a release that declares nothing, or a bot that sends no `declaration` | Nothing is said |

The sentences, where `<N>` is the version the update would install:

- ``Version <N> of the bot needs the app at <need> or later, and the app is <have>. Update the app first.``
- ``Version <N> of the bot needs the relay at <need> or later, and the relay is <have>. Update the relay first, by whoever runs it, by hand: `pardner update` on its machine.``
- ``Pardner cannot check that version <N> of the bot works with the relay: its version is not known here. The update is not blocked.`` (`the app and the relay: their versions are not known here` when both are not known)
- ``Pardner could not read what version <N> of the bot needs of the other parts. The update is not blocked.``

The app reads the relay's version from the relay itself (it asks just before the first read of each connection): a release that asks
something of a relay below that version is blocked, and one that asks something of a relay that has not reported or reports none gets the
warning, never a block. A release that asks nothing of the relay gets no line. The relay has no button, so its sentence only tells how to update it.
The block is the app's own, not the bot's: `pardner update` in a terminal is not stopped by it.

The app also judges itself against the relay it is connected to. Its own declaration is the field of the `package.json` it is built
from, which is also where its version comes from. That field can say that the relay is too old, never that the app is: a minimum above
a release's own version does not read. So the relay says it: beside its version it reports the oldest app its release works with, the
`app` minimum that release declares for `relay`. The two sentences:

- ``This app needs the relay at <need> or later, and the relay is <have>, so they cannot work together. Update the relay, by whoever runs it, by hand: `pardner update` on its machine.``
- ``The relay needs this app at <need> or later, and this app is <have>, so they cannot work together. Update this app.``

They show with the [connection light](../features/desktop-sidebar.md#the-electron-apps-top-bar-shows-the-connection-light), in Settings'
[Relay](../features/desktop-settings.md#the-electron-apps-relay-pane-shows-the-relay-changes-its-address-and-offers-to-pair-again) and
[About](../features/desktop-settings.md#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot)
panes and on the [iPhone's first screen](../features/iphone-app.md#the-iphone-app-lists-your-channels-and-sessions), and a connected
dot turns amber. These lines block nothing. Nothing is said while the relay's version is not known, and a minimum above that
version counts for nothing.

Release checklist: when a release changes what the app, a bot or the relay send each other, or what one reads of another, set the
minimum in the `app` or `bot` part of `pardner.requires` before tagging it, in the pull request that sets its version. A minimum
above the version makes the whole declaration unreadable. A minimum in the `relay` part makes the relay refuse connections, so
raise it for security alone. Nothing checks that a minimum is there: a release that changes an exchange and declares nothing is
not blocked and not warned about.

#### The relay refuses a bot or an app below its minimum

A bot and an app say their version on each connection, before they prove themselves. An app build that no release made says
none; a bot run from a checkout says the version in the checkout's root `package.json`.
A relay whose release declares a `bot` or an `app` minimum for `relay` refuses an older one once its proof holds, and it asks
again every 10 minutes until it runs a newer version. This release declares no minimum for `relay`.

A refused bot logs `relay: refused: update Pardner: the relay no longer takes this version; run pardner update on this machine`.
The app cannot reach it, so update it on its machine. `pardner setup` on such a bot fails with
`pardner setup: update Pardner: the relay no longer takes this version; run pardner update on this machine, then run setup again.`
When this comes after you answered `Yes`, setup has kept the bot's keys, so running it again after the update finds the bot the
app lists and says `This is still <name>: nothing to add in the app.`

A refused app says `Update Pardner.` with its
[connection light](../features/desktop-sidebar.md#the-electron-apps-top-bar-shows-the-connection-light), in Settings' Relay and
About panes, on the iPhone's first screen and on the screen that waits to be added. A device that says no version is served; a
recovery and the giving back of a head say none.

#### A log entry a version cannot read

The relay keeps who is in, which devices and which keys as log entries. When one has a form that a bot's or an app's version
does not know, that device stops reading there, stores no fault, dials again every 10 minutes and goes on by itself once updated.
The bot logs
`relay: update Pardner to go on: the relay holds an entry this version cannot read; run pardner update on this machine`, and
`pardner setup` fails with the same words, and keeps the keys after `Yes` in the same way. The app's
[connection light](../features/desktop-sidebar.md#the-electron-apps-top-bar-shows-the-connection-light) turns red and says
`Update Pardner to go on.` in the same places as `Update Pardner.`, and what was loading stops.

A recovery is the exception: on an entry it cannot read, it stops as it does on a log that does not hold.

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
offer carries their names. An instance on another copy is not touched.

A relay is updated by hand, because one relay is shared by several people: an update from the chat or an
app never restarts it. When a relay service (running or not) is loaded from the copy, the app's update and the click of a chat's offer refuse with ``This copy also runs a relay, and a relay is updated by hand. Run
`pardner update` on this machine.``; when the service manager cannot be read, they refuse with ``The relay
services could not be listed, so nothing was installed.`` In a chat that draws lists, `/pardner update` draws no offer and says the same sentence; the relay chat
draws no lists, so there it answers that `pardner update` in a terminal installs it (`UPDATE_NO_LIST`). The decision reads the service manager at the moment
of the press, never the listing the panel keeps, so a relay loaded a few seconds before is seen. A system with no
service manager is not refused.
`pardner update` in a terminal is that update by hand: it restarts the relay services of the copy with the
daemons (see below). A relay whose service runs from another copy (the relay of a
[development copy](second-instance.md#a-development-copy-beside-the-release), say) does not stop a bot's update and keeps
its version. A bot and a relay therefore update together only when their services run from the same
copy and the owner runs `pardner update` there.

### When npm fails

Nothing changes and the old version keeps running. The offer becomes the sentence of the failure
(`/pardner update` makes a new one):

| What happened | What it says |
|---|---|
| npm could not reach the registry | ``The update failed: npm could not reach the registry. pardner keeps running <installed>; try the update again.`` |
| npm may not write to the prefix | `The update failed: npm may not write to <folder>. pardner keeps running <installed>. npm's message is in the log, <log>.` When npm names no folder: `npm may not write where it installs`. |
| npm ended with another status | `The update failed: npm ended with status <code>. pardner keeps running <installed>. npm's message is in the log, <log>.` |
| npm could not be started, or was killed | `The update failed: npm could not be run or was killed. pardner keeps running <installed>. npm's message is in the log, <log>.` |
| npm ended well but the copy holds another version, or none that can be read | pardner does not restart and names a command, `npm install -g pardner@<version>`: the version the copy held before the install, or the one that runs when that could not be read, so it never goes below what the copy held |

`pardner update` in a terminal gives the same reason, as `pardner update: the update failed: <reason>. Nothing
was restarted.`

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
after its running turns finish, or cuts them when you say so (see
[below](#a-restart-from-a-terminal-with-work-running)). The relay services whose entry is in that copy get a `SIGTERM` too,
at once, and `launchd` starts them again; the "It restarts:" line names them ("the default relay",
"relay `mini`"), and each failure line on stderr starts with the name of the service it is about. The line names the services that run a process at that moment; one that has a process only after the install gets the restart too and is named by `Sent the restart to <names>`. It needs no service: with none running the copy, it ends with
`No service runs this copy, so nothing was restarted.` once installed. It takes no `--instance`,
since it is about a copy. It exits with 0 when it updated or had nothing to do and with 1 when it
failed or could not tell.

The question can wait for hours, so `update` reads the version the copy holds again once it has the
machine's update lock. When the copy then holds the version the question named, or a newer one
(another update installed it: from the app or the chat, from another `pardner update`, or
`npm install -g` by hand), it installs nothing and says
`pardner <held> is already installed: another update came first, so nothing was installed.`
It then restarts what still runs the older code: every service of the copy whose process did not
start after the copy was replaced. That takes in a daemon that restarted by itself while the question
waited, before the newer version arrived, and a service that had no process then and has one now.
pardner compares the process's age, which `ps` gives in whole seconds, with the change time of the
copy's `package.json`; when it cannot tell, or the two are about a second apart, it restarts.

- A service whose process started after the copy was replaced, or that runs none now, gets nothing,
  also after `r`.
- A daemon whose restart already waits for its work gets nothing, also with `--yes`, and is named:
  `The restart of <names> still waits: it starts pardner <held>.` An `r` cuts it like the others.
- Every other one is restarted as after an install, and named by `Sent the restart to <names>`.
- With nothing left to restart it says `No service of this copy still runs the older version.`

When the service manager cannot say which process a service runs, that service is sent nothing, the
reason goes to stderr under its name and the command exits with 1. The restarts that wait for running
turns are sent while the lock is still held, so that a second terminal comes after them, and the cuts
after it is released. A second terminal that reads in the few milliseconds before a daemon writes that
its restart waits sends it a second signal, which cuts the work; the daemon takes it up again when it
starts.

To update by hand, `npm install -g pardner@latest` then `pardner service restart` for each
instance on the copy works as before.

#### A restart from a terminal with work running

`pardner service restart` and `pardner update` ask one line when work runs in an instance they restart:
`3 threads are at work, 1 of them waits for you. Restart now and resume them [r], wait [w], cancel [c]?`
The counts come from each instance's `state.json`, without titles; `/pardner restart` and the app name the threads.
`update` asks once, after `Update? [y/N]` and before the install, and the answer holds for every instance it restarts.
Without a terminal, with `update --yes`, with no daemon running or with nothing at work nothing more is asked.

- `r` sends the daemon `SIGTERM`, waits a second and sends it again to the same process id, so a daemon that was
  started meanwhile is never signalled twice. The running work is cut and
  [taken up again](../features/threads-and-sessions.md#a-restart-that-stops-waiting-for-running-work-takes-it-up-again-at-the-next-start-the-session-gets-one-prompt-and-goes-on) at the next start.
- `w` is the restart as without the question: running turns finish first.
- `c`, any other answer, Ctrl-C or Ctrl-D restarts nothing; `update` then installs nothing either.

A thread left with a background task that a restart does not wait for, such as a monitor meant to run for good, is
counted as at work, so the line can be asked where `/pardner restart` would not ask. An answer of `w` then restarts at once.

While a restart already waits for the work of an instance (after a `w`, or a `SIGTERM` that came another way), one more
`SIGTERM` would cut it, so the line is another:
`A restart is already waiting for 3 threads. Restart now and resume them [r], keep waiting [k]?`

- `r` cuts, as above.
- Any other answer sends the waiting daemon no signal, and `service restart` says `The restart still waits.`
- In `update`, `k` installs: the waiting restart then starts the new version, which the command says. An instance
  that does not wait gets its restart as with `w`. Any other answer but `r` installs nothing.

The counts are those of all the instances restarted. With work in one that does not wait yet, the line reads
`A restart is already waiting, and 3 threads are at work.` before the same two answers, and with no thread counted
`A restart is already waiting. Restart now [r], keep waiting [k]?`. The daemon says that it waits by writing its
process id in `state.json` (`waiting_pid`) when a `SIGTERM` starts its wait, and the command compares it with the id
the service manager gives.

While an update holds the machine's lock, `service restart` asks nothing: it sends the one `SIGTERM` that
[waits for the install](#a-stop-during-an-update), and none to a daemon that already waits. When the update
begins while the line is up, `r` sends nothing and says that an update is under way.

### Going back to an older version

Going back to an older version of the app is not supported. An older app may not read what a newer one saved: it can
ask to pair again, or put its settings back to their defaults. Do not press `Pair again` there: install the newer
version again. Settings the older app saved over do not come back with it.

An app, a bot or a relay whose message headers hold one kind number cannot exchange messages with one whose
headers hold a type and a topic (issue #729).

The bot's store changed after 0.23.0: `store.json` in the instance's directory is of version 2, with three files beside it
([Reference](reference.md#the-config-directory-and-statejson)). A newer bot does not read a store of 0.23.0: its start stops
with `<path>/store.json does not parse: ...`, so remove `store.json` before it starts.

A start that logs `holds <n> records of the <m> stored in it` found one of the three files shorter than it was, for example
after a copy that did not finish. The bot goes on with what is there. It reads the missing ids from the relay again, and
works out from the messages the decisions missing from `store-decided`, except for a prompt whose start never reached the
relay.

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
   | `~/.config/pardner/`, `~/.config/pardner-<name>/` | each instance's `.env`, `state.json`, the bot's keys and its store |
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

# Setup: a relay on this Mac

Back to [Setup](../setup.md).

The sections of this page:

- [A relay on this Mac](#a-relay-on-this-mac)
- [Notifications on the iPhone](#notifications-on-the-iphone)

## A relay on this Mac

Skip this part when someone else runs your relay: your app is already in it, and each bot enters by
a text copied there (Part 1). A relay
is a program of its own, with its own folder and its own process; the commands below start it from
the `pardner` command. This part has no numbered steps, so the steps of Parts 1 to 6 keep their
numbers.

The relay comes in the same package as the bot, and the two are installed separately.
`npm install -g pardner` puts the code of both on disk but creates no relay and starts none: a relay
exists only once `pardner relay init` below has made its folder, and serves only while
`pardner relay serve` or its service runs. A bot does not need a relay of its own. One relay serves
several bots, each with a pairing of its own (the instances of
[Part 6](second-instance.md#part-6-a-second-instance), or the bots of other Macs), and a bot can
pair with a relay that another copy of pardner runs, or that someone else runs. Which relays an
update restarts is under [Which copy updates](updating.md#which-copy-updates).

Make the relay's folder once:

```bash
pardner relay init
```

It asks for the address your devices reach the relay at, and Enter takes this Mac's host name up to
its first dot, followed by `.local:4433` (a host name that makes no address is not offered):

```text
Address your devices reach this relay at (Enter for mac-mini.local:4433):
Paste this in the app on your first Mac. It works once:
<text>
The relay is made.
```

`--address <host>:<port>` gives the address with no question, and is required without a terminal.
It is the address your devices call, so `0.0.0.0` and `::` are refused: what the relay listens on is
the `--listen` of `serve` and of `service install`, below, where `0.0.0.0:4433` answers on every IPv4
interface.

`init` makes `~/.local/share/pardner-relay` (and `~/.local/share` with mode `0700` when that folder
does not exist), sets the Time Machine exclusion on it, and prints the text once. Paste it in
Pardner on your first Mac. The text holds the address, the hash of the public key the relay proves
itself with at each connection, and the enrolment secret the first device presents to enrol. The
relay keeps only the secret's hash, so keep the text until that Mac is in: nothing prints it again.
`init` refuses a folder that already holds a relay. The exclusion call (`tmutil addexclusion`) took
11 seconds on a Mac mini running macOS 27.2.1 (2026-11-19), so `init` can wait that long before it
prints.

Serve it in the foreground:

```bash
pardner relay serve --listen 0.0.0.0:4433
```

The relay logs to the terminal; `listening on port 4433` says it accepts connections. The address
given to `init` is the one your devices and bots dial (a bot writes it in `.env` as
`RELAY_ADDRESS`), so it has to be one they can reach: `127.0.0.1` serves this Mac alone. `Ctrl-C` or `SIGTERM` to `pardner` stops the relay. If `pardner` is killed with
`SIGKILL`, the relay keeps serving as an orphan and holds the folder's lock, so a second `serve`
exits with `another relay holds the directory`: find the relay's process with
`pgrep -f 'relay/main'` and send it `SIGTERM`.

`--instance <name>` gives a relay of its own, with the folder `~/.local/share/pardner-relay-<name>`.
It names a relay only: `PARDNER_INSTANCE`, which picks one of the daemons, does not apply to
`pardner relay`.

To start the relay at login and keep it running, install it as a service instead of serving it in
the foreground:

```bash
pardner relay service install --listen 0.0.0.0:4433
```

It refuses when the folder holds no relay (run `pardner relay init` first), when a relay is serving
the folder now, and when a job with the label is loaded. Otherwise it writes the LaunchAgent
`~/Library/LaunchAgents/local.pardner-relay.plist`, checks it with `plutil -lint`, loads it, and
prints where the log is. A failure before that file is replaced prints its reason and changes
nothing. When the load fails, an earlier plist, and so the address it names, is put back as it was,
or the new file is removed when there was none, and the last line of the output says what the file
holds, or where the earlier one is kept when it cannot be put back. If another install has written
the plist or loaded the job meanwhile, its file stays and only `launchctl`'s error is printed. If
`launchctl list` fails too, the new file stays and the earlier one is kept as
`<plist>.<pid>.earlier`.

A successful install says nothing about whether the relay serves: read the log,
`~/Library/Logs/pardner/pardner.relay.log`, for `listening on port 4433`. The job restarts the relay
whenever it exits, so a cause that does not go away (a port in use, a folder another relay holds, a
failed Time Machine exclusion) adds a line to the log at each start. launchd starts a job at most
once every 10 seconds (`man launchd.plist`, `ThrottleInterval`), and each start first sets the Time
Machine exclusion, which took 11 seconds on a Mac mini and is given up after 60. With
`--instance <name>` the label is `local.pardner-relay.<name>` and the log `pardner.relay.<name>.log`.

`pardner relay service list` shows the relay jobs on the machine, and never a daemon's;
`pardner service list` shows the daemons, and never a relay job. `pardner relay service uninstall`
stops the job and removes its plist. It leaves the relay's folder, and prints its path.

To recreate a relay (the machine changed, or the folder was lost or put back by hand), uninstall the
service, move the old folder away, run `pardner relay init` and install the service again. A
recreated relay has a new key and a new enrolment secret, so every device and bot enters again; the old
history stays readable on the devices that hold it. A Mac that was paired to the old relay shows a bar
at the top of its main window, `Your relay answered with another key`, and its light says `Other relay
key`. `Pair again…` on the bar asks first: pairing again erases that Mac's keys, its pairing and the
messages it has not sent, and the first screen then takes the new relay's text. Do it only when you made the relay again: a network that answers in its place shows the same bar.

A relay that moves to another address with the same key (another host or port) needs no pairing again:
on each Mac, Settings, Relay, Change takes the new `host:port`, and the app connects again on it with
the same relay key. Each Mac keeps its own address, so every Mac and every bot is changed on its own. A
bot reads `RELAY_ADDRESS` from its settings when it starts: change it there and restart the bot. The
recovery sheet shows the address it was printed with. A wrong address reaches no relay this Mac does
not trust: the pane's state says `Not connected` (or `Other relay key`), and Change takes the right one.

The person id comes from your first device, not from the relay, so a bot enters after the app
([Part 1](../setup.md#part-1-the-bots-text)). No device can pair until the app does:
[Installing the app](installing-the-app.md) installs it from a release, or it is built from
source ([CONTRIBUTING.md](../../CONTRIBUTING.md#building-the-app)).

## Notifications on the iPhone

A relay can send an iPhone's notifications through Apple's push service (APNs). The bot asks it to
for each phone that registered, which the iPhone app does once you allow its notifications.

It needs an iPhone app built with your own Apple Developer account and your own bundle identifier,
and an APNs authentication key of that account (a `.p8` file, made on developer.apple.com under
Keys). An app built by somebody else gets no notification from your relay. Apple has two services,
each with its own key: `sandbox` for an app run from Xcode, `production` for a release or
TestFlight build.

Store the key of each environment you use:

```bash
pardner relay push-key --environment production --key <the key's file> \
  --key-id <key id> --team-id <team id> --topic <bundle identifier>
```

The key id and the team id are the 10 characters Apple shows for the key and for the account, and
the topic is the app's bundle identifier. Add `--instance <name>` for a named relay. The command
prints `the production APNs key is stored for <bundle identifier>` and keeps a copy in the relay's
folder, `apns-production.json` or `apns-sandbox.json`, with mode `0600`. The folder is already out
of Time Machine backups. The relay reads the copy at each notification, so a running relay needs no
restart, and it does not read your file again. Apple lets a key be downloaded once: keep the file
where you keep secrets, or delete it and make a new key when you need one.

Running the command again for an environment replaces its key. To stop sending, delete both of
that environment's files from the relay's folder: `apns-<environment>.json`, and
`apns-<environment>.json.tmp`, which is there only when a `push-key` was stopped midway and holds
the key too.

With a key stored, the relay connects out to `api.sandbox.push.apple.com` or
`api.push.apple.com` on port 443; without one it makes no connection of its own and answers a bot
that no key is configured. It takes 30 notifications a minute from each bot and sends each once:
one that fails is not sent again. A call to Apple is given up after 10 seconds. The alert Apple
receives is fixed (`Pardner`, `Something is waiting`) around content encrypted for the phone, which
neither the relay nor Apple can read. The relay keeps nothing about a phone. It does learn which
bot sent a notification to which device token, when and of what size, and Apple learns the token,
the time and the size.

The relay's log has one line per notification, with the outcome and Apple's reason:
`push production: ok`, `dead (410 Unregistered)` when Apple no longer knows the phone's token,
`failed (403 InvalidProviderToken)` or another refusal of Apple's, `failed (timeout)`, or
`off (no key)`. Notifications past the 30 a minute are counted in one line a minute.

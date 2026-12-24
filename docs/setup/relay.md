# Setup: a relay on this Mac

Back to [Setup](../setup.md).

## A relay on this Mac

Skip this part when someone else runs your relay: you need only its three values (Part 1). A relay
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

It makes `~/.local/share/pardner-relay` (and `~/.local/share` with mode `0700` when that folder
does not exist), sets the Time Machine exclusion on it, and prints its two values, once, then
`the relay is made`:

```text
relay public key: <130 hex digits>
enrolment secret: <64 hex digits>
the relay is made
```

The public key is `RELAY_KEY` of Part 1. The enrolment secret is what the first device presents to
enrol; the relay keeps only its hash, so keep the printed value: nothing prints it again. `init`
refuses a folder that already holds a relay. The exclusion call (`tmutil addexclusion`) took 11
seconds on a Mac mini running macOS 27.2.1 (2026-11-19), so `init` can wait that long before it
prints.

Serve it in the foreground:

```bash
pardner relay serve --listen 0.0.0.0:4433
```

The relay logs to the terminal; `listening on port 4433` says it accepts connections. The address a
device connects to (`RELAY_ADDRESS` of Part 1) is the one that device can reach: `127.0.0.1` serves
this Mac alone. `Ctrl-C` or `SIGTERM` to `pardner` stops the relay. If `pardner` is killed with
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
recreated relay has a new key and a new enrolment secret, so every device is paired again; the old
history stays readable on the devices that hold it. A Mac that was paired to the old relay shows a bar
at the top of its main window, `Your relay answered with another key`, and its light says `Other relay
key`. `Pair again…` on the bar asks first: pairing again erases that Mac's keys, its pairing and the
messages it has not sent, and the first screen then takes the new relay's address, key and enrolment
secret. Do it only when you made the relay again: a network that answers in its place shows the same bar.

A relay that moves to another address with the same key (another host or port) needs no pairing again:
on each Mac, Settings, Relay, Change takes the new `host:port`, and the app connects again on it with
the same pinned key. Each Mac keeps its own address, so every Mac and every bot is changed on its own. A
bot reads `RELAY_ADDRESS` from its settings when it starts: change it there and restart the bot. The
recovery sheet shows the address it was printed with. A wrong address reaches no relay this Mac does
not trust: the pane's state says `Not connected` (or `Other relay key`), and Change takes the right one.

The person id (`RELAY_OWNER`) comes from a device, not from the relay. No device can pair until the
app does: [Installing the app](installing-the-app.md) installs it from a release, or it is built from
source ([CONTRIBUTING.md](../../CONTRIBUTING.md#building-the-app)).

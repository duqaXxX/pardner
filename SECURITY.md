# Security

## Reporting a vulnerability

Report it privately through GitHub: the repository's **Security** tab, **Report a
vulnerability**. Do not open a public issue.

## Scope

pardner runs Claude Code on the owner's machine on behalf of one owner, the person its bot was paired with. In scope:

- any path by which someone other than the owner reaches a Claude Code session, an approval, or
  a command;
- secrets (the `.env` values and the bot's keys) written anywhere other than the instance's
  configuration folder (`~/.config/pardner/`, or `~/.config/pardner-<name>/` for a named
  instance), or message content written to a log;
- two instances served by one chat identity, which the daemon refuses at startup;
- an approval request that shows the owner something other than what Approve lets run, or a
  shell command's confirmation that shows something other than what Run runs;
- a shell command (`!`) that runs without the owner's Run, runs again after an edit of its
  message, or runs on an instance whose `PARDNER_SHELL` is `off`;
- a suggested next prompt (`/next`) sent without the owner's Send, or with words other than the
  ones its offer showed;
- a session started in a folder the owner has not trusted in Claude Code;
- the daemon's own git (the turn-end message, `/status`, `/diff`, the app's Files panel and GitHub view, the reading of a thread's commits) run in a
  repository the owner has not trusted in Claude Code, or `/diff` run git with an external diff or a text conversion filter: it
  reads the repository with plumbing commands, `--no-ext-diff` and `--no-textconv`, and never
  writes its index;
- from 0.16.0 on, a version of the npm package that `.github/workflows/release.yml` did not
  publish for a `v*` tag the owner pushed, or that it published with a version other than the
  tag's (0.15.0 and the placeholder `0.0.0-stage` were published by the owner by hand).

Out of scope: what Claude Code does once the owner approves it, and whoever controls the owner's
device, who controls the machine by design. [docs/setup.md](docs/setup.md) lists the
settings that protect against that.

## What a relay at fault can still do

These are limits we accept. A report that shows a relay, or whoever runs it, doing more than this
section says is in scope. If you use a relay that someone else runs, you trust that person this
far. The relay is meant to be reached over a private network, such as a home network or a VPN,
and never from the public internet. Nothing in the relay enforces it: whoever runs it chooses the
address it listens on.

A relay cannot read the content of a message, write one in a person's name or add a device: each
of these needs a key held by the person's devices or by the person's recovery key. It does see each
message's header: the channel, the sending device, the time, the kind, the links to the message it
answers and to its thread, and the files attached. On its own, it can also:

- withhold, delay or drop messages and log entries, which shows as lost messages, as a device that
  stops reading from the relay with a fault, or as a channel that stops;
- show different devices the same messages in different orders;
- deliver a message again, which a bot does not run a second time;
- show a bot as online or offline when it is not, and report a relay version it does not run,
  which changes what the app says about updates;
- keep on screen a message linked to a deleted one through a message the app has not downloaded,
  by never sending that link;
- change which messages the app downloads or lets go of, by sending a header that is not the
  message's own.

With an APNs key stored, a relay sends the iPhone its notifications. A bot encrypts each one's
content for that phone and signs it, so the relay cannot read it, and the phone reads
`Something is waiting` for one that was altered. The relay can hold a notification back, show an old
one again, and send the phone a notification with words of its own, which can read as a bot's: so
can anyone who holds that key and the phone's token. It learns which bot notified which token, when
and of what size.

A tap on a notification opens a thread only when the phone opens its encrypted content with its own
key, so a relay's words choose no screen. A removal of a person on the iPhone withdraws its
registration when the relay can be reached and takes away that person's notifications; with the
relay out of reach the person is removed all the same, and the relay can go on sending the phone
notifications that read `Something is waiting` until another of that person's devices removes it.

Together with whoever holds an unlocked device of a person, a relay can hide that device's
removal, so that the device goes on reading new messages and driving that person's bots.

A recovery with the recovery key on a Mac that read the person's devices before refuses a device
log that does not extend the one it read. A Mac with nothing to compare against (a new Mac, one
whose `pairing.json` is gone, or one that has not read the log since it was updated) trusts the
list the relay sends. In both cases the person can remove any device on that list: `Yes` to `Could
someone else have one of your devices?` removes every other device, and `No` lists the active
devices with a box to tick for each one to keep.

The relay counts connections by address. A client at the same IPv4 address, IPv6 /64 or /56 as
your devices can keep them from connecting for as long as it keeps trying, and a flood of
connections from many addresses can make connecting slower or less likely while it lasts. The
figures, and the detail of the recovery, are in
[docs/limits/relay-chat-app.md](docs/limits/relay-chat-app.md).

The bot and the app compare what the relay sends with what they read before. Among other cases, a
device stops reading with a fault on an item whose bytes are not of the kind the relay names, on a
tombstone or a stub that carries a kind, a channel or a header different from what it read at that
position, and on an epoch entry placed after the device log or the channel's members moved past
it. The app shows no message whose sender was removed before the message's place. A header of a
message it has not downloaded and checked never hides a message, takes an item out of the outbox,
refuses a reply or widens a deletion's signature. An item the relay answers as deleted, which the
app or the bot can link to a deletion only through what the relay says, is shown as `Not
delivered.` in the app for a message, a prompt or a card's answer, and logged by the bot; another
queued item that answers it leaves the outbox without a line in the app. A position is compared
with an earlier read on the same device, so there is nothing to compare at a device's first read
of it, or at its first read after an update from a release without this check.

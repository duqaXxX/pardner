# The relay chat provider: profile and state

A part of [the relay chat provider](relay-provider.md)'s page, for someone changing the code.

## The bot's profile

`configuredProfile` reads `PARDNER_BOT_HANDLE` and `PARDNER_BOT_ICON` before the store opens, and a
value that fails stops the start. A configured handle is stricter than what a device takes: NFC, no
character of the categories Cc, Cf, Zl or Zp, and none of the agent's `AgentWords.brand`, compared
without case, spaces, `-`, `_` and `.`; the daemon passes them as `ChatContext.brand`. The default
handle is the host's up to its first dot, then `-<instance>` (`ChatContext.instance`), stripped of
what a profile refuses and cut to 32 code points, or `bot` when nothing is left or it holds a brand.

`ProfileWriter` (`profile.ts`) takes every `Out` after the outbox and the inbound. It reads the
profiles of the sequence (kind 13) with the package's `Profiles`, taken from the person's space alone
(`reading.space()`), and at each rest decides whether to write one in the space's current epoch: only while it holds that epoch's key, when
its newest profile there is absent or differs from what it would write, when the newest of this run's
there is absent or differs too (another copy's profile never counts for this, so two copies of one
bot with two configurations write each change once and come to rest), when no profile of this run
was written into that epoch in the last 60 seconds (a new card or a new picture does not wait for them, see [The owner's card](#the-owners-card)), when none waits in the outbox, and when no
profile of this run left the outbox without landing (`Outbox.profileDropped`). A write the 60
seconds hold back is made when they end, with what the bot would write then; a change back to what
the run wrote makes none. The account arrives through `ChatProvider.agentAccount` and the agent's
models through `ChatProvider.agentModels`, which the core calls when a session connects and which the
daemon's `ModelWatch` (`src/core/model-watch.ts`) calls once at the start, with the account, from a read
of the agent that sends no prompt (a read that fails is tried again after 5 minutes, then at doubling waits up to 1 hour, while no list is
known, and a list a session told is never replaced by it); until then
a missing account or model list is no difference, and the one written is that of the bot's newest
profile, so a restart never wipes either. The account goes into every profile, since the space is the
owner's alone. While the agent holds no valid login (its read at a session start or in `ModelWatch` says `signedOut`, which `ChatProvider.agentLogin` hands over right after `agentAccount`, or a turn's request fails to authenticate), the account is written with `login: "signed-out"`, carried from the newest profile of any run of this bot that names an account; a bot that never named one writes none. A read that names an account clears the mark. A reader accepts `login` exactly as `signed-out` and refuses the profile for any other value; an older reader skips the field. `ChatProvider.agentLoginEnds` hands over each usage read's account name and login end date; the account is written with an optional `loginEndsAt` (milliseconds, a safe integer of 0 or more) only when its name is the read's, carried from the newest profile while no read of the run gave one, and dropped alone before the account when the codec refuses it. The models are the profile's `models` field: for each entry of the agent's list its
`value`, its display `name`, the `effort` levels when the model takes any, and `default: true` on the
agent's default entry, at most 64 entries in the agent's order; an entry the codec refuses (a value
or a name over 128 code points, a hidden character, more than 16 levels) is left out, so one bad entry
never makes the profile unreadable. None of the account, the models and the folders is stored.

The panels the bot serves are the profile's `panels` field: `["files", "github", "issue-templates", "commit", "github-item", "updates", "usage", "agent"]` (`PROFILE_PANELS` in
`profile.ts`; `github` covers `/issue` too, which ships with it and has no name of its own; `issue-templates` is the New issue window's read of the repository's templates; `commit` is a commit opened from the GitHub view's list or a thread's Git view, a value of `panel` that a bot without it never gets asked; `github-item` is an issue or a pull request opened from the GitHub view's lists, a thread's Git view or from a reference; `updates` is the bot's update state and, with the word `update`, installing the latest, neither taking `about`; `usage` is a read of the account's usage made now, with no `about` either; `agent` is a subagent's transcript), 8 names at most of 1 to 32 code points, which the app checks before it sends a panel request. A
reader skips a field it does not know, so an older app reads the profile as before, and a bot that learns a
panel writes a new profile, since the newest one differs from what it would write.

The profile's `start` field says that the bot reads a prompt's `start` ([One answer per prompt](relay-provider.md#one-answer-per-prompt)). It is written as `true` and only then, after `panels`. A reader refuses the whole profile when the key is there and is not `true` (`false`, a number, a text, `null`), as for any known field; an absent key reads as a bot that does not read `start`, and a reader that does not know the key skips it. The app lets its owner choose a new thread's settings only for a bot that says so (vectors: `test/protocol/vectors/profile.json`).

The version is the profile's `version` field (`0.17.0` or `1.0.0-rc.1`, 3 numbers and an optional pre-release, at most 64
characters) and the build its `build` field (7 to 40 lowercase hex digits). The module takes the version from the package's
`package.json` and the build from `dist/build.json`, read once at the start: `prepack` writes that file, `{"commit": "<short
commit>"}`, the commit at HEAD when the pack runs in a git checkout (edits not yet committed are not shown, and a folder inside another repository is none), and
`.github/scripts/npm-package.mjs` leaves it out of the release package, so a bot that sends a `build` runs a pack from a
checkout and one from the registry sends none; a run from the sources has no `dist` and sends none. The codec has its own rule
for each, so the protocol package imports nothing outside itself; a reader refuses a profile whose `version` or `build` it
refuses, and the writer leaves out one the codec refuses (`readableVersion`, `readableBuild`), so a bad one never costs the bot
its models, folders and panels. A bot older than the fields sends neither. A new version is a new profile.

The folders are the profile's `folders` field, with `root` beside it (the resolved `ALLOWED_ROOT` the paths are relative to, 1 to 1,024 code points, written exactly when `folders` is, so a list carried over a failed scan keeps the root it was listed under; a bot older than the field writes none, and a reader refuses a `root` that comes without `folders`), for the app's folder list: the folders under
`ALLOWED_ROOT` that Claude Code trusts, to three levels, never inside a git repository, as paths
relative to the root (the root itself is not listed), in case-insensitive alphabetical order (ties by
code point), at most 500 and at most 256 KB as JSON, cut at the end of the sorted list; a path the
codec refuses (a control character, an empty or `..` part) is left out before the 500 are counted
(the provider tells the scan its limit and its test of a path, `ChatProvider.agentFolderRules`). The daemon's folder watch (`src/core/folder-watch.ts`)
tells them through `ChatProvider.agentFolders`: a scan at the start, which the run's first profile
waits for, for a minute at most (a scan that hangs holds back the bot's name and models no longer), and another a few seconds after a change under the root (a recursive `fs.watch`) or to the
record of trust (a watch on its directory, filtered on its name, which survives the record being
replaced by a rename); a rewrite of the record that leaves the agent's fingerprint of its trusted set
as it was starts no scan, since the agent rewrites it for its own reasons and a scan re-checks the
trust of every folder. A change deeper than three levels, in a hidden folder or inside a git
repository starts no scan, nor does a file written under the root, an editor's temporary file or a
deleted file: a path that is gone, or is no folder now, counts only if the last scan saw a folder
there, so a listed folder deleted, or replaced by a link or a file, does start one, and so does a
`.git` that appears or goes in a folder of the list. A burst of changes is one scan. A watch that could
not open is tried again a minute later (a record whose directory is not there is not read again until
it is). Stopping the daemon ends a scan between two folders of its walk or two batches of trust
checks, and one that waits for the agent's fingerprint starts none. A root that cannot be read is told as
unknown: the profile keeps the list it had and the watch tries again a minute later. A list that does
not differ from the newest profile's writes nothing, so a restart with the same tree writes none.

At start the outbox drops a profile it holds that is not built yet: built now it would count as this
run's and hold a changed name or a newly learned account back for the 60 seconds, so the writer decides
again. The outbox drops a profile the relay refuses (result 1) with `relay: the relay refused the bot's
profile`, and the channel goes on: a relay of an earlier version does not know the kind. At rest
the writer logs `relay: another process is writing as this bot` once, when a profile of another run
is placed after one of this run's, and at its first rest `relay: another bot of this owner is also
named <name>` for another active bot whose profile holds its name.

## The owner's card

The picture, name and description the owner gives a bot in an app are the profile's `card` field and,
for the picture, its `icon`. `card` is written by every bot that reads a card request: `true` when it
holds no card, else an object with `name` (the codec's name rule, 1 to 32 code points), `description`
(1 to 120) and `picture: true`, each present only when set; `picture` says that `icon` is the owner's
and not `PARDNER_BOT_ICON`'s. `{}` is a card whose values the owner removed. A reader skips unknown
keys inside it and refuses the whole profile for a known one that does not read. An older app skips the
field, so it shows the bot's handle, and the owner's picture as the bot's icon.

The app sends a [panel request](relay-provider-panels.md#a-card-request). The bot merges its fields
over the card it holds and writes the result, with the picture's bytes, to `card.json` in the
instance's folder (mode 600, written whole and atomically, with the device and relay of the pairing,
so that a new pairing starts with no card). With no `card.json` that reads, the card held is the one
of the bot's newest profile, its `icon` included when `picture` is true. The writer puts the card held
in every profile, and `icon` is the owner's picture when the card has one, else the configured icon. A
card or an icon that differs from the newest profile's is written without waiting for the minute, as
soon as the bot is at rest.

## The bot's usage and each channel's state

`BotStateWriters` (`bot-state.ts`) writes two kinds beside the profile: kind 18 on the profile's rule, kind 8 at every change. Kind 18
is the bot's usage, into the person's space: `at`, the `session` and `week` limits as the app
draws them (`percent` and `resetsAt`), and a `cost` only for an account with no plan: the latest
estimate a turn's end carried, the number the turn-end message carries, so such an account gets a usage with
a cost and no limit, its `at` being when the cost was noted. Kind 8 is a
channel's state, into each channel the bot is bound in, and into one whose folder it removed with `/unbind`: the bound `folder` (the last one, for a channel with none), the bind check's word
(`usable`, `untrusted`, `missing` or `unreadable`), the channel's `defaults` (model, effort, mode, `plan: true` beside the mode `bypass` for plan with bypass after it, and `advisor` when one is set) and
`working`, the roots (sender and name) of the threads where the agent works beyond what a prompt's
own turn says (a background task that lives, a task that ended and waits for the turn that reports it, or a turn it started itself), at most 64. A channel whose folder was removed carries `unbound: true`, written only then and after `working`, with the last folder and its check; a JSON boolean is the only value a reader takes (`1` and `0` refuse the item), and a reader that does not know the field shows the bot as bound. A state may also carry `repository: true`, a JSON boolean written only when true and after `github`, read by the same rule: the folder is in a repository that no code host serves, so the app's channel shows its commits, while `github` stays false for an older reader. The core gives the writers a
source through the optional `ChatProvider.botState` (`BotStateSource`: `usage`, `channels`,
`folder`, a channel's stored folder read at once with no check of it, and `channel`, which hands a
channel's state over in the step that read its stored folder) and tells
them when a bind, an `/unbind`, a defaults word, a usage read, a thread's work or the file a thread writes may have changed
something.

A state can also carry `steps`, written only when not empty and after `working`: the file each thread writes now, at most 64
entries of `sender` and `name` (the thread's root), `path` (at most 1,024 code points) and `at` (the bot's time in ms). The
reader drops an entry that does not read and the writer never encodes one, so it never refuses the state. The bot names a
file from the moment Claude has written its path, for a tool that writes files and whose line a reply holds until the call
ends (`RunningSteps` in `src/core/sessions/running-step.ts`), and drops it when the call ends, the turn ends or the session
goes. Each file written or edited adds two states to the channel, a few hundred bytes each, which the relay keeps as the
others. A step that starts and ends while a state waits in the outbox is never sent.

A writer decides at each rest and at each such word. It writes when what it would write differs from
the newest item of its kind in the place (the space, or the channel) and from the newest of this
run's, with at most one item of a kind waiting in a channel's outbox: what changes meanwhile is
decided again when that item is read back. A channel's state has no interval, so a thread's work
shows and goes as it happens. The usage has one: none while this run wrote one in the last 60
seconds of the epoch, and a write the minute holds back is made when it ends, with the usage of
that moment. A usage whose `at` alone changed is no difference. Nothing is stored: a restart, or a store gone back, writes one again at
worst. The folder is checked again at the run's start, when the relay's incarnation changed, at a
bind, at a session's start and after a thread's git runs `init`, `clone` or a writing `remote`; between those the check's last word stands, and a bind's request to check stands for its
channel until a decision takes it, though it was told while the reading was between an item and its
head. A channel has one check running at most and one waiting for it, which every check asked for
meanwhile shares; a bind of another folder starts its own at once. A store that rejects a write is asked again once at the next tick, then once a minute, with one
line for each attempt of the minutes: `relay: the store did not write the bot's usage` or `a channel's
state`, and the error's name.

Each field is cut to what the codec reads, as the profile's folder list is: a limit or a cost that
does not read is left out, a model or an effort that does not is `default`, a root that does not is
left out. What cannot be cut stops that item alone, with one line for the kind and channel,
`relay: the bot's usage is not written: its date does not read` or `relay: a channel's state is not
written: its folder does not read` and the first eight digits of the channel; the other items go on.

The outbox drops a usage or a state not built yet at start, as it does a profile. A relay that
refuses a usage (result 1) is logged as `relay: the relay refused the bot's usage` and the run writes
no other; a refused state is logged as `relay: the relay refused a channel's state` and stops that
channel's writer alone. Neither is a fault of the channel.

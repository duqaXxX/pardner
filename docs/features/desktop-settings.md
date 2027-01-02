# The Electron app: settings

Back to [Features](../features.md).

The Settings window of the Electron app (`app/pages/settings/`), with its seven panes listed at the left.

This window opens only on a Mac paired by the Electron app's own link.

The functions of this page:

- [The Electron app's Settings window lists its seven panes at the left](#the-electron-apps-settings-window-lists-its-seven-panes-at-the-left)
- [The Electron app's General pane sets how the app looks, whether it starts at login and whether it asks before a send](#the-electron-apps-general-pane-sets-how-the-app-looks-whether-it-starts-at-login-and-whether-it-asks-before-a-send)
- [The Electron app's Notifications pane holds your choices for all your devices](#the-electron-apps-notifications-pane-holds-your-choices-for-all-your-devices)
- [The Electron app's Relay pane shows the relay, changes its address and offers to pair again](#the-electron-apps-relay-pane-shows-the-relay-changes-its-address-and-offers-to-pair-again)
- [The Electron app's Profile pane keeps your picture, your name and your id](#the-electron-apps-profile-pane-keeps-your-picture-your-name-and-your-id)
- [The Electron app's Edit bot form sets a bot's picture, name and description, which the bot stores](#the-electron-apps-edit-bot-form-sets-a-bots-picture-name-and-description-which-the-bot-stores)
- [The Electron app's Devices pane lists your devices, lets one in by a text and a code and removes devices](#the-electron-apps-devices-pane-lists-your-devices-lets-one-in-by-a-text-and-a-code-and-removes-devices)
- [The Electron app's Bots pane lists your bots, adds one, edits one and removes one](#the-electron-apps-bots-pane-lists-your-bots-adds-one-edits-one-and-removes-one)
- [The Electron app's About pane shows the versions of the app, the bots and the relays and updates a bot](#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot)

## The Electron app's Settings window lists its seven panes at the left

- Test suite: `test/desktop/settings/frame.window.ts`, `test/desktop/window/shell-late.window.ts`, `test/desktop/build.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the window as drawn with no title bar, moved by the head of the list and by a pane's header

### Details

`Settings…` at the sidebar's foot opens `General`, and `Profile…` in the menu of the person's row opens
`Profile`. In the application menu,
`Settings…` opens `General`, `Devices…` opens `Devices` and `About Pardner` opens `About`. The panes are `General`,
`Profile`, `Devices`, `Relay`, `Bots`, `Notifications` and `About`. The app has one such window: asked again while it is
open, it comes forward and shows the pane asked for. It opens 900 by 720 points, so that three bots show whole in
`Bots`, and can be resized down to 760 by 560; the size is not kept, so it opens 900 by 720 again. On a screen less
than 720 points high it opens as high as the screen, and never below 560. It has no title bar and cannot be minimised
or zoomed. Escape closes it, unless it ends a composition, answers an open question, leaves the relay address's
edit or goes back from an add or remove page of `Devices` or `Bots`. It takes the app's appearance, and it closes
when the pairing ends.

## The Electron app's General pane sets how the app looks, whether it starts at login and whether it asks before a send

- Test suite: `test/desktop/settings/general.window.ts`, `test/desktop/prefs.test.ts`, `test/desktop/handlers.test.ts`, `test/desktop/link/channels.test.ts`, `test/protocol/app-link.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: `Start at login` against macOS, on a packed build; it has not been tried yet

### Details

Each row is one choice, made at the press. The rows above the last are stored on this Mac and show what is stored,
so a write that fails leaves the choice as it was. The last row is one choice for all your devices.

| Row | Choices, the first one the default | What it changes |
|---|---|---|
| `Appearance` | `System`, `Light`, `Dark` | Every window of the app, with the menus and panels macOS draws for it |
| `Menu bar item` | `Yes`, `No` | Shows the menu bar item or removes it |
| `Start at login` | `No`, `Yes` | Whether macOS starts the app at login |
| `Ask before sending while another thread is at work in the same folder` | `Yes`, `No` | Whether a bot [holds a message](threads-and-sessions.md#same-folder-hold-a-message-to-an-idle-session-asks-send-anyway-while-another-live-session-in-the-same-folder-is-working-stop-and-a-restart-cancel-the-wait) and asks first |

With `Appearance` at `System` the app is light or dark as the Mac is, and changes with it while it runs. A Mac that has
`Light` or `Dark` stored keeps it.

`Start at login` stays `No` until you turn it on. When macOS wants your approval first, the row says `Yes`, with
`macOS waits for your approval before it starts Pardner at login: System Settings, General, Login Items & Extensions.`
under it. The row is read again when the window takes the focus.

The question before a send is kept with your sidebar's sections, which the relay carries to your devices, the iPhone
included. `Applies to all your devices.` stands under it, and the Mac app is the one place that changes it. The row
is off while this Mac is not connected or has not read your settings on the connection. With no connection it says
`Not connected. Your settings can be changed once connected.` (also while it reads again after an attempt that
failed); while it connects and reads, `Reading your settings…`,
or `Your settings from your other devices are still being read.` while some of what another device wrote cannot be read
yet. It shows `Yes` until a choice is read. A change the app did not make says why under
the row. The sections and the shared settings travel together: when two devices change them, the change the relay
receives last replaces the other, and the app says nothing about the one replaced.

## The Electron app's Notifications pane holds your choices for all your devices

- Test suite: `test/desktop/settings/general.window.ts`, `test/desktop/settings/about.window.ts`, `test/desktop/prefs.test.ts`, `test/desktop/menu-panel/engine.test.ts`, `test/desktop/versions.test.ts`, `test/protocol/arrangement.test.ts`, `test/protocol/app-link.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

`Notifications`, `Waiting for you`, `Work done`, `Checks done` and `Updates` are each `Yes` or `No`, `Yes` by default.
The last four are off while `Notifications` is `No`. `Updates` says whether the
[notification of a newer version](desktop-system.md#the-electron-app-notifies-a-newer-version-once-for-each-new-one) is shown,
on this Mac alone. The other four say which notifications are shown, of
[a request and of work done](desktop-system.md#the-electron-app-notifies-a-request-that-waits-and-work-that-has-ended) and of
[the end of a thread's checks](desktop-system.md#the-electron-app-notifies-the-end-of-a-threads-checks), and they are the same
on all your devices: `All but Updates apply to all your devices.` stands under the title.
To silence one device alone, use the notification settings of macOS or iOS.

Like the [question before a send](#the-electron-apps-general-pane-sets-how-the-app-looks-whether-it-starts-at-login-and-whether-it-asks-before-a-send), the four choices
are kept with your sidebar's sections, which the relay carries to your devices, and the Mac app is the one place that
changes them. They take no press while this Mac is not paired, not connected or has not read your settings on the
connection, and under its rows the pane says `Not connected. Your settings can be changed once connected.` with no
connection, and `Reading your settings…` or `Your settings from your other devices are still being read.` while it
connects and reads. When two devices change them, the change
the relay receives last stands, as on General.

This Mac keeps its own copy of each choice too. It goes by the shared choice it last read, and by its own copy where
none was ever made or while a newer one from another device cannot be read yet. A choice you had turned off before the
choices were shared stays off: once it has read your settings, a Mac writes `No` for each one it holds off and nobody
has chosen for all devices yet. It never writes a `Yes` you did not choose. That write is a change like any other: it
replaces what another device saved just before the relay receives it. If you turned a choice on from one Mac, the
others follow it.

When macOS refused the last notification, a line under `Notifications` says
`macOS does not allow notifications from Pardner: System Settings, Notifications.`; the pane reads this when it shows
and when its window takes the focus again, so no line shows before a first notification was tried.

## The Electron app's Relay pane shows the relay, changes its address and offers to pair again

- Test suite: `test/desktop/settings/relay.window.ts`, `test/desktop/settings/about.window.ts`, `test/desktop/updates/together.test.ts`, `test/desktop/link/pairing-address.test.ts`, `test/desktop/link/pairing-light.test.ts`, `test/desktop/updates/view.test.ts`, `test/protocol/link.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- `Address` is the address this Mac dials. `Change` opens a field on it: Return or `Save` asks for the change,
  `Cancel` or Escape leaves it. The same address changes nothing; a new one connects again with the same relay key.
- An address that does not read keeps the field open with
  `Enter host:port, with a port from 1 to 65535. No scheme, no path.`, and a change that cannot be made with
  `Pardner cannot change the address now.` Choosing another pane drops the edit.
- `State` is the connection light's word: `Connected`, `Reconnecting…`, `Not connected` or `Other relay key`.
- While the app and the relay cannot work together, [the sentence that says which to update](../setup/updating.md#what-a-release-declares)
  shows under `State`, its command as code, and a connected dot turns amber. With the relay too old, the pane leaves out
  the two lines below that name the same command: the one of a relay behind the bots, and the one of a relay row on this relay's version.
- While another key answers and no dial has reached the relay, `Pair again…` asks the question of
  [the main window's bar](desktop-sidebar.md#the-electron-app-says-when-the-relay-answers-with-another-key-and-offers-to-pair-again).
  If the Mac cannot be paired again then, the pane says `Pardner could not pair this Mac again. Try again.`
- `Relay key` is shown whole, with `Copy`. It cannot be changed here.
- `Version` shows `Version <v>`, the version the relay reported when the app asked, and nothing stored: the app asks just before the first read of
  each connection. A relay that did not answer shows `The relay does not report its version.` until a connection of the app ends outside that
  wait; an older relay closes the connection on the question, so the mark comes back with each reconnection to it.
  When a bot that carries no commit mark is on a version above the relay's, or knows of one (the highest of its newer version, else its own),
  the line ``A bot is on or can update to <version>, and the relay is on <version>. A relay is updated by hand, on the machine that runs it, with `pardner update`.`` follows, unless a relay row below, on the relay's version, already says a relay is updated by hand. No such bot, no line.
- Under it, `Version` lists the relay services that run from a bot's copy, as that bot reports them, in the order of their bots' names: the version each runs and, when a newer one is out, which, with ``A newer version is out. A relay is updated by hand, on the machine that runs it, with `pardner update`.`` A relay row has no `Update` button here or in About: no app and no bot updates a relay. With no report from the relay and none from a bot the line says the version is not known here.
- The address and the key can be selected.

## The Electron app's Profile pane keeps your picture, your name and your id

- Test suite: `test/desktop/settings/profile.window.ts`, `test/desktop/settings/profile-model.test.ts`, `test/desktop/settings/picture.test.ts`, `test/desktop/settings/picture-real.window.ts`, `test/desktop/settings/close.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the system's open panel, a file dropped from Finder, and the picture across two Macs on a real relay; none has been tried yet

### Details

- The pane has no Save button. The picture, at 48 points, is the button that opens the file panel, and an image
  dropped on its row is taken the same way. `Remove picture` shows while there is one.
- A picture is saved when it is made, and a removal at once. The name is saved when you press Return, leave the
  field, change pane, click another window or close Settings. A name that is empty, or the one already shown, is
  dropped.
- The circle, `Remove picture` and the name are off until the device has read the profile. A profile needs a name:
  a picture chosen before there is one waits for it. With no name and no picture the mark is a person symbol.
- `Your id` is your person id on this relay, shown whole, with `Copy`.
- Any image the page or macOS's `sips` reads is taken, up to 32 MB (32,000,000 bytes) with a shorter side of 16
  pixels or more. Its centre square is kept at 256 pixels and 65,536 bytes at most: a PNG, else a JPEG; a
  transparent one a PNG at a smaller side, else a JPEG on white. Your location and the file's other metadata are
  not carried.
- Under the pane: `Reading your profile…` or `Your profile from your other devices is still being read.`, and with no
  connection `Not connected. Your profile can be changed once connected.` A save or
  a picture that fails says why. When two devices change the profile, the change the relay receives last stands.
- A name or a picture the relay refuses for good says `Not saved.` with the reason. The field shows the one in force, and
  the same value can be saved again. The main window does not repeat a setting refused while Settings is open.

## The Electron app's Edit bot form sets a bot's picture, name and description, which the bot stores

- Test suite: `test/desktop/bot-card/model.test.ts`, `test/chat/relay/profile-card.test.ts`, `test/chat/relay/panel-card.test.ts`, `test/chat/relay/card.test.ts`, `test/desktop/settings/bot-form.window.ts`, `test/desktop/settings/bot-model.test.ts`, `test/desktop/settings/bot-name-rule.test.ts`, `test/desktop/settings/picture-real.window.ts`, `test/desktop/settings/close.window.ts`, `test/agent/claude/brand.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none; the form opens from `Bots`

### Details

- The form has no Save button. The name and the description are kept when you press Return, leave a field, click
  another window or close the window; Escape closes it.
- The name is 1 to 32 characters with no `@`, no hidden character, no space at either end and no `Claude Code`;
  left empty, the bot's handle shows. The description is one line of up to 120 characters. A field that breaks its
  rule says so in place of its hint, and neither field is written until it is right.
- The picture is chosen or dropped as the profile's is, saved when it is made, and fits your profile picture's
  limit (256 pixels and 65,536 bytes at most). `Remove picture` goes back to the bot's icon, else its initial.
- The bot stores all three on its machine and writes them in its profile, so your other Macs show
  them too, and your iPhone shows the name, the picture and, on [the bot's card](desktop-conversation.md#the-electron-app-opens-a-card-with-a-bots-description-from-its-name-or-picture), the description. The fields you changed go to the bot through the hidden channel the panels use, encrypted like any
  message; with the bot off, the request waits and this Mac shows your edit at once. What you had set on this Mac
  before the bot could store it is sent to the bot, and the first request the bot reads wins.
- Under the fields, `Details` holds what the card leaves out: `Version <installed>` (with `(dev <commit>)` for a
  development pack, and none until the app has read the bot's versions), the bot's short form, who added it with its
  position, and when this Mac read it. The short form tells two bots with one description apart.

## The Electron app's Devices pane lists your devices, lets one in by a text and a code and removes devices

- Test suite: `test/desktop/settings/devices.window.ts`, `test/desktop/settings/devices-model.test.ts`, `test/desktop/link/page-device-panes.window.ts`, `test/desktop/link/letting-in.test.ts`, `test/desktop/qr-code.test.ts`, `test/chat/relay/removal-stop.test.ts`, `test/core/flows/removed.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the pane as drawn, letting in a second Mac that runs the packed app, and scanning the QR code with an iPhone's camera; none has been tried yet

### Details

- The list holds your active devices, bots apart, newest first: the name in quotes, or `App`; its short form; who
  added it and its position in the log; when this Mac first read it. A hidden character in a name shows as its code
  point.
- Above the list stand an act that did not go through, a removal or an add still in progress, and
  `Pardner is still reading your devices.` while the list is unread.
- `Rename…`, on this Mac, opens the form of its name.
- `Add a device` shows a new text, with `Copy` and its QR code, and `Waiting for the new device`. A text works
  for one hour, one at a time. With the relay out of reach the page says `Your relay does not answer.`
- When a device asks to join, the page is titled `“<name>” wants to join`, says whether it is an app or a bot, and
  takes the code the new device shows. `Add` adds it, and nothing is added with another code.
- The page then reads `Adding “<name>”`, `“<name>” is added` and `“<name>” is added and connected`; for an app it
  says `It reads everything you can read.` An add that does not go through reads `“<name>” was not added`, with
  `Start again` and the reason: the log refused the entry, it could not be sent, or your devices changed
  meanwhile. An ended text reads `This text has ended`, with `Make a new one`. The page reads the same when the
  app's link process started again and no longer holds the text.
- Leaving the page ends the text. So does closing the Settings window, also when the app closes it, as at a switch
  of person.
- `Remove` opens the one confirmation: every active device but this Mac, bots too, with the clicked one ticked.
- When a bot reads a removal, it stops what came from the removed device. A prompt of that device that had not run is
  not run, and a `!command` of its own that runs is stopped. A session where something of that device still works or
  waits (a turn, a prompt the session already has, a background task, a report still to come, a scheduled job) is
  stopped and closed, the work of your other devices there included
  ([limits](../limits/sdk-background-work.md)); a session where its work is over goes on. A thread where a session
  stopped or a command was running says `Stopped: the device that started it was removed.`, and the next prompt of a
  device that stays resumes a closed session. A prompt left waiting in a session's queue is listed as not sent
  `because a device was removed`, your other devices' prompts in a session that stops included. A removal does not
  undo what the session already did. A scheduled loop
  that was running stays set and resumes with the next action that opens the thread's session, a file or a job
  the session wrote on the machine stays there, and a default of a channel that the removed device set stays. After a
  removal, send `/status` at the top of your channels to check their defaults.
- On those two pages Return presses the page's button, and Escape or `Back` returns to
  the list. A held Return presses once. In this pane and in `Bots` the second click of a double click does nothing.
- Choosing another pane ends an open text, keeps a ticked removal, and an answer still awaited reaches its page. While
  an add or a removal waits for its answer, no other add or removal can be started.

## The Electron app's Bots pane lists your bots, adds one, edits one and removes one

- Test suite: `test/desktop/settings/bots.window.ts`, `test/desktop/settings/devices-model.test.ts`, `test/desktop/link/page-device-panes.window.ts`, `test/desktop/reading/session-text.test.ts`, `test/desktop/updates/view.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the pane as drawn, and adding a bot by the text `pardner setup` asks for; neither has been tried yet

### Details

- Each active bot has a card, by name, of four lines: its name, with its mark and a dot that says `Online`, `Offline`
  or `Unknown` (in quotes while the name is only the one it gave when it was let in, as everywhere the app names such a bot, with the
  handle under a name you gave it); its
  account, or `Not seen yet`; its plan and usage, counted down each minute; and your description when you set one.
- A line more appears for each thing that needs attention, below the four, in this order: `Update <installed> to
  <newer>`, the login (`Not signed in`, `Login ends in about N days` or `Login may have ended`, in amber; a signed-out
  bot shows its plan alone, without usage), a copy that runs a relay (``Runs a relay: update it by hand with
  `pardner update`.``), and what an update says of itself (it runs, it was refused or failed, or the bot cannot be
  updated from here).
- The version, the short form, who added the bot with its position, and when this Mac read it are under `Details` in the
  `Edit bot` form.
- `Edit…` opens the `Edit bot` form over the window.
- `Add a bot` and `Remove` open the pages of the `Devices` pane in the bot's words: the text of `Add a bot` is the
  one `pardner setup` asks for on the bot's machine, and has no QR code. A half made add of one pane does
  not show in the other. Under the cards, `To add a bot, press Add a bot and run pardner setup on its machine.`
- Until the device list is read, the rows are the bots whose profile was read, with no dot, facts or buttons.

- A bot that names the `updates` panel in its profile shows `Update <installed> to <newer>` when a newer
  version is known, and an `Update` button (see [About](#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot)).
  A dev pack (a bot with a commit mark) has neither the line nor the button, and shows `Version <installed> (dev <commit>)`
  in `Details`; so does a bot with no such panel, as `Version unknown` or the version its profile states.

## The Electron app's About pane shows the versions of the app, the bots and the relays and updates a bot

- Test suite: `test/desktop/settings/about.window.ts`, `test/desktop/updates/together.test.ts`, `test/desktop/updates/answer.test.ts`, `test/desktop/updates/compat.test.ts`, `test/desktop/updates/model.test.ts`, `test/desktop/updates/view.test.ts`, `test/desktop/versions.test.ts`, `test/desktop/panels/exchange.test.ts`, `test/desktop/handlers.test.ts`, `test/desktop/update/updater.test.ts`, `test/desktop/update/swap.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: `Update` against a real bot on an older version, through its install, restart and the light turning green again, and `Update` of the app itself from a signed release, through its swap and launch; none has been tried yet

### Details

- `About` lists `This app` with its version, `Bots` with one row for each bot, by name (its version and, when a newer one
  is out, `, <newer> is out`), and `Relays` with each relay service that runs from a bot's copy, as that bot reports it,
  in the same order (its version, and the sentence above when a newer one is out; never an `Update` button).
  With no such row the pane says `Version <v>`, the version of the relay this Mac talks to, and while that is not known either,
  `No bot reports a relay that runs from its copy, so the version of the relay is not known here.`
- While the app and the relay cannot work together, `This app` also says [why, and which to update](../setup/updating.md#what-a-release-declares),
  its command as code. The app's own `Update`, the bots and the relay rows stay as they are.
- A part with no known version shows `unknown`. A development build shows its commit, `0.18.0 (dev abc1234)`, and has no
  `Update`; so does a development app, which carries the commit it was packed from (a release app carries none). An update that is outside the chat for the bot's copy shows the bot's sentence and no `Update`.
- Before `Update` is drawn, the app judges what the newer version [declares it needs](../setup/updating.md#what-a-release-declares) of the
  other parts against the versions it knows. A part that is too old turns `Update` off (the sentence is also its tooltip) and a line
  under the bot says which part to update first: ``Version <N> of the bot needs the app at <need> or later, and the app is <have>. Update the app first.``,
  or for a relay ``Version <N> of the bot needs the relay at <need> or later, and the relay is <have>. Update the relay first, by whoever runs it, by hand: `pardner update` on its machine.``
  A version the app cannot check leaves `Update` on and says ``Pardner cannot check that version <N> of the bot works with the relay: its version is not known here. The update is not blocked.``
  (or, when the declaration did not read, ``Pardner could not read what version <N> of the bot needs of the other parts. The update is not blocked.``).
  The relay's version is the one the relay reported to the app: a release that asks something of a relay that has not reported, or reports none, shows the warning and never blocks. The same lines show
  in About and in Bots.
- `Update` is the only place an update starts. It asks the bot to install the newer version the pane shows; the bot
  installs it only when that is still its newer one, else the pane says `The version shown is out of date, so nothing was installed. Look at About again: if a newer version is listed, press Update again.`
  A refusal shows the bot's sentence, whether it came as an answer to `update` or as the bot's own refusal of the request,
  cut to 2,000 characters.
- A press of `Update` reads the bot again first. With work running in it, the card of the bot in About and in Bots asks
  `Restart now?`, names each thread at work with what holds it, and offers `Restart now`, `Wait` and `Cancel` in place of
  `Update` ([what each does](../setup/updating.md#what-the-app-does-with-it)). With the bot not connected only `Cancel`
  is on, and the question goes when the version it was asked for can no longer be installed.
- While an update runs the button reads `Updating…` and is off, and a line says `Installing <version>…`,
  `Restarting on <version>…` or `The update to <version> failed.` with the bot's text. The app reads the bot again when its
  light turns green again, when a new profile with another version arrives and, while an update is followed, every
  minute for up to 35 minutes; it stops at a failure.
- A bot that is not connected keeps the last state it gave, with `This bot is not connected now.` and `What is shown is what it last said.`;
  its `Update` is off. The same holds for every bot once the main window is closed, since that window is what reads the bots:
  an `Update` pressed in Settings meanwhile shows `Pardner cannot ask this bot now: the main window is closed. Open it, then press Update again.`
  Ending a pairing forgets what was read.
- A bot whose copy also runs a relay shows the bot's own sentence (``This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.``, or the one about relay services that could not be listed) and has no `Update`, as for any other
  reason a bot cannot be updated from the app.
- A bot whose profile does not name `updates` is never asked. Its row says
  `` `pardner update` runs in a terminal on the bot's machine; this bot cannot be updated from here. ``
  A bot whose profile has not arrived yet says nothing of the kind.
- A version the bot gives that is not three numbers and an optional pre-release (at most 64 characters) makes the app
  refuse the whole answer, as for any other field that does not read, except the declaration of the newer version, which then reads as `unknown`.
- The release app (identifier `io.github.duqaxxx.pardner.desktop`) updates itself from a signed GitHub Release; `Pardner Dev` has no updater,
  deletes nothing at launch and shows no `Update` for the app. The Intel Mac has none either: the release is arm64 only, and its manifest
  ends as `No newer version of Pardner is available for this Mac.`
  Under that sentence, when a bot reports a version above the app's (the highest of its newer version from npm, else its own,
  over the bots with no commit mark), About says `A bot reports that version <N> is out, and this app is on <M>.`
  The app reads the manifest of the latest release (`app-manifest-arm64.bin`) once, at launch, but only when it carries an update key (a Mac that was offline then looks again at the next launch):
  with none it makes no request and About says `This app carries no update key, so it cannot update itself.` A request follows at most 3 redirects, each to https,
  reads at most 1 MiB and is dropped after 30 s. The manifest is opened with the carried keys before any field is read; the release
  must be for arm64 and its version above the one in the app's own `Info.plist` (compared as numbers).
- Under the app's version About says, in order: what the last try came to, `Version <N> is out. Signature verified.` (only after the signature check),
  a line from the same compatibility check as a bot's (the release declares the oldest bot and relay it works with: one that is too old turns `Update` off and the line says which part to update first; a version not known only warns),
  `The app restarts; unsent drafts and failed sends are lost.`, and one line with the first 8 digits of the id of each carried key: `Update key: <8 hex digits>.` for one, `Update keys: <8 hex digits>, <8 hex digits>.` for several, joined in one line.
  `Update` downloads the zip of that signed version (cut at the signed size, hashed as it comes, 15 minutes at most), extracts it beside the app, checks that it holds one app with the release identifier, the signed version and a signature that verifies, and
  only then removes the quarantine mark. A detached helper then waits for the app to quit, moves the running app to `.pardner-old`, moves the new one in, runs `codesign -v` on it and opens it. The old copy stays until the new app has launched once; the launch deletes it, the staging folder and the downloads.
- A try that fails ends in one line and nothing is retried by itself: `manifest` (`Pardner could not read the release information from GitHub.`), `signature`
  (`The release information is not signed by a key this app carries, so it was not trusted.`), `version`, `download` (the download did not finish or is not the signed release),
  `folder` (`Pardner cannot write next to itself in the folder it is installed in. Nothing was installed.`) and `bundle` (the downloaded app did not pass its checks); the sentences of `download`, `folder` and `bundle` end `Nothing was installed.`, those of `manifest` and `signature` do not, since a check at launch starts no update. The helper's own words are
  `blocked` (a copy left by an earlier update could not be removed), `permission` (Pardner may not replace itself in its folder) and `restored` (`The update did not install; the old version is running.`): each says the old version is running; `lost` (`The update did not install and the old version could not be put back. Install Pardner again with the copy script.`) says the contrary: the old version is not running, and the owner installs Pardner again. After a good swap
  the new app says `Updated to <version>.` once, in the launch that follows. `Update` stays on after a failure for the owner to press again.
- The bottom right of the sidebar always shows the app's version. When some bot can be updated from the app (a newer
  version, idle or its last update failed, no development pack, nothing keeping it outside the chat and no other part too old for
  it), or the app itself (a signed release is offered, its button is on and it is not installing), a dot with `Update`
  stands beside it and opens this pane. A relay never lights it: it is updated by hand. The application menu's `About Pardner` opens it too.
- The first message sent to a bot in a launch shows, over the composer, `<bot> runs pardner <version>, and <newer> is out. Update it in Settings, About.`
  when that bot can be updated ([when it goes](desktop-composer.md)). An update the check finds too old has no dot, no notification and no banner, and its sentence in About
  and Bots says why. The send is not delayed and nothing goes on the relay.
- `Notifications` has an `Updates` row for the [notification of a newer version](desktop-system.md#the-electron-app-notifies-a-newer-version-once-for-each-new-one).

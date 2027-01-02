# The iPhone app

Back to [Features](../features.md).

The app in `ios/` shows the pages of `app/pages/phone/` in a web view on an iPhone with iOS 26 or
later. Its requests, forms and pairing screens are the Electron app's own, over the same link to the
relay. Each release puts it on TestFlight for the maintainer's internal testers
([releasing the app](../releasing-the-app.md#the-iphone-app)); with a relay of your own you build it,
as `ios/README.md` in the repository says, and can put it on
[your own TestFlight](../setup/iphone-app.md). What it does not do is in
[the limits of the iPhone app](../limits/relay-chat-iphone.md).

The tests draw the pages in a Chromium window of 393 by 852 points, run the Swift shell on macOS and
drive the built app in an iOS simulator against a relay and a bot played by the tests' own agent.
The app has been used on an iPhone, but the checks below have not been run there one by one, so
each function says what is left to check.

The functions of this page:

- [The iPhone app joins your relay as an added device](#the-iphone-app-joins-your-relay-as-an-added-device)
- [The iPhone app lists your channels and sessions](#the-iphone-app-lists-your-channels-and-sessions)
- [The iPhone app shows a channel and a thread, and writes and stops there](#the-iphone-app-shows-a-channel-and-a-thread-and-writes-and-stops-there)
- [The iPhone app answers a bot's request with its card](#the-iphone-app-answers-a-bots-request-with-its-card)
- [The iPhone app starts a thread with its own model, effort and mode](#the-iphone-app-starts-a-thread-with-its-own-model-effort-and-mode)
- [The iPhone app sets up a bot in a channel and shows the channel's settings](#the-iphone-app-sets-up-a-bot-in-a-channel-and-shows-the-channels-settings)
- [The iPhone app attaches files and formats a message](#the-iphone-app-attaches-files-and-formats-a-message)
- [The iPhone app keeps your unsent drafts](#the-iphone-app-keeps-your-unsent-drafts)
- [The iPhone app adds, switches and removes persons](#the-iphone-app-adds-switches-and-removes-persons)
- [The iPhone app receives notifications](#the-iphone-app-receives-notifications)

## The iPhone app joins your relay as an added device

- Test suite: `test/desktop/phone-main.test.ts`, `test/desktop/phone-pages.test.ts`, `test/desktop/pairing/pairing.test.ts`, `test/desktop/window/phone.window.ts`, `ios/UITests/DailyFlowTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone: scan the QR code of `Add a device` and add the iPhone from the Mac by its code

### Details

- On a device already paired, Settings, Devices, `Add a device` shows a text and its QR code. The iPhone scans
  it (`Scan QR code`) or takes it pasted into `Paste the text`.
- The iPhone then shows a code, `Type this code on your other device`. The other device takes it and adds the
  iPhone. After a paste, the iPhone asks `Does your other device say “<name>” is added?` before it goes on, and
  `No` erases its keys and the text. After a scan it asks nothing. Its keys and the entry under way are on disk
  from before it shows the code.
- The iPhone cannot be the first device of a relay, and lets no other device in.
- The device keys are made in the iPhone's Secure Enclave.

## The iPhone app lists your channels and sessions

- Test suite: `test/desktop/phone-pages.test.ts`, `test/desktop/updates/together.test.ts`, `test/desktop/window/phone.window.ts`, `test/desktop/requests/sessions.window.ts`, `ios/UITests/DailyFlowTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone

### Details

- The first screen has the tiles `Waiting for you`, `Running` and `To verify`, then your sections and
  channels, each channel with its sessions that wait or run. A tile opens the sessions of every
  channel, grouped as the Electron app's board. A row there opens its thread and has no buttons.
- The sessions stand under the
  [headings and folds of the Electron app's board](desktop-requests.md#the-electron-app-lists-every-session-on-its-sessions-board):
  a tap on a heading of `To verify`, `To publish` or `Active` folds or opens it. The iPhone keeps its
  own folds, and drops them when the pairing ends. A row shows its title, what the session does or
  asks where there is something, and the time, after its bot where the heading names none. A running
  session has the arc of the Electron app's board, still while its prompt is queued or its bot is
  offline. An unread reply has its dot and a bold title.
- While the app and the relay cannot work together, the first screen says [why, and which to
  update](../setup/updating.md#what-a-release-declares), under its `Pardner` header, and a connected dot turns amber.
- A channel opens on its conversation, drawn as in the Electron app: every message, yours
  included, with its sender's picture or initial and name, and a thread's summary under it. A
  thread is drawn the same way.
- A tap on a bot's picture or name, or on its picture in a thread's summary line, opens [the card with its description](desktop-conversation.md#the-electron-app-opens-a-card-with-a-bots-description-from-its-name-or-picture),
  when it has one.
- At a launch the screen takes the app's ground colour, light or dark, and the logo and a spinner
  cover it until the list is read, or until the link
  says no read will end.
- The phone keeps [an encrypted copy of the recent conversation](desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection),
  as the Mac does, so the list and the conversation are there at a launch and with no connection. It saves once its first load
  is done, and what is new as you leave the app. Its files cannot be read while the phone is locked.
  With no connection, and channels the relay never listed, the list says `Not connected. Your channels have not been read yet.`

## The iPhone app shows a channel and a thread, and writes and stops there

- Test suite: `test/desktop/phone-keyboard.test.ts`, `test/desktop/phone-main.test.ts`, `test/desktop/phone-pages.test.ts`, `test/desktop/window/phone.window.ts`, `ios/UITests/DailyFlowTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone: the composer above the keyboard, the safe areas, the light and dark appearance, and leaving the app and coming back with a running agent's view open

### Details

- A channel's header has the Electron app's
  [status filter](desktop-conversation.md#the-electron-apps-channel-shows-the-threads-of-the-statuses-you-tick):
  `Active`, `To verify` and `To publish` are ticked at each launch, and the channel does not load its
  `Done` threads while `Done` is not ticked, unless the sessions screen or a thread you
  open from it asks for them. Such a thread does not tick its status for its channel, unlike one opened from the
  Electron app's board. The phone's [copy](desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection)
  downloads the `Done` threads of the last 90 days all the same, and a `Done` thread that gets a new message is loaded
  and stays hidden.
- A thread draws the Electron app's rows. The finished steps between two texts of a bot are
  [one summary line](replies.md#the-finished-steps-between-two-texts-of-the-bot-are-one-summary-line-read-1-file-ran-1-shell-command-with-the-icons-of-their-kinds-which-a-click-opens-into-a-row-for-each-step),
  and a tap on a step's row opens what
  [a click opens there](replies.md#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then),
  under the row. All a failed hook printed opens in a sheet.
- A step that comes from the phone's copy of the conversation alone, and the line with no connection, are
  [those of the Electron app's thread](desktop-thread.md#the-electron-apps-thread-column-lists-the-opening-message-and-the-replies-by-day).
- A tap on the step that launched an agent of one of your own bots shows the
  [agent's view](desktop-thread.md#the-electron-app-shows-an-agents-transcript-in-the-threads-place)
  in the thread's place, following the agent while it runs. `‹` goes back one level, to the agent
  that started this one and then to the thread. `Copy report` is the one button at the bottom:
  there is no `Save transcript…`. While the agent shows, the thread is not on screen and its replies
  stay unread.
- The view asks through the hidden channel the panels use, which the iPhone never makes. Until a
  Mac has made it (you opened an agent or a panel there, or sent `/status` or another word the app answers from its main window), it reads
  `Open an agent on your Mac once.`; open one
  there, go back and tap the step again. What a page that iOS ended left in that channel is deleted
  when the page next loads.
- The `ⓘ` in a thread's bar (`Session info`) shows the mode, the model, the effort, the branch and the
  context used, one on each line. The `…` (`Thread actions`) sets the thread's status and offers
  `Delete Thread…` where the Electron app does, after the same question. A status other than `Active`
  shows under the title.
- The composer sends to the channel or the thread, and takes the words typed in the Electron app
  (`/stop`, `/plan`, `!<command>` and the rest). `Session settings` changes a thread's model, effort
  and mode. `Stop` stands on the activity row above the composer.

## The iPhone app answers a bot's request with its card

- Test suite: `test/desktop/requests/card.test.ts`, `test/desktop/window/phone.window.ts`, `ios/UITests/DailyFlowTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone: allow a command and answer a question while a turn waits

### Details

A request's card stands in its thread, the same card as
[the Electron app's](desktop-requests.md#the-electron-app-answers-a-bots-request-with-a-card-of-its-type),
with buttons at least 44 points high. An answer on its way shows `Sending…`, also after you leave the
thread and come back.

The card of a [held message](threads-and-sessions.md#same-folder-hold-a-message-to-an-idle-session-asks-send-anyway-while-another-live-session-in-the-same-folder-is-working-stop-and-a-restart-cancel-the-wait)
is the exception. It has no frame or heading: one muted text,
`Another session is working in this folder: <title>. Send anyway?` (the title is left out while the app does not
know it), over `Send anyway` and `Don’t send` as text buttons. With no button to offer, `Waiting for you` stands under
the text. An ended card is one muted text too, such as `Another session is working in this folder. · Not sent`, and it
leaves the thread once the bot has taken `Send anyway`. The thread counts in `Waiting for you` as with any card.
Whether a message is held at all is
[chosen on the Mac](desktop-settings.md#the-electron-apps-general-pane-sets-how-the-app-looks-whether-it-starts-at-login-and-whether-it-asks-before-a-send).

## The iPhone app starts a thread with its own model, effort and mode

- Test suite: `test/desktop/phone-pages.test.ts`, `test/desktop/requests/start-model.test.ts`, `test/desktop/window/phone.window.ts`, `ios/UITests/DailyFlowTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone: the native pickers of the sheet

### Details

A thread is started by writing in its channel. After you mention a bot and press send, a sheet asks
the model, the effort, the mode and bypass permissions. `Send` starts the thread and
opens it. `Cancel`, or a tap above the sheet, closes it and keeps the message in the composer.

## The iPhone app sets up a bot in a channel and shows the channel's settings

- Test suite: `test/desktop/phone-pages.test.ts`, `test/desktop/requests/setup-run.test.ts`, `test/desktop/window/phone.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone: type a folder's full path, choose in the native pickers, and leave a set-up with its back button

### Details

- The first mention of a bot in a channel opens the set-up screen: the folder on the bot's machine,
  and how its new threads start. The message is sent once the bot is set up. Going back keeps it in
  the composer.
- The button at the top right of a channel opens `Channel Settings`, with each bot's folder and new
  threads' defaults, `Change…` and `Set up…`. A bare `/bind` typed in the channel opens the same
  screen.

## The iPhone app attaches files and formats a message

- Test suite: `test/desktop/phone-main.test.ts`, `test/desktop/phone-pages.test.ts`, `test/desktop/window/phone.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone: attach from the photo library, the camera and the Files picker, a file of 100 MiB and a message of three, and record a video from the menu

### Details

- Under the field, `+` and `Formatting` stand before `@` in a channel and before `Session settings`
  in a thread.
- `+` opens the system's menu. The chosen files are shown and sent as
  [the Electron app's composer does](desktop-composer.md#the-electron-apps-composer-attaches-files-and-pictures),
  with the same limits. A file's button that removes it takes a touch 44 points wide and high.
- `Formatting` shows the row of
  [the Electron app's composer](desktop-composer.md#the-electron-apps-composer-formats-your-text)
  in one line. What the row opens goes up from it, above the keyboard.

## The iPhone app keeps your unsent drafts

- Test suite: `test/desktop/phone-drafts.test.ts`, `test/desktop/phone-unsent.test.ts`, `test/desktop/window/phone.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone: write a message, end the app from the app switcher and open it again

### Details

The composer's unsent text is in one file for each person on the iPhone, unreadable while the phone
is locked and left out of the backup. A draft leaves it when sent or cleared, when the pairing ends,
or when the person is removed. A message
that waits for a bot to be set up counts as unsent.

The bytes of a file are never written. The text of a message with files, with its mention, stays in
the file until the relay holds the message or you dismiss its `Not sent.` or `Not delivered.` row. If
iOS ends the app first, or the link to the relay ends, the text comes back to the field, in front of
what you typed since, and `The attachments were not sent. Add them again.` stands over it. A draft
that held files when the app ended says the same. A message shown as `Not sent.` whose text is already
back in the field gets no such notice. If you were typing as that text came back, it goes in front of
what you typed, and a `Send` pressed at that moment sends nothing. The words stay while you type, and
go when you close them, attach a file or send.

## The iPhone app adds, switches and removes persons

- Test suite: `test/desktop/phone-persons.test.ts`, `test/desktop/persons-isolation.test.ts`, `test/desktop/window/phone.window.ts`, `ios/UITests/DailyFlowTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone with two persons: add one and pair them, switch both ways, look at the sheet with VoiceOver, remove one, and end the app during a removal

### Details

- One iPhone holds several persons, each with their own relay and pairing, and shows one of them at a time. What
  differs from having one person is in
  [Limits of the relay chat: several persons](../limits/relay-chat-persons.md).
- The picture of the person in use stands at the right of the list's header. A tap opens a sheet with every
  person, their picture and name, a check on the one in use, and `Add person…`. A person with no name read is
  `Person 2`, by number. A tap on another person switches to them.
- A person can have a second line: `Not set up`, `This iPhone was removed`, `Keys missing`,
  `Something went wrong`, or `Not removed` for a removal that did not end. A person with `Not removed` cannot be
  switched to.
- `Add person…` makes the next person, switches to them and shows the pairing's first screen. While the app holds
  another person, the pairing screens have the picture at their top, and its sheet lists the persons alone: that is
  the way back.
- With two persons or more, each row of the header's sheet has a `…` with `Remove from this iPhone…`; the sheet of a
  pairing screen has none. The app asks first: their keys and messages on this iPhone are deleted, with what was not
  sent yet; an iPhone paired with them stays in their list of devices until another of their devices removes it;
  with no other device, only their recovery key brings them back. A removal cut by the app being ended is finished at
  the next launch.
- A removal first tells the person's bots to stop notifying this iPhone, when the app can reach the relay, and waits
  until it is sent; the person is removed whatever becomes of it. Their notifications still on screen are taken away.
  The question before a removal says that notifications reading `Something is waiting` may keep arriving until another
  of their devices removes this iPhone.
- A switch loads the pages anew for the person you switch to, so that nothing the page of the person left sends
  can reach them. Drafts are kept for each person.
- The app keeps each person's name and picture in `who.json` in their folder, left out of the backup, as the
  [Electron app does](desktop-persons.md#the-electron-apps-menu-of-persons-adds-switches-and-removes-them).

## The iPhone app receives notifications

- Test suite: `test/desktop/phone-notifications.test.ts`, `test/desktop/phone-push.test.ts`, `test/desktop/phone-tap.test.ts`, `test/desktop/phone-stale.test.ts`, `test/desktop/link/push.test.ts`, `test/desktop/window/phone.window.ts`, `ios/Tests/SystemTests.swift`, `ios/Tests/NotificationTests.swift`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet on an iPhone

### Details

- Once a person is paired, iOS asks you once to let Pardner notify you.
- With the permission, each person's bots notify the phone of a request or of work done, when their relay
  holds an APNs key ([Notifications on the iPhone](../setup/relay.md#notifications-on-the-iphone)).
- A notification is encrypted on its way and written on the phone: the thread's title, the request's state and
  detail or `Done`, the bot and the channel. One the phone cannot open, as before its first unlock after a
  restart, reads `Something is waiting`.
- The key it is encrypted under is made by the iPhone, and only your devices and bots can read it. After you
  remove a device, the app makes a new one the next time you open it
  ([what that leaves open](../limits/relay-chat-iphone.md)).
- It has no buttons. A tap opens its thread, switching to the person it is for. The app first opens the
  notification's encrypted content itself, that of a `Something is waiting` one too: once you have unlocked a
  restarted phone, a tap on one that arrived before opens its thread. Content the app cannot open brings the app
  forward and leaves it where it was.
- With the app open, the notification of the thread on screen shows nothing and plays no sound; any other shows its
  banner and plays its sound. A thread with an agent's view open in its place is not on screen, and a tap on its
  notification returns to the thread.
- A request's notification is taken away once the app, in use, reads that the request no longer waits, or that its
  thread or channel is deleted. This is done for the person on screen alone. A thread deleted before the app had loaded
  that person's screens, at a launch or while another person was on screen, can leave its notification. A request
  answered elsewhere whose thread was then set to `Done`, with the app ended meanwhile, can keep its notification
  until you open the thread or clear it. A `Done` notification stays until iOS or you clear it.
- Unpairing a person, or removing this iPhone from another device, takes away that person's notifications.
- Turning notifications off in iOS Settings takes the registration back the next time you open the app, which also
  deletes the phone's notification keys.

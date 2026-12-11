# The Electron app: settings

Back to [Features](../features.md).

The Settings window of the Electron app (`desktop/pages/settings/`), with its six panes listed at the left.

The Electron app is not shipped. This window opens only on a Mac paired by the Electron app's own link.

The functions of this page:

- [The Electron app's Settings window lists its six panes at the left](#the-electron-apps-settings-window-lists-its-six-panes-at-the-left)
- [The Electron app's General pane sets how the app looks and whether it starts at login](#the-electron-apps-general-pane-sets-how-the-app-looks-and-whether-it-starts-at-login)
- [The Electron app's Notifications pane keeps which notifications this Mac wants](#the-electron-apps-notifications-pane-keeps-which-notifications-this-mac-wants)
- [The Electron app's Relay pane shows the relay, changes its address and offers to pair again](#the-electron-apps-relay-pane-shows-the-relay-changes-its-address-and-offers-to-pair-again)
- [The Electron app's Profile pane keeps your picture, your name and your id](#the-electron-apps-profile-pane-keeps-your-picture-your-name-and-your-id)
- [The Electron app's Edit bot form sets a bot's picture, name and description on this Mac](#the-electron-apps-edit-bot-form-sets-a-bots-picture-name-and-description-on-this-mac)
- [The Electron app's Devices pane lists your Macs, adds one by its pairing string and removes devices](#the-electron-apps-devices-pane-lists-your-macs-adds-one-by-its-pairing-string-and-removes-devices)
- [The Electron app's Bots pane lists your bots, adds one, edits one and removes one](#the-electron-apps-bots-pane-lists-your-bots-adds-one-edits-one-and-removes-one)

## The Electron app's Settings window lists its six panes at the left

- Test suite: `test/desktop/settings/frame.window.ts`, `test/desktop/window/shell-late.window.ts`, `test/desktop/build.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the window as drawn with no title bar, moved by the head of the list and by a pane's header

### Details

`Settings…` at the sidebar's foot opens `General`, and the person's row opens `Profile`. In the application menu,
`Settings…` opens `General` and `Devices…` opens `Devices`. The panes are `General`,
`Profile`, `Devices`, `Relay`, `Bots` and `Notifications`. The app has one such window: asked again while it is
open, it comes forward and shows the pane asked for. It is 760 by 560 points, has no title bar and cannot be
minimised. Escape closes it, unless it ends a composition, answers an open question, leaves the relay address's
edit or goes back from an add or remove page of `Devices` or `Bots`. It takes the app's appearance, and it closes
when the pairing ends.

## The Electron app's General pane sets how the app looks and whether it starts at login

- Test suite: `test/desktop/settings/general.window.ts`, `test/desktop/prefs.test.ts`, `test/desktop/handlers.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: `Start at login` against macOS, on a packed build; it has not been tried yet

### Details

Each row is one choice, stored on this Mac at the press. The row shows what is stored, so a write that fails
leaves the choice as it was.

| Row | Choices, the first one the default | What it changes |
|---|---|---|
| `Appearance` | `System`, `Light`, `Dark` | Every window of the app, with the menus and panels macOS draws for it |
| `GitHub panel` | `Yes`, `No` | Whether the [GitHub panel](desktop-github.md) is offered |
| `Menu bar item` | `Yes`, `No` | Shows the menu bar item or removes it |
| `Start at login` | `No`, `Yes` | Whether macOS starts the app at login |

With `Appearance` at `System` the app is light or dark as the Mac is, and changes with it while it runs. A Mac that has
`Light` or `Dark` stored keeps it.

`Start at login` stays `No` until you turn it on. When macOS wants your approval first, the row says `Yes`, with
`macOS waits for your approval before it starts Pardner at login: System Settings, General, Login Items & Extensions.`
under it. The row is read again when the window takes the focus.

## The Electron app's Notifications pane keeps which notifications this Mac wants

- Test suite: `test/desktop/settings/general.window.ts`, `test/desktop/prefs.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

`Notifications`, `Waiting for you` and `Work done` are each `Yes` or `No`, `Yes` by default, stored on this Mac.
The last two are off while `Notifications` is `No`. They say which
[notifications](desktop-system.md#the-electron-app-notifies-a-request-that-waits-and-work-that-has-ended) are
shown. When macOS refused the last one, a line under `Notifications` says
`macOS does not allow notifications from Pardner: System Settings, Notifications.`; the pane reads this when it shows
and when its window takes the focus again, so no line shows before a first notification was tried.

## The Electron app's Relay pane shows the relay, changes its address and offers to pair again

- Test suite: `test/desktop/settings/relay.window.ts`, `test/desktop/link/pairing-address.test.ts`, `test/desktop/link/pairing-light.test.ts`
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
- While another key answers and no dial has reached the relay, `Pair again…` asks the question of
  [the main window's bar](desktop-sidebar.md#the-electron-app-says-when-the-relay-answers-with-another-key-and-offers-to-pair-again).
  If the Mac cannot be paired again then, the pane says `Pardner could not pair this Mac again. Try again.`
- `Relay key` is shown whole, with `Copy`. It cannot be changed here.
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
- Under the pane: `Reading your profile…`, `Your profile from your other devices is still being read.` or
  `Your last change to your profile was not applied. Make it again if you still want it.` A save or a picture
  that fails says why.

## The Electron app's Edit bot form sets a bot's picture, name and description on this Mac

- Test suite: `test/desktop/settings/bot-form.window.ts`, `test/desktop/settings/bot-model.test.ts`, `test/desktop/settings/bot-name-rule.test.ts`, `test/desktop/settings/picture-real.window.ts`, `test/desktop/settings/close.window.ts`, `test/agent/claude/brand.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none; the form opens from `Bots`

### Details

- The form has no Save button. The name and the description are kept when you press Return, leave a field, click
  another window or close the window; Escape closes it.
- The name is 1 to 32 characters with no `@`, no hidden character, no space at either end and no `Claude Code`;
  left empty, the bot's handle shows. The description is one line of up to 120 characters. A field that breaks its
  rule says so in place of its hint, and neither field is written until it is right.
- The picture is chosen or dropped as the profile's is, and saved when it is made, as a PNG of 256 pixels at most.
  `Remove picture` goes back to the bot's icon, else its initial.
- All three stay on this Mac: nothing is sent to the relay or the bot.

## The Electron app's Devices pane lists your Macs, adds one by its pairing string and removes devices

- Test suite: `test/desktop/settings/devices.window.ts`, `test/desktop/settings/devices-model.test.ts`, `test/desktop/link/page-device-panes.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the pane as drawn, and adding a second Mac that runs the packed app; neither has been tried yet

### Details

- The list holds your active Macs, newest first: the name in quotes, or `App`; its short form; who added it and its
  position in the log; when this Mac first read it. A hidden character in a name shows as its code point.
- Above the list stand an act that did not go through, a removal or an add still in progress, and
  `Pardner is still reading your devices.` while the list is unread.
- `Rename…`, on this Mac, opens the form of its name.
- `Add a device` gives the relay address, the relay public key and your person id, each with `Copy`, and takes the
  new Mac's pairing string. `Check` shows the name and the short form it holds, to compare with the new Mac's screen,
  and `Add` adds it.
- `Remove` opens the one confirmation: every active device but this Mac, bots too, with the clicked one ticked. It
  says which chosen devices alone hold the keys to some earlier messages.
- On those two pages Return presses the page's button, `Check`, `Add` or `Remove`, and Escape or `Back` returns to
  the list. A held Return presses once. In this pane and in `Bots` the second click of a double click does nothing.
- Choosing another pane keeps what was typed or ticked, and an answer still awaited reaches its page. While a check, an
  add or a removal waits for its answer, no other add or removal can be started.

## The Electron app's Bots pane lists your bots, adds one, edits one and removes one

- Test suite: `test/desktop/settings/bots.window.ts`, `test/desktop/settings/devices-model.test.ts`, `test/desktop/link/page-device-panes.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the pane as drawn, and adding a bot from the string `pardner setup` prints; neither has been tried yet

### Details

- Each active bot has a row, by name: its mark with a dot that says `Online`, `Offline` or `Unknown`; its name, in
  quotes while it is only the pairing string's; the handle under a name you gave it; its account, or `Not seen yet`;
  its plan and usage, counted down each minute; your description; its short form, adder and read time.
- `Edit…` opens the `Edit bot` form over the window.
- `Add a bot` and `Remove` open the pages of the `Devices` pane in the bot's words. A half made add of one pane does
  not show in the other.
- Until the device list is read, the rows are the bots whose profile was read, with no dot, facts or buttons.

# The Electron app: several persons

Back to [Features](../features.md).

One Electron app (`desktop/`) holds several persons, each with their own relay and pairing, and shows one of
them at a time. What differs from having one person per Mac is in
[Limits of the relay chat: several persons](../limits/relay-chat-persons.md).

The functions of this page:

- [The Electron app's menu of persons adds, switches and removes them](#the-electron-apps-menu-of-persons-adds-switches-and-removes-them)
- [The Electron app keeps the persons not in use connected](#the-electron-app-keeps-the-persons-not-in-use-connected)

## The Electron app's menu of persons adds, switches and removes them

- Test suite: `test/desktop/persons-menu.test.ts`, `test/desktop/persons-rows.test.ts`, `test/desktop/app-menu.test.ts`, `test/desktop/menu-panel/engine.test.ts`, `test/desktop/window/persons-menu.window.ts`, `test/desktop/window/persons-menu-app.window.ts`, `test/desktop/window/persons-remove.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the menu's look, the system's menu under a row's `…`, the `Person` submenu as macOS draws it, VoiceOver on the menu and a switch on a real screen

### Details

- A press on the person's row, at the foot of the sidebar, opens the menu. It lists every person with their
  picture and name, a check on the one in use, and then `Add person…` and `Profile…`, which opens
  [Settings, Profile](desktop-settings.md). A person with no name read is `Person 2`, by number.
- While the menu is closed, the row has a number after the name: what waits for the persons not in use, added
  together. In the menu each of those persons has their own number.
- A person can have a second line: `Not set up`, `This Mac was removed`, `Keys missing`,
  `Something went wrong`, or `Not removed` for a removal that did not end. A press on a person not in use
  switches to them and shows the screen of their state. A person with `Not removed` cannot be switched to.
- `Add person…` makes the next person, switches to them and shows the
  [first screen](desktop-pairing.md). While the app holds another person, the pairing screens show the row at
  their foot, and its menu lists the persons alone: that is the way back. A switch is refused while a recovery
  key is on screen to be written down, and the sheet covers the row.
- With two persons or more, each row of the sidebar's menu has a `…` with `Remove from this Mac…`; the menu of a
  pairing screen has none. The app asks first: their keys and messages on this Mac are deleted, with what was not
  sent yet; a Mac paired with them stays in their list of devices until another of their devices removes it; with no
  other device, only their recovery key brings them back.
- The keyboard: the arrows, Home and End move among the entries, Return chooses, the right arrow opens a row's
  `…`, and Escape closes and gives the focus back to the row. The app's menu has the same persons under
  `Pardner`, `Person`, with `Add Person…`.
- The app keeps the name and picture (64 KB of picture at most) in `who.json` in each person's folder of its
  data folder, as that person's panel last read them while paired. It is deleted when their pairing ends or a
  recovery starts, so that nobody is shown under an earlier name. A person who cannot be read keeps the name
  last read.

## The Electron app keeps the persons not in use connected

- Test suite: `test/desktop/persons.test.ts`, `test/desktop/window/persons.window.ts`, `test/desktop/window/persons-switch.window.ts`, `test/desktop/notifications.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the notifications of two persons as macOS shows them, and a press on the other person's

### Details

- Every person's link runs, and their requests and ended work are notified as for the person in use. With two
  persons or more a notification says whose it is. A press on it switches to them and opens the thread; a button
  that answers from the notification answers with no switch.
- A switch replaces the main window. The thread windows of the person left close, and open again, with no
  question, when you return to them. Their drafts are kept.
- The menu bar item, the app's menu and the secure keyboard entry follow the person in use. The notification
  settings are each person's; the appearance, the column widths, the menu bar item and the GitHub switch are
  common to all.
- A new version of a bot of a person not in use is shown when you next switch to them.

# The Electron app: the sidebar and the window

Back to [Features](../features.md).

The main window of the Electron app (`desktop/`): its sidebar with the channels and sections, the New channel
and Rename forms, the Channel Settings window, and what stands over the window (the start cover and the other-key bar).

The Electron app is not shipped. A Mac that starts it shows [the pairing screens](desktop-pairing.md), and what this page
describes appears only once that Mac is paired by the Electron app's own link. A chosen channel shows its
[conversation](desktop-conversation.md), and `Delete Channel…` asks before it deletes. A thread opens in
[the thread column](desktop-thread.md), which also describes the usage boxes at the sidebar's foot. The `Sessions`
entry above the channels opens [the sessions board](desktop-requests.md#the-electron-app-lists-every-session-on-its-sessions-board).
`Your profile` and `Settings…` open [the settings window](desktop-settings.md).

The functions of this page:

- [The Electron app's sidebar lists the channels, with the threads waiting in each and the person's row](#the-electron-apps-sidebar-lists-the-channels-with-the-threads-waiting-in-each-and-the-persons-row)
- [The Electron app's sidebar shows the connection light](#the-electron-apps-sidebar-shows-the-connection-light)
- [The Electron app's sections nest, fold and are renamed, removed and filled from menus and by a drag](#the-electron-apps-sections-nest-fold-and-are-renamed-removed-and-filled-from-menus-and-by-a-drag)
- [The Electron app makes and renames a channel in a window of its own](#the-electron-app-makes-and-renames-a-channel-in-a-window-of-its-own)
- [The Electron app's Channel Settings window lists the bots set up in a channel](#the-electron-apps-channel-settings-window-lists-the-bots-set-up-in-a-channel)
- [The Electron app covers its window until the first read ends](#the-electron-app-covers-its-window-until-the-first-read-ends)
- [The Electron app says when the relay answers with another key and offers to pair again](#the-electron-app-says-when-the-relay-answers-with-another-key-and-offers-to-pair-again)
- [The Electron app's main window has no title bar and keeps its column widths, folds and appearance](#the-electron-apps-main-window-has-no-title-bar-and-keeps-its-column-widths-folds-and-appearance)

## The Electron app's sidebar lists the channels, with the threads waiting in each and the person's row

- Test suite: `test/desktop/sidebar/tree.test.ts`, `test/desktop/sidebar/selection.test.ts`, `test/desktop/window/sidebar.window.ts`, `test/desktop/window/sidebar-keys.window.ts`, `test/desktop/window/sidebar-avatar.window.ts`, `test/desktop/window/sidebar-hostile.window.ts`, `test/desktop/window/shell.window.ts`, `test/desktop/sidebar/scenes/scenes.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A channel no section holds stands under `CHANNELS`. A row shows the channel's name, else the first 8 hex digits
  of its id, and a count when threads in it wait for the person.
- The channel on screen is the one chosen, else the one with the lowest id. A deletion of the chosen one moves the
  choice to the one above; a reconnection does not move it.
- The list is one tab stop: the arrows, Home and End move among its rows and headers.
- With no channel the window says `No channels yet`, with what to do next once the device list is read
  and no channel is being made.
- The row at the foot shows the person's picture and name, or `Set your name`. A picture is drawn only when it is
  a PNG or a JPEG, and every name reaches the page as text.
- The bottom right of the foot shows the app's version. When a bot, or the app itself, can be updated from the app, a dot with `Update` stands beside it
  and opens [Settings, About](desktop-settings.md#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot).
- A test draws 1,000 channels in 64 sections in under 3 s, a limit with room for a slow CI runner (61 to 158 ms on an Apple silicon Mac with Electron 45.6.1, 2026-12-08).

## The Electron app's sidebar shows the connection light

- Test suite: `test/desktop/sidebar/light.test.ts`, `test/desktop/window/sidebar.window.ts`, `test/desktop/window/shell.window.ts`, `test/desktop/window/shell-late.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

The dot beside `Pardner` takes its word from `link:light` (with a sentence after it when the app and the relay cannot work together, which no rule says today): `Connected`, `Reconnecting…` (also before the first
event), `Not connected` or `Other relay key`. When the link's process ends and is started again, a paired
window keeps its frame, with no cover, and the dot at `Reconnecting…`; the channel list empties and the window
says `No channels yet` until the new connection has read the channels again.

## The Electron app's sections nest, fold and are renamed, removed and filled from menus and by a drag

- Test suite: `test/desktop/sidebar/acts.test.ts`, `test/desktop/sidebar/menus.test.ts`, `test/desktop/sidebar/drag-rules.test.ts`, `test/desktop/window/sidebar-menus.window.ts`, `test/desktop/window/sidebar-field.window.ts`, `test/desktop/window/sidebar-drag.window.ts`, `test/desktop/sidebar/scenes/scenes.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: a drag of a channel over a list longer than the window, which scrolls at its edges

## The Electron app makes and renames a channel in a window of its own

- Test suite: `test/desktop/form/name-rule.test.ts`, `test/desktop/form/sentences.test.ts`, `test/desktop/form/new-channel.window.ts`, `test/desktop/form/rename.window.ts`, `test/desktop/requests/form-window.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

`New Channel…` under the `+` opens a window with the name alone, which is written as you type it (lower
case, `-` for spaces, at most 80 characters), with a warning when another channel has that name. A new channel shows
as `Creating…` in the sidebar until the app has read it back, then by its name. `Rename…` on a
channel opens the same kind of window with `Save`. The app has one such window at a time:
a form asked while one is open brings it forward and is dropped, except the set-up of a channel whose
[Channel Settings](#the-electron-apps-channel-settings-window-lists-the-bots-set-up-in-a-channel) are open, which takes
their place (`docs/features/desktop-requests.md`).

## The Electron app's Channel Settings window lists the bots set up in a channel

- Test suite: `test/desktop/settings/channel-panel.window.ts`, `test/desktop/settings/channel-model.test.ts`, `test/desktop/requests/setup-window.test.ts`, `test/desktop/window/windows.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none; it has not been tried against a real bot

### Details

`Channel Settings…`, in the menu of a channel's row or of the channel's header, opens a window 540 points wide. It is
the app's one form window, so while another form is open that one comes forward instead.

- A card for each bot that has a folder in the channel, in the order of their names: `Folder` (the full path, a hidden
  character shown as its number) and `Starts` (the model, the effort and the mode new threads start with, or
  `not known yet`).
- A red line under them says why the bot cannot use the folder, or `No folder` once the bot removed it.
- `Change…` opens the bot's set-up window in this window's place. It is off for a bot removed from your devices, whose
  card stays, in a channel the link stopped sending in, and until the device list is read.
- With no card the window says `No bot is set up here. Mention one in the channel to set it up.`

## The Electron app covers its window until the first read ends

- Test suite: `test/desktop/reading/history.test.ts`, `test/desktop/reading/store.test.ts`, `test/desktop/window/shell.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the cover as drawn and its fade, at the start of a paired Mac

### Details

Once paired, the logo and a spinner cover the whole window until the first page of the channel shown is answered,
or the start is read and there is no channel, or no read will end. It fades in 0.2 s and does not come back while
the page lives; a page that is loaded again covers itself again.

## The Electron app says when the relay answers with another key and offers to pair again

- Test suite: `test/desktop/sidebar/light.test.ts`, `test/desktop/window/shell.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

While the light is `Other relay key` and no dial has reached the relay, a bar over the window says
`Your relay answered with another key`. `Pair again…` asks `Pair this Mac again?` with Cancel as the default;
`Pair Again` erases this Mac's keys, its pairing and the messages it has not sent.

## The Electron app's main window has no title bar and keeps its column widths, folds and appearance

- Test suite: `test/desktop/sidebar/shell-state.test.ts`, `test/desktop/window/shell.window.ts`, `test/desktop/window/shell-late.window.ts`, `test/desktop/window/frame.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the sidebar's header and the strip over the conversation move the window and a double click on them zooms it; the traffic lights stand clear of the logo; Light and Dark as drawn

### Details

The sidebar's width and the folded sections are kept on this Mac and never sent. The right column is closed
while there is nothing in it. A drag of the divider sizes the sidebar from 200 to 360 points, and a double click on
it gives 248 again; the conversation keeps at least 420.

The pointer is a hand over everything that can be clicked (buttons, links, rows, tabs, menu items, pickers and
checkboxes). A disabled control keeps the arrow and a text field the text cursor.

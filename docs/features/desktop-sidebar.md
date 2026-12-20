# The Electron app: the sidebar and the window

Back to [Features](../features.md).

The main window of the Electron app (`desktop/`): its sidebar with the channels and sections, the New channel
and Rename forms, the Channel Settings window, and what stands over the window (the start cover and the other-key bar).
The bar across the top of the window holds the logo, the connection light and the search field, which
[the message search](desktop-search.md) describes.

A Mac that starts the Electron app shows [the pairing screens](desktop-pairing.md), and what this page
describes appears only once that Mac is paired by the Electron app's own link. A chosen channel shows its
[conversation](desktop-conversation.md), and `Delete Channel…` asks before it deletes. A thread opens in
[the thread column](desktop-thread.md), which also describes the usage boxes at the sidebar's foot. The `Sessions`
entry above the channels opens [the sessions board](desktop-requests.md#the-electron-app-lists-every-session-on-its-sessions-board).
`Your profile` and `Settings…` open [the settings window](desktop-settings.md).

The functions of this page:

- [The Electron app's sidebar lists the channels, with the threads waiting in each and the person's row](#the-electron-apps-sidebar-lists-the-channels-with-the-threads-waiting-in-each-and-the-persons-row)
- [The Electron app's top bar shows the connection light](#the-electron-apps-top-bar-shows-the-connection-light)
- [The Electron app's sections nest, fold and are renamed, removed and filled from menus and by a drag](#the-electron-apps-sections-nest-fold-and-are-renamed-removed-and-filled-from-menus-and-by-a-drag)
- [The Electron app makes and renames a channel in a window of its own](#the-electron-app-makes-and-renames-a-channel-in-a-window-of-its-own)
- [The Electron app's Channel Settings window lists the bots set up in a channel](#the-electron-apps-channel-settings-window-lists-the-bots-set-up-in-a-channel)
- [The Electron app covers its window until the first read ends](#the-electron-app-covers-its-window-until-the-first-read-ends)
- [The Electron app says when the relay answers with another key and offers to pair again](#the-electron-app-says-when-the-relay-answers-with-another-key-and-offers-to-pair-again)
- [The Electron app's main window has no title bar and keeps its column widths and appearance](#the-electron-apps-main-window-has-no-title-bar-and-keeps-its-column-widths-and-appearance)

## The Electron app's sidebar lists the channels, with the threads waiting in each and the person's row

- Test suite: `test/desktop/sidebar/tree.test.ts`, `test/desktop/sidebar/selection.test.ts`, `test/desktop/sidebar/choice.test.ts`, `test/desktop/window/sidebar.window.ts`, `test/desktop/window/sidebar-keys.window.ts`, `test/desktop/window/sidebar-avatar.window.ts`, `test/desktop/window/sidebar-hostile.window.ts`, `test/desktop/window/shell.window.ts`, `test/desktop/sidebar/scenes/scenes.window.ts`, `test/desktop/requests/board.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

- A channel no section holds stands under `CHANNELS`. A row shows the channel's name, else the first 8 hex digits
  of its id, and a count when threads in it wait for the person.
- A dot stands on a channel that holds a session with a reply you have not read, and on a closed section that hides
  such a channel. It counts what the [sessions board](desktop-requests.md) marks unread, a session its list has yet to
  show included: an ended session, on this Mac, until you open its thread. A reply of a session still running or waiting, or set `Done`,
  lights no dot.
- The channel on screen is the one chosen, else the one with the lowest id. A deletion of the chosen one moves the
  choice to the one above; a reconnection does not move it.
- A launch opens on the [sessions board](desktop-requests.md). A window opened on a channel or a thread, by the menu bar
  panel or a notification, shows that instead, and with no channel the window says `No channels yet`.
- The channel you last had on screen on this Mac is stored as one id in the app's settings file, with the column
  widths, and each Mac has its own. A launch reads it behind the board: the start cover waits for that channel's first
  page, or for the first page of the one with the lowest id when the pairing no longer holds it or the settings are not
  read in time.
- The list is one tab stop: the arrows, Home and End move among its rows and headers.
- A channel's row is 26 points high with 2 points between rows. A section's header is 24 points high with 2 points
  under it. A subsection starts 2 points under what precedes it, and a top-level section 8 points under the one before.
- With no channel the window says `No channels yet`, with what to do next once the device list is read
  and no channel is being made.
- The row at the foot shows the person's picture and name, or `Set your name`. A picture is drawn only when it is
  a PNG or a JPEG, and every name reaches the page as text.
- The bottom right of the foot shows the app's version, and the commit of a development app, `0.19.0 (dev abc1234)`.
  When a bot, or the app itself, can be updated from the app, a dot with `Update` stands beside it
  and opens [Settings, About](desktop-settings.md#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot).
- A test draws 1,000 channels in 64 sections in under 3 s, a limit with room for a slow CI runner (61 to 158 ms on an Apple silicon Mac with Electron 45.6.1, 2026-12-08).

## The Electron app's top bar shows the connection light

- Test suite: `test/desktop/sidebar/light.test.ts`, `test/desktop/window/bar.window.ts`, `test/desktop/window/shell.window.ts`, `test/desktop/window/shell-late.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: none

### Details

The dot beside `Pardner` in the top bar takes its word from `link:light` (with a sentence after it when the app and the relay cannot work together, which no rule says today): `Connected`, `Reconnecting…` (also before the first
event), `Not connected` or `Other relay key`. When the link's process ends and is started again, a paired
window keeps its frame, with no cover, and the dot at `Reconnecting…`; the channel list empties and the window
says `No channels yet` until the new connection has read the channels again.

## The Electron app's sections nest, fold and are renamed, removed and filled from menus and by a drag

- Test suite: `test/desktop/sidebar/acts.test.ts`, `test/desktop/sidebar/menus.test.ts`, `test/desktop/sidebar/drag-rules.test.ts`, `test/desktop/window/sidebar-menus.window.ts`, `test/desktop/window/sidebar-field.window.ts`, `test/desktop/window/sidebar-drag.window.ts`, `test/desktop/sidebar/scenes/scenes.window.ts`, `test/desktop/window/sidebar.window.ts`, `test/desktop/window/shell.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: a drag of a channel over a list longer than the window, which scrolls at its edges

### Details

Every section is closed when the app's window opens, subsections included, with the count of the sessions waiting
inside it on its header. A section you open stays open until the window is closed or reloaded, and the next window
starts with all of them closed. A section you make opens as it appears; one made on another Mac appears closed. A
channel you move into a closed section, from its menu or by a drop on the section's header, opens that section and
the closed sections above it. The channel on screen does the same: when you reach it from the sessions board, `Go to…`,
a search result, a notification or the menu bar panel, or when it changes section, the sections above its row open and
the row scrolls into view. A section you close by hand under that channel stays closed, and a section opened this way
stays open. A move of any other channel made on another Mac opens nothing.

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

- Test suite: `test/desktop/settings/channel-panel.window.ts`, `test/desktop/settings/channel-model.test.ts`, `test/desktop/requests/setup-window.test.ts`, `test/desktop/requests/setup-model.test.ts`, `test/desktop/requests/setup-run.test.ts`, `test/desktop/requests/setup-page.window.ts`, `test/desktop/window/windows.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: `Set up…` in a new channel against a real bot has not been tried; the rest has not been tried against a real bot either

### Details

`Channel Settings…`, in the menu of a channel's row or of the channel's header, opens a window 680 points wide. It is
the app's one form window, so while another form is open that one comes forward instead. The `Send Message` window has
a place of its own.

- A card for each bot that has a folder in the channel, in the order of their names: `Folder` (the full path, a hidden
  character shown as its number) and `New threads` (what new threads start with in the words and the order of a thread's data: the mode mark, which is
  `⏸ plan mode on`, `⚡ bypass permissions on` or `⏸ plan mode on, then ⚡ bypass permissions on` and is left out for the default mode, then the model, `advisor` and its
  model while one is set, and `effort` with its level, for example `⏸ plan mode on · Opus 5.5 · effort high`, each in bold as the model of a thread's data is; `not known yet` until the bot has said).
- A red line under them says why the bot cannot use the folder, or `No folder` once the bot removed it.
- Under the cards, one line in the brand's colour, two points larger than the foot's: `Threads already open keep what they
  use.` A change of what new threads start with does not reach a thread that is already open, whose own header keeps what it
  started with. The foot below says only `Mention another bot in the channel to add it.`
- The same sentence ends the bot's `Change…` window beside its `Save` button, in the same size and colour; the other notes there stay in small grey.
- `Change…` opens the bot's set-up window in this window's place. It is off for a bot removed from your devices, whose
  card stays, in a channel the link stopped sending in, and until the device list is read.
- A row under `Not set up here` for each of your active bots of this release that has no folder in the channel, in the
  order of their names, with `Set up…`. It opens that bot's set-up window in this window's place, with `Set up` as its
  button and no message to send; a bot sends its set-up from there as it does after a first mention, and the window
  closes when it is done. It is off in a channel the link stopped sending in and until the device list is read. A bot
  of an older release has no folder list to choose from and is not offered.
- The set-up window's pickers under `New threads start with` are `Model`, `Effort`, `Advisor`, `Mode` and `Bypass permissions`. `Advisor` offers
  `Off` and the bot's models without the list's `default` entry, and shows `Off` when the bot's defaults name none. A line
  under it says that each consultation is billed at the advisor model's rates and reads the whole conversation again, and
  that an advisor that ranks below the session's model is not attached. The button sends `/advisor <model>` or
  `/advisor off` when the advisor differs from the defaults the bot reported, so a change of a set-up can turn it off;
  while the bot has reported no defaults it sends `/advisor <model>` for a picked model and nothing for `Off`.
- `Mode` (`Default` or `Plan`) and `Bypass permissions` (`Off` or `On`) are picked separately. `Plan` with `On` starts new threads in
  plan mode, and a thread runs in bypass once you approve its plan. A line under the two says what the pair does, and
  while `Plan` is picked a second one says what can still run during the plan. For `Plan` with `On` the button sends
  `/plan on` before `/bypass on`, so a set-up that stops between the two leaves no default of bypass without plan; if the
  bot's answer does not hold both, the button sends `/plan on` again and the window says
  `Update <bot> to combine Plan and Bypass permissions`. For the other choices it sends the `/bypass` word before the `/plan` word, and
  repeats `/plan on` after a `/bypass` word when `Plan` is picked, because a bot from before the two switches takes a
  `/bypass` word as a choice of the whole mode. While the bot has reported no defaults it sends both words.
- `Bots in this channel` heads the cards and is not drawn when there is none.
- With no card and no row the window says `No bot is set up here. Mention one in the channel to set it up.`; with a row
  and no card, `No bot is set up here yet. Set one up from the list, or mention it in the channel.`

## The Electron app covers its window until the first read ends

- Test suite: `test/desktop/reading/history.test.ts`, `test/desktop/reading/store.test.ts`, `test/desktop/window/shell.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the cover as drawn and its fade, at the start of a paired Mac

### Details

Once paired, the logo and a spinner cover the whole window until the first page of the channel shown is answered and
every thread that is not `Done` has arrived, or the start is read and there is no channel, or no read will end. A thread
the relay refuses to send does not hold the cover: its channel keeps a spinner in place of its counts. A relay that accepts a
request for the first page or for a thread's messages and never answers it does hold the cover. It fades in 0.2 s and does not come back while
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

## The Electron app's main window has no title bar and keeps its column widths and appearance

- Test suite: `test/desktop/sidebar/shell-state.test.ts`, `test/desktop/window/shell.window.ts`, `test/desktop/window/shell-late.window.ts`, `test/desktop/window/frame.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the bar's empty part and the strip over the conversation move the window and a double click on them zooms it; the logo, `Pardner` and the dot do not move it; the traffic lights stand clear of the logo; Light and Dark as drawn

### Details

The sidebar's width is kept on this Mac and never sent. The right column is closed
while there is nothing in it. A drag of the divider sizes the sidebar from 200 to 360 points, and a double click on
it gives 248 again; the conversation keeps at least 420.

The pointer is a hand over everything that can be clicked (buttons, links, rows, tabs, menu items, pickers and
checkboxes). A disabled control keeps the arrow and a text field the text cursor.

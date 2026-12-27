# The Electron app: the system

Back to [Features](../features.md).

What the Electron app does with macOS: the item in the menu bar (`desktop/main/os/`), the panel under it
(`app/pages/menu-panel/`), the notifications, the application menu and the places of its windows. What they do
not do is in [Limits of the relay chat: the app's menus, windows and notifications](../limits/relay-chat-system.md).

Rows and notifications appear only once a Mac is [paired](desktop-pairing.md) by the
Electron app's own link.

The functions of this page:

- [The Electron app's menu bar item shows whether a session waits or runs](#the-electron-apps-menu-bar-item-shows-whether-a-session-waits-or-runs)
- [The Electron app's menu bar panel lists the sessions that wait and run](#the-electron-apps-menu-bar-panel-lists-the-sessions-that-wait-and-run)
- [The Electron app notifies a request that waits and work that has ended](#the-electron-app-notifies-a-request-that-waits-and-work-that-has-ended)
- [The Electron app notifies the end of a thread's checks](#the-electron-app-notifies-the-end-of-a-threads-checks)
- [The Electron app notifies a newer version once for each new one](#the-electron-app-notifies-a-newer-version-once-for-each-new-one)
- [The Electron app has an application menu of its own](#the-electron-app-has-an-application-menu-of-its-own)
- [The Electron app's windows open on the main window's screen](#the-electron-apps-windows-open-on-the-main-windows-screen)

## The Electron app's menu bar item shows whether a session waits or runs

- Test suite: `test/desktop/window/menu-bar.window.ts`, `test/desktop/window/menu-bar-images.window.ts`, `test/desktop/menu-bar-look.test.ts`, `test/desktop/menu-panel/panel.test.ts`, `test/desktop/menu-panel/engine.test.ts`, `test/desktop/gate.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the item on a real menu bar, in its light and dark looks, whether it changes at once when the Mac's appearance changes with another app in front, and the panel over a full screen app, and whether the arc turns again after a screen lock with a session working; none has been tried yet

### Details

| The item | When |
|---|---|
| The mascot dimmed | The Mac is not paired, or the link is unreached, refused for another key or ended; also before the panel's first reading |
| The mascot | Paired, with nothing waiting or running. A link that is reconnecting keeps the state of what the app holds |
| A turning amber arc | A session works and none waits for you. It turns once a second |
| An amber dot | Only queued prompts, or sessions of a bot that is offline, run, and none waits for you |
| A red dot and a number | The number of sessions that wait for you, as the panel lists them |

While a thread is still on its way to the app, the item keeps its last state: at the app's start, the dimmed mascot.
The panel shows a spinner in place of its numbers meanwhile.

- `Menu bar item` in [Settings](desktop-settings.md), General, shows or removes it. It is `Yes` by default.
- The mascot beside a dot or the arc is black or white by the Mac's appearance, also when `Appearance` differs from
  it. The app reads the Mac's appearance each time it draws the item.
- The arc stands still while the Mac is locked or asleep, and while Reduce Motion is on.
- Closing the main window leaves the app running and closes every
  [thread window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) with it. When the main window
  shows again, the app asks whether [those open again](desktop-thread-restore.md), unless a thread window opened in between; a quit before the answer
  saves them for the next start. A click on the Dock's icon, a second launch, a row of the panel,
  `Open Pardner` and a press on a notification show it again. A row or a notification of a thread with
  [its own window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) raises that window instead.
- When the Mac stops being paired while the main window is closed, the window is shown.

## The Electron app's menu bar panel lists the sessions that wait and run

- Test suite: `test/desktop/menu-panel/page.window.ts`, `test/desktop/menu-panel/peek.window.ts`, `test/desktop/menu-panel/panel.test.ts`, `test/desktop/window/menu-bar.window.ts`, `test/desktop/conversation/app.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the pointing hand while another app is in front, and a second click on the item while the panel is open; neither has been tried yet. The popover of a row whose title is cut, with a real mouse on the real panel: the look of its text over the title, in both themes; none has been tried yet

### Details

- A click on the item opens the panel under it; a second click, Escape with no card focused, a click elsewhere, or a
  press that opens a window closes it.
- The panel is 290 points wide. Its head says `Pardner` and, on a line under it, how many sessions wait and run. Under
  the head are the rows of the [sessions board](desktop-requests.md) in `Waiting for you` and `Running`, and the usage
  boxes, all in the colours of the app's sidebar. As on the board, a session that waits for you is marked in red and the
  turning arc of a running one is amber. The list scrolls past 440 points.
- A row is three lines, in text a point smaller than the board's: the title with the time, the channel and the bot
  with `Stop` at the right, and what the session does or asks across the whole line, which stays empty when there is nothing.
  The time of a row that waits or is queued is a time of day, as on the board.
- A row with a request to approve answers with `Allow` or `Deny`, `Run` or `Don’t run`, on a last line, with `Stop`
  after them; where the row says what it leaves out of a command or a file, those take a line more. Every row has `Stop`, except a running one whose bot is offline, which says `Bot offline` as on the board.
  A press on a command shows the whole card in the row. As on the board, a row says what of the request it does not
  show, and its answers are off for half a second after the waiting rows change (see
  [the sessions board](desktop-requests.md#a-sessions-row-on-the-electron-apps-board-opens-its-thread-and-answers-an-approval)).
  A press on the row opens its thread in the main window, or raises the thread's
  [own window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) when it has one.
- A row that cuts its title shows the whole title, and nothing else, in a popover after the pointer has been on it for a
  moment (about 0.4 seconds). It opens over the title itself, its text starting where the row's title text starts, ending at
  the title's right edge and no further, so a cut title looks as if it grows downward in place. The title stops after three lines, and the
  popover can cover the row's place and step lines while it is open. Nothing opens for a row whose title is whole, even when
  its place line or its step is cut, while the row's own
  card is open, or after a press, and the popover closes when the pointer leaves the row, when it enters another row, on a
  press, and when the panel loses the keyboard. It only shows text: a press goes through it to what is under it, and it has
  no button.
- A press on the channel's name in a row also leaves the sessions board and scrolls the channel to the message that
  started the session. A window that has not read that message yet scrolls when it has, unless you press a key, click
  or scroll in it first, as you do to load older messages.
- The foot has `Open Pardner` and `Settings…`, which is off unless the Mac is paired.
- On a Mac that is not paired the panel says `Pardner is not ready on this Mac. Open Pardner to see why.`, and while
  the link starts `Pardner is starting.`.

## The Electron app notifies a request that waits and work that has ended

- Test suite: `test/desktop/window/notifications.window.ts`, `test/desktop/menu-panel/notifier.test.ts`, `test/desktop/menu-panel/plan.test.ts`, `test/desktop/menu-panel/page.window.ts`, `test/desktop/gate.test.ts`, `test/desktop/link/page-notification.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: with real notifications, how macOS draws the banner and its buttons; `Allow` while another app is in front; a button on the locked screen after the lock command, sleep and the lid; what is left after a quit. None of this has been tried on the app yet

### Details

| | A request that waits | Work that ended |
|---|---|---|
| Title | The session's title | The session's title |
| Subtitle | What it asks, the bot and the channel, as `Needs approval · <bot> · #<channel>` | The bot and the channel |
| Body | The tool and its command or file (with what else the request holds said before a command or a file, and after a tool's name that stands alone), the command, the first question, or the session that holds the folder | `Done`, with the time from the turn's start to the bot's last reply when the bot says when the turn began |
| Buttons | `Allow` and `Deny`, `Run` and `Don’t run`, or `Send anyway` and `Don’t send`; none for the other requests | None |

- A request is notified when it reaches the app while the app runs, one written while the connection was down
  included. What is already there at a start of the app, after `Retry`, a change of the relay's address or a restart of the
  link process raises nothing.
- A word of the bot (`/model`, `/effort`, `/advisor`, `/plan`, `/bypass-permissions`, `/status` and the rest)
  notifies no `Work done`: no work of the agent ends with its answer. Neither do `/context`, `/usage` (also as
  `/cost` or `/stats`) and `/compact`, which report on the session or compact it. Any other command of the agent's
  own, a skill among them, does, and so does a `!command` you run, whose output the agent answers. One you decline
  with `Don’t run` notifies none.
- `Work done` comes at the answer, also for a turn that ran while the Mac was disconnected and whose answer the app
  only reads afterwards. A session that was waiting for you and was answered elsewhere notifies nothing. When a background task outlives the turn, it waits for the message with which the bot
  closes the work after the task's report, and none comes if the bot never writes that message
  (see [the thread](desktop-thread.md)).
- A request's notification is removed once the request no longer waits, and when the Mac stops being paired. `Work
  done` stays until you clear it, you remove its person or the app quits.
- A press on the notification brings the app forward on the thread.
- A button answers the request from the notification, with nothing coming to the front, only when the app knows the Mac
  is unlocked and the link is connected. At any other time it opens the thread and sends nothing. The app knows the Mac
  is unlocked after an unlock, or after a click or a key in one of its windows.
- An answer that is not sent or not delivered, and a reply the bot refuses, raise the notification again.
- `Notifications`, `Waiting for you`, `Work done`, `Checks done` and `Updates` in [Settings](desktop-settings.md),
  Notifications, say what is notified. With `Notifications` on, macOS is asked for the permission when the app starts;
  with it off, at the first notification after you turn it on.
- A request's notification that an app which crashed left behind is taken up at the start with `Notifications` on, and
  else at the first notification, so that unpairing removes it.

## The Electron app notifies the end of a thread's checks

- Test suite: `test/desktop/menu-panel/checks.test.ts`, `test/desktop/menu-panel/notifier.test.ts`, `test/desktop/window/notifications.window.ts`, `test/desktop/settings/general.window.ts`, `test/core/work/thread-git.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: in a thread, ask the bot to push to a pull request and to end its turn without waiting for the checks; after `Work done`, a second notification comes when the checks end, and a press on it opens the thread

### Details

- The pull requests are the thread's own, those it opened or that hold one of its commits, as its
  [Git view](desktop-thread-git.md) lists them. One it only commented on or reviewed notifies nothing.
- A pull request closed without a merge notifies nothing. A merged one is still notified: under auto-merge the merge
  comes as its checks pass.
- The notification has the session's title, the bot and the channel, and `Pull request #42 checks passed` or
  `Pull request #42, 2 checks failed`, in the code host's own word and sign. A press opens the thread.
- It comes when the checks are there and none is pending, on a head commit the app had seen with checks pending or with
  none yet, or had seen passed and now reads as failed. A check that fails while others still run notifies nothing
  before the end.
- One head of a pull request is notified of each outcome at most once, also when two threads hold it or its checks are
  run again. A new push makes a new head, which is notified again.
- A head whose checks had passed, whether that was notified or not, and are then read as failed is notified as
  failed, unless one of the two cases below holds, or the failure ended before the pass that was notified, which
  a second thread holding the head can read late. After a failure has been notified the head says nothing more, also
  when its checks are run again and pass.
- Checks that end while the thread is running are left to the session: nothing comes then, nor when the thread stops.
  A session counts as running also while the bot works on the thread in the background.
- Checks that ended no later than the bot's newest answer or message in the thread are left to the session too. The
  bot says when the checks of a head ended, and the app compares that time with the time of the thread's last answer.
  Its own messages of the same kind count, such as the answer to `/status` or `/help` and the resume line. With a bot
  that does not say the time, this does not apply.
- For two hours after a push, an open, a reopen or a ready-for-review made in the thread, the bot reads GitHub once a
  minute while checks are pending, and after that every ten minutes. A session that waited for them has usually
  answered by the next read: only `Work done` comes then.
- What the app has seen is kept in memory. Checks that ended while the app was closed are not notified. Nor are those
  that ended while the app did not hold the thread, such as one marked `Done` and let go: opening it later notifies
  nothing for them.
- The iPhone app gives no such notification. `Checks done` in Settings, Notifications, turns it off.

## The Electron app notifies a newer version once for each new one

- Test suite: `test/desktop/versions.test.ts`, `test/desktop/prefs.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the banner as macOS draws it, and a press on it opening Settings, About; neither has been tried yet

### Details

- When a bot has a newer version it can be updated to, one notification says `Update available`, with
  `A newer version is out: <version>. Open About in Settings to update.` (`Newer versions are out: <a>, <b>.` for
  more than one). A press on it brings the app forward on [About](desktop-settings.md#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot).
- The notification is given at most once for each person in each launch of the app, at the first state that holds a
  newer version: a version that a later check finds in the same launch raises nothing until the next launch. The Mac
  keeps one string for each person, the newer versions it last notified, and notifies only when one is not in it: a version is notified once for each person, also after a
  restart of the app. A bot that is not connected counts with the last version it said; one that is installing or
  restarting, that runs a development pack, that cannot be updated from the app, that runs a copy that updates outside
  the chat or whose update the app's check finds too old raises nothing.
  A notification that a crashed run left on screen is replaced by the next one.
- `Updates` in [Settings](desktop-settings.md#the-electron-apps-notifications-pane-keeps-which-notifications-this-mac-wants),
  Notifications, is `Yes` by default and is off while `Notifications` is `No`. With `No` no update notification is shown,
  and the dot and `Update` at the sidebar's foot remain.

## The Electron app has an application menu of its own

- Test suite: `test/desktop/app-menu.test.ts`, `test/desktop/window/app-menu.window.ts`, `test/desktop/window/thread-arrange.window.ts`, `test/desktop/window/thread-tabs.window.ts`, `test/desktop/composer/window.window.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the menus as macOS draws them, in an `Appearance` that differs from the Mac's too, the keys from a real menu bar, the list of windows in the Window menu and Undo in the field of a save panel; none has been tried yet

### Details

| Menu | Items |
|---|---|
| `Pardner` | `About Pardner` (opens Settings, About; the system's panel before the Mac is paired), `Settings…` (Command-comma), `Person` with the persons of the app and `Add Person…`, Services, Hide, Hide Others, Show All, Quit |
| `File` | `New Channel…` (Command-N), `Devices…` (Shift-Command-D), `Close` (Command-W) |
| `Edit` | Undo, Redo, Cut, Copy, Paste, Select All, `Find…` (Command-F) |
| `View` | `Appearance` with `System`, `Light` and `Dark`, Enter Full Screen |
| `Window` | Minimize, Zoom, `Arrange Thread Windows`, `Select Next Tab`, `Select Previous Tab`, `Move Tab to New Window`, `Merge All Thread Windows` (the tab items and their keys are in [the thread window's tabs](desktop-thread-tabs.md)), Bring All to Front, the main window and each thread's window |

- `Person` lists every person with a check on the one in use and the number of what waits for each of the others;
  it works whether or not the Mac is paired ([several persons](desktop-persons.md)).
- There is no Reload, no zoom of the page and no developer tools.
- `Settings…` and `Devices…` are off unless the Mac is paired. `New Channel…` also needs the device list to be read; with
  a form already open it brings that form forward.
- `Appearance` is the setting of [Settings](desktop-settings.md), General, and its mark follows it. The menus, the
  context menus and the panels macOS draws for the app take it too.
- Undo and Redo act on the field with the caret. In a composer they use the
  [composer's own history](desktop-composer.md#the-electron-apps-composer-formats-your-text), and no other field
  changes.
- `Arrange Thread Windows` is on while two to four thread windows are open, whatever their screens or states, and tiles
  them as [described with the thread's window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own).
- `Find…` is on whether or not the Mac is paired. It brings the main window forward, and the search field in its bar
  takes the keyboard ([the message search](desktop-search.md)).

## The Electron app's windows open on the main window's screen

- Test suite: `test/desktop/window/window-places.window.ts`, `test/desktop/window-place.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: the places with two screens, and with the main window on the second one; not tried yet

### Details

| Window | Where it opens |
|---|---|
| The main window | Where it was left, at the size it had |
| Settings, a form, a reply, a table, a file | Centred on the screen the main window is on |
| New issue | 40 points under the top of that screen, centred across |
| A composer's window | Centred over the main window |
| A thread's window | The first one: centred on the screen the main window is on, as high as the main window. Later ones: [at the size and on the screen of a thread window you used](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own) |
| A second reply, table or file window | 20 points down and right of the one before it |

With the main window closed or minimised, macOS places a new window, except for a second reply, table or file window and a thread window with another to follow or one closed before it.

A window opened from [a thread's own window](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own)
follows these rules with that window in place of the main one. Its composer's window is also kept whole on that
window's screen.

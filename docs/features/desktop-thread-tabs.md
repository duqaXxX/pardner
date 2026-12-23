# The Electron app: thread windows as tabs

Back to [Features](../features.md).

Several thread windows in one window of the Electron app: the strip of tabs over the thread (`app/pages/thread-frame/`), the
drag of a tab (`app/pages/thread-frame/`, `app/pages/thread-window/`) and the Window menu's tab items
(`desktop/main/tab-groups.ts`). The window of a single thread is described in
[the thread column](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own).

What this page describes appears only once a Mac is [paired](desktop-pairing.md) by the Electron app's own link.

The functions of this page:

- [The Electron app shows several threads as tabs of one window](#the-electron-app-shows-several-threads-as-tabs-of-one-window)

## The Electron app shows several threads as tabs of one window

- Test suite: `test/desktop/window/thread-tabs.window.ts`, `test/desktop/window/thread-strip.window.ts`, `test/desktop/window/thread-restore.window.ts`, `test/desktop/tab-groups.test.ts`, `test/desktop/thread-frame.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: drag a tab along its strip, onto another thread window's strip and its head, and out onto the desktop; try the same with a window of one tab; look at the strip in the light and the dark theme with two, five and eight tabs, and at the button that lists the tabs out of view; see the blue and the amber dot on a tab, and none while a turn runs

### Details

- A thread window can hold several threads as tabs, one shown at a time. With two or more a strip 46 points high, its tabs 40 points high, stands over
  the thread, holds the traffic lights and moves the window; the head's first row, which is 46 points high with one tab, is 32 under the strip and gives up the room for
  the lights and the move. With one tab there is no strip. The strip is laid out as Chrome's is: the tabs stand a little under
  the top edge, and the shown tab has the colour of the page below, is joined to it by two curved feet and carries a 2 point bar
  on its top, in the brand colour in the light theme and in the colour of the bot's mention in the dark one. The strip itself is
  a step darker than the page in both themes. The other tabs have a muted title, a thin line between them and a fill under the
  pointer. A tab is at most 250 points wide, however much room the strip has, and a longer title is cut at its end; when the
  tabs do not fit they all give way alike down to 180 points. A title has 24 points before it and its `×` a room of 38 after it. A `×` shows on the shown tab and on the tab under the pointer.
- A dot shows before the title of a tab and of a window's head: blue when the thread holds a reply you have not read once its
  turn is over, amber while a request waits for your answer. They are the dots of the channel and of the sessions board, which
  the tab asks for through the same function, so a turn still running shows none. A window you are looking at (its tab shown,
  the window in front and not minimised) reads each reply as it arrives and shows no blue dot. The window's title carries a `●`
  for either kind, which the Window menu and Mission Control show.
- When the tabs do not fit, the strip draws no scrollbar. A button at its end, with the three lines of a menu, lists the tabs out
  of view in the system's menu, a `●` before the ones that need you, and shows a blue or an amber dot of its own for the most
  urgent of them. Choosing one shows it. The menu lists at most 20 tabs and cuts a title at 80 characters. The trackpad and the
  wheel still move the tabs sideways, and the shown tab is kept in view. A click shows a tab, and its `×` closes it as the red
  button does; after a click the keys stay with the thread, so you go on typing in it. The strip's own keys (the arrow keys, Home
  and End to move the focus along the tabs, Return and Space to show the one in focus) are for assistive technology such as
  VoiceOver. On the keyboard, use the Window menu's items below.
- A tab dragged along the strip moves, with a line of the brand colour where it lands; dragged onto the strip or the head of
  another thread window, it joins that window as its last tab. Released over nothing a window takes, it opens a window of its
  own at that point, the size of the window it left; released inside its own window it moves nothing. A window of one tab has
  no strip and is moved as a window. To join it to another, drag the grip of six dots before the title of its head onto the other
  window: a window that holds one thread takes the drop anywhere on it, with a ring of the brand colour round the page, and a window
  of several tabs takes it on its strip and its head. The grip's drag moves nothing when it is released on the desktop, on its own
  window or with Esc. A tab dragged from a strip and released over the messages of a window of several tabs opens a window on top of
  it; released over a composer there, the composer takes the drop and nothing happens.
- `Merge All Thread Windows` in the Window menu moves the threads of every other thread window into the window in front (or,
  with the main window in front, into the thread window used last) and leaves the shown tab of the receiving window as it is.
  A window that is minimised is passed over for another; when every thread window is minimised, the one that receives the tabs
  is restored. The item is on while two or more thread windows are open. `Move Tab to New Window` puts the shown tab in a window
  of its own, and does nothing in a window of one tab. `Select Next Tab` and `Select Previous Tab` (Command-Shift-] and
  Command-Shift-[, or Control-Tab and Control-Shift-Tab) go round the tabs of the window in front and wrap at the ends.
  Command-1 to Command-9 show the first to the ninth tab, and do nothing when there is none. The red button and Command-W end
  the shown tab alone while the window holds more than one: its thread goes back to the main window as for a window of one tab,
  and the next tab is shown. Closing the main window closes the whole window, every tab with it, and attaches none. A tab opened from a notification, a summary or a board row is shown when its window is raised.
  `Arrange Thread Windows` counts windows, not tabs.
- A tab that moves to another window (a join, a tear, `Merge All Thread Windows`, `Move Tab to New Window`) closes the Quick Look panel it
  opened, and the temporary copy of that file is removed.
- A window of several tabs that was open at the last quit, or that closed with the main window before it, comes back with its tabs in the same order and the same tab shown
  when you answer `Reopen` at the next start or when the main window opens again, as
  [thread windows reopened](desktop-thread-restore.md) describes. The question counts
  threads, so a window of three tabs counts three.

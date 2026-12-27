# The Electron app: thread windows reopened

Back to [Features](../features.md).

The thread windows the Electron app saves at a quit and opens again at the next start, and those it opens again when the
main window comes back after you closed it (`desktop/main/windows-file.ts`, `desktop/main/thread-windows.ts`). The window of a
single thread is described in
[the thread column](desktop-thread.md#the-electron-app-gives-a-thread-a-window-of-its-own), and a window of several threads in
[thread windows as tabs](desktop-thread-tabs.md).

What this page describes appears only once a Mac is [paired](desktop-pairing.md) by the Electron app's own link.

The functions of this page:

- [The Electron app opens the thread windows again](#the-electron-app-opens-the-thread-windows-again)

## The Electron app opens the thread windows again

- Test suite: `test/desktop/window/thread-restore.window.ts`, `test/desktop/window/thread-held.window.ts`, `test/desktop/windows-file.test.ts`
- Probe: n/a: the app does not use the SDK
- Rests on:
- By hand: not run yet: quit with thread windows open and answer `Reopen` and then `Start without them` at the next start; close the main window with thread windows open, open it again from the Dock and answer its question

### Details

- Closing the main window (the red button or Command-W) closes every thread window with it, a window of tabs with all its
  tabs, and attaches none. The app keeps running in the menu bar. A quit closes the thread windows too, without attaching.
- The quit saves the thread windows open then, or those the main window's close took, in `windows.json` of the person's
  folder in the app's data folder: for each window its place and size (as before a zoom or full screen), its threads in order and the one shown, by
  id, with no message text.
- At the next start, once the main window shows and the Mac is paired, the app asks once, with `Reopen` and
  `Start without them`, counting threads: `Reopen 3 thread windows?` for three (`Reopen 1 thread window?` for one). It asks
  the same when you open the main window again after closing it, about the windows that close took, unless a thread window
  opened in between. While that question is up, closing the main window again with no thread window open keeps the list
  it asks about.
- `Reopen` opens each window again; a saved place with less than 64 by 32 points on any screen, or one that covers 90% of
  its screen, gives a window placed as a new one is. A thread open by then is not opened twice. Either answer deletes the
  file or drops the list. With none saved there is no question.
- With the main window in full screen, the windows that would open again wait, since macOS would open each in full screen
  too: they appear when you leave full screen, and the thread the main window then shows stays in front. A quit, or
  closing the main window, keeps the ones still waiting.
- The scroll position, typed text and the order of the windows in front are not kept, and a minimised, zoomed or
  full-screen window reopens at its normal size. A crash or a force quit saves nothing.
- A quit while the Mac is not paired or the start's question is up leaves the file as it was; one while the main window's
  question is up saves its list. Ending the pairing deletes the file and drops the list of the main window's close, so a
  pairing made after it is asked nothing about them.
- The file is read back with at most 40 windows and 200 threads; one that cannot be read is deleted.

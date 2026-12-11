# Limits of the relay chat: the app's menus, windows and notifications

Back to [Limits](../limits.md).

What the Electron app, which is not shipped, does differently in its menu bar, menus, windows and notifications. What
it does is on [The Electron app: the system](../features/desktop-system.md).

## The rows

| What differs | In the terminal | From the relay chat | Looked into |
|---|---|---|---|
| A request that arrives while the Mac sleeps or the link is down | The request waits on the screen | No notification: what is there after a new connection counts as old. It is in the menu bar's number and in the panel. The Swift app does the same | none |
| A request that arrives while the menu bar panel's page reloads after a crash | Not a terminal feature | No notification. It is in the menu bar's number and in the panel | none |
| A button of a notification right after the app starts | Not a terminal feature | It opens the app and sends nothing, until an unlock, or a click or a key in one of the app's windows, tells it the Mac is unlocked | none |
| A notification left by a run that crashed or was killed, pressed while the app is closed | Not a terminal feature | Nothing is answered; the press may only open the app | none |
| The panel's buttons while the menu bar icon says the app is not connected | Not a terminal feature | They stay live, as in the Swift app, and an answer waits until the link sends it | none |
| A held message on the panel | Not a terminal feature | `Send anyway` and `Don’t send` are on its notification and not on the panel's row, as in the Swift app | none |
| A `Work done` notification | Not a terminal feature | The app never removes it while it runs, also when the Mac stops being paired: you clear it | none |
| Quitting, restarting, logging out or updating the app | Not a terminal feature | The notifications the app posted leave Notification Center, `Work done` too, where the Swift app left them. What still waits is in the menu bar's number and the panel, with no new notification | none |
| Dragging the item out of the menu bar | Not a terminal feature | The app is not told, so `Menu bar item` in Settings stays `Yes` | none |
| VoiceOver on the menu bar item | Not a terminal feature | It reads the number and not whether a session waits or runs | none |
| The menu bar item's dot where the bar's look differs from the Mac's appearance | Not a terminal feature | The mascot beside the dot may be black on a bar with white text | none |
| An answer sent from the panel while the same card is open in the main window | Not a terminal feature | The card keeps its buttons until the answer is read back. The bot treats a second answer as it does one from a second Mac | none |
| A button of a notification pressed while the panel's page reloads after a crash | Not a terminal feature | The press is lost: nothing opens, macOS has removed the banner, and the request still waits with no notification | none |
| `Stop` on the panel that fails | The terminal says what failed | The row stays `Running` and no message says why. The Swift app showed one in its main window | none |
| A second reply, table or file window | Not a terminal feature | It opens 20 points down and right of the one before it, where the Swift app lets macOS cascade it | none |
| A form or table window, whose height follows what it holds | Not a terminal feature | It is centred before its height is known and grows downward, so it can stand off the middle of the screen. The Swift app places it from the size of its content | none |
| A channel's name pressed in the panel, when the window has not read the session's first message | Not a terminal feature | The channel opens at its end. It scrolls to the message if that arrives before you press a key, click or scroll, so scrolling up to load older messages does not jump to it. The Swift app scrolls only to a message it already holds | none |
| A thread opened before you pick a channel in the sidebar, when another channel becomes first in the list | Not a terminal feature | The window shows the new first channel, and the thread panel hides until you pick its channel. The Swift app closes the panel | none |
| Undo in a field other than a composer, after an input method put text into a composer | Not a terminal feature | It stops at that step and does not reach what you typed in the field before it. In the Swift app each field has its own history | none |

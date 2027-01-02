# Limits of the relay chat: the app's menus, windows and notifications

Back to [Limits](../limits.md).

What the Electron app does not do in its menu bar, menus, windows and notifications. What
it does is on [The Electron app: the system](../features/desktop-system.md).

## The rows

| What differs | In the terminal | From the relay chat | Looked into |
|---|---|---|---|
| Answering from a notification | The question is on the screen where you are asked | A notification has no `Allow` or `Run`: a press opens its thread, where you answer on the card. The board and the menu bar panel answer too | none |
| A request that arrives while the Mac sleeps or the link is down | The request waits on the screen | Notified once the same connection is back and the thread has arrived, if the request still waits. After a start of the app, a `Retry`, a change of the relay's address or a restart of the link process it counts as old and raises nothing: it is in the menu bar's number and in the panel | none |
| A request that arrives while the menu bar panel's page reloads after a crash | Not a terminal feature | No notification. It is in the menu bar's number and in the panel | none |
| A notification left by a run that crashed or was killed, pressed while the app is closed | Not a terminal feature | The press may only open the app | none |
| The panel's buttons while the menu bar icon says the app is not connected | Not a terminal feature | They stay live, and an answer waits until the link sends it | none |
| A held message on the panel | Not a terminal feature | `Send anyway` and `Don’t send` are on its card in the thread, and not on a row of the board or the panel | none |
| A notification choice while the Mac is not connected | Not a terminal feature | `Notifications`, `Waiting for you`, `Work done` and `Checks done` change only while connected. To silence this Mac alone, use macOS | none |
| Sections, shared settings or profile changed on two devices | Not a terminal feature | The change the relay receives last replaces the other, with no line about it, also when it was made days before on a device that was offline. The sections and shared settings are one record; your name and picture are another | none |
| A `Work done` notification, and one of a pull request's checks | Not a terminal feature | While it runs the app removes them only when you remove their person. They stay when the Mac stops being paired: you clear them | none |
| The notification of a pull request's checks | Not a terminal feature | Only on the Mac, and only for checks the app saw pending, or not there yet, or passed and then failed, while it ran, in a thread it has held since. A head notified as failed says nothing more, also when a rerun passes. [More](../features/desktop-system.md#the-electron-app-notifies-the-end-of-a-threads-checks) | [#709](https://github.com/duqaXxX/pardner/issues/709) |
| Checks that end shortly before the thread's answer, or before a word the bot refuses there | Not a terminal feature | None comes, also when the answer says nothing of them, or the word is one like `/bypass-permissions maybe`, when the bot had not yet read their end (up to a minute, ten after two hours). GitHub's clock and the bot's decide the order, so a gap between them can give one notification too many or too few | [#709](https://github.com/duqaXxX/pardner/issues/709) |
| Checks of a thread whose bot does not say when they ended | Not a terminal feature | A session that waited for them can give their notification after `Work done` | [#709](https://github.com/duqaXxX/pardner/issues/709) |
| An `Update available` notification | Not a terminal feature | The app does not remove it once the update is done: you clear it. Removing the person it was posted for removes it. A newer version is notified once for each person, and at most one notification is given for each person in each launch | none |
| Removing a person from the Mac | Not a terminal feature | The relay is not told: a paired Mac stays in their device list until you remove it from another of their devices. With no other device, only the recovery key brings them back | none |
| Quitting, restarting, logging out or updating the app | Not a terminal feature | The notifications the app posted leave Notification Center, `Work done` too. What still waits is in the menu bar's number and the panel, with no new notification | none |
| Dragging the item out of the menu bar | Not a terminal feature | The app is not told, so `Menu bar item` in Settings stays `Yes` | none |
| VoiceOver on the menu bar item | Not a terminal feature | It reads the number and not whether a session waits or runs | none |
| The menu bar item's dot or arc where the bar's look differs from the Mac's appearance | Not a terminal feature | The mascot beside it may be black on a bar with white text | none |
| The menu bar item's arc after Reduce Motion is switched off, or while macOS holds back a lock notification | Not a terminal feature | The arc stays as it was, still or turning, until the app hears a change of what the item shows, of the Mac's appearance, of the lock or a wake from sleep | none |
| An answer sent from the panel while the same card is open in the main window | Not a terminal feature | The card keeps its buttons until the answer is read back. The bot treats a second answer as it does one from a second Mac | none |
| `Stop` on the panel that fails | The terminal says what failed | The row stays `Running` and no message says why | none |
| A form or table window, whose height follows what it holds | Not a terminal feature | It is centred before its height is known and grows downward, so it can stand off the middle of the screen | none |
| A channel's name pressed in the panel, when the window has not read the session's first message | Not a terminal feature | The channel opens at its end. It scrolls to the message if that arrives before you press a key, click or scroll, so scrolling up to load older messages does not jump to it | none |
| A thread opened before you pick a channel in the sidebar, when another channel becomes first in the list | Not a terminal feature | The window shows the new first channel, and the thread panel hides until you pick its channel | none |
| A row's popover in the panel while the session's title changes | Not a terminal feature | The popover stands over the row's title and can cover its place and step lines. It shows the title as it was when it opened; the next hover reads it again, and a row that moves while it is open, or Escape hiding the panel with no blur, can leave it standing until then. It opens on hover alone: no keyboard way, and the row's own title is in the page for a screen reader | none |
| Undo in a field other than a composer, after an input method put text into a composer | Not a terminal feature | It stops at that step and does not reach what you typed in the field before it | none |
| The text of a message that failed, after you typed something newer in the field | Not a terminal feature | The newer text stays in the field and the failed one is only in its `Not sent.` row: after `Dismiss` it is gone. On the iPhone, the text of a message with files goes in front of what you were typing as it failed, and a `Send` pressed at that moment sends nothing | none |
| One composer open in two windows, around a send | Not a terminal feature | When the send fails, the fields can keep the text of one window only. What you type while a send is on its way can be dropped when the other window writes | none |
| A press of `Send` in a panel followed, before the app has answered it, by a tick, new typing and a move of the focus elsewhere | Not a terminal feature | Nothing is sent, and the message you pressed `Send` on can be lost | none |

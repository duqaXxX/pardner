# Limits of the relay chat: several persons

Back to [Limits](../limits.md).

What differs when one app, the Electron one or the iPhone one, holds several persons. What each does with them is
on [The Electron app: several persons](../features/desktop-persons.md) and
[The iPhone app](../features/iphone-app.md#the-iphone-app-adds-switches-and-removes-persons). Windows are the Electron app's alone, so
the rows about them are too. The rows about notifications are the Mac's unless they name the iPhone.

## The rows

| What differs | In the terminal | From the relay chat | Looked into |
|---|---|---|---|
| The same person added twice | Not a terminal feature | It works as two devices of that person: two rows, and on a Mac two notifications for each request. `Remove from this Mac…` or `Remove from this iPhone…` takes one away | none |
| `Add person…` with no pairing done | Not a terminal feature | The row stays, `Person 2`, `Not set up`, and a press on it goes on with the pairing. `Add person…` always makes another one | none |
| Text typed in a form window at a switch | Not a terminal feature | In the Electron app, a new channel's or issue's text is lost, as when that window is closed. The composers' drafts are kept | none |
| An answer on a request card, typed or ticked and not sent, at a switch | Not a terminal feature | It is lost, as when the main window of the Electron app is closed. The iPhone loses it too | none |
| The last keystrokes before a click on another person's notification | Not a terminal feature | They can be lost: the composer saves its text a moment after it is typed | none |
| The app ends abruptly after a switch | Not a terminal feature | The thread windows that had just opened again are not offered at the next start | none |
| Another person's notification while a recovery key is on screen to be written down | Not a terminal feature | The app comes forward on the key and does not switch. The request stays in its thread | none |
| Going back to an older version of the app | Not a terminal feature | Not supported: [Going back to an older version](../setup/updating.md#going-back-to-an-older-version) | none |
| A new version of a bot of a person not in use | Not a terminal feature | It is shown when you next switch to them, and the notice comes once for each person | none |
| A stolen Mac or iPhone | Not a terminal feature | It holds every person of the app. Each has to remove it from another device of theirs | none |
| A press on the notification of a person not paired yet | Not a terminal feature | The window opens on the thread at once. Their saved thread windows can cover it until the Mac is paired | none |
| A click while a person's saved thread windows are opening | Not a terminal feature | What you clicked can end up behind them | none |
| A switch with the main window zoomed | Not a terminal feature | The next window keeps the zoomed size as its own | none |
| A thread window resized by a tool through the Accessibility API, then minimised | Not a terminal feature | It is saved at its old size | none |
| A display unplugged under a full screen thread window, or a quit while one leaves zoom or full screen | Not a terminal feature | Its saved place may be wrong | none |
| What waits for a person not in use, on the iPhone | Not a terminal feature | A notification comes, where their bot's relay holds an APNs key. The app shows no count for them: you see it when you switch to them. Their links run only while the app is open | [#679](https://github.com/duqaXxX/pardner/issues/679) |
| A link that does not answer at an iPhone's launch | Not a terminal feature | If the link of the person in use never says whether it is paired, the other persons' links are not started in that run. Closing and opening the app tries again | none |
| Adding or removing a person from a pairing screen | Not a terminal feature | The menu of persons there only switches. Switch to a paired person, or pair one first when none is paired. On a Mac, `Add Person…` stays in the app's menu | none |
| Files attached to unsent drafts, on an iPhone with several persons | Not a terminal feature | Every person's stay in the app's memory, after a switch too, so large files left unsent add up. [What is lost when iOS ends the app](relay-chat-iphone.md) | none |
| A relay that cannot be reached for a person not in use, on a Mac | Not a terminal feature | Their row says nothing about it and its waiting count goes, so no number does not mean nothing waits. Nothing is notified for them until the relay is reached again | none |
| An iPhone's backup restored on another iPhone | Not a terminal feature | The list keeps every person, each `Not set up`. Pair one of them again, then pair or remove the others | none |


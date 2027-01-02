# Limits of the relay chat: keys and recovery

Back to [Limits](../limits.md).

## The rows

| What differs | In the terminal | From the relay chat | Looked into |
|---|---|---|---|
| Letting a device in: what a false relay learns | Not a terminal feature | It learns the new device's address and its public keys before the owner types the code | none |
| Letting a device in: how strong the code is | Not a terminal feature | Against someone who holds both the relay and the secret of the text, the code gives 65 bits | none |
| Letting a device in: someone who sees an open text | Not a terminal feature | They can waste it, and can never enter with it | none |
| `pardner setup` stopped while it shows the code | Not a terminal feature | It starts again from the paste, with a new text: the old one is closed. The app still shows the old request: press `Cancel` there | none |
| `pardner setup` stopped after you add the bot in the app and before your `Yes` | Not a terminal feature | The app lists a bot that never connects. Remove it there | none |
| A bot you removed in the app, set up again | Not a terminal feature | It is a new bot, with new keys. Its old threads can be read and not continued | none |
| `pardner setup` crashes after your `Yes`, before it writes `.env` | Not a terminal feature | The bot does not start until you run setup again. It finds the same bot when the pairing was written; otherwise it adds a new one, and you remove the first in the app | none |
| Settings reloads while the text of `Add a device` or `Add a bot` is open | Not a terminal feature | The text cannot be shown again: make a new one | none |
| The app's link process restarts while a device is being added | Not a terminal feature | The page says `This text has ended`, also when the device got in: look at the list of devices | none |
| The relay's first text, pasted again for a relay that already has its first device | Not a terminal feature | The same screen returns with no new line. Its text already says that a relay with its first person takes no other | none |
| A relay put back to a copy made before a bot was added, and `pardner setup` run again on that bot | Not a terminal feature | Setup adds it as a new bot. The relay learns it was put back only when a device that had read further connects | none |
| `pardner setup` on a bot whose keys the relay cannot verify | Not a terminal feature | It does not add the bot as a new one. Move the bot's configuration folder aside and run setup again | none |
| A `.env` put back while `pardner setup` runs | Not a terminal feature | Setup stops at it. It does not say to remove in the app a bot just added there, and while a relay does not answer the old keys can be lost first | none |
| The Mac's secure chip fails once when the app starts | Not a terminal feature | Messages stay closed, and adding a device answers `Pardner is still reading your devices. Try again in a moment.`, until something new arrives or the app reconnects | none |
| Who knows a device's id | Not a terminal feature | They can ask any relay whether that device is active there. An id is a hash that only your own devices and the relay see | none |
| A lost device that is kept off the network | Not a terminal feature | Who can unlock it reads [what the copy holds](../features/desktop-conversation.md#the-electron-app-shows-the-last-90-days-of-the-conversation-at-once-also-with-no-connection), its 90 days counted back from the copy's last save. The app erases the copy when the relay tells it that the device was removed, which needs a connection | none |
| A removed device | Not a terminal feature | It keeps what it could already read. Nothing written after its removal opens with its keys, apart from the iPhone's notifications until you open the app there ([More](relay-chat-iphone.md)) | none |
| The relay's mark on the point your devices have read to | Not a terminal feature | Only the relay can check it. A relay with a defect that marked wrongly would not know its own mark when a device gives it back, and would miss that it was put back from an older copy | none |
| A reading key taken from a device's memory | Not a terminal feature | It opens what is written until the next removal, reset or new key, without that device. No key changes on a schedule | none |
| A channel's key that leaks unnoticed | Not a terminal feature | It stays good until that channel's next key: a removal, a reset, or a member who joins or leaves | none |
| A stolen device that seals a new key wrongly to your apps | Not a terminal feature | With a changed program it can give the bots a key your apps cannot open. [More](#a-stolen-device-that-seals-a-new-key-wrongly) | none |
| A stolen device that seals a new key wrongly to one bot | Not a terminal feature | That bot takes no prompt until the next removal, reset or new key, and only its log says so | none |
| Someone who breaks P-256 and holds a channel's key | Not a terminal feature | They can write in that channel as a bot, whose messages are signed with P-256. They cannot add a device or change a key | none |
| Recovery with the recovery key: stopping it | Not a terminal feature | Once the recovery is stored there is no Stop: Cancel is offered only before it is sent, and a restart asks for the recovery key again. [More](#recovery-with-the-recovery-key-stopping-it) | none |
| Recovery with the recovery key: a Mac that never read your devices | Not a terminal feature | A recovery checks the device log against the one this Mac read before. A Mac that never read it (a new Mac, or one whose `pairing.json` is gone) has nothing to check against, so it shows the devices the relay lists | none |
| Recovery with the recovery key: this Mac's earlier keys | Not a terminal feature | The app stores its own device id when a pairing completes (a first device's setup, a join, a recovery). [More](#recovery-with-the-recovery-key-this-macs-earlier-keys) | none |
| The recovery key and a screen capture | Not a terminal feature | The window that shows the recovery key, or takes it, is protected from capture as far as macOS allows: a capture made through ScreenCaptureKit still records it. [More](#the-recovery-key-and-a-screen-capture) | none |

### A stolen device that seals a new key wrongly

A stolen device that you have not removed yet has your authority. With a changed program it can make a new reading key that opens for your bots and not for your apps. What a bot writes until one of your apps makes another key, or until a reset with the recovery key if the thief removed your apps first, is then read by that bot and the thief alone, and is lost for good if the seal to the recovery key is wrong too. It can also seal rightly to one app and the bots and wrongly to your other apps: what that app writes before it makes a new key is lost to the others if that app is lost, removed or stolen in between.

### Recovery with the recovery key: stopping it

Once the recovery is stored there is no Stop: Cancel is offered only before it is sent, and a restart asks for the recovery key again. Where the relay answers that the key is no longer current or no longer knows the person, or sends a device log that does not extend the one this Mac read before, the button `Quit recovery and keep this Mac as it is` closes the recovery and erases nothing: the screen says the recovery is paused and offers Retry, which asks for the recovery key again, and a later launch does the same, so the relay's answer comes back each time: the only way out today is to quit Pardner, and a start over that erases is not built

### Recovery with the recovery key: this Mac's earlier keys

The app stores its own device id when a pairing completes (a first device's setup, a join, a recovery). A Mac paired before stores it at its first read: after `This Mac's keys are not here` the list of your devices that `No` opens marks no row and says `Your earlier keys on this Mac may still be active; remove them in Devices if so.`, Devices marks nothing, and after `This Mac was removed` it says nothing. A paired Mac stores its id at its first read after this release, so the line without a name is for a Mac whose keys went before that read. It is not shown again after a restart of the app that starts the recovery over, and a recovery whose own keys were lost names nothing either

### The recovery key and a screen capture

The app asks macOS to keep its window out of captures while the recovery key is on it. Newer macOS ignores that request for a capture made through ScreenCaptureKit, so such a capture records the key (Electron's documentation of `setContentProtection`, read 2026-12-10; not measured here). Write the key down with no screen sharing or recording running, as the sheet says

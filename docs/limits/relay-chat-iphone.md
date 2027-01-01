# Limits of the relay chat: the iPhone app

Back to [Limits](../limits.md).

What the [iPhone app](../features/iphone-app.md) does not do.

## The rows

| What differs | In the terminal | From the relay chat | Looked into |
|---|---|---|---|
| Getting the iPhone app | Not a terminal feature | No App Store. TestFlight builds go to the maintainer's internal testers alone and expire after 90 days. With your own relay you build it on a Mac with Xcode (iOS 26 or later, iPhone only, upright); signed with a free Apple developer account it stops opening after 7 days until it is built again | [#679](https://github.com/duqaXxX/pardner/issues/679) |
| What the iPhone app needs before it | Not a terminal feature | It joins as an added device and lets no other device or bot in: the first device, the recovery with the recovery key and `Add a device` are done on a Mac | none |
| What iOS asks you to allow | Not a terminal feature | The camera, when you tap `Scan QR code` or take a photo or a video from `+`, the microphone for the sound of such a video (not tried on a device), and, for a relay on your local network, the app's access to that network, and, once a person is paired, the permission to notify, asked once | none |
| Being told when a session waits or ends | The terminal rings or shows the prompt where you are | A notification of the iPhone app has no `Allow` or `Run`: a tap opens its thread, where you answer on the card | none |
| A notification of a request already answered | The prompt is gone once answered | The iPhone takes it away while the app is in use, for the person on screen alone. It can stay until you clear it when its thread was deleted before the app had loaded that person's screens, at a launch or while another person was on screen, or when the phone cannot open it. One answered elsewhere, its thread then set to `Done` while the app was ended, can stay until you open the thread or clear it | [#679](https://github.com/duqaXxX/pardner/issues/679) |
| Notifications after you remove a device | Not a terminal feature | Until you open the app on the iPhone, your bots keep the old key, which the removed device has: with the relay's or Apple's help it can read their notifications and send its own. A bot that has not read the new key sends one that reads `Something is waiting` | none |
| A notification just after the key of notifications changed | Not a terminal feature | It can read `Something is waiting` until the app has connected again. A tap opens the thread of a notification made under the key before the last change, one the removed device sent included, and of no older one | none |
| Notifications after you turn them off | Not a terminal feature | The next time you open the app, it deletes the keys of its notifications, and it makes a new one once you allow them again. A tap on a notification shown before then opens the app and no thread | none |
| The bot a notification names | Not a terminal feature | All your bots share the key, so one of them with a changed program could put another bot's name on a notification | none |
| Renaming the iPhone after you turned notifications off with the relay out of reach, then allowed them again | Not a terminal feature | The new name waits until Apple has given the app a notification token | none |
| The checks of a thread's pull request ending | Not a terminal feature | The Mac app notifies it; the iPhone app does not | [#780](https://github.com/duqaXxX/pardner/issues/780) |
| The iPhone app in the background | A terminal keeps running | iOS suspends the app and its link to the relay. It catches up when you return, and a message the relay had not confirmed goes then | none |
| Setting a bot's picture, name and description | Not a terminal feature | The iPhone has no screen to set them: set them on a Mac, and the iPhone shows the name, the picture and, on the card a tap on either opens, the description once the bot has stored them. Your own picture and name do reach the iPhone | none |
| Files and pictures from the iPhone | A path or a paste gives Claude a file | `+` takes them from the photo library, the camera or the Files picker, with the Electron app's limits. A video or an audio file, one recorded from that menu included, is refused by the bot with `Nothing was sent to the bot`, as from the Mac | none |
| A message with files that iOS ends | A terminal keeps running | The files of a message not yet on the relay, and those of an unsent draft, are lost when iOS ends the app: the text comes back and the field says to add the files again. A message shown as `Not sent.` whose text is already back in the field gets no such notice: add its files again. The text also comes back when the relay took the message and the app ended before it heard so | none |
| Opening a file on the iPhone | The terminal shows paths, which your tools open | A file in a message and a call's path do not open, and there is no viewer, Files panel or GitHub view | none |
| Acting on a message or a channel on the iPhone | Not a terminal feature | Only a thread has actions, its status and its deletion: a message or a channel is not deleted or copied from a menu, and no channel is made or renamed | none |
| An agent's transcript on the iPhone | The terminal's agent view shows what an agent does | The [agent's view](../features/desktop-thread.md#the-electron-app-shows-an-agents-transcript-in-the-threads-place) has no `Save transcript…`. It asks through a hidden channel that a Mac makes: until you have opened an agent or a panel on a Mac, it reads `Open an agent on your Mac once.` | none |
| Search on the iPhone | The terminal's scrollback can be searched | The iPhone app has no search | none |
| Settings and updates from the iPhone | Not a terminal feature | Only pairing and a channel's settings are there: no settings for devices, relay, profile or bots, and no button that updates a bot | none |

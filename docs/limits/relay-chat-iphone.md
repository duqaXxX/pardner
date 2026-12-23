# Limits of the relay chat: the iPhone app

Back to [Limits](../limits.md).

What the [iPhone app](../features/iphone-app.md) does not do.

## The rows

| What differs | In the terminal | From the relay chat | Looked into |
|---|---|---|---|
| Getting the iPhone app | Not a terminal feature | No release and no App Store: you build it on a Mac with Xcode, for iOS 26 or later, iPhone only and upright. Signed with a free Apple developer account, it stops opening after 7 days until it is built again | none |
| What the iPhone app needs before it | Not a terminal feature | It joins as an added device: the first device and the recovery with the recovery key are done on a Mac | none |
| What iOS asks you to allow | Not a terminal feature | The camera, when you tap `Scan QR code`, and, for a relay on your local network, the app's access to that network | none |
| Being told when a session waits or ends | The terminal rings or shows the prompt where you are | The iPhone app raises no notification: you open it to see what waits | none |
| The iPhone app in the background | A terminal keeps running | iOS suspends the app and its link to the relay. It catches up when you return, and a message the relay had not confirmed goes then | none |
| A bot's picture, name and description set on a Mac | Not a terminal feature | They stay on the Mac that set them: the iPhone shows the bot's handle and its profile icon or initial. Your own picture and name do reach the iPhone | none |
| Files and pictures from the iPhone | A path or a paste gives Claude a file | The composer attaches nothing: a pasted file shows `Attachments are not available yet` | none |
| Opening a file on the iPhone | The terminal shows paths, which your tools open | A file in a message and a call's path do not open, and there is no viewer, Files panel or GitHub panel | none |
| Acting on a message or a channel on the iPhone | Not a terminal feature | Only a thread has actions, its status and its deletion: a message or a channel is not deleted or copied from a menu, and no channel is made or renamed | none |
| An agent's transcript on the iPhone | The terminal's agent view shows what an agent does | A tap on the step that launched an agent does not show it: the [agent's view](../features/desktop-thread.md#the-electron-app-shows-an-agents-transcript-in-the-threads-place) is the Electron app's alone | none |
| A call of a bot not updated, on the iPhone | `Ctrl+O` shows a call whole | A shell command or another tool's call written by a bot older than the [steps that open](../features/replies.md#a-click-on-a-calls-row-opens-what-the-call-was-given-and-what-it-said-closed-until-then) does not open, and a command cut in its row is not read whole: the desktop app shows it under the pointer. An edit with a preview and a message open. Updating the bot fixes the calls it writes next | none |
| Search on the iPhone | The terminal's scrollback can be searched | The iPhone app has no search | none |
| Settings and updates from the iPhone | Not a terminal feature | Only pairing and a channel's settings are there: no settings for devices, relay, profile or bots, and no button that updates a bot | none |

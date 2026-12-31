# The iPhone app

Each release reaches the maintainer's internal testers through TestFlight
([how](../docs/releasing-the-app.md#the-iphone-app)); there is no App Store release, and with a relay
of your own you build the app from this repository. It is for iOS 26 and later and takes no
third-party package. What it does is in [the features](../docs/features/iphone-app.md), and what it
does not do in [the limits](../docs/limits/relay-chat-iphone.md).

| Folder | What it holds |
|---|---|
| `App/` | The app's entry and what it takes from UIKit: its life cycle, the pasteboard, the browser and the QR code scanner |
| `Shell/` | The two JavaScript contexts, their thread, and what they ask of the phone (`linkHost`, `mainHost`) over CryptoKit, POSIX files and Network.framework. The locked web view of the pages (`PageView`), the `app://phone/` scheme it loads them from (`PageScheme`) and the bridge between the page and the main context (`PageBridge`) |
| `Notifications/` | The notification service extension `PardnerNotifications`, which the app embeds |
| `built/` | What `build-resources.ts` writes for the app and the extension to bundle; git keeps its `.gitignore` files alone |
| `Tests/`, `test-support/` | The Swift tests and the Node scripts they run |
| `UITests/` | The XCUITest that drives the app in a simulator |

The Secure Enclave keys are made by `desktop/native/keystore.swift`, the file the desktop app uses.

The app's icon, in `App/Assets.xcassets`, is two 1024 px images of the mark that
`app/pages/shared/logo.tsx` draws (its outlines are in `logo-paths.ts`): the default one on the Mac
icon's tile, with no alpha channel, and the dark one in the dark colours of
`app/pages/shared/tokens.css`, on a transparent ground that iOS fills. Draw both again when the mark
or those colours change.

The colour `Ground`, in the same catalog, is the pages' `--color-bg`, light and dark. `Info.plist`
names it for the launch screen, and the app shows it behind the web view until a page draws. The
other keys of the app's `Info.plist` are the project's `INFOPLIST_KEY_` settings.

## Build

```bash
npm ci
ios/build.sh -destination 'generic/platform=iOS Simulator'
```

`build.sh` builds the shared code into `built/` and then the app, with the version of
`package.json`; its arguments go to `xcodebuild`, and `archive` as the first one makes an archive
in place of a build. It takes the `node` in your `PATH`, which has to
be the project's (`.node-version`). An app built from Xcode alone bundles what `built/` last held,
and shows an empty screen while that is nothing. The unified log then says why in one fixed word, under the
category `main`.

### On an iPhone

You build and sign with your own Apple account. Run `node ios/build-resources.ts` and open
`ios/Pardner.xcodeproj` in Xcode. In the project's Build Settings, under User-Defined, give
`PARDNER_APP_ID` a bundle identifier of your own and `PARDNER_APP_GROUP` an App Group of your own
(the committed ones belong to the maintainer's team). The extension's identifier is the app's with
`.notifications` after it. Under Signing & Capabilities, choose your team for the `Pardner` and
`PardnerNotifications` targets. Then select your iPhone and run. Xcode writes these into the project
file: do not commit them. An app run from Xcode carries the version `0.0.0`: `ios/build.sh` alone
passes the one of `package.json`.

A free Apple developer account signs an app that opens for 7 days. Developers report that such an
account cannot sign the push entitlement, which has not been tried here. In that case, remove the
`Push Notifications` and `App Groups` capabilities of `Pardner` and delete the
`PardnerNotifications` target: the app works without notifications.

With a paid account you can put your build on your own TestFlight:
[the guide](../docs/setup/iphone-app.md) covers Apple's portal, the signing and the upload.

## Pairing

`Scan QR code` on the first screen opens VisionKit's `DataScannerViewController` over the camera. The
text of the code goes to the page and from there to the link, which reads it as a pasted text. The
button shows only where `DataScannerViewController.isSupported` is true. It is false in the simulator,
which has no camera, so the text is pasted there.

## Notifications

The app asks iOS to show alerts and play sounds once a person is paired. At each launch and return it
reads the permission again and gives each person's link the device token, or takes the registration
back and deletes the note keys when notifications are refused. A build with no App Group asks nothing and registers nothing.
`PardnerNotifications` is the part that reads a notification: iOS runs it on a push before showing it. It takes the encrypted envelope
alone from what the relay sent, reads three files of the App Group and writes a new notification:

```
<App Group>/<app's bundle identifier>/push/<device id>/push.p256-receive   a key of the Secure Enclave
<App Group>/<app's bundle identifier>/push/<device id>/note-keys     the note keys, sealed to that key
<App Group>/<app's bundle identifier>/push/<device id>/entry.json     the bots' and the channels' names
```

A bot encrypts a notification under the phone's note key, 32 random bytes that only your devices and
bots can read; after you remove a device, the app makes a new key when it next reads your devices.
`app/push/` opens the envelope and composes the text in JavaScriptCore, built as `push.js`, over the
contexts' Swift primitives. The notification holds the thread's title, the request's state, the bot
and the channel, the detail and the thread it groups under. When the envelope does not open, a file is missing or cannot be read (as before the first unlock after a restart), or iOS
ends the time, it reads `Pardner`, `Something is waiting`. The extension writes nothing, connects to
nothing and logs nothing.

The App Group's name is the build setting `PARDNER_APP_GROUP`, which the entitlements of the app and
of the extension list and both `Info.plist` files hold. The app's entitlements also hold
`aps-environment`: `development` in Debug, `production` in Release.

## Attaching files

`+` in the composer opens a file input of the page (`app/pages/phone/pick.ts`), which WebKit answers
with the system's menu: the photo library, the camera and the Files picker. The shell implements no
`webView(_:runOpenPanelWith:)`, so that the web view keeps that behaviour. The camera's usage
description names attachments as well as the QR code, and the microphone has one for a video
recorded from the menu. That the recording needs it is not verified, and the simulator has no camera.

## The page and the main context

The pages get `window.host`, the API of `app/host-interface.ts`, with one method for each request
and event of the window kind `phone`. `app/pages/phone/bridge.ts` defines it at the start of each
document; requests go to one `WKScriptMessageHandlerWithReply` named `host` as the text of
`app/codec.ts`, and events come back through `callAsyncJavaScript`. The page reports its own `load`
to the main context. `WKNavigationDelegate`'s `didFinish` came before the page's module script had
run when the Mac's CPU was busy (WebKit of macOS 27.3, measured 2026-12-22).

`WKScriptMessage.body` documents no binary type, and a posted `Uint8Array` arrived as a dictionary
with an entry for each byte (probed on macOS 27, 2026-12-26). The page therefore posts each array
of 64 KiB or more of a request first, in base64 pieces of 3 MiB, one at a time. `PageBridge` joins
them and delivers the arrays with the request. It takes pieces from the main frame of the pages'
origin alone and in their order, holds at most 300 MiB of them, and drops what it holds when the
page loads again, its process ends or a switch of person makes a new view. While a hand-over is under way, the composer's requests
(`composer:*` and `start:send`) and the persons' (`persons:*`) wait until its request is posted, so
that a Send does not overtake an attach and a switch of person loses no file; every other request
goes at once, a Stop and an approval's answer among them. An answer
to the page carries its bytes in the text, as base64.

A long press on a picture must not offer `Save to Photos`, which ends an app that has no usage
description for the photos. The web view turns link previews off and gives no menu for a link; a
page that draws pictures is also to set `-webkit-touch-callout: none` in its CSS.

## Tests

The Swift tests run on macOS, with no simulator:

```bash
npm ci
xcodebuild test -project ios/Pardner.xcodeproj -scheme PardnerTests -destination 'platform=macOS'
```

They run Node: the one `PARDNER_NODE` names, else the project's own in
`~/.local/share/pardner-node`; with neither, they fail. `xcodebuild` passes a variable on to the
tests when its name starts with `TEST_RUNNER_`, as in `TEST_RUNNER_PARDNER_NODE`.
`TEST_RUNNER_PARDNER_MEASURE=1` also runs the measurement of a drafts write. The web view's tests open
listeners on the Mac and need a network interface with an IPv4 address, for WebRTC.

## The test in the simulator

`UITests/DailyFlowTests.swift` drives the built app: it enters by a pasted text and its code, reads,
writes, allows a command on its card, stops a turn, goes to the background and back, and adds a second
person, goes back to the first and removes the second. It needs a
relay, a bot and a second device, which `test/support/phone-e2e.ts` runs on the Mac before it starts
the test. The bot is the daemon with the tests' own agent, so no Claude token is used. Run it on an
Apple silicon Mac:

```bash
npm ci
timeout -k 10 1500 node test/support/phone-e2e.ts
```

`--derived <folder>` keeps the build for the next run; without it the build goes to a temporary folder.
`--newest` runs on the newest runtime alone, as CI does. CI also has its simulator boot while the app
builds, in two calls: `--newest --start-simulator` makes one, asks for its boot and prints its
identifier alone, and `--newest --simulator <identifier>` takes it, runs on it and deletes it. Both
flags need `--newest`. With `PARDNER_TEST_FAILURES` naming a
folder, each runtime's result bundle, with its screenshots and its log, is left there. CI sets it, has
the Swift tests leave their bundle there too, and keeps the folder of a red run as an artifact for 14
days.
The script takes the oldest iOS runtime of 26 or later that is installed and, when it differs, the
newest, and makes a simulator for each, which it deletes at the end, or when it is stopped. The run
fails on a runtime where the test did not reach its last step. The test asks the script for what
happens off the phone, over `127.0.0.1`, so it cannot be run from Xcode alone.

The web view runs in Lockdown Mode, and XCUITest reads its pages through accessibility, by the labels
the pages give. Not covered: the camera and the QR code, the keys' use of a phone's Secure
Enclave, a bot's set-up and a channel's settings, and a suspension by iOS (the simulator kept the app
running in the background under the test).

A Debug build in a simulator or on a Mac with no Secure Enclave keeps its keys in files
(`Shell/SoftwareEnclave.swift`). CI checks that the Release build holds none of it:

```bash
sh .github/scripts/check-ios-release.sh <Release Pardner.app> <Debug Pardner.app>
```

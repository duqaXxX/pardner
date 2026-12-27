# Setup: the iPhone app on your own TestFlight

Back to [Setup](../setup.md).

With a relay of your own you build the [iPhone app](../features/iphone-app.md) yourself. This page
takes it from a clone of the repository to TestFlight, Apple's beta testing service, on your own
Apple Developer account, with push notifications.

On 2026-12-26, with Xcode 27.3 and a paid account, the portal steps were done and an unsigned
archive of the app, before it had its notification extension, was exported with manual signing. On
2026-12-27 the ad hoc signing of step 5 was run on an unsigned archive with the extension. The
export of the two with their profiles, and the `altool` upload, have not been run with this project
yet.

The sections of this page:

- [What you need](#what-you-need)
- [Values to replace](#values-to-replace)
- [1. Register the app's identifier](#1-register-the-apps-identifier)
- [2. Prepare push notifications](#2-prepare-push-notifications)
- [3. The certificate and the profiles](#3-the-certificate-and-the-profiles)
- [4. App Store Connect](#4-app-store-connect)
- [5. Build, sign and upload](#5-build-sign-and-upload)
- [6. Install and renew](#6-install-and-renew)
- [7. Turn on notifications](#7-turn-on-notifications)
- [The release scripts in a fork](#the-release-scripts-in-a-fork)

## What you need

- A Mac with Xcode 26 or later, the oldest Apple accepts for an iOS build uploaded to App Store
  Connect ([Upload builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/),
  read 2026-12-26), with the iOS platform installed
  ([additional Xcode components](https://developer.apple.com/documentation/xcode/downloading-and-installing-additional-xcode-components))
  and your Apple Account added in Xcode's settings.
- An iPhone with iOS 26 or later.
- A membership of the Apple Developer Program
  ([enrollment](https://developer.apple.com/help/account/membership/program-enrollment/)). A free
  account can only run the app from Xcode on your own iPhone, where it opens for 7 days
  (`ios/README.md` in the repository, under `On an iPhone`).
- The Account Holder or Admin role on that account, for identifiers, keys, certificates and
  profiles. Someone enrolled as an individual is the Account Holder.
- A clone of the repository, and the project's Node (the version in `.node-version`) first in your
  `PATH`.
- A relay, a bot and the Mac app already paired: the iPhone
  [joins as an added device](../features/iphone-app.md#the-iphone-app-joins-your-relay-as-an-added-device).
  The iPhone has to reach the relay at the address the pairing gives it: a relay paired as
  `127.0.0.1` serves that Mac alone ([the relay](relay.md)).

## Values to replace

The committed bundle identifiers belong to the maintainer's team, so choose your own under a domain
of yours. This page writes them as:

| Placeholder | What it names | Needed for |
|---|---|---|
| `com.example.pardner.ios` | The app (the Release build) | TestFlight |
| `com.example.pardner.ios.dev` | The dev app (the Debug build you run from Xcode) | Development alone |
| `com.example.pardner.ios.notifications` | The app's notification extension | TestFlight |
| `com.example.pardner.ios.dev.notifications` | The dev app's notification extension | Development alone |
| `group.com.example.pardner` | The App Group the apps and extensions share | TestFlight |

The build in step 5 takes your identifier and your group on the command line, so a fork changes no
file for it.
These are the places that hold the maintainer's values:

| Value | Where | When to change it |
|---|---|---|
| `io.github.duqaxxx.pardner.ios` and `.dev` | `PARDNER_APP_ID` in `ios/Pardner.xcodeproj` | To run from Xcode (`ios/README.md`, `On an iPhone`) or to use the release scripts |
| `group.io.github.duqaxxx.pardner` | `PARDNER_APP_GROUP` in `ios/Pardner.xcodeproj` | To run from Xcode or to use the release scripts |
| `io.github.duqaxxx.pardner.ios` | The log subsystem in `ios/Shell/LinkLog.swift` | Only to filter the unified log by your own identifier |
| The repository name and the app's identifier | The [release scripts](#the-release-scripts-in-a-fork) | Only to use those scripts |

## 1. Register the app's identifier

In the developer account, open `Certificates, Identifiers & Profiles`, then `Identifiers`, click
the add button, choose `App IDs` and register an explicit App ID for `com.example.pardner.ios`
([Register an App ID](https://developer.apple.com/help/account/identifiers/register-an-app-id/)).
Register `com.example.pardner.ios.dev` the same way if you also develop the app. Without it, skip
what step 2 says about the dev app.

## 2. Prepare push notifications

The app has a notification extension, the part iOS runs to read a notification before showing it,
and both are signed with an App Group, so do this step before any TestFlight build. The capabilities
of an App ID are the list of what an app may use.

Do it before step 3 if you can: changing an App ID makes the profiles that contain it invalid
([Enable app capabilities](https://developer.apple.com/help/account/identifiers/enable-app-capabilities/)).

1. Register the App Group `group.com.example.pardner`: `Identifiers`, the add button, `App Groups`
   ([Register an app group](https://developer.apple.com/help/account/identifiers/register-an-app-group/)).
2. On the App ID of the app, and on the dev one, enable `Push Notifications` and `App Groups`. Click
   `Configure` beside `App Groups` and assign the group. The `Configure` button of
   `Push Notifications` creates TLS certificates, which a token key (`.p8`) does not need.
3. Register an App ID for each notification extension
   (`com.example.pardner.ios.notifications` and `com.example.pardner.ios.dev.notifications`),
   enable `App Groups` and assign the same group.
4. Make two APNs keys, the keys a server signs its requests to Apple's push service with. Under
   `Keys`, click the add button, name the key, select `Apple Push Notification service`, click
   `Configure` and choose `Topic Specific`
   ([Create a private key](https://developer.apple.com/help/account/keys/create-a-private-key/)):

   | Key | Environment | Topic |
   |---|---|---|
   | For the dev app | `Sandbox` | `com.example.pardner.ios.dev` |
   | For the app | `Production` | `com.example.pardner.ios` |

Download each `.p8` file and note its key ID. Apple lets you download a key once. Keep the files
outside the repository, where only you can read them. Then give each key to your relay with
`pardner relay push-key`: [Notifications on the iPhone](relay.md#notifications-on-the-iphone).

## 3. The certificate and the profiles

The build for TestFlight is signed manually, with a certificate and a profile on your Mac. The API key of step 4
has the App Manager role, which cannot use Apple's cloud signing.

The certificate is of the type `Apple Distribution`, with its private key in your Keychain. In
Xcode's account settings, select your team, click `Manage Certificates`, then the add button, and
choose that type
([Create, export, and delete signing certificates](https://help.apple.com/xcode/mac/current/en.lproj/dev154b28f09.html)).

The profile is the file that ties the App ID to the certificate. Under `Profiles`, click the add
button, choose `App Store Connect` under `Distribution`, then the App ID of the app and your
certificate, give it a name and download it
([Create an App Store Connect provisioning profile](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/)).
Make a second one the same way for `com.example.pardner.ios.notifications`, the notification
extension.

Opening a downloaded file with Xcode 27.3 installed nothing (2026-12-26). Copy each into Xcode's
folder under its UUID, which is inside the file:

```bash
profile=path/to/downloaded.mobileprovision
folder="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
uuid=$(security cms -D -i "$profile" | plutil -extract UUID raw -o - -)
mkdir -p "$folder"
cp "$profile" "$folder/$uuid.mobileprovision"
```

## 4. App Store Connect

1. Create the app record: under `Apps`, click the add button, choose `New App`, then iOS, a name,
   a language, the bundle identifier of your app, an SKU (any identifier of your own) and who of
   your users has access
   ([Add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/)).
   The name `Pardner` may be taken: any name that is free works, and the name under the icon on the
   iPhone still comes from the project. The Account Holder has to have signed the latest agreement
   first.
2. Create an API key with the App Manager role: `Users and Access`, `Integrations`,
   `App Store Connect API`. An account that never used the API first shows `Request Access`: the
   Account Holder accepts the terms and submits it, and Apple reviews each request, so allow for a
   wait ([App Store Connect API](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/)).
   Then, under `Team Keys`, click `Generate API Key`. Download the `.p8` file, which you
   can do once, and note the key ID and the issuer ID. Generating a team key takes an Admin account
   ([Creating API keys](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api)).
3. Add yourself as an internal tester: in the app's `TestFlight` tab, add a group beside
   `Internal Testing`, turn on automatic distribution and invite the testers. They have to be users
   of your App Store Connect account
   ([Add internal testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)).

## 5. Build, sign and upload

Archive the app unsigned, from the root of the clone:

```bash
npm ci
ios/build.sh archive -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$HOME/pardner-ios/Pardner.xcarchive" \
  CODE_SIGNING_ALLOWED=NO CURRENT_PROJECT_VERSION=1 \
  PARDNER_APP_ID=com.example.pardner.ios PARDNER_APP_GROUP=group.com.example.pardner
```

The app takes its version from `package.json`. `CURRENT_PROJECT_VERSION` is the build number: give
each new upload of one version a higher one.

An unsigned archive carries no entitlements, the list in a signature of what the app may use. Other
projects report that the export keeps only those it finds in the archive, so that push would be
lost with no error. Before you export, sign the extension and then the app ad hoc, which needs no
certificate, each with its entitlements:

```bash
folder="$HOME/pardner-ios"
app="$folder/Pardner.xcarchive/Products/Applications/Pardner.app"
plutil -create xml1 "$folder/extension.entitlements"
plutil -insert 'com\.apple\.security\.application-groups' -json '["group.com.example.pardner"]' \
  "$folder/extension.entitlements"
cp "$folder/extension.entitlements" "$folder/app.entitlements"
plutil -insert aps-environment -string production "$folder/app.entitlements"
codesign --force --sign - --entitlements "$folder/extension.entitlements" \
  "$app/PlugIns/PardnerNotifications.appex"
codesign --force --sign - --entitlements "$folder/app.entitlements" "$app"
```

Write `~/pardner-ios/export-options.plist`, with your Team ID (in the developer account's
membership details), your two bundle identifiers and the names you gave their profiles:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>destination</key>
  <string>export</string>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>
  <key>signingStyle</key>
  <string>manual</string>
  <key>signingCertificate</key>
  <string>Apple Distribution</string>
  <key>teamID</key>
  <string>YOUR_TEAM_ID</string>
  <key>provisioningProfiles</key>
  <dict>
    <key>com.example.pardner.ios</key>
    <string>YOUR_PROFILE_NAME</string>
    <key>com.example.pardner.ios.notifications</key>
    <string>YOUR_EXTENSION_PROFILE_NAME</string>
  </dict>
</dict>
</plist>
```

Export the signed IPA, the file that goes to Apple:

```bash
xcodebuild -exportArchive \
  -archivePath "$HOME/pardner-ios/Pardner.xcarchive" \
  -exportPath "$HOME/pardner-ios/export" \
  -exportOptionsPlist "$HOME/pardner-ios/export-options.plist"
```

The first time `codesign` uses the certificate, macOS asks for access to the Keychain: choose
`Always Allow`. The command seems to hang while that window waits.

Before you upload, read what the IPA was signed with:

```bash
ditto -x -k "$HOME/pardner-ios/export/Pardner.ipa" "$HOME/pardner-ios/check"
app="$HOME/pardner-ios/check/Payload/Pardner.app"
codesign -d --entitlements - --xml "$app" | plutil -p -
codesign -d --entitlements - --xml "$app/PlugIns/PardnerNotifications.appex" | plutil -p -
```

The app has to list `aps-environment` as `production` and your group under
`com.apple.security.application-groups`, and the extension your group. Without them, notifications
do not arrive or read `Something is waiting`.

Upload it with the API key of step 4:

```bash
xcrun altool --upload-package "$HOME/pardner-ios/export/Pardner.ipa" --wait \
  --api-key YOUR_KEY_ID --api-issuer YOUR_ISSUER_ID \
  --p8-file-path path/to/AuthKey_YOUR_KEY_ID.p8
```

Apple also accepts uploads from Xcode and from its Transporter app
([Upload builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/));
neither has been tried with this project.

The app's `Info.plist` sets `ITSAppUsesNonExemptEncryption` to `false`, so App Store Connect asks no
export compliance questions for a build
([the key](https://developer.apple.com/documentation/bundleresources/information-property-list/itsappusesnonexemptencryption)).
If you add cryptography of your own to the app, check that the value still holds.

## 6. Install and renew

Update the relay and the bot first, to the same release as the app or a later one: the app registers
for notifications as soon as it is paired, and a relay that is older closes the bot's connection at
each notification.

Accept the invitation in the TestFlight app on the iPhone and install the build, then
[pair it](../features/iphone-app.md#the-iphone-app-joins-your-relay-as-an-added-device).

- A TestFlight build can be tested for 90 days, after which the app stops opening. Run step 5 again
  before then.
- A distribution profile lasts a year. When it expires, or its App ID gains a capability, make a new
  one and copy it in as in step 3.

## 7. Turn on notifications

1. Give the relay the `Production` key of step 2, with your app's identifier as the topic:
   [Notifications on the iPhone](relay.md#notifications-on-the-iphone). An app run from Xcode takes
   the `Sandbox` key and the `.dev` identifier.
2. Open the app and allow notifications when iOS asks, which it does once a person is paired. If you
   refused, turn them on in iOS's Settings and open the app again.

The relay's log has a line for each notification it sends. What a notification shows, and what the
app does with one, is in [the iPhone app](../features/iphone-app.md).

## The release scripts in a fork

The steps above need none of the repository's release automation. The maintainer's releases go
through `.github/workflows/release-ios.yml`, which archives the app when a `v*` tag is pushed, and
`desktop/build/release-ios.ts`, which signs and uploads that archive on the maintainer's Mac
([Releasing the app](../releasing-the-app.md#the-iphone-app)). The same tag starts the npm and Mac
app release workflows.

To use them in a fork, turn GitHub Actions on in the fork's `Actions` tab, where it starts off. A
tag needs a successful CI run of its commit, and CI runs on `main` only for a commit that changes
`package.json`. Change `PARDNER_APP_ID` and `PARDNER_APP_GROUP` in the project and these parts,
which work for this repository alone:

- `REPO` in `desktop/build/release-tools.ts`, the repository whose runs, artifacts and attestations
  the script reads. The Mac app's release script uses it too.
- `IOS_IDENTIFIER` and `IOS_APP_GROUP` in `desktop/build/release-ios.ts`, which go into the
  signing of the archive, the export options, the checks of the archive and of the IPA, and the
  exact list of entitlements the app and the extension must hold. The extension's identifier follows
  the app's.
- The tests of the release scripts (`test/desktop/release/release-app.test.ts`, `release-ios.test.ts`
  and `test/desktop/phone-build.test.ts`), which hold the repository's name, the identifiers and the
  group: CI fails until they hold yours.
- The publish window. The script stops unless `PARDNER_RELEASE_WINDOW_OPEN` is `1`, and before it
  deletes CI's artifact it runs the program `PARDNER_RELEASE_WINDOW_CHECK` names, which exits 0 when
  publishing is allowed. The wrapper that sets both is not in the repository, nor is the
  `release.sh` that some of the script's messages name.

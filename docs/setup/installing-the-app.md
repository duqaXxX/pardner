# Setup: installing the app

Back to [Setup](../setup.md).

The sections of this page:

- [Requirements](#requirements)
- [Install](#install)
- [The first open](#the-first-open)
- [Checking the download](#checking-the-download)
- [Updating the app](#updating-the-app)

## Requirements

An Apple silicon Mac (the release's zip is built for arm64; an Intel Mac builds the app from source, see
[Building the app](../../CONTRIBUTING.md#building-the-app)) on macOS 26 or later.

## Install

1. Open [the latest release](https://github.com/duqaXxX/pardner/releases/latest) and download
   `Pardner-<version>-arm64.zip`. The other file, `app-manifest-arm64.bin`, is what the app reads to update itself; an
   install by hand never uses it.
2. Double-click the zip in Finder: it unpacks to the app, Pardner.
3. Move the app to the Applications folder, then open it as the next section says.
4. The app pairs with your relay and your bot: [A relay on this Mac](relay.md#a-relay-on-this-mac) prints the
   relay's text, and [Setup](../setup.md#part-1-the-bots-text) lets the bot in.

## The first open

The first time the downloaded app is opened, macOS says that "Pardner.app" was not opened because Apple could not verify it is
free of malware, and offers `Move to Trash` and `Done`. The app is signed ad hoc, with no Apple Developer ID, and Apple has not
notarized it, so macOS cannot verify it.

Choose `Done`, not `Move to Trash`. Then, with the steps of Apple's page
[Safely open apps on your Mac](https://support.apple.com/en-us/102445) (read 2026-12-14): after that first attempt to open the
app, open System Settings, click `Privacy & Security`, scroll down and click `Open Anyway`, then `Open` in the prompt that
follows. macOS then saves the app as an exception to your security settings, as that page says.

The first time the app runs from an Applications folder, it may close and open again by itself, once. macOS reads the
scroll bar setting as an app starts, so the restart is how the app has its thin scroll bar from the first launch; the
setting is the app's own, and the Mac's is not changed.

## Checking the download

The SHA-256 of the zip (`shasum -a 256 Pardner-<version>-arm64.zip`) is the digest GitHub shows beside the file on the
release page. To see that the repository's release workflow built the zip, run
`gh attestation verify Pardner-<version>-arm64.zip --repo duqaXxX/pardner --signer-workflow duqaXxX/pardner/.github/workflows/release-app.yml`. Why the release carries a signed manifest as well
is in [Releasing the app](../releasing-the-app.md).

## Updating the app

The app looks at the latest release when it starts. A newer one appears in `About` in Settings, and the app installs it from the
signed release after checking it against the manifest ([About](../features/desktop-settings.md)).

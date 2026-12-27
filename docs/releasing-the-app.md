# Releasing the app

The Electron app is released apart from the npm package: a GitHub Release holds the app's zip and a signed manifest, and the app
reads them to update itself ([About](features/desktop-settings.md#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot)).
Back to [Contributing](../CONTRIBUTING.md#releases).

## The two assets

- `Pardner-<version>-arm64.zip`: the release app, made by `ditto -c -k --keepParent`. It is built by CI on an Apple silicon runner, never on the owner's Mac; there is no x64 release.
- `app-manifest-arm64.bin`: the version, the architecture, the zip's size (1 byte to 1 GiB) and SHA-256, and the oldest bot and relay the app works with
  (`pardner.requires.app` of the tag's `package.json`, empty for none), followed by an ECDSA P-256 signature over all of it
  (`desktop/main/app-manifest.ts`). The signature uses a key that lives on the owner's Mac, encrypted with a passphrase, and never in a CI job:
  a test fails unless `.github/workflows/release-app.yml` keeps its four permissions (`contents: read`, `actions: read`, `id-token: write`,
  `attestations: write`) and holds no `secrets.`, and others do the same for `release-ios.yml` and `release.yml`.

Why the manifest is signed: the zip is built and kept on GitHub, so whoever could change a release there could change the app a Mac installs. The app therefore
installs nothing it cannot match to the manifest. It opens the manifest with the public keys it carries, downloads the zip only up to the signed size and compares its
SHA-256 with the signed one, and only the key on the owner's Mac can make a manifest the app accepts. Installing by hand (downloading the zip from the release page,
opening it and moving the app to Applications) never reads the manifest: the trust there is in the release page. `gh attestation verify <zip> --repo duqaXxX/pardner` shows that
the zip was built by `release-app.yml` from the tag, and the SHA-256 GitHub shows beside the file is the one the manifest signs.

The app carries at most two public keys (`desktop/main/update-keys.ts`, the older first). `node desktop/build/app-signing-key.ts <current|next>`
makes a key: a passphrase-encrypted PKCS#8 file in `~/.config/pardner-release/` and the line to paste into `update-keys.ts`. It asks for a passphrase of at least 20 characters, typed twice,
and never overwrites a key. It then offers to store that passphrase in the macOS Keychain item
`pardner-release-passphrase`, through `security -i` with the command on stdin so that the passphrase is in no command line; a passphrase with a character
that command cannot carry safely is refused, and the message says how to store it by hand. The item holds one passphrase, the one of the key that signs (the
first key of `update-keys.ts`), and the offer replaces its value: it is answered yes for that key alone. `node desktop/build/app-signing-key.ts show <current|next> [folder]` asks the passphrase of a key that exists and prints its line again. The app carries both keys; an app whose list is empty (a test run) makes no request.

## What a release does

The owner pushes the tag, and three workflows start on it: `release.yml` publishes the npm package, `release-ios.yml` archives the
[iPhone app](#the-iphone-app), and `release-app.yml` builds the zip on a GitHub-hosted
macOS runner with `desktop/build/build-release-zip.ts`, attests it (`actions/attest`) and keeps it as the artifact `pardner-app-<tag>` for seven days.
It makes no release and signs nothing: it holds no key. Like `release.yml`, it stops before building unless the tag names `package.json`'s version, the version is not a
prerelease, `docs/CHANGELOG.md` has its dated section, the commit is on `main` and CI's push run on it succeeded. The wrapper that runs the Mac's script waits for the npm and app runs
with `node desktop/build/release-tools.ts wait`: each has ten minutes to appear and an hour to end, and a commit with two runs of one workflow stops the release. The script itself needs the
`Release app` run to have succeeded.

The maintainer's Mac then runs `node desktop/build/release-app.ts v<version>`, through a wrapper outside the repository that checks the publish window.
It refuses, before it downloads anything, unless:

- the publish window is open, the tag has the form `v<major>.<minor>.<patch>`, and the Mac is an arm64 Mac;
- the signing key file exists;
- the tag's commit is on `origin/main` and every `Release` run on it concluded `success`;
- no release exists for the tag (a leftover draft is named for the owner to delete, so a rerun never makes a second);
- the tag's `package.json` holds that version, its `pardner.requires` reads and its app minimums are plain `x.y.z` versions;
- the tag's `update-keys.ts` carries a key, and, once a release exists, the version is above the latest release's and that release carries the tag's first key (as either of its two)
  (the first key of the tag signs, so that the apps of the previous release can verify it).

It then downloads the artifact of the one `Release app` run on the tag's commit, which must have succeeded, into a new empty folder, and checks the zip before it
opens it: `gh attestation verify` with this repository, the signer workflow `release-app.yml`, the source ref `refs/tags/<tag>`, the tag's commit as source digest
and `--deny-self-hosted-runners`. A zip that was not built by that workflow on that tag fails here. It unzips to a scratch folder and checks the bundle identifier,
the version, the bundle's signature, the size and the SHA-256.

The passphrase is read from the Keychain item last, by the script alone, and never printed. The script signs the manifest, opens it with the app's own function
under the keys the tag carries, rechecks the publish window, creates a draft release, uploads the zip and the manifest, rechecks the window again and publishes
the release as the latest as its last act, so that no app sees a release without its assets.

A run that stops before the draft leaves nothing on GitHub. If the artifact is older than seven days, the `Release app` run is re-run to make a new one.

Once the release is published, the wrapper deletes CI's copy of the zip with `node desktop/build/release-tools.ts delete-artifact`, and the iPhone's script deletes its
archive the same way. This happens only while the publish window is still open. A deletion that does not go through is a notice, since the artifact expires by itself.

## The iPhone app

The same tag puts the iPhone app on TestFlight for internal testers, the users of the maintainer's App Store Connect account who
are in its internal group. There is no App Store release. `release-ios.yml` archives the app for a device on a `macos-26` runner,
unsigned, with the run's attempt as the build number, attests the zip of the archive and keeps it as the artifact
`pardner-ios-<tag>` for seven days. It holds no Apple key and no certificate. The checks of the tag are the ones the other
two workflows make (`.github/scripts/check-release-tag.sh`).

Once the Mac app's release is published, the wrapper runs `node desktop/build/release-ios.ts v<version> <commit>` on the
maintainer's Mac. The script:

1. waits for the `Release iOS` run of the commit, with the limits of the Mac app's runs, and reads its attempt;
2. asks App Store Connect for the build of that number and version. `VALID` ends the run, `PROCESSING` is waited for up to an hour,
   `FAILED`, `INVALID` or an answer it cannot read stops it, and only an empty list goes on. A list that turns empty after `PROCESSING` stops it too;
3. downloads the artifact and makes the checks of the Mac app's zip: the one successful run of the commit, the one file, the
   attestation of `release-ios.yml` for the tag and the commit, the bundle identifier and the version;
4. signs the app's notification extension and then the app ad hoc in the archive, each with its entitlements, since CI's
   unsigned archive carries none;
5. exports a signed IPA with manual signing, the distribution certificate of the Keychain and one provisioning profile for each
   of the two, with no Apple account session;
6. checks the IPA, the app and the extension each: identifier, version, build number, team, and entitlements equal to the list
   in the script, the App Group for both and `aps-environment` `production` for the app;
7. uploads it with `altool --upload-package --wait`, and deletes CI's artifact.

A failure here leaves npm and the Mac app released. While the release is the latest, running the wrapper on the tag again does
the iPhone alone. Once a later version is released, the earlier one never reaches TestFlight. If the artifact has expired, re-run
`Release iOS` first. When Apple marks a build invalid for a cause outside the commit, re-run `Release iOS` for a new build number;
when the cause is in the commit, release the next patch.

A TestFlight build expires 90 days after its upload, and the app then stops opening until a new release.

### What the maintainer's Mac needs

How to make the API key, the certificate and the profile on Apple's side is in
[Setup: the iPhone app on your own TestFlight](setup/iphone-app.md).

- The file `~/.config/pardner-release-ios/ids.env`, which holds `TEAM_ID`, `KEY_ID`, `ISSUER_ID`, `APPLE_ID` (the app's Apple ID
  in App Store Connect), `PROFILE_NAME` (the name of the app's profile) and `NOTIFICATIONS_PROFILE_NAME` (the extension's).
  None of them is a secret. With no `pardner-release-ios` folder the release succeeds
  and prints that the iPhone app was not released.
- An App Store Connect API key with the App Manager role, in the Keychain item `pardner-release-ios-key`. Store it once with
  `node desktop/build/release-ios.ts store-key <file.p8>`, which sends it on the stdin of `security -i` and reads it back to
  compare; then delete the `.p8` file. For the upload alone the script writes the key to a file in a folder of mode 700, which it
  removes afterwards, on a signal too. A run killed outright (`SIGKILL`, a power loss) leaves that folder, and the next run of the
  script removes it. The folder of a run that is still going stays. The folder's name holds the run's process id, so one whose id
  another program has taken goes at the first run after it is two hours old. A process of the Mac's user can read the item or that file,
  and the key works from any machine until revoked, on every app of the account, within its role.
- An `Apple Distribution` certificate with its private key in the Keychain (the first export waits on a window of the Keychain:
  choose `Always Allow` for `codesign`), and two App Store Connect provisioning profiles installed on the Mac, for
  `io.github.duqaxxx.pardner.ios` and `io.github.duqaxxx.pardner.ios.notifications`. A profile lasts a year. When one
  expires, or its App ID gains a capability, the export fails until a new one is downloaded.

Measured on 2026-12-26 with Xcode 27.3: an unsigned archive of the app, before it had the extension, exports with manual
signing, and the IPA verifies and embeds the profile. On 2026-12-27 the ad hoc signing was run on an unsigned archive with the
extension. Not tried yet: the export of the two with their profiles, the script's check of the entitlements on a real IPA, reading builds through the API with the App Manager
role, and the upload with the key file.

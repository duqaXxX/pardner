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
  `attestations: write`) and holds no `secrets.`, and another does the same for `release.yml`.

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

The owner pushes the tag, and two workflows start on it: `release.yml` publishes the npm package, and `release-app.yml` builds the zip on a GitHub-hosted
macOS runner with `desktop/build/build-release-zip.ts`, attests it (`actions/attest`) and keeps it as the artifact `pardner-app-<tag>` for seven days.
It makes no release and signs nothing: it holds no key. Like `release.yml`, it stops before building unless the tag names `package.json`'s version, the version is not a
prerelease, `docs/CHANGELOG.md` has its dated section, the commit is on `main` and CI's push run on it succeeded. The wrapper that runs the Mac's script waits for both runs to end, and
the script itself needs the `Release app` one to have succeeded.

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

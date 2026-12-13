# Releasing the app

The Electron app is released apart from the npm package: a GitHub Release holds the app's zip and a signed manifest, and the app
reads them to update itself ([About](features/desktop-settings.md#the-electron-apps-about-pane-shows-the-versions-of-the-app-the-bots-and-the-relays-and-updates-a-bot)).
Back to [Contributing](../CONTRIBUTING.md#releases).

## The two assets

- `Pardner-<version>-arm64.zip`: the release app, made by `ditto -c -k --keepParent`. Only an Apple silicon Mac packs it; there is no x64 release.
- `app-manifest-arm64.bin`: the version, the architecture, the zip's size (1 byte to 1 GiB) and SHA-256, and the oldest bot and relay the app works with
  (`pardner.requires.app` of the tag's `package.json`, empty for none), followed by an ECDSA P-256 signature over all of it
  (`desktop/main/app-manifest.ts`). The signature uses a key that lives on the owner's Mac, encrypted with a passphrase, and never in a CI job:
  a test fails unless `.github/workflows/release.yml` keeps `contents: read` and holds no `secrets.`.

The app carries at most two public keys (`desktop/main/update-keys.ts`, the older first). `node desktop/build/app-signing-key.ts <current|next>`
makes a key: a passphrase-encrypted PKCS#8 file in `~/.config/pardner-release/` and the line to paste into `update-keys.ts`. It asks for a generated
passphrase of at least 20 characters and never overwrites a key. The list ships empty until the first signed release; an app with no key makes no request.

## The script

`node desktop/build/release-app.ts v<version>` runs on the owner's Mac after the tag, through a wrapper outside the repository that checks the publish
window. It refuses, before packing anything, unless:

- the publish window is open, the tag has the form `v<major>.<minor>.<patch>`, and the Mac is an arm64 Mac;
- the signing key file exists and the script has a terminal to ask its passphrase on;
- the tag's commit is on `origin/main` and every Release run on it concluded `success`;
- no release exists for the tag (a leftover draft is named for the owner to delete, so a rerun never makes a second);
- the tag's `package.json` holds that version, its `pardner.requires` reads and its app minimums are plain `x.y.z` versions;
- the tag's `update-keys.ts` carries a key, and, once a release exists, the version is above the latest release's and that release carries the tag's first key (as either of its two)
  (the first key of the tag signs, so that the apps of the previous release can verify it).

It then adds a worktree at the tag, runs `npm ci` and `npm run electron:fetch` there, refuses an unclean tree, packs the release set, checks the bundle's signature,
zips it and hashes the zip. The passphrase is asked last. The script signs the manifest, opens it with the app's own function under the keys the tag carries, creates a draft
release, uploads the zip and the manifest, and publishes it as the latest release as its last act, so that no app sees a release without its assets.

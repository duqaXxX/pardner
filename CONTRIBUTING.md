# Contributing

## Reporting a problem

Open an issue with the **Bug report** or **Feature request** form; blank issues are turned off.
The bug form asks for the pardner and Claude Code versions, what you did, what you expected
and what happened. Leave out tokens, real chat ids, paths from your machine and excerpts of real
sessions. A vulnerability goes to the **Security** tab, never to an issue (see
[SECURITY.md](SECURITY.md)).

## Sending a change

1. Fork, branch, and keep one subject per pull request.
2. Run the checks below; CI runs the same ones.
3. Update the doc a change makes false in the same commit, and add a line under `## Unreleased`
   in [docs/CHANGELOG.md](docs/CHANGELOG.md) for a change in behaviour. `test/docs.test.ts`
   fails on a name a doc cites that the source no longer defines (`sinks.ReplySink`,
   `ThreadSession.mode`), and on a variable or a word that
   [docs/setup.md](docs/setup.md) does not name.
4. A new `/word` of the daemon is a member of the `Word` union of `src/core/commands.ts` with its
   entry in `WORD`, and needs a line in the `/guide` text (the `GUIDE_` parts of `src/core/texts.ts`, which
   `src/core/guide.ts` assembles) and in `texts.HELP_WORDS`: `test/core/commands.test.ts` fails until both explain it. Change the guide
   whenever a behaviour it describes changes. The word also needs a row in the Commands table of
   [README.md](README.md), which `test/docs.test.ts` checks against `WORD`.
5. The README is the landing page and has a word limit (`README_WORD_LIMIT` in
   `test/docs.test.ts`): describe a feature in [docs/setup.md](docs/setup.md), and change the
   README only when one of its lines stops being true.

## Adding an agent or a chat

An agent and a chat are modules, chosen by name in the configuration ("Modules" in
[docs/architecture.md](docs/architecture.md)). No second real agent or chat ships. The seams were
shaped on the Claude back end, the relay chat provider and two test modules, so the first real module
may find a seam that needs a change: open an issue before writing one.

1. Implement the seam: `AgentBackend` and `AgentSession` of `src/agent/seam.ts`, or `ChatProvider`,
   `ThreadChat` and `ChannelChat` of `src/chat/seam.ts`. A chat provider checks that it was the
   owner on every inbound path before it calls `ChatInbound`; for the deletion of a root
   (`rootGone`), where the chat's event does not say who deleted it, it checks that the deleted
   message's author is the owner. Of the core it imports
   `src/core/port.ts` alone. An agent also gives its words (`AgentWords`): what it is called,
   the prefix of its commands (`commandPrefix`), and the names of its own commands that start a new session, log in and log out, which the core
   answers itself, the shell lines that continue a session (null with no terminal) and open the agent to trust a folder,
   and the commands of its terminal that a session does not offer, which the core answers too, the names a bot built on it may not carry (`brand`), and the tools its terminal shows in words or a preview of its own (`ToolVocabulary`, on the back end and the entry as `tools`; `NO_TOOL_WORDS` when it has none). The rules the core relies on beside the types, and which of them a conformance
   check holds, are in [docs/architecture/module-contracts.md](docs/architecture/module-contracts.md), under "What an agent must do
   that the types do not say" and "What a chat must do that the types do not say".
2. Declare the capabilities truthfully (`Capabilities`, `ChatCapabilities`). A capability left
   false means the feature is not offered; the conformance suite checks the declarations it can
   against what the module does (a member present exactly when it is declared, a list that matches
   the capabilities) and runs the checks of a capability only for a module that declares it.
3. Export an entry (`AgentEntry` or `ChatEntry`): the variables the module reads, `required` and
   `optional`, `limitsHeading`, `words` (`ModuleWords`: the `names` only the module has, whole-string
   `literals`, and `patterns` for the names of its API; empty lists when there are none) and `build`. Either entry may also give `setup`, the questions `pardner setup`
   asks to write its variables (`relaySetup` in the relay chat's module, `claudeSetup` in
   `src/agent/claude/module.ts`); without it the owner writes them by hand. A module's setup must
   ask or set every variable it declares, and ask for no other: `test/setup-coverage.test.ts`
   fails otherwise, and a question whose check sets other variables names them in `sets`. An
   `AgentEntry` gives its `brand` again, readable without a back end, for `pardner setup`, and may also give `executable`, the agent's own command line program: `pardner service
   install` puts the folder where the owner's terminal finds it on the service's `PATH`. `src/agent/claude/module.ts` and the relay chat's module are the two
   that exist.
4. Run the conformance suite against it. In `test/conformance/agent.test.ts`, call
   `agentConformance` with a harness (`AgentHarness` in `test/conformance/agent.ts`) that creates
   an instance of the agent in a world of its own (`AgentWorld`) and plays it: the suite asks it to
   say a text, call a tool, ask a question, run its effort command or die, and reads the events. In
   `test/conformance/chat.test.ts`, call `chatConformance` with a function (`MakeRig` in
   `test/conformance/chat.ts`) that builds a rig (`ChatRig`): the provider, a channel and a thread,
   the owner, somebody else and the owner's user id in another workspace (`ownerElsewhere`) as people who write and click, whether the chat can show a line to
   the owner alone, and a way to read what the chat shows. A check that needs a capability the module does not declare
   is skipped by name. A session is named by `session_started` only once a start that resumes its
   id would succeed (the core stores the id at once, and the thread's start resumes it before any
   prompt); the suite checks that for a harness whose world refuses a resume of an id the agent
   has no record of (`AgentHarness.refusesUnrecordedResume`). `node --test
   test/conformance/agent.test.ts` runs one file.
5. Add the entry to `REGISTRY` in `src/registry.ts`.
6. Name its variables in [docs/setup.md](docs/setup.md); `test/docs.test.ts` fails on a variable
   of any entry that the page does not name.
7. Document it. An agent or a chat gives its entry a `limitsHeading` and writes that section of
   [docs/limits.md](docs/limits.md) (`## Limits of ...`): for an agent, every difference found
   between a session started from the chat and the agent's own terminal, each measured or sourced,
   with the column `Looked into`; for a chat, what its client or its platform limits;
   `test/docs.test.ts` requires one such section for each agent and each chat in the registry.
   A chat also writes its provider page, `docs/<name>-provider.md` with `<name>` the registry
   name: how it draws a reply and the requests, what it checks on each inbound path, the platform
   calls it relies on and what was measured about them, each with its date and version, as
   [docs/relay-provider.md](docs/relay-provider.md) does. `docs/architecture.md` states the core
   and the seams in words that fit any chat and links to the page; `test/docs.test.ts` fails
   when a chat in the registry has no page or the architecture does not link to it. If the chat
   needs an app or an account set up by hand, its part of [docs/setup.md](docs/setup.md) and
   its manifest, when the platform takes one, are part of the module, and its `setup` entry
   asks for the variables that part names.
   An agent whose SDK or protocol the source depends on adds a surface document like
   [docs/sdk-surface.md](docs/sdk-surface.md) (every type, field, option and value used, with its
   source) and a probe that checks it on each release, or says in its section of the limits that
   it has no probe. Its `tools` vocabulary (`ToolVocabulary`) is part of the module, declared on
   the back end and the entry.

The core and the chat hold nothing that only one agent does: no tool name or input key, no command
prefix, no status or end word of an SDK, no settings layer, no list sentinel, no turn shape or
event order measured on one agent. Each is a field of the seam, a `Capabilities` flag or an
`AgentWords` entry that the module fills, and a seam member that a capability gates is optional.
The tests follow the same line: those under `test/core/`, `test/chat/` and `test/scenario/` use
the plain agent (`test/support/plain-agent.ts`) and never reach `src/agent/<module>/`, directly or
through a support file or a source file (`src/registry.ts` imports the modules; a scenario reaches
it only through the daemon, with a registry of its own). A test that runs the core over one module's recorded stream lives under
`test/agent/<module>/`. `test/vocabulary.test.ts` enforces both, and fails on: a string literal in `src/core/`,
`src/chat/` or an entry file (`src/host/` and the files at the top of `src/`, but the registry)
equal to any name in the entry's `toolNames` or its vocabulary, but in a constant it lists by
name in `LABELS` (a task kind's label, a button's); a name of the agent's SDK there, read from
`docs/sdk-surface.md`, a model alias of the recorded model list, and an `AgentWords` string
behind the command prefix (`/clear`), apart from the few it lists with a reason; a literal of a
module's `words` (`blocks`, `team_id`) in the core or an entry file; and a Web API method name
(`chat.update`) anywhere outside the modules.

The same line holds for the chat: nothing under `src/core/` holds what only one
chat does. A test under `test/core/` or `test/scenario/` uses the memory chat and neutral ids (`chan-1`,
`thread-1`, `msg-1` from `test/support/ids.ts`, the owner `alice`) and never reaches
`src/chat/<module>/`, directly or through a support file,
and holds no timestamp or id shaped like a chat's (`1700000000.000100`, `U000ALICE`);
the helpers that are not a chat's (`FakeClock`, `AsyncEvent`) come from their own files. A test
of the core through a provider lives under `test/chat/<module>/`. `test/vocabulary.test.ts`
enforces the imports. A new chat adds its rig to `test/conformance/chat.test.ts`, with the
owner's user id in another tenant of the chat (`ownerElsewhere`), so that the suite sends a
message, a click and a form from each person who is not the owner through it.

`test/support/plain-agent.ts` and `test/support/memory-chat.ts` are the worked examples: each is
written against its seam and `src/core/port.ts` alone and declares few capabilities, and the
scenario under `test/scenario/` runs the daemon with the two selected by name. The memory chat
shows the part of a chat that the seam asks of it: it keeps the order of its own messages and
decides by its own rule which reply shows the list of what still runs and which reply is last or
overtaken. The turn-end message goes under the reply the session names.

Two tests refuse what a module must not do, by layer, so that they hold for a module that is not
there yet. `test/imports.test.ts` fails when the core imports a module, when a module imports
another module (of its layer or the other), when anything but `src/daemon.ts` imports
`src/registry.ts`, when anything but `src/main.ts` imports `src/daemon.ts`, when anything imports
`src/main.ts`, when a chat provider imports anything of the core but its port, when the host layer
(`src/host/`) and the three layers import each other, when a code host (`src/code-host/`) imports
another layer or the core, and when a package is imported by a module
(or the host layer) that does not list it; it also fails on an `import()` whose specifier is not a literal and on `createRequire`, which it cannot
read. A new module adds its package to `LIBRARIES` in that test. `test/vocabulary.test.ts` fails on
an identifier or a string outside the module directories under `src/agent/`, `src/chat/` and
`src/code-host/` and `src/registry.ts` that names an agent, a chat or a code host (the names of
GitHub that messages already carry are listed in the test): the name of each module directory is one of the
words, read from the disk, so a module's own words stay in its directory and a text of the core
takes the module's name from `AgentBackend.name` or `ChatProvider.name`. A new module declares
the words only it has (its library, what it calls things, the names of its API) as `words` on its
entry, a required field, in a `words.ts` of its directory (a code host declares them as
`moduleWords`, in its `module.ts`).

## Checks

The daemon is TypeScript, in three layers: `src/agent/` (the Claude back end), `src/core/` and
`src/chat/` (the relay chat provider), with the code hosts in `src/code-host/` (a contract and the
GitHub module) and `src/registry.ts` and `src/daemon.ts` joining them
(`src/main.ts` is the entry: it checks the Node and loads `src/daemon.ts`).
`src/relay-link/` is the one dial to a relay, TLS 1.3 with the relay's key pinned, which the relay chat
and the Electron app's link both use.
`test/imports.test.ts` fails when a layer imports what it must not. Run from the repository root:

```bash
npm ci
npm run check
```

`npm run check` runs Biome (`biome check .`), `tsc --noEmit` (again, apart, on `src/protocol/`
and `src/platform-js/`), and the tests. They need Node 26.5.1 or
later, the `engines` of `package.json` that the installed package needs too; CI runs the exact
version in `.node-version`, and a test holds it at or above that floor. One job, `Other Node tests (macOS)`,
runs `npm test` again on the floor itself, the version in `.node-version-floor`, which a test holds equal to it, and skips `test/desktop/`, whose code runs on Electron's Node. Node runs the tests
from the sources, with the types stripped, so they need no build; they start no Claude Code process
and open no connection. One file: `node --test test/config.test.ts`. `npm run format` applies
Biome's fixes, and `npm run build` compiles `src/` to `dist/`.

`npm test` runs the suite through `.github/scripts/run-tests.mjs`, in a temp folder made for that
run (`/tmp/pt-XXXXXX` on macOS and Linux) and handed to the tests as `TMPDIR`, `TMP` and `TEMP`, so
two suites on one machine do not see each other's files. The run fails when a test leaves a
`pardner-*` entry there, and removes the folder at the end. A run with no arguments, outside CI,
with no `--test` flag in `NODE_OPTIONS`, that passes on a clean git tree writes the tree's hash, the
Node version and a hash of `node_modules/.package-lock.json` to `pardner-suite-passed` in the
checkout's git dir, for a hook that wants to skip a second run of the same tree. A whole run that
fails deletes that file. `PARDNER_TEST_SKIP_DIRS=desktop npm test` leaves the named directories of
`test/` out (the floor job's run); such a run records no pass, and a name that is no directory ends it.
`PARDNER_TEST_PART=linux npm test` runs only the folders whose tests depend on no platform
(`test/desktop/reading`, `test/desktop/markdown` and `test/github`, listed once, in
`.github/scripts/test-files.mjs`), and `PARDNER_TEST_PART=macos npm test` runs every other file.
Unset, a run takes both, and a run with it set records no pass. Any other value ends the run, and so
does the variable set together with `PARDNER_TEST_SKIP_DIRS`.

With `PARDNER_TEST_FAILURES` naming a folder, the window tests leave there what the app showed: an
image and the HTML of each of its pages, under file names made from the title, and a `log.txt` that
gives the whole title, each page's address and what could not be taken. A test that drives a page or
the app is captured when it fails, under the test's title. A test that runs a scenario to its end has
the scenario captured as it ends, also when the test then passes, under the scenario's name and
parameters. The iPhone's end to end run leaves each simulator's result bundle there. Without the
variable nothing is captured. A window test closes its page in `after` or `t.after`: a `finally` in
its body would close the page before the capture. CI sets the variable, and a red run of the desktop
or iPhone tests keeps the folder as an artifact for 14 days.

Prose, comments and commit messages are English; `test/docs.test.ts` (markdown) and
`test/english.test.ts` (source comments) fail on an Italian paragraph.

CI runs the tests on macOS, the one system the daemon supports, and lint and types on Linux, which
claims no support. The unit tests of the three folders above run on Linux, in a job of their own,
`Node tests (Linux)`: those of `test/desktop/reading` and `test/desktop/markdown` run there alone, and
those of `test/github` also run on macOS, with `npm test` on the Node floor. `Tests (macOS)`, which
the main ruleset requires by that name, fails when one of six parallel jobs does:
`npm test` on macOS; `npm test` on Linux;
`npm test` on the Node floor, then `test:electron-node` ([Building the app](#building-the-app)); the
two halves of `test:desktop`; the iPhone's (`ios/README.md`). `Sensitive-data scan`
checks the pushed diff for secrets and private text (`.github/scripts/scan-sensitive-diff.sh`). CodeQL
(`codeql.yml`, which uploads main's Swift result for a pull request, or a merge into `main`, that changes
nothing that analysis reads; its weekly run analyses the whole) and `published-text-scan.yml` (issues, pull
requests and comments) are workflows of their own.
A pull request is ready once every job is green. `npm run test:linux` runs the suite in Docker (the Node of `.node-version` unless `PARDNER_LINUX_IMAGE` names another image, a clean copy, a user that is not
root) to find what a Linux host would change; `npm run test:linux -- --ref <rev>` runs it on one
commit. CI does not run it. A test whose subject exists on some systems only says so with `skip` and
the reason.

Each CI step that runs `node --test` lists its 20 slowest test files in the run's summary:
`npm test`, the two halves of `test:desktop` and `test:electron-node` add the reporter
`.github/scripts/slowest-files.mjs` when `GITHUB_STEP_SUMMARY` is set. The seconds are a file's test
time, without the start of its process and its imports. A file whose process died is not listed (the
run is red and names it), a step stopped by its time limit or a cancel writes no list, and the Swift
tests and the simulator run are not listed. The list fails nothing.

Test fixtures are synthetic in content (ids such as `U000ALICE`) and recorded in shape, under
`test/fixtures/`, which `test/support/fixtures.ts` reads. Never write the shape of an SDK message
or a chat's payload by hand.

`test/golden/` holds snapshots: for every recording under `test/fixtures/sdk/`, the calls the
renderer makes on its sink. Two tests fail when
the code produces anything else. `npm run golden` writes the files again from the code as it is,
so a change to a reply shows as a diff under `test/golden/`: read that diff before committing it,
since the tests pass on whatever was written last.

### Building the app

The app is in `desktop/` and `app/`, which imports no Electron. `app/` holds `pages/`, the screens
(React and TypeScript, built by Vite into `desktop/out/pages/`, git-ignored), `link/`, the key
store, stores and relay connection (`connection.ts`, the driver of the protocol's `AppLink`; it logs
words of a closed list), `main/` (router, drafts) and the contract (`host-interface.ts`).
`desktop/` holds `main/`, the main process, `link-node/`, the link's utility process, `preload/`, the sandboxed preload
(built into `desktop/out/preload/index.cjs`), `native/`, two Node-API addons (CryptoKit keys, a QR code), and
`build/`, the build, pack and test scripts. Tests: `test/desktop/`. `native/build.sh` builds them
with `swiftc` and `clang++`; tests build them in a scratch folder on macOS
(`test/support/enclave-addon.ts`). In a development run Electron 45 runs the main
process as TypeScript with no build step: its Node 24.23 strips types (Node's v24 page "Modules:
TypeScript", on by default and stable since 24.12.0, read 2026-12-07), so a main file is plain erasable
TypeScript with `.ts` imports. The packed app holds that code compiled by `tsc` (`desktop/main/tsconfig.json`,
and `desktop/link-node/tsconfig.json` for the link and the folders of `src/` it imports, with
`rewriteRelativeImportExtensions`) and no `.ts` file. `react`, `react-dom`, `vite` and `electron` are development
dependencies: the npm package `pardner` ships none of them.

```bash
npm ci
npm run electron:fetch
npm run build:desktop
```

`npm run build:desktop` builds the pages, the preload and the addons, which needs Apple's command line
tools. The app icon is the committed `desktop/build/icon.icns`: it was drawn by `AppIcon.swift` of the Swift app,
which is in the git history. `npm run menu-bar:images` redraws `desktop/build/menu-bar/`. `npx electron desktop` runs the app unpackaged, with the data folder of `Pardner Dev` (the identifier
in `desktop/package.json`). Unpaired, it shows [these screens](docs/features/desktop-pairing.md).

`npm ci` does not download the Electron binary, 253 MB. `npm run electron:fetch` runs the package's
own `install.js`, which downloads it into `node_modules/electron/dist/` and checks it against the
SHA-256 sums in the package's `checksums.json`, which ship with the pinned version; a second run
finds the binary and stops. `npm run test:desktop` and `npm run test:electron-node` fail with one
line when the binary is missing.

Two runs of tests belong to the app:

- `timeout -k 10 1200 npm run test:desktop` builds the pages, the preload and the addons, then runs `test/desktop/` (CI
  passes `-- --windows-only`, which leaves out the source rules, the scheme's tests and the fuse flips, the `.test.ts` files
  that `npm test` runs in its own jobs; the real-window suites stay):
  the source rules (a page imports nothing of Electron or Node, makes no HTML from a string, keeps
  nothing in the engine's storage; the main process reads no variable), the scheme's path containment
  and headers, the fuse flips, and the real-window suites (`test/desktop/**/*.window.ts`), which
  drive hidden windows of the app's main process, the app's own or the page test driver's (a fake host): the hostile text and attacker suites, the network
  cases read from Chromium's network log, downloads, a pasted HTML case, the settings read off the live
  app, the link's utility process (`test/desktop/link/process.window.ts`), and the packed app of both sets.
  `npm test` runs the `.test.ts` files and none of the windows.
  Each run has its own data folder, through the test entry's option `userData` or, for the packed app and the run of the product's own entry,
  a scratch home (`CFFIXED_USER_HOME`): the product's entry
  (`desktop/main/index.ts`) starts the app with no option and reads no variable or argument, so a
  release build cannot be pointed elsewhere. The suite takes about 100 s on an idle Mac, over 10 minutes on a slow hosted runner.
- `timeout -k 10 600 npm run test:electron-node` runs `test/protocol`, `test/platform-node`,
  `test/chat/relay`, `test/relay-link`, `test/desktop/link` and `test/desktop/update` a second time on Electron's own Node (24, with BoringSSL), the binary run as
  plain Node with `ELECTRON_RUN_AS_NODE=1`, since the app's link process runs there while the
  repository's suite runs on Node 26 with OpenSSL. It runs one process per file and takes about 80 s (77.8 s for 3,163 tests on
  2026-12-26). A test that cannot pass on that Node for a cause in the test says so with
  `skipOnElectronNode(cause)` (`test/support/electron-node.ts`): four are marked, for an RSA-PSS
  certificate, a memory counter that does not see Electron's buffers (two tests) and `v8.queryObjects`,
  which ends the process. The point forms BoringSSL cannot build are written by hand in
  `test/support/p256-points.ts`, so those tests run on both Nodes.

`npm run pack:desktop -- release` or `-- dev` packs `Pardner` (`io.github.duqaxxx.pardner.desktop`) or
`Pardner Dev` (`.desktop.dev`) into `desktop/out/` as Electron's application distribution
page says: a clone of the prebuilt `Electron.app`, the app in `Contents/Resources/app` (the pages and the
preload built by Vite, the main process and the link compiled by `tsc` and the addons, all made by the
pack in a folder it removes after, so it needs no earlier `npm run build:desktop` and packs no stale build), the names in
`Info.plist`, the executable renamed, the fuses `runAsNode`, `nodeOptions`, `nodeCliInspect` and
`grantFileProtocolExtraPrivileges` off and read back, then an ad hoc signature. The `dev` set also writes the
short commit of the checkout, when it is the root of a git work tree, as `build` in the app's manifest, which the sidebar and About show beside the version
(`0.19.0 (dev abc1234)`); the `release` set writes none. Each `.app` is about 250
MB; delete it after use. Both sets keep the data folder
`~/Library/Application Support/<identifier>`.

`npm run typecheck` and `npm run lint` cover `app/`, `desktop/` and `test/desktop/`. A page is checked with
the DOM's types and no Node type (`app/pages/tsconfig.json`); the other folders of both with
Node's. `app/tsconfig.phone.json` rechecks phone code with neither. Biome's React rules apply to `app/pages/` only: they read a method named `use...` as a
hook, so `biome.json` turns them off for the rest of the repository.

Install scripts of dependencies never run. `.npmrc` sets `strict-allow-scripts=true` and the
`allowScripts` field of `package.json` denies the one package that has one (`fsevents`, optional, not
needed by a build), so a new dependency with an install script fails `npm ci` until the policy names
it. The package's own `prepack`, which `npm pack` runs, is not an install script and still runs. This
needs the npm that Node 26.5.1 ships (11.17); `npm ci --ignore-scripts` still works and overrides
the policy.

### Running your own build

To run the daemon from a clone instead of the version on the npm registry, pack it and install the tarball
([the commands](docs/running-your-own-build.md)).

## SDK releases

A new release of `@anthropic-ai/claude-agent-sdk` is pinned only after the probe has run on it: a live run
against the CLI the SDK bundles, which checks what the suite's recorded streams cannot
([the probe, the pin rule and the release watches](docs/sdk-releases.md)).

## Releases

A pull request sets the version of `package.json` by hand, dates `## Unreleased` in
`docs/CHANGELOG.md`, and alone may raise a minimum of `pardner.requires`. Once it is
merged and CI has passed on its commit on `main`, the owner pushes the tag `v<version>` on that
commit (CI runs on `main` only for a commit that changes `package.json`, so a tag on any other
commit finds no run and publishes nothing), and `.github/workflows/release.yml` publishes the package to npm through npm's trusted
publishing: no npm token exists, and npm adds the provenance. The job stops before building when
the tag does not name the version, the version is a prerelease (not published by this workflow),
the changelog has no `## [<version>] - <date>` section, the commit is not on `main`, or CI has not
succeeded on it. The repository's rulesets let only the owner create a `v*` tag and nobody move or
delete one; a run that failed for a cause outside the tagged commit is re-run, and one that failed
for a defect in it abandons that version for the next patch. The same tag runs
`release-app.yml`, which builds and attests the app's zip; the owner's Mac signs and publishes the app's
GitHub Release ([steps](docs/releasing-the-app.md)).

`npm run build:npm` still assembles the package in `build/npm/pardner`
(`.github/scripts/npm-package.mjs`): the built `dist`, a `package.json` with what an install needs
and no scripts or devDependencies, `LICENSE`, and the README of `npm/README.md`, whose links are
pinned to a tag through `{{VERSION}}`.

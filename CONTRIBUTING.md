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
   message's author is the owner. It reaches the core through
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
overtaken. The footer goes under the reply the session names.

Two tests refuse what a module must not do, by layer, so that they hold for a module that is not
there yet. `test/imports.test.ts` fails when the core imports a module, when a module imports
another module (of its layer or the other), when anything but `src/daemon.ts` imports
`src/registry.ts`, when anything but `src/main.ts` imports `src/daemon.ts`, when anything imports
`src/main.ts`, when a chat provider imports anything of the core but its port, when the host layer
(`src/host/`) and the three layers import each other, and when a package is imported by a module
(or the host layer) that does not list it; it also fails on an `import()` whose specifier is not a literal and on `createRequire`, which it cannot
read. A new module adds its package to `LIBRARIES` in that test. `test/vocabulary.test.ts` fails on
an identifier or a string outside the module directories under `src/agent/` and `src/chat/` and
`src/registry.ts` that names an agent or a chat: the name of each module directory is one of the
words, read from the disk, so a module's own words stay in its directory and a text of the core
takes the module's name from `AgentBackend.name` or `ChatProvider.name`. A new module declares
the words only it has (its library, what it calls things, the names of its API) as `words` on its
entry, a required field, in a `words.ts` of its directory.

## Checks

The daemon is TypeScript, in three layers: `src/agent/` (the Claude back end), `src/core/` and
`src/chat/` (the relay chat provider), with `src/registry.ts` and `src/daemon.ts` joining them
(`src/main.ts` is the entry: it checks the Node and loads `src/daemon.ts`).
`src/relay-link/` is the one dial to a relay, TLS 1.3 with the relay's key pinned, which the relay chat
and the Electron app's link both use.
`test/imports.test.ts` fails when a layer imports what it must not. Run from the repository root:

```bash
npm ci
npm run check
```

`npm run check` runs Biome (`biome check .`), `tsc --noEmit` and `tsc -p src/protocol/tsconfig.json
--noEmit` (the protocol package, apart), and the tests. They need Node 26.5.1 or
later, the `engines` of `package.json` that the installed package needs too; CI runs the exact
version in `.node-version`, and a test holds it at or above that floor. Node runs the tests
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
fails deletes that file.

Prose, comments and commit messages are English; `test/docs.test.ts` (markdown) and
`test/english.test.ts` (source comments) fail on an Italian paragraph.

CI runs the tests on macOS, the one system the daemon supports, and lint and types on Linux, which
claims no support. The app's JavaScriptCore test (`test/protocol/jsc.test.ts`) has a macOS job of its
own, `App tests (macOS)`, and `Tests (macOS)` skips it. `App on macOS 15` runs a chosen
subset of the app's tests (the list is the job's `--filter`) on the app's floor, and `Sensitive-data scan` checks the pushed diff for secrets and private
text (`.github/scripts/scan-sensitive-diff.sh`). CodeQL (`codeql.yml`) and `published-text-scan.yml`,
which scans the text of issues, pull requests and comments, are workflows of their own. A pull
request is ready once every job is green. `npm run test:linux` runs the suite in Docker (the Node of `.node-version` unless `PARDNER_LINUX_IMAGE` names another image, a clean copy, a user that is not
root) to find what a Linux host would change; `npm run test:linux -- --ref <rev>` runs it on one
commit. CI does not run it. A test whose subject exists on some systems only says so with `skip` and
the reason.

Test fixtures are synthetic in content (ids such as `U000ALICE`) and recorded in shape, under
`test/fixtures/`, which `test/support/fixtures.ts` reads. Never write the shape of an SDK message
or a chat's payload by hand.

`test/golden/` holds snapshots: for every recording under `test/fixtures/sdk/`, the calls the
renderer makes on its sink. Two tests fail when
the code produces anything else. `npm run golden` writes the files again from the code as it is,
so a change to a reply shows as a diff under `test/golden/`: read that diff before committing it,
since the tests pass on whatever was written last.

### Building the app

The macOS app is the Xcode project `app/Pardner.xcodeproj`; its Swift packages are in `app/`. A
build phase joins the protocol package (`src/protocol/`) into the app's `protocol.js` with
`.github/scripts/join-protocol.mjs`, so a build needs `npm ci` first and Node on the build's
`PATH`. Xcode opened from the Dock does not see a shell's `PATH`: give it the binary as
`NODE_BINARY` (a build setting, or `NODE_BINARY=$(command -v node)` on the `xcodebuild` line).

```bash
npm ci
xcodebuild -project app/Pardner.xcodeproj -scheme Pardner -configuration Release build
```

`node --test test/protocol/jsc.test.ts` runs the app's Swift suites with the scripts they need.

The app icon is rendered from `Screens/AppIcon.swift`, the mark on the macOS icon grid. After a change to the mark or the
colours, run `swift run icon-render` from `app/` to rewrite the PNGs in `app/Shell/Assets.xcassets/AppIcon.appiconset`.

### Building the Electron app

The new app is in `desktop/`: `desktop/pages/` holds the screens (React and TypeScript, built by Vite
into `desktop/out/pages/`, which git ignores), `desktop/main/` the main process, `desktop/preload/` the
sandboxed preload (built by Vite into `desktop/out/preload/index.cjs`), `desktop/link/` the link, a utility
process that the main process forks (`main.ts`): its key store, stores and relay connection (`connection.ts`,
the driver of the protocol's `AppLink`; it writes out through `log.ts` alone, in words of a closed list),
`desktop/native/` the Node-API addon over CryptoKit that it loads, `desktop/build/` the scripts that
build, pack and test it, and `test/desktop/` its tests. `desktop/native/build.sh` builds the addon with
`swiftc` and `clang++`; the tests that need it build it into a scratch folder on macOS
(`test/support/enclave-addon.ts`). In a development run Electron 45 runs the main
process as TypeScript with no build step: its Node 24.23 strips types by itself (Node's v24 page "Modules:
TypeScript", on by default and stable since 24.12.0, read 2026-12-07), so a main file is plain erasable
TypeScript with `.ts` imports. The packed app holds that code compiled by `tsc` (`desktop/main/tsconfig.json`,
and `desktop/link/tsconfig.json` for the link and the folders of `src/` it imports, with
`rewriteRelativeImportExtensions`) and no `.ts` file. `react`, `react-dom`, `vite` and `electron` are development
dependencies: the npm package `pardner` ships none of them. The Swift app above stays until the
Electron app replaces it.

```bash
npm ci
npm run electron:fetch
npm run build:desktop
```

`npm run build:desktop` builds the pages, the preload and the addon, which needs Apple's command line
tools. `npx electron desktop` runs the app unpackaged, with the data folder of `Pardner Dev` (the identifier
in `desktop/package.json`). It has no pairing screen yet, so on a Mac that is not paired its window is empty.

`npm ci` does not download the Electron binary, 253 MB. `npm run electron:fetch` runs the package's
own `install.js`, which downloads it into `node_modules/electron/dist/` and checks it against the
SHA-256 sums in the package's `checksums.json`, which ship with the pinned version; a second run
finds the binary and stops. `npm run test:desktop` and `npm run test:electron-node` fail with one
line when the binary is missing.

Two runs of tests belong to the app:

- `timeout -k 10 1200 npm run test:desktop` builds the pages, the preload and the addon, then runs `test/desktop/`:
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
  release build cannot be pointed elsewhere. The suite takes about 70 s on an idle Mac, over 10 minutes on a slow hosted runner.
- `timeout -k 10 600 npm run test:electron-node` runs `test/protocol`, `test/platform-node`,
  `test/chat/relay`, `test/relay-link` and `test/desktop/link` a second time on Electron's own Node (24, with BoringSSL), the binary run as
  plain Node with `ELECTRON_RUN_AS_NODE=1`, since the app's link process runs there while the
  repository's suite runs on Node 26 with OpenSSL. It takes about 190 s. The tests that build the
  Swift app are skipped. A test that cannot pass on that Node for a cause in the test says so with
  `skipOnElectronNode(cause)` (`test/support/electron-node.ts`): four are marked, for an RSA-PSS
  certificate, a memory counter that does not see Electron's buffers (two tests) and `v8.queryObjects`,
  which ends the process. The point forms BoringSSL cannot build are written by hand in
  `test/support/p256-points.ts`, so those tests run on both Nodes.

`npm run pack:desktop -- release` or `-- dev` packs `Pardner` (`io.github.duqaxxx.pardner.desktop`) or
`Pardner Dev` (`.desktop.dev`) into `desktop/out/` as Electron's page on application distribution
describes: a clone of the prebuilt `Electron.app`, the app in `Contents/Resources/app` (the pages and the
preload built by Vite, the main process and the link compiled by `tsc` and the link's addon, all made by the
pack in a folder it removes after, so it needs no earlier `npm run build:desktop` and packs no stale build), the names in
`Info.plist`, the executable renamed, the fuses `runAsNode`, `nodeOptions`, `nodeCliInspect` and
`grantFileProtocolExtraPrivileges` off and read back, then an ad hoc signature. Each `.app` is about 250
MB; delete it when it is no longer needed. Both sets keep the data folder
`~/Library/Application Support/<identifier>`.

`npm run typecheck` and `npm run lint` cover `desktop/` and `test/desktop/`. A page is checked with
the DOM's types and no Node type (`desktop/pages/tsconfig.json`); the other folders of `desktop/` with
Node's. Biome's React rules apply to `desktop/pages/` only: they read a method named `use...` as a
hook, so `biome.json` turns them off for the rest of the repository.

Install scripts of dependencies never run. `.npmrc` sets `strict-allow-scripts=true` and the
`allowScripts` field of `package.json` denies the one package that has one (`fsevents`, optional, not
needed by a build), so a new dependency with an install script fails `npm ci` until the policy names
it. The package's own `prepack`, which `npm pack` runs, is not an install script and still runs. This
needs the npm that Node 26.5.1 ships (11.17); `npm ci --ignore-scripts` still works and overrides
the policy.

### Running your own build

To run the daemon from a clone instead of the version on the npm registry:

```bash
npm ci
npm install -g "./$(npm pack --silent)"
pardner service restart
```

`npm pack` builds the package (its `prepack` script runs the TypeScript compiler) into a tarball in
the clone, from whatever the working tree holds, committed or not, and `npm install -g` installs it
in npm's global prefix in place of any copy installed from the registry. The restart makes the
service run it.

## SDK releases

pardner pins `@anthropic-ai/claude-agent-sdk` to an exact version in `package.json` and runs the
Claude Code CLI that package bundles. The suite replays recorded streams, so it cannot see what a
new Claude Code CLI does differently. The **probe** can. It runs the daemon's own session code
against the real CLI the SDK bundles, with the chat faked, and uses your Claude Code login and tokens
from your plan (Haiku, and Sonnet for the one scene that needs auto mode), so it runs on your machine and is not part of `npm test`:

```
node probe/main.ts            # the pinned SDK, if it is not certified yet; if it is, its stored report
node probe/main.ts --latest   # the newest release on npm, in a temporary git worktree
node probe/main.ts --force    # run even if already certified
node probe/main.ts --surface --from <sdk.d.ts>   # what the installed release adds to that file: no token
node probe/main.ts --scene interrupt   # one scene alone (repeat --scene for more), with the scenes it needs
```

`--scene` is for developing a claim: it runs the named scenes on the installed release, prints
each of their claims' outcome and the stream shapes no fixture has, and stores and certifies
nothing. The full run certifies.

`--latest` works on a worktree of `HEAD`, so commit a change to the probe before using it. Each
claim in `probe/claims.ts` ends in one of five outcomes:

| Outcome | Meaning |
|---|---|
| HOLDS | the probe caused the event and the behaviour was there |
| BROKEN | the probe caused the event itself and the behaviour was missing: do not pin the release |
| UNPROVEN | the event did not happen, so nothing was learned |
| RETIRED | Claude Code no longer offers the event |
| FELL | a limit claim only: the probe caused the event and the limit of `docs/limits.md` was gone |

A **gesture** claim is one the probe causes itself (a prompt, `/stop`, a resume). A **model**
claim needs Claude to act (call Bash, read a file), so when it fails it is UNPROVEN, never
BROKEN: Claude may simply have chosen otherwise. A **limit** claim holds while a limit of the Agent
SDK section of [docs/limits.md](docs/limits.md) holds (a command still not offered, a tool still
absent, a line of the system prompt still the SDK's). When it does not, the outcome is FELL: the
release is not broken, the limit is gone, and the report asks for the row to change. A limit claim
never blocks a certificate and never moves the exit status; one the run could not prove is
UNPROVEN and goes in the hand checklist. Each reads something that is really there (the Bash tool
in a request, the preset's sections of the system prompt, the initialization message) and is
UNPROVEN otherwise, and it FELL only when a value it parses, or the one command or line it
finds, differs from the measured one, so that a reworded prompt or a failed capture never reads
as a fallen limit.
The release is certified, and its version
added to `probe/certified-versions.json` (with the ids of the limit claims that fell, under `fell`),
only when every gesture claim holds or is retired. What
the run could not prove is printed as a checklist of things to try in a chat, followed by the By
hand field of the functions in [docs/features.md](docs/features.md), whose pages map every feature to its tests, its
probe claims and what nothing checks automatically; a new feature or claim adds its section there.
A feature that rests on the SDK (what it does depends on what the SDK or the CLI emits, accepts
or lists) has a claim in its Probe field, or `by hand: <why>` when a probe cannot see it (the Chrome
extension, for one), which the checklist prints; a feature that does not rest on it (the chat, the
daemon's own words, npm, the LaunchAgent) reads `n/a: <reason>` of a few words. `none`, an
empty field, a mix of the forms and a reason that names a claim fail `test/probe/features.test.ts`.
A failure of the machine rather than the SDK (a turn past its time limit, the network) leaves its
claims UNPROVEN.

Each claim also records the facts it rests on (`seen`) that can differ while it holds: names,
counts of what the probe itself sent, field sets and booleans, never conversation content, a
path, an id, a time or a token count. A fact the pass condition fixes is not kept. A run that certifies writes them to
`probe/observations/<sdk version>.json`, beside the certificate, and the file is committed. The
report sorts every claim against the file of the newest certified release before the probed one
(the certificates of the checkout decide, also for a `--latest` run in a worktree) and lists the
claims, each with its kind, in this order. A release that is already certified prints the report
again from the stored files, at no cost:

| Group | Meaning |
|---|---|
| Changed | the claim holds on other facts than the baseline's; the lines that differ are printed (`+` added, `-` removed, `~` changed) with the `docs/features.md` functions tied to the claim |
| No longer supported | BROKEN |
| Newly supported | FELL: the `docs/limits.md` row the claim checks is printed beside it, and the run ends by asking for the page to change |
| Not proven | UNPROVEN, with its entry in the hand checklist; the kind shows whether it blocks certification (a `gesture` claim does, a `model` or `limit` claim does not) |
| No baseline | the claim holds, but the baseline has no stored facts for it (or no earlier release is certified), so nothing is compared |
| Unchanged | the claim holds on the same facts |
| Retired | RETIRED |

The probe does not judge a change better or worse: read each one, with the features named beside
it, before pinning. The pin rule is that no claim is BROKEN, no gesture claim is UNPROVEN and
every changed claim was read and accepted in the pull request that moves the pin, which also
commits the new observations file. A changed claim does not alter the exit status; the last line
of the claims says how many changed and how many limits fell. A new claim sets `seen` in its scene; a claim that has no
fact that can differ while it holds says so in `NO_FACTS` of `test/probe/verdicts.test.ts`.

The design follows the upgrade guard of [seedeep](https://github.com/duqaXxX/seedeep).

`node probe/live-agent.ts` is a second live run, of the Claude back end alone: checks through
`ClaudeBackend` and `ClaudeSession` on Haiku, in fresh temporary folders with none of your
settings loaded, one `PASS` or `FAIL` line each. It spends a few cents of tokens, is not tied to a
release, and exits 1 when a check fails.

Before its scenes, the probe checks
[docs/sdk-surface.md](docs/sdk-surface.md), the table of every type, field,
value, method and option of the SDK the source depends on, against the release it runs on. A row
the package no longer defines is BROKEN and stops the run with exit status 3 before any token is
spent. A row marked `reference` that the published
[reference](https://code.claude.com/docs/en/agent-sdk/typescript) no longer names is UNPROVEN and
is listed to be read by hand. The same step reads the bundled CLI for the variables the daemon
sets that only Claude Code's own source reads (`CLI_VARIABLES` in `probe/surface.ts`): one the
binary no longer names, or a CLI that cannot be read, stops the run with exit status 3 as well.
The rows the reference never named and no claim covers are counted;
`node probe/main.ts --surface` lists them and runs both checks, with no token spent. A
change that reads a new field, key or value of the SDK adds its row there in the same pull
request; `test/agent/claude/sdk-surface.test.ts` fails on an imported SDK name with no row.

A run on a release that is not certified yet also prints, after the claims, Claude Code's own
changelog from the CLI of the newest certified release below it to the CLI under test, every
entry (`probe/changelog.ts`).

A `--latest` run also prints what the release adds beside what it could change: the names its
`sdk.d.ts` declares that the pinned one does not and the names it no longer declares, under "Added
to the SDK" and "Removed from the SDK". The names are the exported declarations, the members of
each object type and interface as `Type.member` (`Options.model`, `SDKCompactBoundaryMessage.uuid`),
the members of the `SDKMessage` union and the `subtype` of each system message
(`system:task_started`). A limit row of `docs/limits.md` and a feature function of `docs/features.md` may
name in a `Rests on` cell or field the SDK names and the `/commands` it depends on, in backticks, or leave
the cell empty when nothing in the SDK would show a change. A cell names only names that exist in
the pinned release, so matching is by name and by owner type: a row that names a type
(`SDKToolProgressMessage`, `Options`) is printed as a candidate when that type gains or loses a
member, a row that names a `Type.member` or a `/command` when that one is removed or gone, and a
new command a limit row lists is a fallen limit candidate. A limit row reads "may now be
supported" for an addition, a feature row "added: check this row"; a removal is "may break" for
both. A candidate is a place to look, never a verdict. If either `sdk.d.ts` or a `Rests on` cell
cannot be read, the run logs one line saying so, prints no block and keeps its exit status. These lines never move the exit
status. `node probe/main.ts --surface --from <sdk.d.ts>` prints the same block for the installed
package against any older `sdk.d.ts` (unpack one with `npm pack @anthropic-ai/claude-agent-sdk@<version>`
outside the repository), with no token spent. `test/probe/diff.test.ts` fails on a `Rests on` name
that the pinned `sdk.d.ts` does not define and on a `/command` that neither
`test/fixtures/sdk/server-info.json` nor a limit row lists.

The probe also compares the commands a session is offered on the release with the list recorded
in `test/fixtures/sdk/server-info.json`, and prints the ones that are new or gone after the
claims. A new command is typed in the chat as `/name` from the day the release is pinned: try it in
a thread, decide what the chat shows for it, then record the list again. The comparison stops no
certificate. `node probe/main.ts --commands` runs it alone, with no token spent.

Every message the scenes' sessions read is also compared with the streams under `test/fixtures/sdk/`
(`probe/shapes.ts`): per kind of record, the key paths and the type of their value, content and
order left out; a `null` matches any type the path is known with. A kind, a path or a built-in tool
that no fixture shows is a difference, printed with the claims, and any difference stops the
certificate (exit status 4). When the source reads what changed, record that fixture again (and its
goldens with `npm run golden`); when it does not, add the entries the probe prints to
`probe/accepted-shapes.json`, with the Claude Code version, in the pull request that moves the pin,
and commit them before running `--latest` again. Only what a run adds is checked: a path the
fixtures hold and a run did not produce may be one its scenes never caused, so a field that a
release removes or renames shows here only as its new name.

The scenes cause only some of the messages the fixtures hold. A full recording (`probe/families.ts`)
adds one session per family of the others: a subagent and its report, a question answered, a
Monitor, a skill run with `context: fork`, `/clear` and `/usage`, and an API error from a local stub
with a made-up key. Each session has the daemon's session options but its setting sources: none (the
project's alone for the skill), so the owner's settings are not applied, and the claude.ai
connectors are off (`ENABLE_CLAUDEAI_MCP_SERVERS=false`). A family that does not cause what it is
for (the AskUserQuestion call, a subagent's report...) has not finished. Its messages join the
comparison above, and each family lists, as a warning that stops nothing, the paths of its fixtures
it did not produce. The probe runs it when its scenes find a difference, when the SDK's message
types differ from those of the last full recording, when that one is 7 days old, or with `--full`. A
full recording where every family finished writes `probe/full-recording.json`; a family that did not
finish is recorded again on the next run. The report gives each family's cost as its sessions state
it (`total_cost_usd`).

Every row of the Agent SDK section of [docs/limits.md](docs/limits.md) has a `Checked by` cell:
the ids of the limit claims that check it, or `by hand:` and why (it needs Claude, a phone or
a chat client). `test/docs.test.ts` requires one of the two in every row and a row for every limit claim.
One claim (`P23`) sends every command the page lists as not offered to a session; a command
answered otherwise while others still say `isn't available in this environment` makes it FELL,
and answers that are all reworded or silent leave it UNPROVEN. Another (`P25`) leaves a command
running in the background and reads the turn Claude Code opens by itself when it ends: it holds
while nothing in the stream says what woke that turn. `L1` to `L6`, `L8` and `L9` read requests,
the initialization message and records: the Bash tool's time limits (`L1`, FELL only when a number
differs), the identity line (`L4`), the hint on `!` (`L5`) and the compaction instructions (`L8`)
in a request; the tools, agents and skills (`L3`, `L6`) in the initialization message; and the
records of a turn (`L2` no `session_state_changed`, `L9` no `active_goal`). `L10` holds while no dialog comes for a
message another session sends to a receiver that asks. A FELL claim means
the row leaves the page or changes, in the pull request that moves the pin.

The **SDK release watch** workflow (`.github/workflows/sdk-release-watch.yml`) reads, every day,
the latest `@anthropic-ai/claude-agent-sdk` release from the npm registry, runs `npm test` on it,
and keeps one issue labelled `sdk release` and `priority: high` with the versions, the outcome and
the checks left to do by hand (`.github/scripts/watch-sdk-release.sh`,
`.github/scripts/sdk-release-report.mjs`). The body is rewritten on each run; a comment is added
once per new version and whenever the suite does not pass. Close the issue once the release is checked: a closed issue with the same title is not
opened again.

The **Node release watch** workflow (`.github/workflows/node-release-watch.yml`) reads, every day,
Node's release index and keeps one issue labelled `node release` while a newer release of the
major in `.node-version` is out, with `priority: high` when a security release is among those
between (`.github/scripts/watch-node-release.sh`, `.github/scripts/node-release-report.mjs`). A
pull request moves `.node-version`; the watch closes the issue once the pin is the latest.

## Releases

The version of `package.json` is set by hand in a pull request, with what is under
`## Unreleased` in `docs/CHANGELOG.md` moved into a dated section. Once that pull request is
merged and CI has passed on its commit on `main`, the owner pushes the tag `v<version>` on that
commit (CI runs on `main` only for a commit that changes `package.json`, so a tag on any other
commit finds no run and publishes nothing), and `.github/workflows/release.yml` publishes the package to npm through npm's trusted
publishing: no npm token exists, and npm adds the provenance. The job stops before building when
the tag does not name the version, the version is a prerelease (not published by this workflow),
the changelog has no `## [<version>] - <date>` section, the commit is not on `main`, or CI has not
succeeded on it. The repository's rulesets let only the owner create a `v*` tag and nobody move or
delete one; a run that failed for a cause outside the tagged commit is re-run, and one that failed
for a defect in it abandons that version for the next patch. No GitHub Release is created.

`npm run build:npm` still assembles the package in `build/npm/pardner`
(`.github/scripts/npm-package.mjs`): the built `dist`, a `package.json` with what an install needs
and no scripts or devDependencies, `LICENSE`, and the README of `npm/README.md`, whose links are
pinned to a tag through `{{VERSION}}`.

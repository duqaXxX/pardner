# Install, update and instances

Back to [Features](../features.md).

The functions of this page:

- [The bot reads its models and its account at its start, before any thread connects, and tells the profile](#the-bot-reads-its-models-and-its-account-at-its-start-before-any-thread-connects-and-tells-the-profile)
- [The bot's profile carries the root its folder list is relative to: `root` beside `folders`, the resolved `ALLOWED_ROOT`, written together as one pair, so a list carried over a failed scan keeps its own root](#the-bots-profile-carries-the-root-its-folder-list-is-relative-to-root-beside-folders-the-resolved-allowed_root-written-together-as-one-pair-so-a-list-carried-over-a-failed-scan-keeps-its-own-root)
- [A bot's answer to a `/bind` says whether it applied: the `applied` flag of the `bind` field](#a-bots-answer-to-a-bind-says-whether-it-applied-the-applied-flag-of-the-bind-field)
- [Configuration: `.env` private, every missing variable named](#configuration-env-private-every-missing-variable-named)
- [Install from npm: `npm install -g pardner` installs the package `npm run build:npm` assembles, with its own README](#install-from-npm-npm-install--g-pardner-installs-the-package-npm-run-buildnpm-assembles-with-its-own-readme)
- [`pardner --version` prints the installed version and starts nothing; an unknown argument is refused](#pardner---version-prints-the-installed-version-and-starts-nothing-an-unknown-argument-is-refused)
- [A Node older than `engines.node` is refused with one line and status 1, before any dependency loads](#a-node-older-than-enginesnode-is-refused-with-one-line-and-status-1-before-any-dependency-loads)
- [`pardner setup` writes an instance's `.env`: the agent picked from a list, the relay's address, key and owner id, the bot's handle and icon, `ALLOWED_ROOT`, the command timeout, mode 600, never over an existing file; then the bot is paired (string, name, short form) and the service offered](#pardner-setup-writes-an-instances-env-the-agent-picked-from-a-list-the-relays-address-key-and-owner-id-the-bots-handle-and-icon-allowed_root-the-command-timeout-mode-600-never-over-an-existing-file-then-the-bot-is-paired-string-name-short-form-and-the-service-offered)
- [`pardner service install`, `uninstall`, `status`, `restart`, `stop` and `start` manage the LaunchAgent: install writes and loads the plist, refuses to replace a loaded one that differs and names the copy it starts, restart sends `SIGTERM`, stop unloads it and keeps the plist until start](#pardner-service-install-uninstall-status-restart-stop-and-start-manage-the-launchagent-install-writes-and-loads-the-plist-refuses-to-replace-a-loaded-one-that-differs-and-names-the-copy-it-starts-restart-sends-sigterm-stop-unloads-it-and-keeps-the-plist-until-start)
- [`/pardner`: the version that runs, the latest npm publishes and when npm was asked; for a copy that updates outside the chat or a daemon no service runs, the reason](#pardner-the-version-that-runs-the-latest-npm-publishes-and-when-npm-was-asked-for-a-copy-that-updates-outside-the-chat-or-a-daemon-no-service-runs-the-reason)
- [`/pardner restart`: restarts with no install, asking first when work is running; its line is rewritten into `pardner restarted at <HH:MM>.` when the daemon is back](#pardner-restart-restarts-with-no-install-asking-first-when-work-is-running-its-line-is-rewritten-into-pardner-restarted-at-hhmm-when-the-daemon-is-back)
- [`pardner update [--check] [--yes]`: the versions, or the install of the latest with a question, the machine's update lock and the restart of every running service of the copy](#pardner-update---check---yes-the-versions-or-the-install-of-the-latest-with-a-question-the-machines-update-lock-and-the-restart-of-every-running-service-of-the-copy)
- [Several instances: `--instance <name>` or `PARDNER_INSTANCE` gives a daemon its own configuration folder, scratch folder, LaunchAgent and log; `pardner service list` shows every instance, the copy it runs and that copy's version](#several-instances---instance-name-or-pardner_instance-gives-a-daemon-its-own-configuration-folder-scratch-folder-launchagent-and-log-pardner-service-list-shows-every-instance-the-copy-it-runs-and-that-copys-version)
- [An instance with its own Claude Code login: `CLAUDE_CONFIG_DIR` in its `.env`](#an-instance-with-its-own-claude-code-login-claude_config_dir-in-its-env)
- [`pardner relay init` and `pardner relay serve` run the relay's own entry as a child: its exit code is returned, `SIGINT` is ignored by the parent, `SIGTERM` is forwarded, a signal death is 128 plus its number; a relay instance has its own folder and `PARDNER_INSTANCE` does not apply](#pardner-relay-init-and-pardner-relay-serve-run-the-relays-own-entry-as-a-child-its-exit-code-is-returned-sigint-is-ignored-by-the-parent-sigterm-is-forwarded-a-signal-death-is-128-plus-its-number-a-relay-instance-has-its-own-folder-and-pardner_instance-does-not-apply)
- [`pardner relay service install`, `uninstall` and `list` run the relay as a LaunchAgent with `KeepAlive`: install refuses a folder `init` did not make, a folder a running relay holds and a loaded label, then prints where the log is; each listing shows its own kind of job only](#pardner-relay-service-install-uninstall-and-list-run-the-relay-as-a-launchagent-with-keepalive-install-refuses-a-folder-init-did-not-make-a-folder-a-running-relay-holds-and-a-loaded-label-then-prints-where-the-log-is-each-listing-shows-its-own-kind-of-job-only)
- [`pardner relay push-key` stores one APNs key per environment, mode 600, in the relay's folder; a relay with one sends a bot's `ring` to Apple](#pardner-relay-push-key-stores-one-apns-key-per-environment-mode-600-in-the-relays-folder-a-relay-with-one-sends-a-bots-ring-to-apple)
- [One daemon per instance](#one-daemon-per-instance)
- [One daemon per chat identity: a second daemon on the same chat identity (for the relay chat, the same bot device), whatever its instance, refuses to start before it connects](#one-daemon-per-chat-identity-a-second-daemon-on-the-same-chat-identity-for-the-relay-chat-the-same-bot-device-whatever-its-instance-refuses-to-start-before-it-connects)
- [The bot's profile: handle (`PARDNER_BOT_HANDLE`, or the host name), icon (`PARDNER_BOT_ICON`), the owner's card, account, models and effort levels, encrypted in the person's space, written at start, each new epoch and on a change (once a minute, a new card at once); a refusing relay stops nothing](#the-bots-profile-handle-pardner_bot_handle-or-the-host-name-icon-pardner_bot_icon-the-owners-card-account-models-and-effort-levels-encrypted-in-the-persons-space-written-at-start-each-new-epoch-and-on-a-change-once-a-minute-a-new-card-at-once-a-refusing-relay-stops-nothing)
- [The bot's profile lists the folders a channel can be bound to: trusted, under the allowed root, three levels, 500 at most, in case-insensitive alphabetical order, kept current by a watch with no restart](#the-bots-profile-lists-the-folders-a-channel-can-be-bound-to-trusted-under-the-allowed-root-three-levels-500-at-most-in-case-insensitive-alphabetical-order-kept-current-by-a-watch-with-no-restart)
- [The bot's profile carries the version it runs and, for a pack from a checkout, the commit: `version` and `build`, each left out when the codec refuses it](#the-bots-profile-carries-the-version-it-runs-and-for-a-pack-from-a-checkout-the-commit-version-and-build-each-left-out-when-the-codec-refuses-it)
- [The bot serves the `updates` panel: a read of the version it runs, the newest its last check found, the phase of an update and why it cannot install, answered with no npm and no `about`](#the-bot-serves-the-updates-panel-a-read-of-the-version-it-runs-the-newest-its-last-check-found-the-phase-of-an-update-and-why-it-cannot-install-answered-with-no-npm-and-no-about)
- [The bot installs the update an app asks for: the word `update` carries `expect`, the newer version shown, and installs only that one; nothing else names a version](#the-bot-installs-the-update-an-app-asks-for-the-word-update-carries-expect-the-newer-version-shown-and-installs-only-that-one-nothing-else-names-a-version)
- [The agent keeps a session's tag: `AgentBackend.tagSession` sets it or clears it, and Claude Code writes it into the session's transcript](#the-agent-keeps-a-sessions-tag-agentbackendtagsession-sets-it-or-clears-it-and-claude-code-writes-it-into-the-sessions-transcript)

## The bot reads its models and its account at its start, before any thread connects, and tells the profile

- Test suite: `test/core/model-watch.test.ts`, `test/agent/claude/model-probe.test.ts`, `test/daemon.test.ts`, `test/conformance/agent.test.ts`
- Probe: by hand: the bare session and a thread's list the same models, which a probe claim does not compare
- Rests on: `Query.initializationResult`, `Options.settingSources`, `Options.settings`, `Options.strictMcpConfig`
- By hand: A read of the agent on a session of its own in the bot's home folder, which sends no prompt; it reads the owner's `user` settings with every hook off, so the list is a thread's. One read at each start, again after 5 minutes and then at doubling waits up to 1 hour, only while no list is known (the agent failed or listed none), never over a list a thread's session told. Measured on 2026-12-01 (SDK 0.3.332, Claude Code 2.1.332, the Mac mini logged in): the same five models on both, and a `SessionStart` hook of the user settings fired for a thread's session and for a `user` session with hooks on, and did not fire for the probe's; a stdio MCP server of a scratch user configuration started with a `user` session, with a thread's, and did not with the probe's (`strictMcpConfig`), whose list was the same. Not seen: a bot restarted with no login, or offline, in the app

## The bot's profile carries the root its folder list is relative to: `root` beside `folders`, the resolved `ALLOWED_ROOT`, written together as one pair, so a list carried over a failed scan keeps its own root

- Test suite: `test/protocol/profile.test.ts`, `test/chat/relay/profile-folders.test.ts`, `test/chat/relay/profile.test.ts`, `test/daemon.test.ts`
- Probe: n/a: the relay chat
- Rests on:
- By hand: A bot older than the field writes none, and a profile whose `root` has no `folders` is refused whole. The app keeps it in the bot's profile and joins it to each listed path, so the setup window lists each folder as its path under the root (the root's own row shows its whole path), says which root that is, and sends the full path; with no `root` the folder field is free text

## A bot's answer to a `/bind` says whether it applied: the `applied` flag of the `bind` field

- Test suite: `test/core/flows/lists-bind-field.test.ts`, `test/chat/relay/replies-out.test.ts`
- Probe: n/a: the relay chat
- Rests on:
- By hand: `true` on the answer of a bind that took effect (a pick of the folder already bound included) while the store still holds its folder, `false` on every reply that only carries the stored folder (a refusal, a bind held back while a thread works). The app reads it: the setup window's flow goes on only on `true` with a usable folder, and the answer to its own hidden `/bind` is drawn in no row only when `applied` is `true` and the state is `usable`; a refusal, `applied: false`, an unusable folder, or an answer with no `applied` (an older bot) is drawn as a refused word, and its folder is still read

## Configuration: `.env` private, every missing variable named

- Test suite: `test/config.test.ts`, `test/selection.test.ts`
- Probe: n/a: reads .env
- Rests on:
- By hand: none

## Install from npm: `npm install -g pardner` installs the package `npm run build:npm` assembles, with its own README

- Test suite: `test/github/npm-package.test.ts`, `test/github/build-mark.test.ts`
- Probe: n/a: npm package
- Rests on:
- By hand: Seen with release 0.3.0, published under the package's earlier name (2026-10-18): installed from the registry over 0.1.1 on a default instance, `--version` answers 0.3.0, the service restarted on the new copy

## `pardner --version` prints the installed version and starts nothing; an unknown argument is refused

- Test suite: `test/cli.test.ts`, `test/version.test.ts`
- Probe: n/a: command line
- Rests on:
- By hand: Run it on the installed command

## A Node older than `engines.node` is refused with one line and status 1, before any dependency loads

- Test suite: `test/node-version.test.ts`
- Probe: n/a: Node version check
- Rests on:
- By hand: Run the built `dist/main.js` with `--version` on Node 18 and on the minimum: the refusal line, then the version. Run on 2026-10-17 with official Node 18.19.0 and 22.19.0 binaries (the minimum then); at the minimum 26.5.1, run on 2026-11-18 on Node 26.5.1 (the version printed, status 0) and as 26.5.0 through `--import` (the refusal, status 1); and a second Mac installed release 0.2.0, published under the package's earlier name, from npm with `nvm exec 22` beside its Node 18, as "A Node of its own" said then. Through the alias of that section: the command printed its help for `--help`, with no `Running node` line (run on 2026-11-01 with nvm v0.40.3, the dev copy of release 0.12.0 under the package's earlier name and Node 26.5.1, in zsh and bash, in a scratch `NVM_DIR`; not on the Mac that reported it)

## `pardner setup` writes an instance's `.env`: the agent picked from a list, the relay's address, key and owner id, the bot's handle and icon, `ALLOWED_ROOT`, the command timeout, mode 600, never over an existing file; then the bot is paired (string, name, short form) and the service offered

- Test suite: `test/core/wizard.test.ts`, `test/chat/relay/module.test.ts`, `test/chat/relay/profile-config.test.ts`, `test/agent/claude/setup.test.ts`, `test/setup-coverage.test.ts`, `test/cli.test.ts`, `test/config.test.ts`, `test/imports.test.ts`
- Probe: n/a: setup command
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat. The text after the pairing says where the string goes: copied and pasted into the app, under Settings, Bots, Add a bot, and that its name and device are checked there before confirming (`test/chat/relay/module.test.ts`)

## `pardner service install`, `uninstall`, `status`, `restart`, `stop` and `start` manage the LaunchAgent: install writes and loads the plist, refuses to replace a loaded one that differs and names the copy it starts, restart sends `SIGTERM`, stop unloads it and keeps the plist until start

- Test suite: `test/host/service/launchd.test.ts`, `test/host/service/launch-agent.test.ts`, `test/host/program.test.ts`, `test/cli.test.ts`
- Probe: n/a: LaunchAgent
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## `/pardner`: the version that runs, the latest npm publishes and when npm was asked; for a copy that updates outside the chat or a daemon no service runs, the reason

- Test suite: `test/core/flows/update.test.ts`, `test/core/updates.test.ts`, `test/core/commands.test.ts`, `test/core/guide.test.ts`, `test/host/npm.test.ts`, `test/scenario/step-9-update-from-chat.test.ts`
- Probe: n/a: npm registry
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## `/pardner restart`: restarts with no install, asking first when work is running; its line is rewritten into `pardner restarted at <HH:MM>.` when the daemon is back

- Test suite: `test/core/flows/update.test.ts`, `test/core/flows/restart-card.test.ts`, `test/core/flows/restart-notice.test.ts`, `test/chat/relay/restart-shown.test.ts`, `test/core/state.test.ts`, `test/conformance/chat.test.ts`, `test/scenario/step-9-update-from-chat.test.ts`
- Probe: n/a: daemon restart
- Rests on:
- By hand: Seen on a development instance under the package's earlier name (2026-10-18, desktop): with a turn running in a thread the daemon waited for it, then started again; with none running, the restart line became the restarted-at line in place, both carrying the earlier name, with no new message. On the relay chat the line was not rewritten (seen 2026-12-24), which is corrected since (issue #686) and not seen again by hand. Not run yet: on iOS, and the rewrite after a restart that waited for a turn

## `pardner update [--check] [--yes]`: the versions, or the install of the latest with a question, the machine's update lock and the restart of every running service of the copy

- Test suite: `test/cli-update.test.ts`, `test/cli.test.ts`, `test/host/npm.test.ts`, `test/host/run.test.ts`, `test/core/lock.test.ts`
- Probe: n/a: npm and LaunchAgent
- Rests on:
- By hand: Seen on a default instance of the package under its earlier name, installed from npmjs (2026-10-18): `update --check` answered `0.3.0 · latest 0.3.0`. Not run yet: `pardner update` with a newer version published, answering n and then y; a second `pardner update` while one runs is refused; the line asked with work running, and `r` cutting it

## Several instances: `--instance <name>` or `PARDNER_INSTANCE` gives a daemon its own configuration folder, scratch folder, LaunchAgent and log; `pardner service list` shows every instance, the copy it runs and that copy's version

- Test suite: `test/core/instance.test.ts`, `test/cli.test.ts`, `test/host/service/launchd.test.ts`, `test/host/program.test.ts`, `test/daemon.test.ts`
- Probe: n/a: instance folders
- Rests on:
- By hand: Checked by hand in the chat client of the earlier Slack product; not run on the relay chat

## An instance with its own Claude Code login: `CLAUDE_CONFIG_DIR` in its `.env`

- Test suite: `test/agent/claude/module.test.ts`, `test/agent/claude/backend.test.ts`, `test/agent/claude/trust.test.ts`, `test/agent/claude/chrome.test.ts`, `test/agent/claude/listing.test.ts`, `test/probe/probe.test.ts`, `test/daemon.test.ts`
- Probe: P29
- Rests on:
- By hand: Log a second account in with `CLAUDE_CONFIG_DIR=<folder> claude` and `/login`, trust the project folder there, set the variable in the instance's `.env` and restart it: a session starts, `/resume` lists that login's sessions, the cleanup keeps its threads, `/status` names the second account, and its `Terminal:` command starts with `CLAUDE_CONFIG_DIR=<folder>` and opens the same session when run. Run 2026-10-17 with the same account logged in a second folder, on an instance with an app of its own: the session answered, its transcript went to that folder alone, `/status` printed the line with `CLAUDE_CONFIG_DIR`, `/resume` listed that folder's sessions, the thread went on after a restart, and a folder trusted only in `~/.claude` was refused

## `pardner relay init` and `pardner relay serve` run the relay's own entry as a child: its exit code is returned, `SIGINT` is ignored by the parent, `SIGTERM` is forwarded, a signal death is 128 plus its number; a relay instance has its own folder and `PARDNER_INSTANCE` does not apply

- Test suite: `test/cli-relay.test.ts`, `test/host/relay-child.test.ts`, `test/relay/exclusion.test.ts`
- Probe: n/a: the relay has no SDK
- Rests on:
- By hand: Run on a Mac mini (macOS 27.2.1, 2026-11-19): `init` with the real `tmutil` in 11.6 s

## `pardner relay service install`, `uninstall` and `list` run the relay as a LaunchAgent with `KeepAlive`: install refuses a folder `init` did not make, a folder a running relay holds and a loaded label, then prints where the log is; each listing shows its own kind of job only

- Test suite: `test/host/service/relay.test.ts`, `test/host/service/launch-agent.test.ts`, `test/cli-relay.test.ts`, `test/vocabulary.test.ts`
- Probe: n/a: LaunchAgent
- Rests on:
- By hand: Run on a Mac mini (macOS 27.2.1, 2026-11-19): install on a named instance, `listening on port <n>` in the log, a TLS 1.3 connection answered, each listing showing its own jobs, a second install refused, a `SIGTERM` restarted by launchd, uninstall

## `pardner relay push-key` stores one APNs key per environment, mode 600, in the relay's folder; a relay with one sends a bot's `ring` to Apple

- Test suite: `test/relay/push-keys.test.ts`, `test/relay/apns.test.ts`, `test/relay/ring.test.ts`, `test/relay/limits.test.ts`, `test/cli-relay.test.ts`
- Probe: n/a: the relay has no SDK
- Rests on:
- By hand: none

## One daemon per instance

- Test suite: `test/core/lock.test.ts`, `test/daemon.test.ts`
- Probe: n/a: lock file
- Rests on:
- By hand: none

## One daemon per chat identity: a second daemon on the same chat identity (for the relay chat, the same bot device), whatever its instance, refuses to start before it connects

- Test suite: `test/core/lock.test.ts`, `test/scenario/identity-lock.test.ts`, `test/daemon.test.ts`, `test/conformance/chat.test.ts`
- Probe: n/a: lock file
- Rests on:
- By hand: Copy an instance's `.env` into another instance's folder and start both: the second ends with the log line `another pardner instance is connected to this chat identity (lock on ...): give each instance its own chat identity`, with the first part of the line naming the lock folder. Not run on the relay chat yet

## The bot's profile: handle (`PARDNER_BOT_HANDLE`, or the host name), icon (`PARDNER_BOT_ICON`), the owner's card, account, models and effort levels, encrypted in the person's space, written at start, each new epoch and on a change (once a minute, a new card at once); a refusing relay stops nothing

- Test suite: `test/chat/relay/profile.test.ts`, `test/chat/relay/profile-config.test.ts`, `test/chat/relay/profile-models.test.ts`, `test/chat/relay/profile-card.test.ts`, `test/chat/relay/card.test.ts`, `test/chat/relay/panel-card.test.ts`, `test/core/sessions/account.test.ts`, `test/core/sessions/models-told.test.ts`, `test/protocol/profile.test.ts`
- Probe: n/a: the relay chat
- Rests on:
- By hand: none

## The bot's profile lists the folders a channel can be bound to: trusted, under the allowed root, three levels, 500 at most, in case-insensitive alphabetical order, kept current by a watch with no restart

- Test suite: `test/core/folder-watch.test.ts`, `test/core/folders.test.ts`, `test/chat/relay/profile-folders.test.ts`, `test/daemon.test.ts`, `test/protocol/profile.test.ts`
- Probe: n/a: the relay chat
- Rests on:
- By hand: Not run by hand yet: with the bot running, make a folder under the root, trust it in Claude Code, and see the profile change within a minute

## The bot's profile carries the version it runs and, for a pack from a checkout, the commit: `version` and `build`, each left out when the codec refuses it

- Test suite: `test/protocol/profile.test.ts`, `test/chat/relay/profile.test.ts`, `test/version.test.ts`, `test/github/build-mark.test.ts`
- Probe: n/a: the relay chat
- Rests on:
- By hand: Not run by hand yet: with the bot running from an install of the registry, its profile holds `version` and no `build`; from `npm install -g "./$(npm pack --silent)"` in a clone, it holds both

## The bot serves the `updates` panel: a read of the version it runs, the newest its last check found, the phase of an update and why it cannot install, answered with no npm and no `about`

- Test suite: `test/core/flows/updates-panel.test.ts`, `test/chat/relay/panel-updates.test.ts`, `test/chat/relay/outbox-files.test.ts`
- Probe: n/a: the relay chat
- Rests on:
- By hand: Not run by hand yet: the app's About pane shows it, to try after the merge

## The bot installs the update an app asks for: the word `update` carries `expect`, the newer version shown, and installs only that one; nothing else names a version

- Test suite: `test/core/flows/update-panel.test.ts`, `test/core/flows/update-start.test.ts`, `test/chat/relay/panel-update.test.ts`, `test/chat/relay/outbox-files.test.ts`
- Probe: n/a: the relay chat
- Rests on:
- By hand: Not run by hand yet: the app's About pane shows it, to try after the merge

## The agent keeps a session's tag: `AgentBackend.tagSession` sets it or clears it, and Claude Code writes it into the session's transcript

- Test suite: `test/agent/claude/backend.test.ts`, `test/agent/claude/capabilities.test.ts`, `test/conformance/agent.ts`, `test/probe/probe.test.ts`
- Probe: P31
- Rests on: `tagSession`
- By hand: Tag a session with `/tag` from its thread, then read the last `tag` entry of its transcript (the terminal's `/resume` picker prints it as `#name` but leaves out sessions started through the SDK); not run yet

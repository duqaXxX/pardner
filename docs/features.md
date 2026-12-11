# Features and how each is checked

Every feature the owner can see, and what verifies it: the test suite on every change, the release
probe (`node probe/main.ts`, described in `CONTRIBUTING.md`) on every new
`@anthropic-ai/claude-agent-sdk`, and what nothing checks automatically. A new feature adds its section in the same pull request. The Test suite field names the files under `test/` that cover a function, each
by its path from the repository root. The Probe field takes one of three forms: the claims of
`probe/claims.ts` that check the function (`P` ids for the features, `L` ids for a limit of
`docs/limits.md`); `n/a: <reason>` for a feature that does not rest on the SDK (the chat, the
daemon's own words, npm, the LaunchAgent); or `by hand: <why>` for one that rests on the SDK and
that a probe cannot see, which the probe prints in its checklist. A function rests on the SDK when what
it does depends on what the SDK or the CLI emits, accepts or lists. `test/probe/features.test.ts`
fails on a field that is `none`, empty, a mix of the forms, a repeated id or a reason that names a
claim, on a claim that does not exist, on a feature claim that no function names, and on a function that names
a test file that does not exist. The Rests on field
names, in backticks, the SDK names (`Query.setModel`, `SDKTaskStartedMessage`) and `/commands` the function depends on, and is empty when nothing in the SDK would show a change; the probe prints the function beside a new release's added or removed name that matches it, and `test/probe/diff.test.ts` fails
on a name the pinned `sdk.d.ts` does not define. The probe prints the By hand field at the end of every run, as the
checklist of what it cannot see.

The suite replays recorded SDK streams (`test/fixtures/`), so it cannot see a
change in a new Claude Code CLI: the probe runs the real one. Neither drives a chat client, so
how a reply looks there is checked by hand.

A feature that depends on what the agent can do is offered when the agent declares that
capability (`Capabilities` in `src/agent/seam.ts`), and its section describes the Claude Code module,
the one agent this release has. The functions concerned, by capability: `/bypass` (`permissionModes.bypass`),
`/plan` (`permissionModes.plan`), `/goal` (`goals`), the advisor (`advisor`), the compaction line
(`compaction`), scheduled jobs (`scheduledJobs`), `/fork` (`sessionForks`), `/rewind` (`fileRestore` and `conversationRewind`), `/next` (`nextPrompts`), the session's tag
(`sessionTags`), its title (`sessionTitles`), `!<command>` (`shellCommands`),
`/memory` and `/skills` (`loadedContext`), a session open in a terminal (`sessionHolders` and
`foreignTurns`), `/resume` (`sessionListing`), the model of a thread's start and the model list read at the bot's start (`models`), the folder list's
trust (`folderTrust`), the usage fields of the footer (`usageLimits`), background tasks
(`backgroundTasks`), and the tool that shares a file (`daemonActions`). An agent that lacks one has no such word or line, and no substitute is
drawn.

A feature that depends on what the chat can draw is offered when the chat declares that
capability (`ChatCapabilities` in `src/chat/seam.ts`), and its section describes the core. The relay
chat, the one chat this release has, declares several of those capabilities false today, so a function below can describe what the core does while the relay chat refuses its word or does not draw its
mark ([limits.md](limits.md), "Limits of the relay chat").

Facts about a feature that neither `setup.md` nor `architecture.md` states, kept under its function, as Details, so that the pages stay short.

## Pages

- [Threads and sessions](features/threads-and-sessions.md): the owner check, how a thread opens and keeps its session (folder, defaults, hold, idle close and resume, effort, title, Chrome), the login, and what a restart or a failed save does (16 functions)
- [Commands](features/commands.md): the words typed in a thread or a channel (`/bypass`, `/plan`, `/model`, `/stop`, `/goal`, `/status`, `/resume`, `/fork`, `/diff`, `/rewind`, `/next`, `/help`, `!<command>` and the rest), what each does, and the commands passed through to Claude Code (24 functions)
- [Replies](features/replies.md): what a reply shows: its text as it grows, tool calls and their cards, edits, approvals and questions, status marks and the footer, compaction, refusals and API errors (18 functions)
- [Files, images and background work](features/files-images-and-background.md): files and images going into the agent and coming out of it, the suggested next prompt, background tasks and subagent messages, and scheduled runs (12 functions)
- [Install, update and instances](features/install-and-instances.md): what the bot tells the app at its start (models, account, profile, folders), the install and the update, `pardner setup`, the service and the relay's commands, and instances (21 functions)
- [The app: the window](features/app-window.md): the Swift app's main window: its sidebar, sections, columns, connection light, start cover and notices (12 functions)
- [The app: messages and threads](features/app-messages-and-threads.md): the Swift app's messages and threads: the message block, the thread column, Markdown and code blocks, selection, deletion and how a channel loads (11 functions)
- [The app: panels](features/app-panels.md): the Swift app's file viewer, the Files and GitHub panels, the New issue window, commit cards and the Sessions board (7 functions)
- [The app: settings and the system](features/app-settings-and-system.md): the Swift app's Settings window and panes (Devices, Bots, Relay, Profile), pairing and recovery, the channel panel, the menu bar item, notifications and key commands (12 functions)
- [The app: the composer and requests](features/app-composer-and-requests.md): the Swift app's composer (sending, emoji and formatting, attachments, images in place, the long-message window), the Model, Effort and Mode picker, a bot's setup and lights, and how it answers requests (9 functions)
- [The Electron app: the link](features/desktop-link.md): the Electron app's connection to the relay, with the light's values, the sentences of its faults and the restart of its process (3 functions)
- [The Electron app: the sidebar and the window](features/desktop-sidebar.md): the Electron app's main window once paired: channels, sections, the connection light, the New channel and Rename forms, Channel Settings, the start cover and the other-key bar; the app is not shipped (8 functions)
- [The Electron app: pairing](features/desktop-pairing.md): the Electron app's screens before this Mac is paired: the first screen, a first device's form, the recovery key's sheet, joining, the wait for the relay, why a Mac cannot go on and the recovery with the recovery key (7 functions)
- [The Electron app: the conversation](features/desktop-conversation.md): the Electron app's centre column: the channel's header and messages, thread summaries, the open thread's band, a typed word's answer, images and file cards, selection and copy, wide tables, menus and deletion (10 functions)
- [The Electron app: the thread column](features/desktop-thread.md): the panel of one thread in the Electron app: what opens and closes it, its head, the replies by day with notices, requests, scrolling and menus, the activity row and its tasks, the window of a whole reply, and the sidebar's usage boxes (9 functions)
- [The Electron app: files](features/desktop-files.md): the Electron app's Files panel in the right column, the files ticked into a message, the viewer over the window and what opens it (4 functions)
- [The Electron app: GitHub](features/desktop-github.md): the Electron app's GitHub panel in the right column, with a repository's pull requests, issues and commits, the items ticked into a message, the issue, pull request and commit cards and the New issue window (5 functions)
- [The Electron app: the composer](features/desktop-composer.md): the card under the conversation and the thread in the Electron app: the field and its keys, the bot list and the label, the bot's guess, the formatting row, files and pictures, the messages on their way and what stops a send, the session's settings and `Stop` (8 functions)
- [The Electron app: requests](features/desktop-requests.md): the cards that answer a bot's request in the Electron app and its sessions board: what each type shows, where an answer stands, the keys of a focused card, the board's groups, rows and keys, and what is read (6 functions)
- [The Electron app: settings](features/desktop-settings.md): the Electron app's Settings window with its six panes (General, Profile, Devices, Relay, Bots, Notifications) and the `Edit bot` form (8 functions)
- [The Electron app: the system](features/desktop-system.md): the Electron app's menu bar item, the panel under it, the notifications of a request that waits and of work that has ended, the application menu and the places of its windows (5 functions)

# Features and how each is checked

Every feature the owner can see, and what verifies it: the test suite on every change, the release
probe (`node probe/main.ts`, described in `docs/sdk-releases.md`) on every new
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
the one agent this release has. The functions concerned, by capability: `/bypass-permissions` (`permissionModes.bypass`),
`/plan` (`permissionModes.plan`), `/goal` (`goals`), the advisor (`advisor`), the compaction line
(`compaction`), scheduled jobs (`scheduledJobs`), `/fork` (`sessionForks`), `/rewind` (`fileRestore` and `conversationRewind`), `/next` (`nextPrompts`), the session's tag
(`sessionTags`), its title (`sessionTitles`), `!<command>` (`shellCommands`),
`/memory` and `/skills` (`loadedContext`), a session open in a terminal (`sessionHolders` and
`foreignTurns`), `/resume` (`sessionListing`), the model of a thread's start and the model list read at the bot's start (`models`), the folder list's
trust (`folderTrust`), the usage fields of the turn-end message (`usageLimits`), background tasks
(`backgroundTasks`), and the tool that shares a file (`daemonActions`). An agent that lacks one has no such word or line, and no substitute is
drawn.

A feature that depends on what the chat can draw is offered when the chat declares that
capability (`ChatCapabilities` in `src/chat/seam.ts`), and its section describes the core. The relay
chat, the one chat this release has, declares several of those capabilities false today, so a function below can describe what the core does while the relay chat refuses its word or does not draw its
mark ([limits.md](limits.md), "Limits of the relay chat").

Facts about a feature that neither `setup.md` nor `architecture.md` states, kept under its function, as Details, so that the pages stay short.

## Pages

- [Threads and sessions](features/threads-and-sessions.md): the owner check, how a thread opens and keeps its session (folder, defaults, hold, idle close and resume, effort, title, Chrome), the login, and what a restart or a failed save does (17 functions)
- [Commands](features/commands.md): the words typed in a thread or a channel (`/bypass-permissions`, `/plan`, `/model`, `/stop`, `/goal`, `/status`, `/resume`, `/fork`, `/diff`, `/rewind`, `/next`, `/help`, `!<command>` and the rest), what each does, and the commands passed through to Claude Code (27 functions)
- [Replies](features/replies.md): what a reply shows: its text as it grows, tool calls, their cards, the summary lines of finished steps and what a call's row opens, edits, approvals and questions, status marks and the turn-end message, compaction, refusals and API errors (20 functions)
- [Files, images and background work](features/files-images-and-background.md): files and images going into the agent and coming out of it, the suggested next prompt, background tasks and subagent messages, and scheduled runs (12 functions)
- [Install, update and instances](features/install-and-instances.md): what the bot tells the app at its start (models, account, profile, folders), the install and the update, `pardner setup`, the service and the relay's commands, and instances (25 functions)
- [The Electron app: several persons](features/desktop-persons.md): one app with several persons, each with their own relay: the menu of the person's row that adds, switches and removes them, and what a person not in use goes on doing (2 functions)
- [The Electron app: the link](features/desktop-link.md): the Electron app's connection to the relay, with the light's values, the sentences of its faults and the restart of its process (3 functions)
- [The Electron app: the sidebar and the window](features/desktop-sidebar.md): the Electron app's main window once paired: channels, sections, the connection light, the New channel and Rename forms, Channel Settings, the start cover, the other-key bar and the usage boxes (9 functions)
- [The Electron app: pairing](features/desktop-pairing.md): the Electron app's screens before this Mac is paired: the first screen, a first device's form, the recovery key's sheet, joining, the wait for the relay, why a Mac cannot go on and the recovery with the recovery key (7 functions)
- [The Electron app: the conversation](features/desktop-conversation.md): the Electron app's centre column: the channel's header and messages, a prompt shown as its session's title, thread summaries, a bot's card, the filter on the threads' statuses, the open thread's band, a typed word's answer, images and file cards, selection and copy, wide tables, menus, Markdown, code blocks and deletion (15 functions)
- [The Electron app: the thread column](features/desktop-thread.md): the panel of one thread in the Electron app: what opens and closes it, a window of its own for a thread, its head with its status and note, the replies by day with notices, requests, scrolling and menus, the column under the bot's avatar, failed hooks and the window of what one printed, and an agent's transcript shown in the thread's place (13 functions)
- [The Electron app: the thread column's activity row](features/desktop-thread-activity.md): the row at the foot of a thread's column: the step that runs and its time, `Waiting for you` and `Bot offline`, the running tasks and their list, and `Stop` (1 function)
- [The Electron app: a thread's Git view](features/desktop-thread-git.md): the icon in a thread's head with the dot of its checks, and the view of the commits, pull requests and issues the thread worked on, with what a press on each opens (1 function)
- [The Electron app: thread windows as tabs](features/desktop-thread-tabs.md): several thread windows held as tabs of one window of the Electron app: the strip, the look of the shown tab and of a marked one, the drag of a tab along the strip, onto another window and out of it, and the Window menu's tab items (1 function)
- [The Electron app: thread windows reopened](features/desktop-thread-restore.md): the thread windows the Electron app saves at a quit and offers to open again at the next start, and those closed with the main window, offered again when it comes back: the question, the file `windows.json` and what it keeps (1 function)
- [The Electron app: the message search](features/desktop-search.md): the Electron app's search of the messages of every channel, one channel or one thread: the bar across the window with its field and `Find…`, the dropdown, the full list with its From and Date chips, the opening of a result at its message, `← Results`, and the thread panel's own search (2 functions)
- [The Electron app: files](features/desktop-files.md): the Electron app's Files panel in the right column, the files ticked into a message, the viewer over the window and what opens it (4 functions)
- [The Electron app: GitHub](features/desktop-github.md): the Electron app's GitHub view of a channel, beside its conversation, and its `Repositories` page of every channel, with a repository's pull requests, issues and commits, the titles of the threads that worked on them, the repositories in a folder's subfolders, the items ticked into a message, the issue, pull request and commit cards and the New issue window (8 functions)
- [The Electron app: the composer](features/desktop-composer.md): the card under the conversation and the thread in the Electron app: the field and its keys, the bot list and the label, the bot's guess, the formatting row, files and pictures, the messages on their way and what stops a send, the session's settings and `Stop` (8 functions)
- [The Electron app: requests](features/desktop-requests.md): the cards that answer a bot's request in the Electron app and its sessions board: what each type shows, where an answer stands, the keys of a focused card, the board's groups, rows and keys, and what is read (6 functions)
- [The Electron app: settings](features/desktop-settings.md): the Electron app's Settings window with its seven panes (General, Profile, Devices, Relay, Bots, Notifications, About), the versions and the update of a bot and of the app itself, and the `Edit bot` form (9 functions)
- [The Electron app: the system](features/desktop-system.md): the Electron app's menu bar item, the panel under it, the notifications of a request that waits, of work that has ended and of a thread's checks that have ended, the notification of a newer version, the application menu and the places of its windows (7 functions)
- [The iPhone app](features/iphone-app.md): joining as an added device by QR code or three pasted values, the channel list and sessions, a channel and a thread with the composer and `Stop`, the request cards, a new thread's settings, a bot's set-up and a channel's settings, files and formatting in the composer, the unsent drafts, several persons and notifications (10 functions)

# The SDK surface the daemon depends on

The sections of this page:

- [How to read it](#how-to-read-it)
- [What keeps it true](#what-keeps-it-true)
- [On a new SDK release](#on-a-new-sdk-release)
- [The table](#the-table)
- [Types the daemon does not read](#types-the-daemon-does-not-read)
- [Dependencies the table cannot hold](#dependencies-the-table-cannot-hold)

Every type, function, method, option, field, key and value of `@anthropic-ai/claude-agent-sdk`
that the source under `src/agent/claude/` reads, calls or decides on, with where each is known
from. A new SDK release is checked against this table before it is pinned.

Read against `@anthropic-ai/claude-agent-sdk` 0.3.296 (bundled Claude Code 2.1.296), its
declarations in `sdk.d.ts` and the
[Agent SDK reference for TypeScript](https://code.claude.com/docs/en/agent-sdk/typescript) on
2026-10-10. The release probe found every row in 0.3.356 (bundled Claude Code 2.1.356) on
2026-12-23.

## How to read it

| Column | Meaning |
|---|---|
| Owner | For a `type` or a `function`, the module it is imported from. For anything else, the SDK type it belongs to, or a dotted path below one for what the declarations leave open (`SDKPartialAssistantMessage.event.delta`); `[]` after a name is an element of a list. A function's parameters are its own: `listSessions` owns the fields of its options, `CanUseTool` those of the options it is called with |
| Member | The name, or for a `value` the literal the code compares against or passes, in double quotes |
| Kind | One of `type`, `function`, `method`, `option`, `field`, `key` or `value`. [More](#kind) |
| Used in | The files under `src/agent/claude/` and the symbols that depend on it, as `file: Class.member` |
| Source | `reference`: the reference names it, in the section of its type. `package`: `sdk.d.ts` declares it and the reference does not. `measured`: neither does, and it was read off a real stream |
| Checked by | The probe claim whose text names it, or `none` |

The source reads every record, hook input and result of Claude Code as `unknown` and narrows it
where it is read, so a row below a type is a property of the record as Claude Code writes it,
whether or not the declaration of that type has it.

A `package` or `measured` row is a dependency the documentation does not promise. It can change in
a release with no notice, so it is the first place to look when a release misbehaves.


### Kind

`type` (an imported type or alias), `function`, `method` (of `Query`), `option` (a property the daemon passes in an object the SDK takes: `Options`, a permission result, a prompt), `field` (a property the daemon reads, below a type that `sdk.d.ts` declares), `key` (a property the daemon reads below something the declarations leave open: a stream event, a content block, a tool's result or input) or `value`
## What keeps it true

- `test/agent/claude/sdk-surface.test.ts` runs with the test suite. It fails when the source
  imports an SDK name the table does not list or the table lists one the source no longer imports,
  when a `reference` or `package` row names something `sdk.d.ts` does not declare (the member, or
  the type it hangs from), when a `measured` row names something it does declare, when a member no
  longer appears inside any of the symbols its row names, and when a claim in the last column does
  not exist in `probe/claims.ts`. `sdk.d.ts` is read as text: a type's block runs from its
  `declare` line to the `;` that closes it, or for an interface to its closing brace, and the
  members of a union or an intersection are those of the types it names.
- The same file fails when the first list under "Types the daemon does not read" differs from
  `UNREAD_KINDS` in `translate.ts`, when a type in either list is not in the SDK's `SDKMessage`
  union or is imported by the source, when that union holds a type that is neither in the table
  nor in a list, and when a recording carries a kind listed as not recorded.
- `probe/surface.ts` reads the published reference (`readReference`) and holds the table to it and
  to the installed package (`check`, `report`); `node probe/main.ts` prints the result before its
  scenes, and `node probe/main.ts --surface` prints it alone, with no token. It reports a row as
  BROKEN when the package no longer declares it, and as UNPROVEN when a `reference` row is not
  named in the section of its type or the reference could not be read. It also lists the
  `package` and `measured` rows that no reference names and no claim covers, and the message types
  of the package that the table neither lists nor sets aside. A `reference` row is matched by
  name inside the section of its type: the match does not read what the reference says the member
  means.
- Nothing checks that the table lists every field the source reads: the import check is complete
  for types and functions only. A change that reads a new field, key or value of the SDK adds its
  row in the same pull request.

## On a new SDK release

1. Install the release and run `node --test test/agent/claude/sdk-surface.test.ts`. A failing
   test names the row.
2. For each row whose source test fails, the symbol in its Used in column is what to fix or to stop
   using. A `measured` row that the package now declares moves to `package`, or to `reference`.
3. For each type the test reports as new in the `SDKMessage` union, decide whether the daemon
   should handle it: add its rows, or list it under "Types the daemon does not read".
4. Run `node probe/main.ts --surface`. A row it reports as BROKEN is no longer in the package. A
   `reference` row it reports as UNPROVEN is no longer named in the reference: read that section
   and move the row to `package` or `measured` if the reference dropped it, or correct it if the
   reference renamed it. When it reports the reference could not be read, read the sections of
   the `reference` rows by hand. The same run reads the bundled CLI for the variables in
   `CLI_VARIABLES` of `probe/surface.ts` (`CLAUDE_CODE_EAGER_FLUSH`), which no page documents:
   BROKEN when the binary no longer names one, and no certificate when no bundled CLI of the
   platform can be read. A name in the binary is not proof the CLI still acts on it: read how the
   release orders a turn's transcript lines and its `result` before pinning it.
5. Run `test/agent/claude/translate.test.ts` on the recordings: it fails on a recorded kind that
   the translator neither reads nor lists.
6. Update the versions and the date at the top of this file.

## The table

- [SDK surface: the messages](sdk-surface/messages.md)
- [SDK surface: the package's API](sdk-surface/api.md)

## Types the daemon does not read

A record of a kind the translator does not match gives no event, and nothing in the reply or in
the session depends on it. The first list is `UNREAD_KINDS` in `translate.ts`: kinds that the
recordings under `test/fixtures/sdk/` carry. The second is every other type of the `SDKMessage`
union, none of which any recording carries.

### Recorded and left unread

- `conversation_reset`: `SDKConversationResetMessage`
- `stream_event:content_block_stop`: a stream event of the Claude API, below `SDKPartialAssistantMessage.event`
- `stream_event:message_delta`: a stream event of the Claude API, below `SDKPartialAssistantMessage.event`
- `system:api_retry`: `SDKAPIRetryMessage`
- `system:hook_response`: `SDKHookResponseMessage`
- `system:hook_started`: `SDKHookStartedMessage`
- `system:notification`: `SDKNotificationMessage`
- `system:session_writes_lost`: `SDKSessionWritesLostMessage`
- `system:thinking_tokens`: `SDKThinkingTokensMessage`
- `tool_progress`: `SDKToolProgressMessage`

### Declared and not recorded

- `SDKAuthStatusMessage`
- `SDKCommandsChangedMessage`
- `SDKControlRequestProgressMessage`
- `SDKElicitationCompleteMessage`
- `SDKFilesPersistedEvent`
- `SDKHookProgressMessage`
- `SDKInformationalMessage`
- `SDKLocalCommandOutputMessage`
- `SDKMemoryRecallMessage`
- `SDKMirrorErrorMessage`
- `SDKPermissionDeniedMessage`
- `SDKPluginInstallMessage`
- `SDKToolUseSummaryMessage`
- `SDKWorkerShuttingDownMessage`

## Dependencies the table cannot hold

These are not names the declarations or the reference define, so no row can express them and
no check covers them here.

- `ClaudeSession.#pump` in `session.ts` reads the `Query` as an async iterable of whatever Claude
  Code writes. The declaration is `AsyncGenerator<SDKMessage, void>`, which describes less than the
  wire carries. Measured on 2026-10-10 on the recordings under `test/fixtures/sdk/` against
  `sdk.d.ts` 0.3.296: of the 23 kinds they hold, `command_lifecycle` is in no declaration and 10
  others carry fields that the declaration of their type lacks (`thinking_display` on three stream
  events, `user_message_uuids` on `status`, `logical_parent_uuid` on `compact_boundary`, and more).
- `command_lifecycle` is in no declaration of `sdk.d.ts`: the queue of a prompt sent while a turn runs. The translator's `commandLifecycle` reads a `started` and its `wakeup_source`, which marks a scheduled task's run (measured 2026-11-13), and gives `scheduled_run_started` for it; its other states give no event. `ClaudeSession.#readCommand` reads it to end the hidden model command and the rename (rows above)
- The state `"cancelled"` is named only in comments of `sdk.d.ts` 0.3.301, never in a declaration and in no recording, so its row is `measured` only in the sense that no declaration names it. The comment of `cancel_queued` says each uuid-stamped command it cancels "is closed with a terminal 'cancelled' lifecycle", and the same comment mentions "a command_lifecycle 'cancelled' frame"; `ClaudeSession.#readCommand` ends the hidden model command on the one that names its uuid
- The rows of `SDKUserMessage.message.content[].content` are texts that Claude Code writes into a
  Bash result that is not all the command printed. `sdk.d.ts` 0.3.356 declares none of them.
  `<persisted-output>` opens the large result of a command that succeeded, and
  `... [N characters truncated] ...` stands in the middle of a failed one's. Both were read off live
  results of Claude Code 2.1.356 on 2026-12-27: a failed command that printed 18,893 characters
  kept 10,000 of them, the line of its exit code included.
  `<truncated-output>`, `[output truncated …]` and `[output omitted …]` are read in the program of
  2.1.356, among the texts of the shell tool and of its output files. No result that holds one was
  seen, so their rows are `measured` only in the sense that no declaration names them. The program
  also holds `(output truncated on …)`, for a command run on another machine. The Bash tool's input
  (`sdk-tools.d.ts` 0.3.356) has no field to ask for one, so the translator does not read it.
- `ClaudeSession` names a process that ended by the start of the message of the plain `Error`
  the SDK throws, from its stream, its start or a request: `Claude Code process exited with code `,
  `Claude Code process terminated by signal ` and `Claude Code returned an error result: `. The package declares no class, field or
  value for these; the three messages are in the troubleshooting page of the SDK
  (`code.claude.com/docs/en/agent-sdk/troubleshooting`, read 2026-10-11), which says to match on
  the message. A release that words one differently gives the name `Error` again, and no check
  here says so.
- The copy of a thread's session that `/context` reads (`ClaudeSession.#options` with `fork`) must
  run nothing of that session. It is given, in `Options.env` over the owner's variables,
  `CLAUDE_CODE_DISABLE_CRON=1`, `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=0` and
  `CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME=1`, and the same in `Options.settings.env`, which wins
  over the `env` of a settings file. The environment variables page names the three (read
  2027-01-01); the last needs Claude Code 2.1.328 and is ignored in a settings `env` block. On the
  real CLI 2.1.356 against a local stand-in for the API (2027-01-01), a copy without them ran a
  session's scheduled job, continued a cut turn (with the owner's
  `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1`) and ran a deferred `Bash` call; with
  `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` in the user's `settings.json`, the process's own `0` did
  not stop the cut turn, and the one in `Options.settings.env` did. No check here sees a release
  that stops reading one.
- The copy also passes `enableFileCheckpointing: false`, and sets
  `CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING=1` beside the three variables above (environment variables
  page, read 2027-01-01), so that an owner's variable cannot turn checkpoints on again: with them on, each read left under
  `file-history/<new session id>/` a copy of the files the session had edited (`sdk.d.ts` 0.3.356,
  measured 2027-01-01 on CLI 2.1.356).
- `usage-probe.ts: commandResult` takes the turn whose result names the uuid its command was sent
  under (`user_message_uuids`, read into `turn_ended.answers`). The result of `/context` and of
  `/usage` names it (measured 2027-01-01, CLI 2.1.356). A release that drops it leaves both reports
  and the text of `/usage` with no answer.
- The rows under `SDKPartialAssistantMessage.event` are events of the Claude API, typed by
  `BetaRawMessageStreamEvent` of `@anthropic-ai/sdk` 0.133.0, which `sdk.d.ts` imports and does not
  declare. The same holds for the rows under `SDKAssistantMessage.message` and
  `SDKUserMessage.message` (`BetaMessage` and `MessageParam`), whose content blocks the daemon
  reads and writes. Two block types in the table, `"server_tool_use"` and `"advisor_tool_result"`,
  are declared in `@anthropic-ai/sdk` and not in this package; `advisor.jsonl` carries both
  (recorded 2026-10-28, Claude Code 2.1.312).
- The rows under `AskUserQuestion.input` describe the input of a Claude Code tool, which the SDK
  hands to `canUseTool` as a plain record. The reference lists it under Tool Input Types and the
  package declares it in `sdk-tools.d.ts`; the checks of this table read neither, so the rows stand
  on the recordings `ask.jsonl` and `ask-can-use-tool.json`. The rows of `annotations` stand on
  `sdk-tools.d.ts` 0.3.301 and on what the model received through `updatedInput` (measured
  2026-10-16): `notes` after the answer, `preview` after the selected option. `annotations` is a
  record keyed by question text, not a list: `<question>` in an owner stands for one such key.
  The daemon writes these three into the `updatedInput` of a permission result and never reads
  them, so their kind is `option`.
- `"stopped"` among the values of `SDKTaskUpdatedMessage.patch.status` is in the translator's
  `TERMINAL_TASK_STATUSES`, taken from the Python SDK's list. The declaration of `patch.status`
  lacks it and the recordings show `"completed"` and `"failed"` only.
- The rows of `SDKSessionWritesLostMessage` stand on `sdk.d.ts` 0.3.319 and on a recording written
  by hand to that shape (`session-writes-lost.jsonl`); no real stream of one is recorded, since the
  CLI sends it only when a disk refuses a write. `error_code` is `ENOSPC` or
  `EDQUOT` and "more codes may be added" per the declaration; the daemon maps any other to a
  generic cause.
- The rows of `SDKModelRefusalFallbackMessage` and `SDKModelRefusalNoFallbackMessage` stand on
  `sdk.d.ts` 0.3.304 and on two recordings written by hand to that shape
  (`model-refusal-fallback.jsonl`, `model-refusal-no-fallback.jsonl`), with the `content` of a
  fallback measured on Claude Code 2.1.302 (2026-10-22) and the empty `content` of a refusal
  with no fallback measured on 2.1.258. No real stream of either is recorded: the order of the
  notice among the stream's records, and the form of the uuids in `retracted_message_uuids` for
  a message of several blocks ("per-block derived uuids", `sdk.d.ts`), are unmeasured. The
  daemon reads `retracted_message_uuids` for whether it holds any, never for their values. The
  rows are `package` because the reference page was not read for them.
- `SDKMessageOrigin.body` marks a message from another of the owner's sessions only when no
  `senderTaskId` comes with it: `sdk.d.ts` 0.3.312 gives `body` to an in-process agent's message
  too, and promises `senderTaskId` only for a background subagent. The recordings hold the
  shapes `peer-message.jsonl`, `subagent-handback.jsonl` and `subagent-message-{bypass,auto}.jsonl`
  (a background subagent's message while it runs, `senderTaskId` set, 2026-11-01, Claude Code
  2.1.316), and no other in-process sender. A subagent's hand-back has the same origin as its
  mid-run message; the translator tells it by `origin.handback`, which `sdk.d.ts` 0.3.316 does
  not declare (measured on 2.1.296 and 2.1.316; claim P41 checks it on a hand-back).
- `SDKControlInitializeResponse.current_permission_mode` is in `server-info.json` and in no
  declaration. `CanUseTool.title` is declared and was absent in both permission calls measured on
  SDK 0.3.296 on 2026-10-10. `"human"` of `SDKMessageOrigin.kind` is in no recording: the results
  of the owner's own prompts carry no `origin` there.
- The rows under `SessionStoreEntry` are lines of a session's transcript, which `transcript.ts`
  reads as Claude Code appends to them and `goals.ts` turns into events. The SDK hands the same
  lines to an `Options.sessionStore` ("one per line in the local JSONL", session storage page,
  read 2026-10-29) and types them so; the daemon passes no store, which the SDK refuses beside
  `enableFileCheckpointing`. `entrypoint` comes from `CLAUDE_CODE_ENTRYPOINT`, which the SDK sets
  to `"sdk-ts"` only when the environment it is given has none (`sdk.mjs` 0.3.312);
  `session.ts: ClaudeSession.#options` sets it. The same options set `CLAUDE_CODE_EAGER_FLUSH`,
  which no page documents: in Claude Code 2.1.312's own source it makes the CLI drain its
  transcript queue (drained every 100 ms otherwise) before it yields a turn's `result`. On
  2026-10-29 (SDK 0.3.312) a turn's `goal_status` and `stop_hook_summary` lines were on disk when
  its `result` arrived in 13 turns of 13 without it and 10 of 10 with it; claims P33 and P42 see
  the order again on each release. The failed hooks of a call are `attachment` lines too, each with
  the id of its call (`hook_non_blocking_error`, and `hook_blocking_error` for a PostToolUse hook
  that exits 2; measured on Claude Code 2.1.352, 2026-12-19). A subagent's own calls and their
  hooks are in `<session>/subagents/agent-<task_id>.jsonl`, which `agent-files.ts` reads as it grows and
  `agent-record.ts` reads whole for the app's view of a subagent (claim P54); a
  PreToolUse hook that exits 2 leaves no record there, only its call's failed result. The SDK runs
  a hook from the loop that queues the stream's
  records and does not await it (`readMessages`, `sdk.mjs` 0.3.312), which `ClaudeSession.#work`
  orders behind the records that came before it.
- `listing.ts` derives the folder of a folder's transcripts by a rule read in the package's
  `sdk.mjs` 0.3.296, which nothing documents. `test/agent/claude/listing.test.ts` writes a
  transcript where the rule puts it and has the SDK's own `listSessions` find it. `lastMessageMs`
  in `listing.ts` reads the `type` and `timestamp` of the transcript's lines, a format the
  documentation does not describe.
- `listSessions` has no option for the folder of Claude Code's records and reads
  `process.env.CLAUDE_CONFIG_DIR` in the daemon's own process (bundled `sdk.mjs` 0.3.301; neither
  `ListSessionsOptions` nor the reference mentions it). When the daemon's file sets the variable,
  `module.ts: claudeAgent` writes it into `process.env` once, at build. The row names it as an
  `option` the daemon passes, though it travels in the environment. `getSessionInfo` finds the
  transcript through it as well.
- `SDKSessionInfo.customTitle` is declared as the title set with `/rename` alone. That it also holds
  the generated title is measured and not documented (the row stays `reference` because the field is
  declared, which a `measured` row may not be; claim P32 proves the behaviour on each release). Measured on
  2026-10-20 (SDK 0.3.302, Claude Code 2.1.302): it also holds the title Claude Code generates
  for a session (the transcript's `ai-title` record), and the owner's `/rename` (a `custom-title`
  record) replaces it. A generated title is there when the turn that wrote it has ended, usually
  the first, sometimes the third or a later one, and does not change afterwards. `summary` is no
  substitute: with no title it answers the session's first prompt, so `ClaudeBackend.sessionTitle`
  reads `customTitle` alone, through `getSessionInfo` alone since it runs after every turn and, until
  it answers a title, after each message. On 2026-12-19 (SDK 0.3.352, Claude Code 2.1.352, Haiku) the
  title was there 1.5 s after the prompt of a turn of 43 s, in 3 of 3 runs. A `system` message `session_title_changed` exists in the stream and
  in no declaration; the daemon does not read it.
- `SDKSessionInfo.createdAt` (`sdk.d.ts` 0.3.334, line 6706; the reference table of `getSessionInfo`) is
  "creation time in integer milliseconds since epoch, extracted from the first entry's timestamp".
  `ClaudeBackend.sessionPlace` reads it as the thread's start for the Files panel's changed labels,
  because the transcript's first record carries no `timestamp` of its own (0 of the 20 newest
  transcripts of the owner's Mac, 2026-12-03), while `createdAt` was present in 20 of 20 and equal
  to the first timestamped record.
- `trust.ts: workspaceTrusted` reads `projects["<path>"].hasTrustDialogAccepted` and
  `chrome.ts: chromeEnabled` reads `claudeInChromeDefaultEnabled`, both in Claude Code's own
  `~/.claude.json`, or in `<CLAUDE_CONFIG_DIR>/.claude.json` when the daemon's file sets that
  folder. They are records of the CLI, not names of the SDK.
- `usage.ts: parseUsage` reads the wording Claude Code writes in the result of `/usage`, which the
  usage probe in `usage-probe.ts` sends as a prompt. The wording belongs to the CLI. It reads the
  percent after `% used` and the reset after ` · resets `, and skips any segment between them (Claude
  Code 2.1.347, 2026-12-15, adds `· day 2 of 7` to the week line, and the Ultra plan measured that day
  has no `Current session` line).
- `usage-structured.ts: structuredUsage` reads the answer of `Query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`
  (`SDKControlGetUsageResponse`, measured 2026-12-15 on SDK 0.3.346 with a Max, a Team and an API-key
  login). `sdk.d.ts` declares only part of the answer: the wire carries keys it does not declare, among them a
  `limits` array, which the daemon does not read. The method is marked experimental, so claim P51 calls
  it on every probe run and `probe/usage-structured-by-hand.mjs` reads it on a Team or an API-key login.
  An answer that fails the validator sends `UsageProbe` to the text of `/usage`. `UsageProbe` sends
  `/usage` after every structured answer too, for `credential_expires_at` on its result, and claim P51
  also asserts that field on a login that names a plan: the SDK leaves it out of results the process did
  not number.
- The two keys under `Options.extraArgs` are flags of the CLI that the SDK forwards.

# SDK surface: the package's API

Back to [The SDK surface the daemon depends on](../sdk-surface.md).

The sections of this page:

- [The table](#the-table)

## The table

| Owner | Member | Kind | Used in | Source | Checked by |
|---|---|---|---|---|---|
| `@anthropic-ai/claude-agent-sdk` | `CanUseTool` | type | requests.ts: CallContext | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `EffortLevel` | type | session.ts: QueryHandle, effortOf | package | none |
| `@anthropic-ai/claude-agent-sdk` | `McpSdkServerConfigWithInstance` | type | daemon-tools.ts: daemonServer | package | none |
| `@anthropic-ai/claude-agent-sdk` | `HookCallback` | type | session.ts: ClaudeSession.#hook | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `Options` | type | session.ts: QueryFunction, ClaudeSession.#options | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `PermissionMode` | type | requests.ts: permissionResult; session.ts: QueryHandle, modeOf | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `PermissionResult` | type | requests.ts: permissionResult, questionResult | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `SDKSessionInfo` | type | info.ts: listedSession | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `SDKUserMessage` | type | prompt.ts: Content, userMessage; session.ts: QueryFunction, ClaudeSession | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `RewindFilesResult` | type | rewind.ts: filesRestore; session.ts: QueryHandle | reference | P44 |
| `@anthropic-ai/claude-agent-sdk` | `SDKControlSetPermissionModeResponse` | type | session.ts: QueryHandle, modeAnswered | package | none |
| `@anthropic-ai/claude-agent-sdk` | `SessionMessage` | type | turns.ts: turnsOf | package | none |
| `@anthropic-ai/claude-agent-sdk` | `createSdkMcpServer` | function | daemon-tools.ts: daemonServer | reference | P49 |
| `@anthropic-ai/claude-agent-sdk` | `forkSession` | function | backend.ts: ClaudeBackend.forkSession | reference | P43 |
| `@anthropic-ai/claude-agent-sdk` | `getSessionInfo` | function | backend.ts: ClaudeBackend.sessionTitle, ClaudeBackend.sessionPlace | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `getSessionMessages` | function | turns.ts: turnsAfter, lastTurn | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `listSessions` | function | listing.ts: directorySessions | reference | P6 |
| `@anthropic-ai/claude-agent-sdk` | `query` | function | session.ts: ClaudeSession.constructor | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `resolveSettings` | function | advisor.ts: advisorAvailable; shell-variables.ts: shellSettings | reference | none |
| `@anthropic-ai/claude-agent-sdk` | `tagSession` | function | backend.ts: ClaudeBackend.tagSession | reference | P31 |
| `@anthropic-ai/claude-agent-sdk` | `tool` | function | daemon-tools.ts: daemonTools | reference | P49 |
| `Query` | `applyFlagSettings` | method | session.ts: ClaudeSession.setEffort, ClaudeSession.setAdvisor | reference | none |
| `Query` | `close` | method | session.ts: ClaudeSession.#pump, ClaudeSession.close | reference | none |
| `Query` | `getContextUsage` | method | session.ts: ClaudeSession.contextUsage | reference | P2 |
| `Query` | `initializationResult` | method | session.ts: ClaudeSession.ready, ClaudeSession.info | reference | P2 |
| `Query` | `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` | method | session.ts: QueryHandle, ClaudeSession.usageStructured | package | P51 |
| `Query` | `interrupt` | method | session.ts: ClaudeSession.interrupt | reference | P8 |
| `Query` | `rewindFiles` | method | session.ts: ClaudeSession.restoreFiles | reference | P44 |
| `Query` | `setPermissionMode` | method | session.ts: ClaudeSession.setPermissionMode | reference | P9 |
| `Query` | `stopTask` | method | session.ts: ClaudeSession.stopTask | reference | P12 |
| `HookCallbackMatcher` | `hooks` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `allowDangerouslySkipPermissions` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `canUseTool` | option | session.ts: ClaudeSession.#options | reference | P11 |
| `Options` | `mcpServers` | option | session.ts: ClaudeSession.#options | reference | P49 |
| `CallToolResult` | `content` | option | daemon-tools.ts: daemonTools | measured | P49 |
| `CallToolResult` | `isError` | option | daemon-tools.ts: daemonTools | measured | P49 |
| `Options` | `cwd` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `effort` | option | session.ts: ClaudeSession.#options | reference | P16 |
| `Options` | `enableFileCheckpointing` | option | session.ts: ClaudeSession.#options | reference | P44 |
| `Options` | `env` | option | session.ts: ClaudeSession.#options, sessionEnvironment | reference | none |
| `env` | `CLAUDE_CODE_RESUME_SOURCE_ALIVE` | key | session.ts: forkSource | measured | P43 |
| `Options` | `extraArgs` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `hooks` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `includePartialMessages` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `model` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `resume` | option | session.ts: ClaudeSession.#options | reference | P7 |
| `Options` | `resumeSessionAt` | option | session.ts: ClaudeSession.#options | reference | P45 |
| `Options` | `resumeDropsTurn` | option | session.ts: ClaudeSession.#options | package | P45 |
| `Options` | `promptSuggestions` | option | session.ts: ClaudeSession.#options | reference | P47 |
| `Options` | `persistSession` | option | session.ts: ClaudeSession.#options | package | none |
| `Options` | `settings` | option | session.ts: ClaudeSession.#options | package | none |
| `Options.settings` | `disableAllHooks` | option | session.ts: ClaudeSession.#options | package | none |
| `Options.settings` | `advisorModel` | option | session.ts: ClaudeSession.#options | package | none |
| `Options.settings` | `env` | option | shell-variables.ts: shellSettings | package | none |
| `Options.settings` | `sandbox` | option | shell-variables.ts: shellSettings | package | none |
| `Options.settings.sandbox` | `network` | option | shell-variables.ts: shellSettings | package | none |
| `Options.settings.sandbox.network` | `allowUnixSockets` | option | shell-variables.ts: shellSettings | package | none |
| `Options` | `strictMcpConfig` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `settingSources` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `stderr` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `systemPrompt` | option | session.ts: ClaudeSession.#options | reference | none |
| `Options` | `toolConfig` | option | session.ts: ClaudeSession.#options | reference | none |
| `ToolConfig` | `askUserQuestion` | option | session.ts: TOOL_CONFIG | reference | none |
| `ToolConfig.askUserQuestion` | `previewFormat` | option | session.ts: TOOL_CONFIG | package | none |
| `ToolConfig.askUserQuestion.previewFormat` | `"markdown"` | value | session.ts: TOOL_CONFIG | package | none |
| `PermissionResult` | `behavior` | option | requests.ts: permissionResult, questionResult | reference | none |
| `PermissionResult` | `message` | option | requests.ts: permissionResult, questionResult | reference | none |
| `PermissionResult` | `updatedInput` | option | requests.ts: permissionResult, questionResult | reference | none |
| `PermissionResult` | `updatedPermissions` | option | requests.ts: permissionResult | reference | none |
| `PermissionUpdate` | `type` | option | requests.ts: permissionResult | reference | none |
| `PermissionUpdate` | `mode` | option | requests.ts: permissionResult | reference | none |
| `PermissionUpdate` | `destination` | option | requests.ts: permissionResult | reference | none |
| `Settings` | `effortLevel` | option | session.ts: ClaudeSession.setEffort | package | none |
| `ResolvedSettings` | `effective` | field | advisor.ts: advisorAvailable; shell-variables.ts: shellSettings | reference | none |
| `ResolvedSettings` | `sources` | field | shell-variables.ts: shellSettings | package | none |
| `Settings` | `advisorModel` | option | session.ts: ClaudeSession.setAdvisor | package | none |
| `Settings.advisorModel` | `"off"` | value | advisor.ts: advisorOverlay | measured | P50 |
| `Settings` | `env` | field | advisor.ts: advisorAvailable; shell-variables.ts: shellSettings | package | none |
| `forkSession` | `dir` | option | backend.ts: ClaudeBackend.forkSession | reference | none |
| `forkSession` | `title` | option | backend.ts: ClaudeBackend.forkSession | reference | none |
| `forkSession` | `CLAUDE_CONFIG_DIR` | option | module.ts: claudeAgent | measured | none |
| `ForkSessionResult` | `sessionId` | field | backend.ts: ClaudeBackend.forkSession | package | P43 |
| `Query.rewindFiles` | `dryRun` | key | session.ts: ClaudeSession.restoreFiles | measured | P44 |
| `RewindFilesResult` | `canRewind` | field | rewind.ts: filesRestore | reference | P44 |
| `RewindFilesResult` | `error` | field | rewind.ts: filesRestore | reference | P44 |
| `RewindFilesResult` | `filesChanged` | field | rewind.ts: filesRestore | reference | P44 |
| `RewindFilesResult` | `insertions` | field | rewind.ts: filesRestore | reference | P44 |
| `RewindFilesResult` | `deletions` | field | rewind.ts: filesRestore | reference | P44 |
| `RewindFilesResult` | `skippedLinks` | field | rewind.ts: filesRestore | reference | P44 |
| `getSessionInfo` | `dir` | option | backend.ts: ClaudeBackend.sessionTitle, ClaudeBackend.sessionPlace | reference | none |
| `getSessionInfo` | `CLAUDE_CONFIG_DIR` | option | module.ts: claudeAgent | measured | none |
| `getSessionMessages` | `includeSystemMessages` | option | backend.ts: ClaudeBackend.#rewindStart | package | none |
| `getSessionMessages` | `dir` | option | turns.ts: turnsAfter, lastTurn | reference | none |
| `listSessions` | `dir` | option | listing.ts: directorySessions | reference | none |
| `listSessions` | `includeWorktrees` | option | listing.ts: directorySessions | reference | none |
| `listSessions` | `CLAUDE_CONFIG_DIR` | option | module.ts: claudeAgent | measured | P29 |
| `resolveSettings` | `cwd` | option | advisor.ts: advisorAvailable; shell-variables.ts: shellSettings | reference | none |
| `resolveSettings` | `settingSources` | option | advisor.ts: advisorAvailable; shell-variables.ts: shellSettings | reference | none |
| `resolveSettings` | `CLAUDE_CONFIG_DIR` | option | module.ts: claudeAgent | measured | none |
| `tagSession` | `dir` | option | backend.ts: ClaudeBackend.tagSession | reference | P31 |
| `tagSession` | `CLAUDE_CONFIG_DIR` | option | module.ts: claudeAgent | measured | P31 |
| `BaseHookInput` | `cwd` | field | hooks.ts: folderChanged | reference | P14 |
| `BaseHookInput` | `effort` | field | hooks.ts: stopHookEvents | reference | none |
| `BaseHookInput.effort` | `level` | field | hooks.ts: stopHookEvents | package | none |
| `BaseHookInput` | `agent_id` | field | hooks.ts: folderChanged | reference | none |
| `PostModelSwitchHookInput` | `to_model` | field | hooks.ts: postModelSwitchHookEvents | reference | P26 |
| `SessionCronSummary` | `prompt` | field | hooks.ts: scheduledJob | package | none |
| `SessionCronSummary` | `recurring` | field | hooks.ts: scheduledJob | package | none |
| `SessionCronSummary` | `schedule` | field | hooks.ts: scheduledJob | package | none |
| `StopHookInput` | `session_crons` | field | hooks.ts: scheduledJobs | package | none |
| `CanUseTool` | `description` | field | requests.ts: toRequest, CallContext | package | none |
| `CanUseTool` | `signal` | field | session.ts: ClaudeSession.#options | package | none |
| `CanUseTool` | `title` | field | requests.ts: toRequest, CallContext | package | none |
| `CanUseTool` | `toolUseID` | field | requests.ts: toRequest, CallContext | reference | none |
| `ModelInfo` | `displayName` | field | info.ts: modelOf | reference | P17 |
| `ModelInfo` | `resolvedModel` | field | info.ts: modelOf | package | none |
| `ModelInfo` | `supportedEffortLevels` | field | info.ts: modelOf | reference | P17 |
| `ModelInfo` | `supportsEffort` | field | info.ts: modelOf | reference | none |
| `ModelInfo` | `value` | field | info.ts: modelOf | reference | P17 |
| `ModelInfo` | `"default"` | value | info.ts: modelOf | measured | none |
| `ModelUsage` | `cacheCreationInputTokens` | field | translate.ts: tokensOf | reference | none |
| `ModelUsage` | `cacheReadInputTokens` | field | translate.ts: tokensOf | reference | none |
| `ModelUsage` | `inputTokens` | field | translate.ts: tokensOf | reference | none |
| `ModelUsage` | `outputTokens` | field | translate.ts: tokensOf | reference | none |
| `SDKMessageOrigin` | `kind` | field | translate.ts: result, user | reference | none |
| `SDKMessageOrigin` | `body` | field | translate.ts: user | package | none |
| `SDKMessageOrigin` | `name` | field | translate.ts: user | reference | none |
| `SDKMessageOrigin` | `handback` | field | translate.ts: user | measured | P41 |
| `SDKMessageOrigin` | `runId` | field | translate.ts: user | package | none |
| `SDKMessageOrigin` | `senderTaskId` | field | translate.ts: user | reference | none |
| `SDKSessionInfo` | `createdAt` | field | backend.ts: ClaudeBackend.sessionPlace | reference | none |
| `SDKSessionInfo` | `customTitle` | field | info.ts: listedSession; backend.ts: ClaudeBackend.sessionTitle | reference | P32 |
| `SDKSessionInfo` | `fileSize` | field | info.ts: listedSession | reference | none |
| `SDKSessionInfo` | `gitBranch` | field | info.ts: listedSession | reference | none |
| `SDKSessionInfo` | `lastModified` | field | info.ts: listedSession | reference | none |
| `SDKSessionInfo` | `sessionId` | field | info.ts: listedSession | reference | none |
| `SDKSessionInfo` | `summary` | field | info.ts: listedSession | reference | none |
| `SDKUserMessageReplay` | `uuid` | field | translate.ts: user | reference | P19 |
| `SlashCommand` | `aliases` | field | info.ts: commandOf | reference | none |
| `SlashCommand` | `argumentHint` | field | info.ts: commandOf | reference | none |
| `SlashCommand` | `description` | field | info.ts: commandOf | reference | none |
| `SlashCommand` | `name` | field | info.ts: commandOf | reference | none |
| `AskUserQuestion.input` | `annotations` | option | requests.ts: questionResult | measured | none |
| `AskUserQuestion.input` | `answers` | key | requests.ts: questionResult | measured | none |
| `AskUserQuestion.input` | `questions` | key | requests.ts: questionsOf, questionResult | measured | none |
| `AskUserQuestion.input.annotations.<question>` | `notes` | option | requests.ts: annotationsOf | measured | none |
| `AskUserQuestion.input.annotations.<question>` | `preview` | option | requests.ts: annotationsOf | measured | none |
| `AskUserQuestion.input.questions[]` | `header` | key | requests.ts: questionOf | measured | none |
| `AskUserQuestion.input.questions[]` | `multiSelect` | key | requests.ts: questionOf | measured | none |
| `AskUserQuestion.input.questions[]` | `options` | key | requests.ts: questionOf | measured | none |
| `AskUserQuestion.input.questions[]` | `question` | key | requests.ts: questionOf | measured | none |
| `AskUserQuestion.input.questions[].options[]` | `description` | key | requests.ts: optionOf | measured | none |
| `AskUserQuestion.input.questions[].options[]` | `label` | key | requests.ts: optionOf | measured | none |
| `AskUserQuestion.input.questions[].options[]` | `preview` | key | requests.ts: optionOf | measured | none |
| `Options.extraArgs` | `chrome` | key | session.ts: ClaudeSession.#options | measured | none |
| `Options.extraArgs` | `replay-user-messages` | key | session.ts: ClaudeSession.#options | measured | P19 |
| `SessionMessage` | `type` | field | turns.ts: turnsOf | package | none |
| `SessionMessage` | `uuid` | field | turns.ts: turnsAfter | package | none |
| `SessionMessage` | `message` | field | turns.ts: promptOf | package | none |
| `SessionMessage.message` | `content` | key | turns.ts: promptOf | measured | none |
| `SessionMessage.message.content` | `"[Request interrupted by user"` | value | turns.ts: INTERRUPTED | measured | none |
| `SessionStoreEntry` | `type` | field | goals.ts: goalChange | package | P33 |
| `SessionStoreEntry` | `uuid` | field | goals.ts: savedMessage | package | none |
| `SessionStoreEntry` | `timestamp` | field | goals.ts: savedMessage | package | none |
| `SessionStoreEntry` | `entrypoint` | key | transcript.ts: ownEntry | measured | none |
| `SessionStoreEntry.entrypoint` | `"sdk-ts"` | value | transcript.ts: OWN_ENTRYPOINT | measured | none |
| `SessionStoreEntry.type` | `"user"` | value | goals.ts: savedMessage | measured | none |
| `SessionStoreEntry.type` | `"assistant"` | value | goals.ts: savedMessage | measured | none |
| `SessionStoreEntry.type` | `"attachment"` | value | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry` | `attachment` | key | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.attachment` | `type` | key | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.attachment.type` | `"goal_status"` | value | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.attachment` | `condition` | key | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.attachment` | `met` | key | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.attachment` | `sentinel` | key | goals.ts: goalChange | measured | none |
| `SessionStoreEntry.attachment` | `iterations` | key | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.attachment` | `durationMs` | key | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.attachment` | `tokens` | key | goals.ts: goalChange | measured | P33 |
| `SessionStoreEntry.type` | `"system"` | value | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry` | `subtype` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry.subtype` | `"stop_hook_summary"` | value | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry` | `hookCount` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry` | `hookErrors` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry` | `hookInfos` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry` | `hookAdditionalContext` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry` | `preventedContinuation` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry` | `stopReason` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry.hookInfos[]` | `command` | key | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry.hookInfos[].command` | `"callback"` | value | goals.ts: stopHookSummary | measured | P42 |
| `SessionStoreEntry.attachment.type` | `"hook_non_blocking_error"` | value | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment.type` | `"hook_blocking_error"` | value | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment` | `hookName` | key | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment` | `hookEvent` | key | goals.ts: hookFailure | measured | none |
| `SessionStoreEntry.attachment.hookEvent` | `"Stop"` | value | goals.ts: hookFailure | measured | none |
| `SessionStoreEntry.attachment` | `toolUseID` | key | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment` | `stderr` | key | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment` | `exitCode` | key | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment` | `blockingError` | key | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment.blockingError` | `blockingError` | key | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.attachment.blockingError` | `command` | key | goals.ts: hookFailure | measured | P52 |
| `SessionStoreEntry.message.content[]` | `type` | key | goals.ts: blockedCalls | measured | none |
| `SessionStoreEntry.message.content[].type` | `"tool_result"` | value | goals.ts: blockedCalls | measured | none |
| `SessionStoreEntry.message.content[]` | `is_error` | key | goals.ts: blockedCalls | measured | none |
| `SessionStoreEntry.message.content[]` | `tool_use_id` | key | goals.ts: blockedCalls | measured | none |
| `SessionStoreEntry.message.content[]` | `content` | key | goals.ts: blockedCalls | measured | none |
| `SessionStoreEntry` | `cwd` | key | agent-record.ts: Reading.take | measured | P54 |
| `SessionStoreEntry` | `effort` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `SessionStoreEntry` | `origin` | key | agent-record.ts: Reading.#user | measured | P54 |
| `SessionStoreEntry.origin` | `kind` | key | agent-record.ts: Reading.#user | measured | P54 |
| `SessionStoreEntry.origin.kind` | `"coordinator"` | value | agent-record.ts: Reading.#user, Reading.#queued | measured | P54 |
| `SessionStoreEntry.attachment.type` | `"queued_command"` | value | agent-record.ts: Reading.#queued | measured | P54 |
| `SessionStoreEntry.attachment` | `prompt` | key | agent-record.ts: Reading.#queued | measured | P54 |
| `SessionStoreEntry.attachment` | `origin` | key | agent-record.ts: Reading.#queued | measured | P54 |
| `SessionStoreEntry` | `toolUseResult` | key | agent-record.ts: Reading.#user | measured | none |
| `SessionStoreEntry.toolUseResult` | `agentId` | key | agent-record.ts: Reading.#result | measured | none |
| `SessionStoreEntry.toolUseResult` | `resolvedModel` | key | translate.ts: agentModel | measured | none |
| `SessionStoreEntry.toolUseResult` | `backgroundTaskId` | key | translate.ts: backgrounded | measured | none |
| `SessionStoreEntry.toolUseResult` | `status` | key | agent-record.ts: Reading.#result | measured | none |
| `SessionStoreEntry.toolUseResult.status` | `"async_launched"` | value | agent-record.ts: Reading.#result | measured | none |
| `SessionStoreEntry.message` | `id` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `SessionStoreEntry.message` | `model` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `SessionStoreEntry.message` | `usage` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `SessionStoreEntry.message.usage` | `input_tokens` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `SessionStoreEntry.message.usage` | `cache_creation_input_tokens` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `SessionStoreEntry.message.usage` | `cache_read_input_tokens` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `SessionStoreEntry.message.usage` | `output_tokens` | key | agent-record.ts: Reading.#assistant | measured | P54 |
| `command_lifecycle` | `command_uuid` | key | session.ts: ClaudeSession.#readCommand | measured | P28 |
| `command_lifecycle` | `state` | key | session.ts: ClaudeSession.#readCommand; translate.ts: commandLifecycle | measured | P28 |
| `command_lifecycle` | `type` | key | session.ts: ClaudeSession.#readCommand | measured | P28 |
| `command_lifecycle` | `wakeup_source` | key | translate.ts: commandLifecycle | measured | none |
| `CanUseTool.toolName` | `"AskUserQuestion"` | value | requests.ts: QUESTION_TOOL | measured | none |
| `EffortLevel` | `"high"` | value | capabilities.ts: CAPABILITIES | package | none |
| `EffortLevel` | `"low"` | value | capabilities.ts: CAPABILITIES | package | none |
| `EffortLevel` | `"max"` | value | capabilities.ts: CAPABILITIES | package | none |
| `EffortLevel` | `"medium"` | value | capabilities.ts: CAPABILITIES | package | none |
| `EffortLevel` | `"xhigh"` | value | capabilities.ts: CAPABILITIES | package | none |
| `HookEvent` | `"PostModelSwitch"` | value | session.ts: ClaudeSession.#options | reference | P26 |
| `HookEvent` | `"PostToolUse"` | value | session.ts: ClaudeSession.#options | reference | none |
| `HookEvent` | `"Stop"` | value | session.ts: ClaudeSession.#options | reference | none |
| `PermissionMode` | `"acceptEdits"` | value | capabilities.ts: CAPABILITIES; session.ts: PERMISSION_MODES | reference | none |
| `PermissionMode` | `"auto"` | value | capabilities.ts: CAPABILITIES; session.ts: PERMISSION_MODES | reference | none |
| `PermissionMode` | `"bypassPermissions"` | value | capabilities.ts: CAPABILITIES; session.ts: PERMISSION_MODES | reference | none |
| `PermissionMode` | `"default"` | value | capabilities.ts: CAPABILITIES; session.ts: PERMISSION_MODES | reference | none |
| `PermissionMode` | `"dontAsk"` | value | capabilities.ts: CAPABILITIES; session.ts: PERMISSION_MODES | reference | none |
| `PermissionMode` | `"plan"` | value | capabilities.ts: CAPABILITIES; session.ts: PERMISSION_MODES | reference | none |
| `PermissionResult.behavior` | `"allow"` | value | requests.ts: permissionResult, questionResult | reference | none |
| `PermissionResult.behavior` | `"deny"` | value | requests.ts: permissionResult, questionResult | reference | none |
| `PermissionUpdate.type` | `"setMode"` | value | requests.ts: permissionResult | reference | none |
| `PermissionUpdate.destination` | `"session"` | value | requests.ts: permissionResult | reference | none |
| `SDKAssistantMessageError` | `"authentication_failed"` | value | translate.ts: AUTHENTICATION_FAILED, assistant | package | none |
| `SDKMessageOrigin.kind` | `"human"` | value | translate.ts: result | reference | none |
| `SDKMessageOrigin.kind` | `"peer"` | value | translate.ts: user | reference | none |
| `SDKMessageOrigin.kind` | `"task-notification"` | value | translate.ts: user | package | none |
| `SDKRateLimitEvent.type` | `"rate_limit_event"` | value | translate.ts: HANDLERS | reference | none |
| `command_lifecycle.state` | `"cancelled"` | value | session.ts: ClaudeSession.#readCommand | measured | none |
| `command_lifecycle.state` | `"completed"` | value | session.ts: ClaudeSession.#readCommand | measured | P28 |
| `command_lifecycle.state` | `"started"` | value | translate.ts: commandLifecycle | measured | none |
| `command_lifecycle.type` | `"command_lifecycle"` | value | session.ts: ClaudeSession.#readCommand | measured | P28 |

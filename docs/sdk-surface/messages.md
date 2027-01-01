# SDK surface: the messages

Back to [The SDK surface the daemon depends on](../sdk-surface.md).

The sections of this page:

- [The table](#the-table)

## The table

| Owner | Member | Kind | Used in | Source | Checked by |
|---|---|---|---|---|---|
| `SDKUserMessage` | `message` | option | prompt.ts: userMessage | reference | none |
| `SDKUserMessage` | `parent_tool_use_id` | option | prompt.ts: userMessage | reference | none |
| `SDKUserMessage` | `type` | option | prompt.ts: userMessage | reference | none |
| `SDKUserMessage` | `uuid` | option | prompt.ts: userMessage | reference | P19 |
| `SDKUserMessage.message` | `content` | option | prompt.ts: contentOf, userMessage | measured | none |
| `SDKUserMessage.message` | `role` | option | prompt.ts: userMessage | measured | none |
| `SDKUserMessage.message.content[]` | `source` | option | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[]` | `text` | option | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[]` | `type` | option | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[].source` | `data` | option | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[].source` | `media_type` | option | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[].source` | `type` | option | prompt.ts: contentOf | measured | none |
| `SDKAssistantMessage` | `error` | field | translate.ts: assistant | reference | none |
| `SDKAssistantMessage` | `message` | field | translate.ts: assistant | reference | none |
| `SDKAssistantMessage` | `parent_tool_use_id` | field | translate.ts: parentOf | reference | none |
| `SDKAssistantMessage` | `agent_id` | field | translate.ts: inRun | package | P54 |
| `SDKAssistantMessage` | `session_id` | field | translate.ts: inRun | reference | P54 |
| `SDKBackgroundTasksChangedMessage` | `tasks` | field | translate.ts: tasksLive; session.ts: ClaudeSession.#observe | package | none |
| `SDKBackgroundTasksChangedMessage.tasks` | `ambient` | field | translate.ts: tasksLive | package | none |
| `SDKBackgroundTasksChangedMessage.tasks` | `task_id` | field | translate.ts: tasksLive | package | none |
| `SDKCompactBoundaryMessage` | `compact_metadata` | field | translate.ts: compactBoundary | reference | none |
| `SDKCompactBoundaryMessage.compact_metadata` | `post_tokens` | field | translate.ts: compactBoundary | package | none |
| `SDKCompactBoundaryMessage.compact_metadata` | `pre_tokens` | field | translate.ts: compactBoundary | package | none |
| `SDKControlGetContextUsageResponse` | `memoryFiles` | field | info.ts: loadedContext | package | none |
| `SDKControlGetContextUsageResponse` | `model` | field | info.ts: contextUsage | reference | none |
| `SDKControlGetContextUsageResponse` | `percentage` | field | info.ts: contextUsage | reference | none |
| `SDKControlGetContextUsageResponse` | `skills` | field | info.ts: loadedContext | package | none |
| `SDKControlGetContextUsageResponse.memoryFiles[]` | `path` | field | info.ts: loadedContext | package | none |
| `SDKControlGetContextUsageResponse.memoryFiles[]` | `tokens` | field | info.ts: loadedContext | package | none |
| `SDKControlGetContextUsageResponse.skills` | `skillFrontmatter` | field | info.ts: loadedContext | package | none |
| `SDKControlGetContextUsageResponse.skills.skillFrontmatter[]` | `name` | field | info.ts: loadedContext | package | none |
| `SDKControlGetContextUsageResponse.skills.skillFrontmatter[]` | `source` | field | info.ts: loadedContext | package | none |
| `SDKControlGetUsageResponse` | `rate_limits` | field | usage-structured.ts: structuredUsage | package | P51 |
| `SDKControlGetUsageResponse` | `rate_limits_available` | field | usage-structured.ts: structuredUsage | package | P51 |
| `SDKControlGetUsageResponse.rate_limits` | `five_hour` | field | usage-structured.ts: structuredUsage | package | P51 |
| `SDKControlGetUsageResponse.rate_limits` | `seven_day` | field | usage-structured.ts: structuredUsage | package | P51 |
| `SDKControlGetUsageResponse.rate_limits.five_hour` | `resets_at` | field | usage-structured.ts: windowOf | package | P51 |
| `SDKControlGetUsageResponse.rate_limits.five_hour` | `utilization` | field | usage-structured.ts: windowOf | package | P51 |
| `SDKControlGetUsageResponse.rate_limits.seven_day` | `resets_at` | field | usage-structured.ts: windowOf | package | P51 |
| `SDKControlGetUsageResponse.rate_limits.seven_day` | `utilization` | field | usage-structured.ts: windowOf | package | P51 |
| `SDKControlInitializeResponse` | `account` | field | info.ts: agentInfo | package | none |
| `SDKControlInitializeResponse` | `commands` | field | info.ts: agentInfo | reference | none |
| `SDKControlInitializeResponse` | `current_permission_mode` | field | info.ts: agentInfo | measured | none |
| `SDKControlInitializeResponse` | `models` | field | info.ts: agentInfo | reference | P17 |
| `SDKControlInitializeResponse.account` | `apiKeySource` | field | info.ts: signedOut | package | none |
| `SDKControlInitializeResponse.account` | `apiProvider` | field | info.ts: signedOut | package | none |
| `SDKControlInitializeResponse.account` | `email` | field | info.ts: accountOf, signedOut | package | none |
| `SDKControlInitializeResponse.account` | `subscriptionType` | field | info.ts: accountOf | package | none |
| `SDKControlInitializeResponse.account` | `tokenSource` | field | info.ts: signedOut | package | none |
| `SDKControlInitializeResponse.account.apiKeySource` | `"none"` | value | info.ts: signedOut | measured | none |
| `SDKControlInitializeResponse.account.apiProvider` | `"firstParty"` | value | info.ts: signedOut | package | none |
| `SDKControlInitializeResponse.account.tokenSource` | `"none"` | value | info.ts: signedOut | measured | none |
| `SDKControlSetPermissionModeResponse` | `mode` | field | session.ts: modeAnswered | package | none |
| `SDKMessage` | `subtype` | field | translate.ts: kindOf | package | none |
| `SDKMessage` | `type` | field | translate.ts: kindOf | package | none |
| `SDKModelRefusalFallbackMessage` | `api_refusal_category` | field | translate.ts: refusalFallback | package | none |
| `SDKModelRefusalFallbackMessage` | `content` | field | translate.ts: refusalFallback | package | none |
| `SDKModelRefusalFallbackMessage` | `fallback_model` | field | translate.ts: refusalFallback | package | none |
| `SDKModelRefusalFallbackMessage` | `original_model` | field | translate.ts: refusalFallback | package | none |
| `SDKModelRefusalFallbackMessage` | `retracted_message_uuids` | field | translate.ts: refusalFallback | package | none |
| `SDKModelRefusalFallbackMessage` | `scope` | field | translate.ts: refusalFallback | package | none |
| `SDKModelRefusalNoFallbackMessage` | `api_refusal_category` | field | translate.ts: refusalNoFallback | package | none |
| `SDKModelRefusalNoFallbackMessage` | `content` | field | translate.ts: refusalNoFallback | package | none |
| `SDKModelRefusalNoFallbackMessage` | `original_model` | field | translate.ts: refusalNoFallback | package | none |
| `SDKPartialAssistantMessage` | `event` | field | translate.ts: kindOf, messageStart, contentBlockStart, contentBlockDelta | reference | none |
| `SDKPartialAssistantMessage` | `parent_tool_use_id` | field | translate.ts: parentOf | reference | none |
| `SDKPromptSuggestionMessage` | `suggestion` | field | translate.ts: promptSuggestion | reference | P47 |
| `SDKResultMessage` | `credential_expires_at` | field | translate.ts: credentialEnd | package | P51 |
| `SDKResultMessage` | `is_error` | field | translate.ts: endingOf, costOf; session.ts: ClaudeSession.#pump | reference | none |
| `SDKResultMessage` | `local_command` | field | translate.ts: effortChanged | package | P26 |
| `SDKResultMessage` | `modelUsage` | field | translate.ts: result | reference | none |
| `SDKResultMessage` | `num_turns` | field | translate.ts: result | reference | none |
| `SDKResultMessage` | `origin` | field | translate.ts: result | reference | P25 |
| `SDKResultMessage` | `result` | field | translate.ts: result, effortChanged | reference | none |
| `SDKResultMessage` | `session_id` | field | translate.ts: result | reference | P3 |
| `SDKResultMessage` | `startup_failure_reason` | field | translate.ts: costOf | reference | none |
| `SDKResultMessage` | `terminal_reason` | field | translate.ts: endingOf | reference | none |
| `SDKResultMessage` | `total_cost_usd` | field | translate.ts: costOf | reference | none |
| `SDKResultMessage` | `user_message_uuid` | field | translate.ts: answersOf | reference | none |
| `SDKResultMessage` | `user_message_uuids` | field | translate.ts: answersOf | reference | none |
| `SDKSessionStateChangedMessage` | `state` | field | translate.ts: sessionState; session.ts: ClaudeSession.#observe | package | none |
| `SDKSessionWritesLostMessage` | `error_code` | field | session.ts: ClaudeSession.#report | package | none |
| `SDKSessionWritesLostMessage` | `lost` | field | session.ts: ClaudeSession.#report | package | none |
| `SDKSessionWritesLostMessage` | `session_id` | field | session.ts: ClaudeSession.#report | package | none |
| `SDKSessionWritesLostMessage` | `transcript_session_ids` | field | session.ts: ClaudeSession.#report | package | none |
| `SDKStatusMessage` | `compact_result` | field | translate.ts: status | package | none |
| `SDKStatusMessage` | `permissionMode` | field | session.ts: ClaudeSession.#observeMode | reference | none |
| `SDKStatusMessage` | `status` | field | translate.ts: status | reference | P22 |
| `SDKSystemMessage` | `claude_code_version` | field | translate.ts: init | reference | P1 |
| `SDKSystemMessage` | `mcp_servers` | field | translate.ts: init | reference | none |
| `SDKSystemMessage` | `session_id` | field | translate.ts: init | reference | none |
| `SDKSystemMessage.mcp_servers[]` | `name` | field | translate.ts: init | package | none |
| `SDKTaskNotificationMessage` | `status` | field | translate.ts: taskNotification | reference | none |
| `SDKTaskNotificationMessage` | `summary` | field | translate.ts: taskNotification | reference | none |
| `SDKTaskNotificationMessage` | `task_id` | field | translate.ts: taskNotification | reference | none |
| `SDKTaskNotificationMessage` | `tool_use_id` | field | translate.ts: taskNotification | reference | none |
| `SDKTaskNotificationMessage` | `handback_report` | field | translate.ts: taskNotification | measured | none |
| `SDKTaskNotificationMessage.handback_report` | `text` | field | translate.ts: taskNotification | measured | none |
| `SDKTaskNotificationMessage` | `usage` | field | translate.ts: taskNotification | reference | none |
| `SDKTaskNotificationMessage.usage` | `duration_ms` | field | translate.ts: taskNotification | package | none |
| `SDKTaskNotificationMessage.usage` | `tool_uses` | field | translate.ts: taskNotification | package | none |
| `SDKTaskProgressMessage` | `description` | field | translate.ts: taskProgress | reference | none |
| `SDKTaskProgressMessage` | `task_id` | field | translate.ts: taskProgress | reference | none |
| `SDKTaskProgressMessage` | `tool_use_id` | field | translate.ts: taskProgress | reference | none |
| `SDKTaskStartedMessage` | `description` | field | translate.ts: taskStarted | reference | none |
| `SDKTaskStartedMessage` | `is_backgrounded` | field | translate.ts: taskStarted | reference | none |
| `SDKTaskStartedMessage` | `parent_task_id` | field | translate.ts: taskStarted | package | none |
| `SDKTaskStartedMessage` | `session_id` | field | translate.ts: taskStarted | reference | P54 |
| `SDKTaskStartedMessage` | `run_id` | field | translate.ts: taskStarted | package | none |
| `SDKTaskStartedMessage` | `subagent_type` | field | translate.ts: taskStarted | package | none |
| `SDKTaskStartedMessage` | `task_id` | field | translate.ts: taskStarted | reference | none |
| `SDKTaskStartedMessage` | `task_type` | field | translate.ts: taskStarted | reference | none |
| `SDKTaskStartedMessage` | `tool_use_id` | field | translate.ts: taskStarted | reference | none |
| `SDKTaskUpdatedMessage` | `patch` | field | translate.ts: taskUpdated | reference | none |
| `SDKTaskUpdatedMessage` | `task_id` | field | translate.ts: taskUpdated | reference | none |
| `SDKTaskUpdatedMessage.patch` | `status` | field | translate.ts: taskUpdated | package | none |
| `SDKUserMessage` | `message` | field | translate.ts: user | reference | none |
| `SDKUserMessage` | `origin` | field | translate.ts: user | reference | P25 |
| `SDKUserMessage` | `parent_tool_use_id` | field | translate.ts: parentOf | reference | none |
| `SDKUserMessage` | `agent_id` | field | translate.ts: inRun | package | P54 |
| `SDKUserMessage` | `session_id` | field | translate.ts: inRun | reference | P54 |
| `SDKUserMessage` | `tool_use_result` | field | translate.ts: user | reference | P13 |
| `SDKAssistantMessage.message` | `content` | key | translate.ts: assistant | measured | none |
| `SDKAssistantMessage.message` | `id` | key | translate.ts: assistant | measured | P20 |
| `SDKAssistantMessage.message.content[]` | `content` | key | translate.ts: callEnded | measured | none |
| `SDKAssistantMessage.message.content[]` | `id` | key | translate.ts: callStarted | measured | none |
| `SDKAssistantMessage.message.content[]` | `input` | key | translate.ts: callStarted | measured | none |
| `SDKAssistantMessage.message.content[]` | `is_error` | key | translate.ts: assistant | measured | none |
| `SDKAssistantMessage.message.content[]` | `name` | key | translate.ts: callStarted | measured | none |
| `SDKAssistantMessage.message.content[]` | `text` | key | translate.ts: wordsOf | measured | none |
| `SDKAssistantMessage.message.content[]` | `tool_use_id` | key | translate.ts: callEnded | measured | none |
| `SDKAssistantMessage.message.content[]` | `type` | key | translate.ts: assistant, wordsOf | measured | none |
| `SDKAssistantMessage.message.content[].content` | `text` | key | translate.ts: resultText | measured | none |
| `SDKAssistantMessage.message.content[].content` | `source` | key | translate.ts: resultImages | measured | none |
| `SDKAssistantMessage.message.content[].content` | `type` | key | translate.ts: resultImages | measured | none |
| `SDKAssistantMessage.message.content[].content.source` | `data` | key | translate.ts: resultImages | measured | none |
| `SDKAssistantMessage.message.content[].content.source` | `media_type` | key | translate.ts: resultImages | measured | none |
| `SDKAssistantMessage.message.content[].content.source` | `type` | key | translate.ts: resultImages | measured | none |
| `SDKPartialAssistantMessage.event` | `content_block` | key | translate.ts: contentBlockStart | measured | none |
| `SDKPartialAssistantMessage.event` | `delta` | key | translate.ts: contentBlockDelta | measured | none |
| `SDKPartialAssistantMessage.event` | `index` | key | translate.ts: contentBlockStart, contentBlockDelta | measured | none |
| `SDKPartialAssistantMessage.event` | `message` | key | translate.ts: messageStart | measured | none |
| `SDKPartialAssistantMessage.event` | `type` | key | translate.ts: kindOf | measured | none |
| `SDKPartialAssistantMessage.event.content_block` | `id` | key | translate.ts: preparingOf | measured | none |
| `SDKPartialAssistantMessage.event.content_block` | `name` | key | translate.ts: preparingOf | measured | none |
| `SDKPartialAssistantMessage.event.content_block` | `type` | key | translate.ts: contentBlockStart, preparingOf | measured | none |
| `SDKPartialAssistantMessage.event.delta` | `partial_json` | key | translate.ts: contentBlockDelta | measured | none |
| `SDKPartialAssistantMessage.event.delta` | `text` | key | translate.ts: contentBlockDelta | measured | none |
| `SDKPartialAssistantMessage.event.delta` | `type` | key | translate.ts: contentBlockDelta | measured | none |
| `SDKPartialAssistantMessage.event.message` | `id` | key | translate.ts: messageStart | measured | P20 |
| `SDKUserMessage.message` | `content` | key | translate.ts: user | measured | none |
| `SDKUserMessage.message.content[]` | `content` | key | translate.ts: callEnded | measured | none |
| `SDKUserMessage.message.content[]` | `id` | key | translate.ts: callStarted | measured | none |
| `SDKUserMessage.message.content[]` | `input` | key | translate.ts: callStarted | measured | none |
| `SDKUserMessage.message.content[]` | `is_error` | key | translate.ts: user | measured | none |
| `SDKUserMessage.message.content[]` | `name` | key | translate.ts: callStarted | measured | none |
| `SDKUserMessage.message.content[]` | `tool_use_id` | key | translate.ts: callEnded | measured | none |
| `SDKUserMessage.message.content[]` | `type` | key | translate.ts: user | measured | none |
| `SDKUserMessage.message.content[].content` | `text` | key | translate.ts: resultText | measured | none |
| `SDKUserMessage.message.content[].content` | `source` | key | translate.ts: resultImages | measured | none |
| `SDKUserMessage.message.content[].content` | `type` | key | translate.ts: resultImages | measured | none |
| `SDKUserMessage.message.content[].content.source` | `data` | key | translate.ts: resultImages | measured | none |
| `SDKUserMessage.message.content[].content.source` | `media_type` | key | translate.ts: resultImages | measured | none |
| `SDKUserMessage.message.content[].content.source` | `type` | key | translate.ts: resultImages | measured | none |
| `SDKUserMessage.tool_use_result` | `backgroundTaskId` | key | translate.ts: backgrounded | measured | none |
| `SDKUserMessage.tool_use_result` | `content` | key | translate.ts: fileChange | measured | none |
| `SDKUserMessage.tool_use_result` | `filePath` | key | translate.ts: fileChange | measured | none |
| `SDKUserMessage.tool_use_result` | `resolvedModel` | key | translate.ts: agentModel | measured | none |
| `SDKUserMessage.tool_use_result` | `structuredPatch` | key | translate.ts: fileChange | measured | none |
| `SDKUserMessage.tool_use_result` | `type` | key | translate.ts: fileChange | measured | none |
| `SDKUserMessage.tool_use_result.structuredPatch[]` | `lines` | key | translate.ts: hunkOf | measured | none |
| `SDKUserMessage.tool_use_result.structuredPatch[]` | `newStart` | key | translate.ts: hunkOf | measured | none |
| `SDKUserMessage.tool_use_result.structuredPatch[]` | `oldStart` | key | translate.ts: hunkOf | measured | none |
| `SDKAssistantMessage.message.content[].type` | `"advisor_tool_result"` | value | translate.ts: assistant | measured | none |
| `SDKAssistantMessage.message.content[].type` | `"server_tool_use"` | value | translate.ts: assistant | measured | none |
| `SDKAssistantMessage.message.content[].type` | `"text"` | value | translate.ts: wordsOf | measured | none |
| `SDKAssistantMessage.message.content[].type` | `"tool_result"` | value | translate.ts: assistant | measured | none |
| `SDKAssistantMessage.message.content[].type` | `"tool_use"` | value | translate.ts: assistant | measured | none |
| `SDKAssistantMessage.type` | `"assistant"` | value | translate.ts: HANDLERS | reference | none |
| `SDKBackgroundTasksChangedMessage.subtype` | `"background_tasks_changed"` | value | translate.ts: HANDLERS; session.ts: ClaudeSession.#observe, TASK_RECORDS | package | none |
| `SDKCompactBoundaryMessage.subtype` | `"compact_boundary"` | value | translate.ts: HANDLERS | reference | P21 |
| `SDKModelRefusalFallbackMessage.scope` | `"local"` | value | translate.ts: refusalFallback | package | none |
| `SDKModelRefusalFallbackMessage.subtype` | `"model_refusal_fallback"` | value | translate.ts: HANDLERS | package | none |
| `SDKModelRefusalNoFallbackMessage.subtype` | `"model_refusal_no_fallback"` | value | translate.ts: HANDLERS | package | none |
| `SDKPartialAssistantMessage.event.content_block.type` | `"text"` | value | translate.ts: contentBlockStart | measured | none |
| `SDKPartialAssistantMessage.event.content_block.type` | `"tool_use"` | value | translate.ts: preparingOf | measured | none |
| `SDKPartialAssistantMessage.event.delta.type` | `"input_json_delta"` | value | translate.ts: contentBlockDelta | measured | none |
| `SDKPartialAssistantMessage.event.delta.type` | `"text_delta"` | value | translate.ts: contentBlockDelta | measured | none |
| `SDKPartialAssistantMessage.event.type` | `"content_block_delta"` | value | translate.ts: HANDLERS | measured | none |
| `SDKPartialAssistantMessage.event.type` | `"content_block_start"` | value | translate.ts: HANDLERS | measured | none |
| `SDKPartialAssistantMessage.event.type` | `"message_start"` | value | translate.ts: HANDLERS | measured | P20 |
| `SDKPartialAssistantMessage.event.type` | `"message_stop"` | value | translate.ts: HANDLERS | measured | none |
| `SDKPartialAssistantMessage.type` | `"stream_event"` | value | translate.ts: kindOf | reference | none |
| `SDKPromptSuggestionMessage.type` | `"prompt_suggestion"` | value | translate.ts: HANDLERS | reference | P47 |
| `SDKResultMessage.local_command` | `"effort"` | value | translate.ts: effortChanged | measured | P26 |
| `SDKResultMessage.local_command` | `"model"` | value | translate.ts: effortChanged | measured | P26 |
| `SDKResultMessage.terminal_reason` | `"aborted_streaming"` | value | translate.ts: INTERRUPTED | reference | none |
| `SDKResultMessage.terminal_reason` | `"aborted_tools"` | value | translate.ts: INTERRUPTED | reference | none |
| `SDKResultMessage.type` | `"result"` | value | translate.ts: HANDLERS; session.ts: ClaudeSession.#pump, ClaudeSession.#readCommand | reference | none |
| `SDKSessionStateChangedMessage.state` | `"idle"` | value | translate.ts: AGENT_STATES; session.ts: ClaudeSession.#observe, ClaudeSession.close | package | none |
| `SDKSessionStateChangedMessage.state` | `"requires_action"` | value | translate.ts: AGENT_STATES | package | none |
| `SDKSessionStateChangedMessage.state` | `"running"` | value | translate.ts: AGENT_STATES | package | none |
| `SDKSessionStateChangedMessage.subtype` | `"session_state_changed"` | value | translate.ts: HANDLERS | package | none |
| `SDKSessionWritesLostMessage.error_code` | `"EDQUOT"` | value | session.ts: ClaudeSession.#report | package | none |
| `SDKSessionWritesLostMessage.error_code` | `"ENOSPC"` | value | session.ts: ClaudeSession.#report | package | none |
| `SDKSessionWritesLostMessage.lost[]` | `"global_config"` | value | session.ts: ClaudeSession.#report | package | none |
| `SDKSessionWritesLostMessage.lost[]` | `"transcript"` | value | session.ts: ClaudeSession.#report | package | none |
| `SDKSessionWritesLostMessage.subtype` | `"session_writes_lost"` | value | session.ts: ClaudeSession.#observe | package | none |
| `SDKStatusMessage.status` | `"compacting"` | value | translate.ts: status | reference | P22 |
| `SDKStatusMessage.subtype` | `"status"` | value | translate.ts: HANDLERS; session.ts: ClaudeSession.#observeMode | reference | none |
| `SDKSystemMessage.subtype` | `"init"` | value | translate.ts: HANDLERS; session.ts: ClaudeSession.#observeMode | reference | P1 |
| `SDKSystemMessage.type` | `"system"` | value | translate.ts: kindOf; session.ts: ClaudeSession.#observe, ClaudeSession.#observeMode | reference | none |
| `SDKTaskNotificationMessage.status` | `"stopped"` | value | translate.ts: taskNotification | package | none |
| `SDKTaskNotificationMessage.subtype` | `"task_notification"` | value | translate.ts: HANDLERS | reference | none |
| `SDKTaskProgressMessage.subtype` | `"task_progress"` | value | translate.ts: HANDLERS | reference | none |
| `SDKTaskStartedMessage.subtype` | `"task_started"` | value | translate.ts: HANDLERS | reference | none |
| `SDKTaskStartedMessage.task_type` | `"local_agent"` | value | translate.ts: TASK_KINDS | reference | none |
| `SDKTaskStartedMessage.task_type` | `"local_bash"` | value | translate.ts: TASK_KINDS | reference | none |
| `SDKTaskUpdatedMessage.patch.status` | `"completed"` | value | translate.ts: TERMINAL_TASK_STATUSES | package | none |
| `SDKTaskUpdatedMessage.patch.status` | `"failed"` | value | translate.ts: TERMINAL_TASK_STATUSES | package | none |
| `SDKTaskUpdatedMessage.patch.status` | `"killed"` | value | translate.ts: TERMINAL_TASK_STATUSES | package | none |
| `SDKTaskUpdatedMessage.patch.status` | `"stopped"` | value | translate.ts: TERMINAL_TASK_STATUSES | measured | none |
| `SDKTaskUpdatedMessage.subtype` | `"task_updated"` | value | translate.ts: HANDLERS | reference | none |
| `SDKUserMessage.message.content[].content` | `"<persisted-output>"` | value | translate.ts: PREVIEW | measured | none |
| `SDKUserMessage.message.content[].content` | `"<truncated-output>"` | value | translate.ts: PREVIEW | measured | none |
| `SDKUserMessage.message.content[].content` | `"characters truncated"` | value | translate.ts: CUT | measured | none |
| `SDKUserMessage.message.content[].content` | `"output truncated"` | value | translate.ts: CUT | measured | none |
| `SDKUserMessage.message.content[].content` | `"output omitted"` | value | translate.ts: CUT | measured | none |
| `SDKUserMessage.message.content[].source.type` | `"base64"` | value | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[].type` | `"image"` | value | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[].type` | `"text"` | value | prompt.ts: contentOf | measured | none |
| `SDKUserMessage.message.content[].type` | `"tool_result"` | value | translate.ts: user | measured | none |
| `SDKUserMessage.message.content[].type` | `"tool_use"` | value | translate.ts: user | measured | none |
| `SDKUserMessage.message.role` | `"user"` | value | prompt.ts: userMessage | measured | none |
| `SDKUserMessage.tool_use_result.type` | `"create"` | value | translate.ts: fileChange | measured | none |
| `SDKUserMessage.type` | `"user"` | value | translate.ts: HANDLERS; prompt.ts: userMessage | reference | none |

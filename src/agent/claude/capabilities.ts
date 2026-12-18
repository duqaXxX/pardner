/** What the Claude back end supports: the reference for every capability of the seam. */
import type { Capabilities } from "../seam.ts";

export const CAPABILITIES: Capabilities = Object.freeze({
  // The SDK's `EffortLevel`.
  effortLevels: Object.freeze(["low", "medium", "high", "xhigh", "max"]),
  // The CLI's word for the model's default, set with `/effort auto`: not an `EffortLevel`.
  effortDefault: "auto",
  // The TypeScript SDK changes the effort of a live session (`applyFlagSettings`, no reconnect,
  // SDK 0.3.296): 36 ms in the spike's measurement, 28 ms in the back end's own live check, both
  // on 2026-10-10.
  liveEffort: true,
  permissionModes: Object.freeze({
    default: "default",
    auto: "auto",
    bypass: "bypassPermissions",
    plan: "plan",
    // The words of the terminal's status bar for each `PermissionMode` (Claude Code's permission
    // modes page, read 2026-12-17), which the app shows as they are. `default` has none: the
    // terminal's `manual mode on` is the plain case, so a thread in it carries nothing.
    names: Object.freeze({
      acceptEdits: "accept edits on",
      auto: "auto mode on",
      dontAsk: "don't ask on",
      plan: "plan mode on",
      bypassPermissions: "bypass permissions on",
    }),
  }),
  subagents: true,
  backgroundTasks: true,
  // A notification folded into a running turn is replayed as a `user` record whose origin names
  // the run (`SDKMessageOrigin.runId`, recorded 2026-10-15).
  foldedNotifications: true,
  compaction: true,
  // `session_state_changed`, which a session emits when asked to (`SESSION_SIGNALS`).
  declaredState: true,
  // `background_tasks_changed`, the SDK's level signal of the live background tasks.
  declaredTasks: true,
  questions: true,
  usageLimits: true,
  models: true,
  commands: true,
  promptDuringTurn: true,
  sessionListing: true,
  folderTrust: true,
  // The SDK's `tagSession`.
  sessionTags: true,
  // The SDK's `getSessionInfo`.
  sessionTitles: true,
  // The SDK's `forkSession`.
  sessionForks: true,
  // `/rename` through the live session (`ClaudeSession.rename`).
  sessionRename: true,
  // The SDK's `rewindFiles` over the checkpoints `enableFileCheckpointing` keeps.
  fileRestore: true,
  // `resumeSessionAt` and `resumeDropsTurn` (`rewind.ts`).
  conversationRewind: true,
  // The `goal_status` entries of the session's transcript (`goals.ts`, `transcript.ts`).
  goals: true,
  // `session_crons` of the Stop hook's input (`hooks.ts`).
  scheduledJobs: true,
  // `shell.ts`: the terminal's bash-mode records, sent as a prompt.
  shellCommands: true,
  // `holders.ts`: `claude agents --json`, and `ps` for which holder is the daemon's own.
  sessionHolders: true,
  // `turns.ts`, and the conversation's entries of the session's transcript (`goals.ts`).
  foreignTurns: true,
  // `advisor.ts` and `ClaudeSession.setAdvisor`: the `advisorModel` setting as an overlay of the
  // session, with `resolveSettings` read for the variable that turns the tool off.
  advisor: true,
  // `memoryFiles` and `skills` of `getContextUsage`.
  loadedContext: true,
  // The SDK's `promptSuggestions` option and its `prompt_suggestion` message.
  nextPrompts: true,
  // `daemon-tools.ts`: an in-process MCP server of the session's own.
  daemonActions: true,
  // The earlier Slack product's rules, ported (attachments design 3.4, measured 2026-09-25): JPEG, PNG, GIF and WebP,
  // 10 MB base64-encoded (7,500,000 bytes), 8000 px a side; per message ten images, 15 MiB (since 2026-11-02).
  images: Object.freeze({
    types: Object.freeze(["image/jpeg", "image/png", "image/gif", "image/webp"]),
    bytes: 7_500_000,
    side: 8000,
    count: 10,
    total: 15 * 1024 * 1024,
  }),
});

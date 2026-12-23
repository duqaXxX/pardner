/**
 * What Claude Code says of itself, into the seam's types: its models, its commands and the
 * permission mode a session starts in (the answer to the initialize request), the context usage,
 * and a listed session.
 *
 * The first two are read as `unknown`: the initialize answer carries `current_permission_mode`,
 * which `SDKControlInitializeResponse` does not declare (measured on Claude Code 2.1.286,
 * 2.1.318 and 2.1.332, `test/fixtures/sdk/server-info.json`).
 */
import type { SDKSessionInfo } from "@anthropic-ai/claude-agent-sdk";
import { isRecord, records } from "../../values.ts";
import type {
  AgentAccount,
  AgentInfo,
  CommandInfo,
  ContextUsage,
  ListedSession,
  LoadedContext,
  ModelInfo,
} from "../seam.ts";
import { number, string, strings, type WireRecord, words } from "./wire.ts";

// A model id of Claude Code's, `claude-sonnet-5-6`, with or without a date and a `[1m]`: the
// family, the major and the minor version.
const MODEL_ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/;
// A version in a name (`Sonnet 5`, `Opus 5.5`): a number that is no part of a word, as `1M` is.
const VERSION = /(?<![\w.])\d+(?:\.\d+)?(?![\w.])/;

/** `Sonnet 5.6` for `claude-sonnet-5-6` when the listed name has no version; null otherwise. */
function fullName(listed: string, id: string | null): string | null {
  const read = id === null || VERSION.test(listed) ? null : MODEL_ID.exec(id);
  if (read === null) return null;
  const [, family = "", major, minor] = read;
  const version = minor === undefined ? major : `${major}.${minor}`;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version}`;
}

function modelOf(entry: WireRecord): ModelInfo | null {
  // The setup keys every option on `value`: an entry without one is left out here, so a CLI
  // that lists one cannot stop every first prompt.
  const value = words(entry.value);
  if (value === null) return null;
  const supportsEffort = entry.supportsEffort === true;
  // The list's own entry for the model Claude Code picks when none is set (`default`).
  const isDefault = value === "default";
  const resolvedModel = words(entry.resolvedModel);
  const displayName = words(entry.displayName) ?? value;
  const full = isDefault ? null : fullName(displayName, resolvedModel);
  return {
    value,
    isDefault,
    resolvedModel,
    displayName,
    ...(full !== null && { fullName: full }),
    description: words(entry.description),
    supportsEffort,
    supportedEffortLevels: supportsEffort ? strings(entry.supportedEffortLevels) : [],
  };
}

function commandOf(entry: WireRecord): CommandInfo | null {
  const name = words(entry.name);
  if (name === null) return null;
  return {
    name,
    description: string(entry.description) ?? "",
    argumentHint: string(entry.argumentHint) ?? "",
    aliases: strings(entry.aliases),
  };
}

// The login's email names the account; the plan is `subscriptionType` (`Claude Max`, measured on
// Claude Code 2.1.310 on 2026-10-27). An agent behind a cloud provider reports no email.
function accountOf(value: unknown): AgentAccount | null {
  if (!isRecord(value)) return null;
  const name = words(value.email);
  return name === null ? null : { name, plan: words(value.subscriptionType) };
}

// No login, as measured on 2026-12-15 (SDK 0.3.346, Claude Code 2.1.346): a config directory with
// none answers `apiProvider: "firstParty"`, `tokenSource: "none"` and no email. An API key sets
// `apiKeySource`, a token names its variable in `tokenSource`, a cloud provider reports no other
// field: none of the three is a missing login. A login that expired reads as one by `claude auth status`.
function signedOut(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const key = value.apiKeySource;
  return (
    value.apiProvider === "firstParty" &&
    value.tokenSource === "none" &&
    (key === undefined || key === "none") &&
    words(value.email) === null
  );
}

function known<T>(entries: readonly (T | null)[]): T[] {
  return entries.filter((entry): entry is T => entry !== null);
}

/** The answer to the initialize request as the models, commands, mode and account the core reads. */
export function agentInfo(info: unknown): AgentInfo {
  const answer = isRecord(info) ? info : {};
  return {
    models: known(records(answer.models).map(modelOf)),
    commands: known(records(answer.commands).map(commandOf)),
    permissionMode: words(answer.current_permission_mode),
    account: accountOf(answer.account),
    ...(signedOut(answer.account) && { signedOut: true as const }),
  };
}

/** The context usage as the turn-end message reads it: the model and the share of its window in use. */
export function contextUsage(usage: unknown): ContextUsage {
  const answer = isRecord(usage) ? usage : {};
  return { model: string(answer.model), percentage: number(answer.percentage) };
}

/**
 * The memory files and skills of a `getContextUsage` answer (`SDKControlGetContextUsageResponse`,
 * `sdk.d.ts` 0.3.312); an entry with no name or path is left out, a section absent is empty.
 */
export function loadedContext(usage: unknown): LoadedContext {
  const answer = isRecord(usage) ? usage : {};
  const files = Array.isArray(answer.memoryFiles) ? answer.memoryFiles : [];
  const skills = isRecord(answer.skills) ? answer.skills : {};
  const front = Array.isArray(skills.skillFrontmatter) ? skills.skillFrontmatter : [];
  return {
    memoryFiles: files.flatMap((file) => {
      const path = isRecord(file) ? string(file.path) : null;
      return path === null ? [] : [{ path, tokens: number(file.tokens) ?? 0 }];
    }),
    skills: front.flatMap((skill) => {
      const name = isRecord(skill) ? string(skill.name) : null;
      if (name === null) return [];
      return [{ name, source: string(skill.source) ?? "", tokens: number(skill.tokens) ?? 0 }];
    }),
  };
}

/** A session the SDK lists, as a row of `/resume`. */
export function listedSession(session: SDKSessionInfo): ListedSession {
  return {
    id: session.sessionId,
    title: session.summary,
    customTitle: session.customTitle ?? null,
    // Empty outside a repository's branch: the row then shows none.
    branch: session.gitBranch || null,
    size: session.fileSize ?? null,
    lastModified: session.lastModified,
  };
}

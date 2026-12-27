/**
 * The advisor of a session. Which model advises is the thread's own: it goes to the session as an
 * overlay (`Options.settings` at a start, `applyFlagSettings` live), which changes that session
 * alone and writes no file (measured 2026-12-14, SDK 0.3.341). The settings files still decide
 * one thing, whether the tool can run at all.
 */
import { resolveSettings as sdkResolveSettings } from "@anthropic-ai/claude-agent-sdk";

/** The settings files Claude Code reads: the owner's, the folder's, and the folder's own local one. */
export type SettingsSource = "user" | "project" | "local";

/** The SDK's `resolveSettings` as this module calls it: a test passes a fake. */
export type ResolveSettings = (options: {
  cwd: string;
  settingSources: SettingsSource[];
}) => Promise<{
  effective: { advisorModel?: string; env?: Record<string, string> };
  /** Each settings file apart, lowest first, the machine's managed one named. */
  sources?: readonly { source: string; settings: { env?: Record<string, string> } }[];
}>;

// "`CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1` makes the command unavailable", and the setting "can't
// turn it back on" (advisor page and settings reference, read 2026-10-28). The values read as on
// are those of Claude Code's own test of a variable (`sdk.mjs` 0.3.312). An overlay does not
// override it, at a start or live (measured 2026-12-14).
const DISABLE = "CLAUDE_CODE_DISABLE_ADVISOR_TOOL";
const TRUTHY = new Set(["1", "true", "yes", "on"]);

/**
 * What the overlay says for `advisor`: the model name, or `"off"` for none. `"off"` and `""` both
 * turned the advisor off over a settings file, live and at a start, and neither is documented
 * (measured 2026-12-14, SDK 0.3.341 and 0.3.346); `null` falls back to the file. `"off"` is the one that fails
 * safe: a later version that read it as a model name would attach none.
 */
export function advisorOverlay(advisor: string | null): string {
  return advisor ?? "off";
}

/**
 * Whether the advisor tool can run in a session in `folder` with `sources`: false when `env` (the
 * session's environment, under the settings' own `env`) turns it off. Whether a model ranks high
 * enough to advise the main one is not known here.
 */
export async function advisorAvailable(
  folder: string,
  sources: readonly SettingsSource[],
  env: Readonly<Record<string, string | undefined>>,
  resolve: ResolveSettings = sdkResolveSettings,
): Promise<boolean> {
  const { effective } = await resolve({ cwd: folder, settingSources: [...sources] });
  const disabled = effective.env?.[DISABLE] ?? env[DISABLE];
  return disabled === undefined || !TRUTHY.has(disabled.trim().toLowerCase());
}

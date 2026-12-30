/**
 * How the shell commands of a session get the variables of `StartOptions.shellVariables` (code host
 * design of 2026-12-24, 5.1). Claude Code runs the file `CLAUDE_ENV_FILE` names before each Bash
 * command, the subagents' and the background ones included, so the thread's script is named there
 * through the `env` of the session's `settings` overlay, which wins over a `CLAUDE_ENV_FILE` of the
 * owner's settings files (measured 2026-12-26, SDK 0.3.356). The SDK's `env` carries none of the
 * variables: a shell's rc file beats it, and it would mark Claude Code's own git and the hooks.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Options, SettingSource } from "@anthropic-ai/claude-agent-sdk";
import { resolveSettings as sdkResolveSettings } from "@anthropic-ai/claude-agent-sdk";
import { getLogger } from "../../log.ts";
import { shellQuote } from "../../text.ts";
import { errorName } from "../../values.ts";
import type { ShellVariables } from "../seam.ts";

const logger = getLogger("pardner.agent.claude");

/** The SDK's `resolveSettings` as this module calls it: a test passes a fake. */
export type ResolveSettings = (options: {
  cwd: string;
  settingSources: SettingSource[];
}) => Promise<{
  effective: { env?: Record<string, string> };
  /** Each settings file apart, lowest first, the machine's managed one named. */
  sources?: readonly { source: string; settings: { env?: Record<string, string> } }[];
}>;

/** The keys of the session's overlay that mark its shell commands. */
export type ShellSettings = Pick<
  Exclude<Options["settings"], string | undefined>,
  "env" | "sandbox"
>;

/** The variable that names the file Claude Code runs before each Bash command. */
export const ENV_FILE = "CLAUDE_ENV_FILE";

const UNSEEN = "a thread's commits will not be seen";

/**
 * Writes the thread's script for a session in `folder` and gives the overlay that names it; null
 * when it cannot, which is logged. The script first runs the file the settings files name, else the
 * one `env` (the session's environment) does, so that the owner's own still applies. The overlay
 * also lets a sandboxed command reach the thread's socket: array settings add up across the
 * settings files, so the owner's own entries stay, and nothing else of the sandbox is said.
 */
export async function shellSettings(
  folder: string,
  sources: readonly SettingSource[],
  variables: ShellVariables,
  env: Readonly<Record<string, string | undefined>>,
  resolveSettings: ResolveSettings = sdkResolveSettings,
): Promise<ShellSettings | null> {
  try {
    const found = await resolveSettings({ cwd: folder, settingSources: [...sources] });
    const named = found.effective.env?.[ENV_FILE] || env[ENV_FILE];
    const theirs = named ? resolve(folder, named) : null;
    const lines = [
      // `if`, not `&&`: a file that is not there must not end a shell that stops at a failure.
      ...(theirs === null || theirs === variables.script
        ? []
        : [`if [ -r ${shellQuote(theirs)} ]; then . ${shellQuote(theirs)}; fi`]),
      ...Object.entries(variables.values).map(
        ([name, value]) => `export ${name}=${shellQuote(value)}`,
      ),
    ];
    writeFileSync(variables.script, `${lines.join("\n")}\n`, { mode: 0o600 });
    const managed = found.sources?.some(
      ({ source, settings }) => source === "managed" && settings.env?.[ENV_FILE],
    );
    if (managed) logger.warning(`a managed setting names ${ENV_FILE}: ${UNSEEN}`);
  } catch (error) {
    logger.warning(`${UNSEEN}: ${errorName(error)}`);
    return null;
  }
  return {
    env: { [ENV_FILE]: variables.script },
    sandbox: { network: { allowUnixSockets: [variables.socket] } },
  };
}

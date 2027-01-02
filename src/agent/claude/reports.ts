/**
 * The commands of Claude Code whose answer the chat shows to the owner alone (`/usage`,
 * `/context`; `AgentBackend.reports`). Each is sent to a process of its own, closed once it
 * answered (`side-process.ts`), so that a thread's session gets nothing and no model turn is made.
 */
import type { Clock } from "../../clock.ts";
import { systemClock } from "../../clock.ts";
import type { ClaudeSession } from "./session.ts";
import { SideProcesses } from "./side-process.ts";
import { USAGE_TIMEOUT } from "./usage.ts";
import { commandResult } from "./usage-probe.ts";

// Claude Code leaves an MCP server still connecting out of `/context`, so the report waits for it,
// this long at most; the SDK sends no event for a change of status, so the status is asked again.
export const MCP_WAIT = 10_000;
const MCP_POLL = 250;

/** Waits until no MCP server of `session` is connecting, `MCP_WAIT` at most. */
export async function serversSettled(
  session: ClaudeSession,
  clock: Clock,
  signal: AbortSignal,
): Promise<void> {
  const last = clock.time() + MCP_WAIT / 1000;
  while ((await session.mcpServerStatus()).some((server) => server.status === "pending")) {
    if (clock.time() >= last) return;
    await clock.sleep(MCP_POLL / 1000, signal);
  }
}

export class CommandReports {
  readonly #clock: Clock;
  readonly #side: SideProcesses;

  constructor(clock: Clock = systemClock) {
    this.#clock = clock;
    this.#side = new SideProcesses(clock);
  }

  /**
   * The text `/command` answers on the session `open` makes, once `ready` resolved on it. One
   * time limit covers it all, the one `/usage` has, and the session is closed whatever the outcome.
   * Rejects when the command answered no text, and when `signal` aborts.
   */
  read(
    command: string,
    open: () => ClaudeSession | Promise<ClaudeSession>,
    ready?: (session: ClaudeSession, clock: Clock, signal: AbortSignal) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<string> {
    return this.#side.run(
      { what: `/${command}`, timeout: USAGE_TIMEOUT, signal },
      open,
      async (session, ended) => {
        await ready?.(session, this.#clock, ended);
        const events = session.events[Symbol.asyncIterator]();
        const { finalText } = await commandResult(session, events, command);
        if (finalText.trim() === "") throw new Error(`/${command} had no answer`);
        return finalText;
      },
    );
  }

  /** The back end's last close: every report in flight fails, its session closed. */
  stop(): Promise<void> {
    return this.#side.stop();
  }
}

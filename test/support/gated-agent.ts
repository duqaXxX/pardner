// A plain agent whose process starts when the test says, for a prompt that stays in the worker's
// hands, and what the tests of such a prompt ask of it.
import type { RequestHandler, StartOptions } from "../../src/agent/seam.ts";
import type { AsyncEvent } from "./fake-clock.ts";
import { PlainAgent } from "./plain-agent.ts";

/** A plain agent whose starts wait for the test while `gate` is set to an event. */
export class GatedAgent extends PlainAgent {
  gate: AsyncEvent | null = null;

  override async start(options: StartOptions, requests: RequestHandler) {
    await this.gate?.wait();
    return super.start(options, requests);
  }
}

/** The text of every prompt sent to `agent`'s processes, in order. */
export const sentTo = (agent: PlainAgent): string[] =>
  agent.sessions.flatMap((session) =>
    session.prompts.map((prompt) => (typeof prompt.content === "string" ? prompt.content : "")),
  );

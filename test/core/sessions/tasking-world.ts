/**
 * What the tests of background tasks share: a plain agent that runs them, and a thread whose first
 * turn is held open, so that a test says what the agent's tasks do.
 */
import type { TestContext } from "node:test";
import type { Capabilities, SessionEvent } from "../../../src/agent/seam.ts";
import type { TaskUpdate } from "../../../src/chat/seam.ts";
import {
  hold,
  PLAIN_CAPABILITIES,
  PlainAgent,
  type PlainSession,
  say,
} from "../../support/plain-agent.ts";
import { until } from "../../support/settle.ts";
import { settle } from "../../support/task-events.ts";
import { AskingWorld } from "../flows/asking-world.ts";

/** A plain agent that runs background tasks and takes a prompt while they run. */
export class Tasking extends PlainAgent {
  override readonly capabilities: Capabilities = {
    ...PLAIN_CAPABILITIES,
    backgroundTasks: true,
    subagents: true,
    promptDuringTurn: true,
    foldedNotifications: true,
  };
}

/** The end of a turn the agent started by itself, with `words` or with nothing said. */
export const turnEnd = (session: PlainSession, words: string | null): SessionEvent => ({
  type: "turn_ended",
  sessionId: session.id,
  startedBy: "agent",
  finalText: words,
  ending: "done",
  steps: words === null ? 0 : 1,
  answers: [],
  tokens: {},
  cost: null,
});

/** A thread whose first prompt's turn runs and is held open, on a chat with or without steps. */
export async function prompted(t: TestContext, steps = true, agent: PlainAgent = new Tasking()) {
  const w = await AskingWorld.make(t, { agent, steps });
  const { ref, session } = w.thread();
  agent.next(say("Started."), hold());
  await session.submit("start it");
  await until("the turn holds", () => agent.sessions[0]?.holding === true);
  const plain = agent.sessions[0] as PlainSession;
  const says = async (...events: readonly SessionEvent[]) => {
    for (const event of events) plain.emit(event);
    await settle();
  };
  const recorded = (name: string): TaskUpdate[] =>
    w.chat.calls(name).map((one) => one.args[0] as TaskUpdate);
  const finish = async () => {
    plain.release();
    await until("the turn ended", () => !session.busy);
    await settle();
  };
  return { w, agent, ref, session, plain, says, finish, recorded };
}

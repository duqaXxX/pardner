/**
 * The footer a forced end draws (a process lost, the drain of a stop or a restart) asks the agent
 * nothing: the model and the context share are the last a read gave, so the line keeps what the
 * footer of the turn before it said (issue #171).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RequestHandler, StartOptions } from "../../../src/agent/seam.ts";
import type { FooterFields } from "../../../src/chat/seam.ts";
import { die, PlainAgent, say } from "../../support/plain-agent.ts";
import { HoldWorld } from "./hold-world.ts";

const LIMIT = { timeout: 8000 };

/** A plain agent whose context read names a model and a share, as an agent that reports them. */
class WithContext extends PlainAgent {
  override async start(options: StartOptions, requests: RequestHandler) {
    const session = await super.start(options, requests);
    session.contextUsage = async () => ({ model: "plain-model", percentage: 12 });
    return session;
  }
}

const footersOf = (world: HoldWorld): FooterFields[] =>
  world.chat.calls("showFooter").map((call) => call.args[0] as FooterFields);

test(
  "a footer drawn at a forced end keeps the model and the context of the last read",
  LIMIT,
  async (t) => {
    const agent = new WithContext();
    const world = await HoldWorld.make(t, { agent });
    agent.next(say("one"));
    const ref = await world.opened("hello");
    await world.settle();
    const [first] = footersOf(world);
    assert.equal(first?.model, "plain-model");
    assert.equal(first?.contextPercent, 12);
    agent.next(say("Half"), die()); // the process is lost mid-turn: a forced end
    await world.says("again", ref.thread);
    await world.settle();
    assert.equal(footersOf(world).length, 2, "the forced end drew a footer");
    const forced = footersOf(world).at(-1);
    assert.equal(forced?.model, "plain-model");
    assert.equal(forced?.contextPercent, 12);
  },
);

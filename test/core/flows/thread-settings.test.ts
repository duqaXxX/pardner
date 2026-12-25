/**
 * `/model` and `/effort` typed in a thread (session settings design 3.5): routed to the session's
 * own setters once it is idle, answered with a line that carries the thread's `settings`, which
 * the turn-end message and the bypass and plan lines carry too. Over the memory chat, which records the
 * options of each `tell` and each turn-end message.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { AgentSession, Capabilities } from "../../../src/agent/seam.ts";
import type { ThreadRef, ThreadSettings } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { ticked } from "../../support/memory-chat/marking.ts";
import { hold, plainModel, say } from "../../support/plain-agent.ts";
import { HoldWorld } from "./hold-world.ts";
import { PLAIN_NAMES } from "./messages-world.ts";
import { ModeAgent } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const WORDS = { model: "model", effort: "effort" };
const NORMAL = { model: "default", effort: "default", mode: "normal", bypass: false };

async function worldOf(t: TestContext, over: Partial<Capabilities> = {}) {
  const agent = new ModeAgent({ models: true, live: true, plan: true, words: WORDS });
  (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
    ...agent.capabilities,
    ...over,
  });
  const world = await HoldWorld.make(t, { agent });
  return { world, agent };
}

/** The lines the core asked `ThreadChat.tell` to post in `ref`, with the options it gave. */
const tells = (world: HoldWorld, ref: ThreadRef) =>
  world.chat
    .calls("tell")
    .filter((call) => call.ref?.channel === ref.channel && call.ref.thread === ref.thread)
    .map((call) => [call.args[0] as string, call.args[1]] as const);

/** The last line told in the thread: its text and the settings it carries. */
const told = (world: HoldWorld, ref: ThreadRef) => {
  const [text, options] = tells(world, ref).at(-1) ?? ["", undefined];
  return { text, settings: (options as { settings?: ThreadSettings } | undefined)?.settings };
};

test(
  "/model in a thread sets the live session and answers with the settings; the agent gets no prompt of it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.deepEqual(told(world, ref), {
      text: "This thread runs Big 2 · effort default · normal.",
      settings: { ...NORMAL, model: "big" },
    });
    assert.equal(world.chat.calls("acknowledge").length, 1, "the mark: the word took effect");
    assert.deepEqual(
      await world.prompts(),
      ["hello"],
      "the word is not sent to the agent as typed",
    );
    assert.equal(world.session(ref).settings().model, "big");
    await world.says("/model big", ref.thread); // the same again: answered, nothing set
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.equal(told(world, ref).settings?.model, "big");
    assert.equal(world.chat.calls("acknowledge").length, 2);
  },
);

test(
  "/model default sets the agent's default, and the list's own spelling is kept",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/model BIG", ref.thread);
    await world.says("/model default", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big", null]);
    assert.deepEqual(told(world, ref).settings, NORMAL);
  },
);

test(
  "/effort sets the level on the live session and stores it; a model that takes none resets it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full"]);
    assert.equal(world.stored(ref)?.effort, "full");
    assert.deepEqual(told(world, ref), {
      text: "This thread runs the default model · effort full · normal.",
      settings: { ...NORMAL, effort: "full" },
    });
    await world.says("/model small", ref.thread); // takes no effort
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full", null]);
    assert.equal(world.stored(ref)?.effort ?? null, null);
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, model: "small" });
  },
);

test(
  "a value the session does not take is refused with no settings, and nothing is set",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/model opsu", ref.thread);
    assert.deepEqual(told(world, ref), {
      text: fill(named(texts.DEFAULTS_UNKNOWN_MODEL, PLAIN_NAMES), {
        model: ticked("opsu"),
        known: "default, standard, big, small",
        kept: texts.THREAD_KEPT,
      }),
      settings: undefined,
    });
    await world.says("/effort turbo", ref.thread);
    assert.deepEqual(told(world, ref), {
      text: fill(texts.DEFAULTS_UNKNOWN_EFFORT, {
        effort: ticked("turbo"),
        levels: "default, brief, full",
        kept: texts.THREAD_KEPT,
      }),
      settings: undefined,
    });
    await world.says("/model small", ref.thread);
    await world.says("/effort brief", ref.thread);
    assert.equal(
      told(world, ref).text,
      fill(texts.DEFAULTS_NO_EFFORT, { model: "Small 1", kept: texts.THREAD_KEPT }),
    );
    assert.deepEqual(
      agent.recorded.at(-1)?.models,
      ["small"],
      "only the valid word reached the session",
    );
    assert.deepEqual(agent.recorded.at(-1)?.efforts, []);
    await world.says("/model big extra", ref.thread);
    assert.equal(told(world, ref).text, fill(texts.DEFAULTS_ONE_VALUE, { word: "/model" }));
  },
);

test("the agent's own word for its default effort sets the default", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, { effortDefault: "auto" });
  const ref = await world.opened("hello");
  await world.says("/effort full", ref.thread);
  await world.says("/effort AUTO", ref.thread);
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full", null]);
  assert.deepEqual(told(world, ref).settings, NORMAL);
});

test("a word with no value is not routed: the agent answers it as typed", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  await world.says("/model", ref.thread);
  await world.settle();
  assert.deepEqual(await world.prompts(), ["hello", "/model"]);
  assert.deepEqual(agent.recorded.at(-1)?.models, []);
});

test(
  "an agent that cannot set its effort live gets its own /effort as typed; /model is still routed",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, { liveEffort: false });
    const ref = await world.opened("hello");
    await world.says("/effort full", ref.thread);
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.deepEqual(await world.prompts(), ["hello", "/effort full"]);
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
  },
);

test(
  "a word typed while a turn runs is made when the turn ends, and a stop drops it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    agent.next(say("Working"), hold());
    await world.says("work", ref.thread);
    await world.settle();
    const typed = world.says("/model big", ref.thread); // answered only once it is made
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, [], "the turn still runs: nothing set yet");
    assert.equal(told(world, ref).settings, undefined);
    agent.sessions[0]?.release();
    await typed;
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.equal(told(world, ref).settings?.model, "big");

    // A second one, stopped before the turn ends.
    agent.next(say("Working"), hold());
    await world.says("work again", ref.thread);
    await world.settle();
    const dropped = world.says("/model small", ref.thread);
    await world.settle();
    await world.says("/stop", ref.thread);
    await dropped;
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"], "the stopped change was never made");
    assert.ok(
      tells(world, ref).some(([text]) => text === texts.THREAD_SET_STOPPED),
      "the owner is told",
    );
    assert.equal(world.session(ref).settings().model, "big");
  },
);

test("in a thread whose start was undone the words change nothing and say so", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  await world.busy(); // a neighbour in the folder: the hold asks, and Cancel undoes the start
  const { ref, sending, question } = await world.held();
  await world.chat
    .as((await import("../../support/memory-chat.ts")).OWNER)
    .answers(question.requestId, { type: "hold", send: false });
  await sending;
  await world.settle();
  await world.says("/model big", ref.thread);
  assert.deepEqual(told(world, ref), {
    text: "This thread has no session yet: send a first message, then `/model` or `/effort`.",
    settings: undefined,
  });
  assert.deepEqual(agent.recorded.at(-1)?.models ?? [], []);
});

test(
  "the bypass and plan lines carry the settings, and plan hides bypass in `mode` only",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/bypass-permissions on", ref.thread);
    await world.settle();
    assert.deepEqual(told(world, ref), {
      text: texts.BYPASS_ON_THREAD,
      settings: { ...NORMAL, mode: "bypass", bypass: true },
    });
    await world.says("/plan on", ref.thread);
    await world.settle();
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, mode: "plan", bypass: true });
    await world.says("/plan off", ref.thread);
    await world.settle();
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, mode: "bypass", bypass: true });
    await world.says("/bypass-permissions off", ref.thread);
    await world.settle();
    assert.deepEqual(told(world, ref), {
      text: named(texts.BYPASS_OFF_THREAD, PLAIN_NAMES),
      settings: NORMAL,
    });
  },
);

test(
  "the turn-end message carries the settings, the start's model among them",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    world.useDefaults({ model: "big", effort: "full", mode: "plan" });
    const ref = await world.opened("hello");
    const turnEnds = world.chat.calls("showTurnEnd");
    const settings = (turnEnds.at(-1)?.args[0] as { settings?: ThreadSettings } | undefined)
      ?.settings;
    assert.deepEqual(settings, { model: "big", effort: "full", mode: "plan", bypass: false });
    assert.deepEqual(world.session(ref).settings(), settings);
  },
);

test(
  "a session that lost its own choice reads the model from what the agent last reported",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    const ref = await world.opened("hello");
    const session = world.session(ref);
    assert.equal(session.settings().model, "default", "the start's choice");
    (session as unknown as { meter: { chosenModel: string | null } }).meter.chosenModel = null; // what a close or a restart does
    assert.equal(session.settings("small-1").model, "small", "the full id the list gives for it");
    assert.equal(
      session.settings("big-2").model,
      "big",
      "the default entry stands for no model of its own",
    );
    assert.equal(session.settings("other-9").model, "default", "an id the list does not hold");
    assert.equal(session.settings(null).model, "default");
  },
);

// The review of the unit's first round (ledger rows 1 to 8).

/** What an idle close does: the session object goes, the agent keeps the model it was given. */
async function idleClose(world: HoldWorld, ref: ThreadRef): Promise<void> {
  const before = world.session(ref);
  await before.close();
  await world.settle();
  assert.ok(before.closed, "idle-closed");
}

test(
  "a word queued behind a turn is judged when it runs: /model then /effort typed during one turn keep both",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    agent.next(say("Working"), hold());
    await world.says("work", ref.thread);
    await world.settle();
    const a = world.says("/model big", ref.thread);
    const b = world.says("/effort full", ref.thread);
    await world.settle();
    agent.sessions[0]?.release();
    await a;
    await b;
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full"]);
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"], "the /effort word left the model");
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, model: "big", effort: "full" });
  },
);

test(
  "the order of two words typed during a turn does not matter: /effort then /model keeps the effort",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    agent.next(say("Working"), hold());
    await world.says("work", ref.thread);
    await world.settle();
    const a = world.says("/effort full", ref.thread);
    const b = world.says("/model big", ref.thread); // big takes brief and full
    await world.settle();
    agent.sessions[0]?.release();
    await a;
    await b;
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full"], "no second effort write");
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, model: "big", effort: "full" });
  },
);

test(
  "a word is refused against the settings of the moment it runs, not those of when it was typed",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    agent.next(say("Working"), hold());
    await world.says("work", ref.thread);
    await world.settle();
    const a = world.says("/model small", ref.thread); // takes no effort
    const b = world.says("/effort brief", ref.thread); // fine for the default model when typed
    await world.settle();
    agent.sessions[0]?.release();
    await a;
    await b;
    await world.settle();
    assert.equal(
      told(world, ref).text,
      fill(texts.DEFAULTS_NO_EFFORT, { model: "Small 1", kept: texts.THREAD_KEPT }),
    );
    assert.deepEqual(agent.recorded.at(-1)?.models, ["small"]);
    assert.deepEqual(agent.recorded.at(-1)?.efforts, []);
  },
);

test(
  "after an idle close /model default reaches the agent, which kept the model it was given",
  LIMIT,
  async (t) => {
    for (const usage of ["unknown", "model"] as const) {
      const { world, agent } = await worldOf(t);
      agent.usage = usage;
      const ref = await world.opened("hello");
      await world.says("/model big", ref.thread);
      await world.settle();
      assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
      await idleClose(world, ref);
      await world.says("/model default", ref.thread);
      await world.settle();
      assert.equal(told(world, ref).settings?.model, "default", usage);
      assert.deepEqual(agent.recorded.at(-1)?.models, [null], `${usage}: setModel(null) is called`);
    }
  },
);

test(
  "after an idle close the model the agent runs is read once connected: an effort word names it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    agent.usage = "model";
    const ref = await world.opened("hello");
    await world.says("/model big", ref.thread);
    await world.settle();
    await idleClose(world, ref);
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full"]);
    assert.deepEqual(agent.recorded.at(-1)?.models, [], "the model is left alone");
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, model: "big", effort: "full" });
    // Read from the agent, not chosen: the id may be the default's too, so the word sets it.
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    // Chosen now: the same model typed again is known to be a no-op.
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
  },
);

test(
  "where the agent names no model, an effort word never sets one and its answer names none",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    agent.usage = "unknown";
    const ref = await world.opened("hello");
    await world.says("/model big", ref.thread);
    await world.settle();
    await idleClose(world, ref);
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, [], "the model the agent runs is not touched");
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full"]);
    assert.deepEqual(told(world, ref), {
      text: fill(texts.THREAD_SET_NO_MODEL, { effort: "full", mode: "normal" }),
      settings: undefined,
    });
    await world.says("again", ref.thread);
    await world.settle();
    const turnEnd = world.chat.calls("showTurnEnd").at(-1)?.args[0] as {
      settings?: ThreadSettings;
    };
    assert.equal(
      turnEnd.settings,
      undefined,
      "a turn-end message leaves out what it does not know either",
    );
  },
);

test(
  "a model word after an idle close keeps the stored effort, and an unconnected session reads it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.equal(world.stored(ref)?.effort, "full");
    await idleClose(world, ref);
    await world.says("/model big", ref.thread); // big takes brief and full
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    assert.equal(world.stored(ref)?.effort, "full", "the /model word did not wipe the effort");
    assert.deepEqual(agent.recorded.at(-1)?.efforts, []);
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, model: "big", effort: "full" });

    await idleClose(world, ref);
    const unconnected = world.session(ref); // rebuilt, and not connected until a word needs it
    assert.equal(unconnected.settings().effort, "full", "the stored level, not default");
  },
);

test(
  "a model learned from the agent is not the owner's choice: /model naming the one sharing the default's id sets it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello"); // the default entry runs; its id is `big`'s too
    await world.says("/effort full", ref.thread);
    await world.settle();
    await idleClose(world, ref);
    await world.says("/effort brief", ref.thread); // reads the model: `big` shares the id
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, [], "an effort word leaves the model alone");
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"], "learned, not chosen: pinned");
    await world.says("/model big", ref.thread); // now the owner's own choice: a no-op
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
    // A switch the agent reports is learned too.
    agent.sessions.at(-1)?.emit({ type: "model_changed", model: "small-1" });
    await world.settle();
    agent.sessions.at(-1)?.emit({ type: "model_changed", model: "big-2" });
    await world.settle();
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.deepEqual(
      agent.recorded.at(-1)?.models,
      ["big", "big"],
      "a reported model is not pinned",
    );
  },
);

test(
  "a model the agent falls back to is the thread's model: the settings follow it and /model back acts",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/model big", ref.thread);
    await world.settle();
    agent.sessions[0]?.emit({ type: "model_changed", model: "small-1" });
    await world.settle();
    assert.equal(world.session(ref).settings().model, "small");
    await world.says("/model big", ref.thread); // no longer a no-op
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big", "big"]);
    assert.equal(told(world, ref).settings?.model, "big");
    // The daemon's own `setModel` is reported back too: what the owner chose stands when the
    // reported id is the one the choice names (the default's id is `big`'s as well here).
    await world.says("/model default", ref.thread);
    await world.settle();
    agent.sessions[0]?.emit({ type: "model_changed", model: "big-2" });
    await world.settle();
    assert.equal(world.session(ref).settings().model, "default");
    // An id the list does not hold leaves the model unknown, not the one before it.
    agent.sessions[0]?.emit({ type: "model_changed", model: "other-9" });
    await world.settle();
    assert.equal(world.session(ref).knownSettings(), undefined);
  },
);

test(
  "the turn-end message's settings follow the model the turn-end message names, and the last known one when it is unread",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    agent.usage = "model";
    const ref = await world.opened("hello");
    await world.says("/model big", ref.thread);
    await world.settle();
    await idleClose(world, ref); // the new session object knows no choice of its own
    await world.says("again", ref.thread);
    await world.settle();
    const turnEndSettings = () =>
      (world.chat.calls("showTurnEnd").at(-1)?.args[0] as { settings?: ThreadSettings } | undefined)
        ?.settings;
    assert.equal(turnEndSettings()?.model, "big", "read from the usage the turn-end message shows");
    agent.usage = "fails";
    await world.says("and again", ref.thread);
    await world.settle();
    assert.equal(turnEndSettings()?.model, "big", "the last read stands when this one fails");
  },
);

test("a stop that falls after a change was made does not say nothing changed", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  await world.says("/effort full", ref.thread);
  await world.settle();
  const gate = new AsyncEvent();
  const live = agent.sessions.at(-1) as AgentSession | undefined;
  assert.ok(live);
  live.setEffort = async () => {
    await gate.wait();
    throw new Error("the process went with the stop");
  };
  const typed = world.says("/model small", ref.thread); // sets small, then resets the effort
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.models, ["small"], "the model was changed");
  await world.says("/stop", ref.thread);
  gate.set();
  await typed;
  await world.settle();
  assert.ok(
    !tells(world, ref).some(([text]) => text === texts.THREAD_SET_STOPPED),
    "a change was made: not 'nothing changed'",
  );
  assert.equal(world.session(ref).settings().model, "small");
});

test(
  "the before-start line names the agent's words with the product's prefix, not the agent's",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({
      models: true,
      live: true,
      plan: true,
      words: { model: "mdl", effort: "eff" },
    });
    const world = await HoldWorld.make(t, { agent });
    await world.busy();
    const { ref, sending, question } = await world.held();
    await world.chat
      .as((await import("../../support/memory-chat.ts")).OWNER)
      .answers(question.requestId, { type: "hold", send: false });
    await sending;
    await world.settle();
    await world.says("/mdl big", ref.thread);
    assert.equal(
      told(world, ref).text,
      "This thread has no session yet: send a first message, then `/mdl` or `/eff`.",
    );
  },
);

test(
  "a /model or /effort with a value the thread takes leaves the next-prompt suggestion; a prompt clears it",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    const ref = await world.opened("hello");
    const session = world.session(ref);
    // The agent lists both as commands of its own, as Claude Code does.
    const own = (name: string) => ({ name, description: "", argumentHint: "", aliases: [] });
    session.commands = [...session.commands, own("model"), own("effort")];
    const { suggestions } = world.sessions;
    suggestions.hold(ref, "run the tests");
    await world.says("/model big", ref.thread);
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.equal(suggestions.held(ref)?.text, "run the tests");
    await world.says("/model opsu", ref.thread); // refused by the session, not sent either
    await world.settle();
    assert.equal(suggestions.held(ref)?.text, "run the tests");
    await world.says("go on", ref.thread);
    await world.settle();
    assert.equal(suggestions.held(ref), null, "a prompt outdates it");
  },
);

// The second `/code-review high` (ledger rows S-1, S-4, S-5).

test(
  "where the model is unknown, an effort word is judged against the agent's levels, not the default entry's",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({
      models: [
        plainModel("standard", { isDefault: true, efforts: ["alpha"] }),
        plainModel("big", { efforts: ["brief", "full"] }),
      ],
      live: true,
      plan: true,
      words: WORDS,
    });
    agent.usage = "unknown";
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.says("/model big", ref.thread);
    await world.settle();
    await idleClose(world, ref); // the model the agent runs is now unknown to the session
    assert.equal(world.session(ref).knownSettings(), undefined);
    await world.says("/effort alpha", ref.thread); // the default entry's level, not the agent's
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, [], "alpha is no level of the agent");
    assert.match(told(world, ref).text, /alpha/);
    await world.says("/effort full", ref.thread); // the agent's level, not the default entry's
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.efforts, ["full"]);
    assert.equal(
      told(world, ref).text,
      fill(texts.THREAD_SET_NO_MODEL, { effort: "full", mode: "normal" }),
    );
  },
);

test(
  "with no live effort setter, /model to a model without effort stores and shows the effort as default",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, live: false, plan: true, words: WORDS });
    const world = await HoldWorld.make(t, { agent });
    world.useDefaults({ model: "big", effort: "full" });
    const ref = await world.opened("hello");
    assert.equal(world.stored(ref)?.effort, "full");
    assert.equal(world.session(ref).settings().effort, "full");
    await world.says("/model small", ref.thread); // takes no effort
    await world.settle();
    assert.equal(agent.recorded.at(-1)?.models.at(-1), "small");
    assert.equal(world.stored(ref)?.effort, null, "the stored level is reset");
    assert.deepEqual(told(world, ref).settings, { ...NORMAL, model: "small", effort: "default" });
    assert.equal(world.session(ref).settings().effort, "default");
  },
);

test(
  "a fallback model_changed after /model default is followed: the agent reports no switch of its own",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({
      models: [
        plainModel("standard", { isDefault: true, efforts: ["brief", "full"] }),
        plainModel("big", { efforts: ["brief", "full"] }),
      ],
      live: true,
      plan: true,
      words: WORDS,
    });
    const world = await HoldWorld.make(t, { agent });
    const ref = await world.opened("hello");
    await world.says("/model big", ref.thread);
    await world.settle();
    await world.says("/model default", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.models, ["big", null]);
    // The claude agent drops every hook of its hidden command, so no report follows that call;
    // the next one is a fallback, and the settings name the model that runs.
    agent.sessions[0]?.emit({ type: "model_changed", model: "big-1" });
    await world.settle();
    assert.equal(world.session(ref).settings().model, "big");
  },
);

// What turns reported of the effort is about the model that ran them (#692).

/** The effort line of the thread's `/status`, undefined when it shows none. */
const effortLine = async (world: HoldWorld, ref: ThreadRef) =>
  (await world.session(ref).status()).split("\n").find((line) => line.startsWith("Effort: "));
const effortOf = (value: string) => `Effort: ${ticked(value)}`;

/** The two ways a session's model changes: the owner's `/model`, and the agent saying so. */
const MODEL_CHANGES: readonly (readonly [
  string,
  (world: HoldWorld, agent: ModeAgent, ref: ThreadRef) => Promise<void>,
])[] = [
  [
    "/model typed",
    async (world, _agent, ref) => {
      await world.says("/model big", ref.thread);
      await world.settle();
    },
  ],
  [
    "model_changed from the agent",
    async (world, agent) => {
      agent.sessions.at(-1)?.emit({ type: "model_changed", model: "big-2" });
      await world.settle();
    },
  ],
];

/** A turn of the thread's process reports the level it ran at. */
async function observed(world: HoldWorld, agent: ModeAgent, level: string | null): Promise<void> {
  agent.sessions.at(-1)?.emit({ type: "effort_observed", level });
  await world.settle();
}

for (const [way, change] of MODEL_CHANGES) {
  test(
    `a model without effort left by ${way}: /status shows the default's word`,
    LIMIT,
    async (t) => {
      const { world, agent } = await worldOf(t);
      world.useDefaults({ model: "small" });
      const ref = await world.opened("hello");
      assert.equal(await effortLine(world, ref), effortOf("not supported"));
      await change(world, agent, ref);
      assert.equal(await effortLine(world, ref), effortOf("standard"));
    },
  );

  test(`the level a turn ran at is gone after ${way}`, LIMIT, async (t) => {
    const { world, agent } = await worldOf(t);
    world.useDefaults({ model: "small" });
    const ref = await world.opened("hello");
    await observed(world, agent, "full");
    assert.equal(await effortLine(world, ref), effortOf("standard (full)"));
    await change(world, agent, ref);
    assert.equal(await effortLine(world, ref), effortOf("standard"));
  });

  test(`with no word for the default, ${way} leaves no effort to show`, LIMIT, async (t) => {
    const { world, agent } = await worldOf(t, { effortDefault: null });
    world.useDefaults({ model: "small" });
    const ref = await world.opened("hello");
    assert.equal(await effortLine(world, ref), effortOf("not supported"));
    await change(world, agent, ref);
    assert.equal(await effortLine(world, ref), undefined, "unknown, not `default`");
  });

  test(`a fixed effort is shown again after ${way}`, LIMIT, async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/effort full", ref.thread);
    await world.settle();
    await observed(world, agent, null);
    assert.equal(await effortLine(world, ref), effortOf("not supported"));
    await change(world, agent, ref);
    assert.equal(await effortLine(world, ref), effortOf("full"));
  });
}

test("/model typed during a turn clears what that turn said of the effort", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  world.useDefaults({ model: "small" });
  const ref = await world.opened("hello");
  agent.next(say("Working"), hold());
  await world.says("work", ref.thread);
  await world.settle();
  const typed = world.says("/model big", ref.thread);
  await world.settle();
  agent.sessions[0]?.release();
  await typed;
  await world.settle();
  assert.equal(await effortLine(world, ref), effortOf("standard"));
});

test("a /model that changes nothing keeps what a turn said of the effort", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  await world.says("/model small", ref.thread); // the owner's own choice from here on
  await world.says("again", ref.thread);
  await world.settle();
  assert.equal(await effortLine(world, ref), effortOf("not supported"));
  await world.says("/model small", ref.thread); // the same again: nothing is set
  await world.settle();
  assert.equal(await effortLine(world, ref), effortOf("not supported"));
  agent.modelFails = new Error("the agent did not take the model");
  await world.says("/model big", ref.thread);
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.models, ["small", "big"], "tried, and failed");
  assert.equal(await effortLine(world, ref), effortOf("not supported"));
});

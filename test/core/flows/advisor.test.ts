/**
 * `/advisor` (#420, design `actions/plans/2026-12-14-advisor-per-channel-design.md`, section 4):
 * the channel's default typed at the top, the thread's own value typed inside it, the start of a
 * new thread, a restart, a fork, and what the thread's settings and `/status` say of it. The agent
 * is the plain one with models, `advisor` and the word `advisor`; the owner types the product's `/`.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ThreadRef, ThreadSettings } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { assertMarked, ticked } from "../../support/memory-chat/marking.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { say } from "../../support/plain-agent.ts";
import { HoldWorld } from "./hold-world.ts";
import { MessagesWorld, PLAIN_NAMES } from "./messages-world.ts";
import { ModeAgent } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const WORDS = { model: "model", effort: "effort" };
const NORMAL = { model: "default", effort: "default", mode: "normal", bypass: false };

async function worldOf(t: TestContext, over: { models?: boolean; advisor?: boolean } = {}) {
  const agent = new ModeAgent({
    models: over.models === false ? undefined : true,
    live: true,
    plan: true,
    words: WORDS,
    ...(over.advisor !== false && { advisor: true as const }),
  });
  const world = await HoldWorld.make(t, { agent });
  return { world, agent };
}

/** The notices the core sent for a channel word, with the defaults they carried. */
const sent = (world: HoldWorld) => world.chat.calls("defaults").map((call) => call.args);
const channelDefaults = (world: HoldWorld) => world.state.channel(world.channel)?.defaults ?? null;
const lastInChannel = (world: HoldWorld) => world.chat.texts(world.channel).at(-1);

const tells = (world: HoldWorld, ref: ThreadRef) =>
  world.chat
    .calls("tell")
    .filter((call) => call.ref?.channel === ref.channel && call.ref.thread === ref.thread)
    .map((call) => [call.args[0] as string, call.args[1]] as const);
const told = (world: HoldWorld, ref: ThreadRef) => {
  const [text, options] = tells(world, ref).at(-1) ?? ["", undefined];
  return { text, settings: (options as { settings?: ThreadSettings } | undefined)?.settings };
};

// MARK: the channel's top

test(
  "/advisor sets the channel's default and answers the defaults notice that carries it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.says("/advisor big");
    assert.deepEqual(channelDefaults(world), {
      model: "default",
      effort: "default",
      mode: "normal",
      advisor: "big",
    });
    const text =
      "New threads here start with the default model · effort default · normal · advisor big.";
    assert.deepEqual(sent(world), [[text, channelDefaults(world)]]);
    assert.deepEqual(agent.sessions, [], "no thread opened: the word is the daemon's");
    assert.deepEqual(await world.prompts(), []);
  },
);

test("an advisor is named by its display name once the bot knows the list", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  await world.opened("hello"); // a session connected: its list is the newest the bot knows
  await world.says("/advisor big");
  assert.equal(
    lastInChannel(world),
    "New threads here start with the default model · effort default · normal · advisor Big 2.",
  );
});

test(
  "/advisor off clears the default, before the list is looked up, also with no list",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t, { models: false });
    await world.says("/advisor anything"); // no list yet: accepted as typed, as /model is
    assert.equal(channelDefaults(world)?.advisor, "anything");
    await world.says("/advisor OFF");
    assert.equal("advisor" in (channelDefaults(world) ?? {}), false, "off stores no key");
    assert.equal(
      lastInChannel(world),
      "New threads here start with the default model · effort default · normal · advisor off.",
    );
    assert.equal("advisor" in ((sent(world).at(-1)?.[1] as object | undefined) ?? {}), false);
  },
);

test(
  "a typed advisor is checked against the model list minus its default entry, and refused with the list",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    await world.opened("hello");
    const before = sent(world).length;
    for (const typed of ["opsu", "standard", "default"]) {
      await world.says(`/advisor ${typed}`);
      assert.equal(
        lastInChannel(world),
        fill(named(texts.DEFAULTS_UNKNOWN_ADVISOR, PLAIN_NAMES), {
          advisor: ticked(typed),
          known: "off, big, small",
          kept: texts.DEFAULTS_KEPT,
        }),
        typed,
      );
    }
    assert.equal(sent(world).length, before, "a refusal carries no defaults");
    assert.equal(channelDefaults(world), null, "and stores nothing");
    await world.says("/advisor BIG"); // the list's own spelling is stored
    assert.equal(channelDefaults(world)?.advisor, "big");
  },
);

test("/advisor takes one value, and its hint names values the word takes", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  await world.opened("hello"); // the list is known
  await world.says("/advisor big small");
  const hint = lastInChannel(world) ?? "";
  assert.equal(hint, fill(texts.DEFAULTS_ONE_VALUE_ADVISOR, { word: "/advisor" }));
  assert.match(hint, /\/advisor off/);
  assert.doesNotMatch(hint, /default/, "the advisor has no `default`");
  assert.equal(channelDefaults(world), null);
  await world.says("/advisor off"); // the hint's own value is taken
  assert.match(lastInChannel(world) ?? "", /advisor off\.$/);
});

test(
  "/advisor default is refused before the model list is looked up, and never stored as a name",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    await world.says("/advisor default"); // no list yet: after a restart, until a session connects
    assert.equal(
      lastInChannel(world),
      fill(named(texts.DEFAULTS_UNKNOWN_ADVISOR, PLAIN_NAMES), {
        advisor: ticked("default"),
        known: "off",
        kept: texts.DEFAULTS_KEPT,
      }),
    );
    assert.equal(channelDefaults(world), null, "stores nothing");
    await world.says("/advisor DEFAULT");
    assert.equal(channelDefaults(world), null);
  },
);

test(
  "/advisor with no value answers the channel's defaults and stores nothing",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    await world.says("/advisor");
    assert.equal(
      lastInChannel(world),
      "New threads here start with the default model · effort default · normal · advisor off.",
    );
    assert.equal(channelDefaults(world), null);
    await world.says("/advisor big");
    await world.says("/advisor");
    assert.match(lastInChannel(world) ?? "", /advisor big\.$/);
  },
);

test("a model word keeps the advisor of the defaults", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  await world.says("/advisor big");
  await world.says("/model small");
  assert.equal(channelDefaults(world)?.advisor, "big");
  assert.equal(channelDefaults(world)?.model, "small");
});

test(
  "the tail names the advisor only when one is set, or when the word answered is the advisor's",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    const plain = "New threads here start with the default model · effort default · normal.";
    await world.says("/model default");
    assert.equal(lastInChannel(world), plain, "no advisor: no tail, as for an agent with none");
    await world.says("/effort default");
    assert.equal(lastInChannel(world), plain);
    await world.says("/bypass-permissions off");
    assert.equal(lastInChannel(world), plain);
    await world.says("/plan off");
    assert.equal(lastInChannel(world), plain);
    await world.says("/advisor big");
    await world.says("/model default");
    assert.equal(
      lastInChannel(world),
      "New threads here start with the default model · effort default · normal · advisor big.",
      "a default advisor is named by every word",
    );
    await world.says("/advisor off"); // the advisor's own word answers `off`, so its effect is seen
    assert.equal(
      lastInChannel(world),
      "New threads here start with the default model · effort default · normal · advisor off.",
    );
    await world.says("/model default");
    assert.equal(lastInChannel(world), plain, "and the next word is silent about it again");
  },
);

test(
  "an agent with no advisor has no /advisor word: it opens a thread, as before",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t, { advisor: false });
    await world.says("/advisor big");
    await world.settle();
    assert.equal(channelDefaults(world), null);
    assert.deepEqual(sent(world), []);
  },
);

// MARK: a new thread

test(
  "a new thread starts with the channel's advisor: passed none at the connect, set live after it, and stored",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.says("/advisor big");
    const ref = await world.opened("hello");
    assert.equal(agent.starts.length, 1);
    assert.equal(agent.starts[0]?.advisor, null, "the connect comes before the choice is read");
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["big"]);
    assert.equal(world.stored(ref)?.advisor, "big");
    assert.equal(world.session(ref).settings().advisor, "big");
    assert.deepEqual(await world.prompts(), ["hello"]);
  },
);

test("a new thread with no advisor in the defaults sets none and stores none", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  assert.deepEqual(agent.recorded.at(-1)?.advisors, []);
  assert.equal(world.stored(ref)?.advisor ?? null, null);
  assert.equal("advisor" in world.session(ref).settings(), false);
});

test(
  "the channel's default changed while a thread works leaves that thread's own",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.says("/advisor big");
    const ref = await world.opened("hello");
    await world.says("/advisor small");
    assert.equal(world.stored(ref)?.advisor, "big");
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["big"]);
    const next = await world.opened("again");
    assert.equal(world.stored(next)?.advisor, "small");
  },
);

// MARK: inside a thread

test(
  "/advisor in a thread sets the live session, stores it and answers with the settings; the agent gets no prompt of it",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/advisor big", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["big"]);
    assert.equal(world.stored(ref)?.advisor, "big");
    assert.deepEqual(told(world, ref), {
      text: "This thread runs the default model · effort default · normal · advisor Big 2.",
      settings: { ...NORMAL, advisor: "big" },
    });
    assert.equal(world.chat.calls("acknowledge").length, 1, "the mark: the word took effect");
    assert.deepEqual(await world.prompts(), ["hello"], "the word is not sent to the agent");
    await world.says("/advisor BIG", ref.thread); // the same again: answered, nothing set
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["big"]);
    assert.equal(world.chat.calls("acknowledge").length, 2);
  },
);

test(
  "/advisor off in a thread sets none on the live session and drops the stored value",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.says("/advisor big");
    const ref = await world.opened("hello");
    await world.says("/advisor off", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["big", null]);
    assert.equal(world.stored(ref)?.advisor ?? null, null);
    assert.deepEqual(told(world, ref), {
      text: "This thread runs the default model · effort default · normal · advisor off.",
      settings: NORMAL,
    });
    assert.equal("advisor" in world.session(ref).settings(), false);
  },
);

test(
  "in a thread the tail names the advisor only when one is set, or when the word is the advisor's",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/effort default", ref.thread);
    await world.settle();
    assert.deepEqual(told(world, ref), {
      text: "This thread runs the default model · effort default · normal.",
      settings: NORMAL,
    });
    await world.says("/advisor big", ref.thread);
    await world.says("/effort default", ref.thread);
    await world.settle();
    assert.equal(
      told(world, ref).text,
      "This thread runs the default model · effort default · normal · advisor Big 2.",
    );
    await world.says("/advisor off", ref.thread);
    await world.settle();
    assert.equal(
      told(world, ref).text,
      "This thread runs the default model · effort default · normal · advisor off.",
    );
    await world.says("/effort default", ref.thread);
    await world.settle();
    assert.equal(
      told(world, ref).text,
      "This thread runs the default model · effort default · normal.",
    );
  },
);

test(
  "where the agent names no model, the line names the advisor only when one is set, or when the word is the advisor's",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    agent.usage = "unknown";
    const ref = await world.opened("hello");
    const idleClose = async () => {
      await world.session(ref).close();
      await world.settle();
    };
    await idleClose();
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.deepEqual(told(world, ref), {
      text: "This thread runs effort full · normal.",
      settings: undefined,
    });
    await world.says("/advisor big", ref.thread);
    await idleClose();
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.equal(told(world, ref).text, "This thread runs effort full · normal · advisor Big 2.");
    await world.says("/advisor off", ref.thread);
    await idleClose();
    await world.says("/advisor", ref.thread);
    await world.settle();
    assert.equal(told(world, ref).text, "This thread runs effort full · normal · advisor off.");
    await world.says("/effort full", ref.thread);
    await world.settle();
    assert.equal(told(world, ref).text, "This thread runs effort full · normal.");
  },
);

test(
  "a value the session does not take is refused with no settings, and nothing is set",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/advisor opsu", ref.thread);
    assert.deepEqual(told(world, ref), {
      text: fill(named(texts.DEFAULTS_UNKNOWN_ADVISOR, PLAIN_NAMES), {
        advisor: ticked("opsu"),
        known: "off, big, small",
        kept: texts.THREAD_KEPT,
      }),
      settings: undefined,
    });
    assert.deepEqual(agent.recorded.at(-1)?.advisors, []);
    assert.equal(world.stored(ref)?.advisor ?? null, null);
    await world.says("/advisor big small", ref.thread);
    assert.equal(
      told(world, ref).text,
      fill(texts.DEFAULTS_ONE_VALUE_ADVISOR, { word: "/advisor" }),
    );
  },
);

test(
  "/advisor with no value in a thread answers what it runs with, and the agent hears nothing",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/advisor", ref.thread);
    await world.settle();
    assert.deepEqual(told(world, ref), {
      text: "This thread runs the default model · effort default · normal · advisor off.",
      settings: NORMAL,
    });
    await world.says("/advisor small", ref.thread);
    await world.says("/advisor", ref.thread);
    await world.settle();
    assert.equal(told(world, ref).settings?.advisor, "small");
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["small"], "the question set nothing");
    assert.deepEqual(await world.prompts(), ["hello"]);
  },
);

test(
  "a start undone before the first prompt leaves no advisor stored, and the word waits for a first message",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    await world.says("/advisor big");
    await world.busy(); // a neighbour in the folder: the hold asks, and Cancel undoes the start
    const { ref, sending, question } = await world.held();
    await world.chat.as(OWNER).answers(question.requestId, { type: "hold", send: false });
    await sending;
    await world.settle();
    assert.equal(world.stored(ref)?.advisor ?? null, null);
    await world.says("/advisor small", ref.thread);
    assert.equal(
      told(world, ref).text,
      fill(texts.THREAD_SET_BEFORE_START, { words: "`/model`, `/effort` or `/advisor`" }),
    );
    assert.equal(world.stored(ref)?.advisor ?? null, null);
  },
);

test(
  "the advisor is waited for with the session busy, as /model is, and set once it is idle",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    agent.next(say("working"));
    await world.says("second", ref.thread);
    await world.says("/advisor big", ref.thread);
    await world.settle();
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["big"]);
    assert.equal(world.stored(ref)?.advisor, "big");
  },
);

// MARK: restart, fork and the settings

test("a session started again passes the thread's own advisor at the start", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  await world.says("/advisor small", ref.thread);
  await world.settle();
  await world.session(ref).close();
  await world.says("again", ref.thread);
  await world.settle();
  assert.equal(agent.starts.at(-1)?.advisor, "small");
  assert.equal(
    agent.starts.at(-1)?.resume !== null,
    true,
    "a resume does not keep what was set live",
  );
});

test(
  "a start passes none for a thread with no advisor, so no settings file decides",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.opened("hello");
    assert.equal(agent.starts.at(-1)?.advisor, null);
  },
);

test("a start of an agent with no advisor passes none at all", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, { advisor: false });
  await world.opened("hello");
  assert.equal("advisor" in (agent.starts.at(-1) ?? {}), false);
});

test("the settings carry no advisor while the agent says the tool cannot run", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  await world.says("/advisor big", ref.thread);
  await world.settle();
  agent.advisorOff = true;
  await world.says("/advisor small", ref.thread);
  await world.settle();
  assert.equal(world.stored(ref)?.advisor, "small", "the owner's choice is kept");
  assert.equal(told(world, ref).settings?.advisor, undefined, "none is sent while it cannot run");
});

test(
  "a question while the tool cannot run keeps the owner's choice, and a model word does too",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/advisor big", ref.thread);
    await world.settle();
    agent.advisorOff = true;
    await world.says("/advisor", ref.thread);
    await world.says("/model small", ref.thread);
    await world.settle();
    assert.equal(world.stored(ref)?.advisor, "big");
    assert.deepEqual(agent.recorded.at(-1)?.advisors, ["big"], "nothing was set on the session");
  },
);

test(
  "a session started again with the tool turned off carries no advisor in a line's settings",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.says("/advisor big");
    const ref = await world.opened("hello");
    assert.equal(world.session(ref).settings().advisor, "big");
    agent.advisorOff = true; // the owner turned the tool off: the next process cannot run it
    await world.session(ref).close();
    await world.settle();
    await world.says("/model small", ref.thread);
    await world.settle();
    assert.equal(told(world, ref).settings?.advisor, undefined, "the connect asked the agent");
    assert.doesNotMatch(
      told(world, ref).text,
      /Big 2/,
      "the text names no advisor that cannot run",
    );
    assert.equal(world.stored(ref)?.advisor, "big", "the owner's choice is kept");
    // Its process dropped (a rebuilt start, say) with the session kept: nothing to ask, and the
    // last read said the tool cannot run.
    const session = world.session(ref);
    await (session as unknown as { dropClient(): Promise<void> }).dropClient();
    assert.equal("advisor" in session.settings(), false);
  },
);

test(
  "a session started again with the tool back on names the stored advisor again",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.says("/advisor big");
    const ref = await world.opened("hello");
    agent.advisorOff = true;
    await world.session(ref).close();
    await world.says("/model small", ref.thread);
    await world.settle();
    assert.equal("advisor" in world.session(ref).settings(), false);
    agent.advisorOff = false;
    await world.session(ref).close();
    await world.says("/model big", ref.thread);
    await world.settle();
    assert.equal(world.session(ref).settings().advisor, "big");
  },
);

// MARK: a session that refuses the advisor

test(
  "an advisor the live session rejects is stored nowhere, and the owner is told as for another word",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = await world.opened("hello");
    await world.says("/advisor big", ref.thread);
    await world.settle();
    agent.advisorFails = new Error("the advisor command was refused");
    const before = told(world, ref);
    const sent = await world.says("/advisor small", ref.thread);
    await world.settle();
    assert.equal(world.stored(ref)?.advisor, "big", "state.json holds what the session runs");
    assert.equal(world.session(ref).settings().advisor, "big");
    const lines = tells(world, ref);
    assert.equal((lines.at(-1)?.[1] as { answers?: string } | undefined)?.answers, sent.id);
    assert.notDeepEqual(told(world, ref), before, "a line told the failure");
    assert.equal(told(world, ref).settings, undefined, "a failure names no settings");
    agent.advisorFails = null;
    await world.says("/advisor small", ref.thread);
    await world.settle();
    assert.equal(world.stored(ref)?.advisor, "small", "a word that works is stored");
  },
);

test(
  "a start whose live advisor is rejected leaves none stored, and the next message starts again",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    await world.says("/advisor big");
    agent.advisorFails = new Error("the advisor command was refused");
    const ref = await world.opened("hello");
    assert.equal(world.stored(ref)?.advisor ?? null, null);
    agent.advisorFails = null;
    await world.says("hello again", ref.thread);
    assert.equal(world.stored(ref)?.advisor, "big");
  },
);

test(
  "/guide lists /advisor among the words that set defaults, for an agent that has one",
  LIMIT,
  async (t) => {
    const { world } = await worldOf(t);
    await world.says("/guide");
    assert.match(
      world.chat.texts(world.channel).at(-1) ?? "",
      /`\/effort <level>`, `\/advisor <name>\|off`/,
    );
    const plain = await worldOf(t, { advisor: false });
    await plain.world.says("/guide");
    assert.doesNotMatch(plain.world.chat.texts(plain.world.channel).at(-1) ?? "", /advisor/);
  },
);

test(
  "a refused advisor shows what the owner typed as the chat's code span, the word as the agent's",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({
      models: true,
      live: true,
      plan: true,
      words: WORDS,
      advisor: true,
    });
    const world = await MessagesWorld.make(t, { agent, marked: true });
    await world.opened("hello");
    await world.says("/advisor my_opsu*");
    assertMarked(world.inChannel().at(-1) ?? "", ["my_opsu*"]);
    await world.says("/advisor big small");
    const hint = world.inChannel().at(-1) ?? "";
    assertMarked(hint, []);
    assert.ok(hint.startsWith("`/advisor` takes one value"), hint);
  },
);

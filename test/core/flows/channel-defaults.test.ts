/**
 * The words that set what a channel's next thread starts with (session settings design 3.3):
 * `/model`, `/effort`, `/bypass-permissions` and `/plan` typed at the top of a channel, over the memory chat.
 * Each is answered by one notice carrying the defaults as stored, which the memory chat records as
 * `calls("defaults")`; a refusal carries none.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentBackend } from "../../../src/agent/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { assertMarked, ticked } from "../../support/memory-chat/marking.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { PLAIN_MODELS, PlainAgent } from "../../support/plain-agent.ts";
import { MessagesWorld, PLAIN_NAMES } from "./messages-world.ts";
import { ModeAgent } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const WORDS = { model: "model", effort: "effort" };

const agentOf = (words = WORDS) => new ModeAgent({ models: true, plan: true, words });
const worldOf = (t: Parameters<typeof MessagesWorld.make>[0], agent: AgentBackend = agentOf()) =>
  MessagesWorld.make(t, { agent });
const sent = (world: MessagesWorld) => world.chat.calls("defaults").map((call) => call.args);
const stored = (world: MessagesWorld) => world.state.channel(world.channel)?.defaults ?? null;
const last = (world: MessagesWorld) => world.inChannel().at(-1);

test(
  "/model sets the channel's default and answers one notice that carries it",
  LIMIT,
  async (t) => {
    const world = await worldOf(t);
    const sentPrompt = await world.says("/model big");
    assert.deepEqual(stored(world), { model: "big", effort: "default", mode: "normal" });
    const text = "New threads here start with big · effort default · normal.";
    assert.deepEqual(sent(world), [[text, { model: "big", effort: "default", mode: "normal" }]]);
    assert.equal(last(world), text);
    assert.deepEqual(
      world.chat.calls("answers").map((call) => call.args),
      [["notice", text, sentPrompt.id]],
      "drawn under the prompt it answers",
    );
    // No thread was opened and nothing was sent to the agent.
    assert.deepEqual(await world.prompts(), []);
    assert.deepEqual(world.chat.requests(), []);
    // And it is on disk.
    assert.deepEqual(world.state.channel(world.channel)?.defaults, stored(world));
  },
);

test("a model is named by its display name once the bot knows the list", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.opened(); // a session connected: its list is the newest the bot knows
  await world.says("/model big");
  assert.equal(last(world), "New threads here start with Big 2 · effort default · normal.");
  await world.says("/model default");
  assert.equal(
    last(world),
    "New threads here start with the default model · effort default · normal.",
  );
  assert.equal(stored(world)?.model, "default");
});

test(
  "a model the newest list does not hold is refused, and one it holds is stored by its value",
  LIMIT,
  async (t) => {
    const world = await worldOf(t);
    await world.opened();
    const before = sent(world).length;
    await world.says("/model opsu");
    assert.equal(
      last(world),
      fill(named(texts.DEFAULTS_UNKNOWN_MODEL, PLAIN_NAMES), {
        model: ticked("opsu"),
        known: "default, standard, big, small",
        kept: texts.DEFAULTS_KEPT,
      }),
    );
    assert.equal(stored(world), null, "nothing stored");
    assert.equal(sent(world).length, before, "a refusal carries no defaults");
    await world.says("/model BIG");
    assert.equal(stored(world)?.model, "big", "the list's own spelling");
  },
);

test("with no list known a model is accepted as typed", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.says("/model opsu");
  assert.equal(stored(world)?.model, "opsu");
  assert.equal(sent(world).length, 1);
});

test(
  "/effort sets the level and checks it against the default model's levels",
  LIMIT,
  async (t) => {
    const world = await worldOf(t);
    await world.opened();
    await world.says("/effort full");
    assert.deepEqual(stored(world), { model: "default", effort: "full", mode: "normal" });
    assert.equal(
      last(world),
      "New threads here start with the default model · effort full · normal.",
    );
    await world.says("/effort turbo");
    assert.equal(
      last(world),
      fill(texts.DEFAULTS_UNKNOWN_EFFORT, {
        effort: ticked("turbo"),
        levels: "default, brief, full",
        kept: texts.DEFAULTS_KEPT,
      }),
    );
    assert.equal(stored(world)?.effort, "full", "a refusal changes nothing");
    await world.says("/model small");
    await world.says("/effort brief");
    assert.equal(
      last(world),
      fill(texts.DEFAULTS_NO_EFFORT, { model: "Small 1", kept: texts.DEFAULTS_KEPT }),
    );
    await world.says("/effort default");
    assert.equal(stored(world)?.effort, "default");
  },
);

test("with no list known a level is checked against the agent's own levels", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.says("/effort turbo");
  assert.equal(
    last(world),
    fill(texts.DEFAULTS_UNKNOWN_EFFORT, {
      effort: ticked("turbo"),
      levels: "default, brief, full",
      kept: texts.DEFAULTS_KEPT,
    }),
  );
  assert.ok(!last(world)?.includes("of this model"), "no list is known, so no model is named");
  assert.equal(stored(world), null, "nothing stored");
  assert.deepEqual(sent(world), []);
  await world.says("/effort FULL");
  assert.equal(stored(world)?.effort, "full", "the agent's own spelling");
});

test("/model and /effort take one value", LIMIT, async (t) => {
  const world = await worldOf(t);
  for (const typed of ["/model big with high effort", "/effort full and more"]) {
    await world.says(typed);
    const word = typed.split(" ", 1)[0] ?? "";
    assert.equal(last(world), fill(texts.DEFAULTS_ONE_VALUE, { word }));
  }
  assert.equal(stored(world), null);
  assert.deepEqual(sent(world), []);
});

test("/model and /effort with no value answer the channel's current defaults", LIMIT, async (t) => {
  const world = await worldOf(t);
  const fresh = { model: "default", effort: "default", mode: "normal" };
  await world.says("/model");
  assert.deepEqual(sent(world), [
    ["New threads here start with the default model · effort default · normal.", fresh],
  ]);
  assert.equal(stored(world), null, "asking stores nothing");
  await world.says("/model big");
  await world.says("/effort full");
  await world.says("/plan on");
  const now = { model: "big", effort: "full", mode: "plan" };
  const text = "New threads here start with big · effort full · plan.";
  for (const typed of ["/model", "/effort", "/Model "]) {
    await world.says(typed);
    assert.deepEqual(sent(world).at(-1), [text, now]);
    assert.equal(last(world), text);
  }
  assert.deepEqual(stored(world), now, "nothing changed");
});

test("/model with no value in a channel with no folder answers UNBOUND", LIMIT, async (t) => {
  const world = await worldOf(t);
  const free = world.chat.openChannel("free");
  await world.chat.as(OWNER).says(free, "/model");
  assert.deepEqual(sent(world), []);
  assert.equal(world.chat.texts(free).filter((line) => line.includes("not bound")).length, 1);
});

test("a value in inline code is read as the name inside the marks", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.send({
    ref: { channel: world.channel, thread: "msg-code" },
    id: "msg-code",
    topLevel: true,
    text: "/model `big`",
    bare: "/model big",
  });
  assert.equal(stored(world)?.model, "big", `answered: ${last(world)}`);
});

test(
  "a model change drops a stored effort the new model does not take, as a setup's choice does",
  LIMIT,
  async (t) => {
    const world = await worldOf(t);
    await world.opened(); // the list: standard and big take brief and full, small none
    await world.says("/effort full");
    await world.says("/model small");
    assert.deepEqual(stored(world), { model: "small", effort: "default", mode: "normal" });
    assert.deepEqual(sent(world).at(-1), [
      "New threads here start with Small 1 · effort default · normal.",
      { model: "small", effort: "default", mode: "normal" },
    ]);
    await world.says("/model big");
    await world.says("/effort brief");
    await world.says("/model standard");
    assert.equal(stored(world)?.effort, "brief", "a model that takes the level keeps it");
  },
);

test("/model default drops an effort the default model does not take", LIMIT, async (t) => {
  const models = PLAIN_MODELS.map((model) =>
    model.isDefault ? { ...model, supportsEffort: false, supportedEffortLevels: [] } : model,
  );
  const world = await worldOf(t, new ModeAgent({ models, plan: true, words: WORDS }));
  await world.opened();
  await world.says("/model big");
  await world.says("/effort full");
  await world.says("/model default");
  assert.deepEqual(stored(world), { model: "default", effort: "default", mode: "normal" });
});

test("a stored effort is kept while no list is known to judge it", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.says("/effort full");
  await world.says("/model small");
  assert.deepEqual(stored(world), { model: "small", effort: "full", mode: "normal" });
});

test(
  "/bypass-permissions and /plan each move their own switch, and off leaves the other alone",
  LIMIT,
  async (t) => {
    const world = await worldOf(t);
    const switches = () => {
      const defaults = stored(world);
      return { mode: defaults?.mode, bypass: defaults?.bypass };
    };
    await world.says("/bypass-permissions on");
    assert.deepEqual(switches(), { mode: "bypass", bypass: undefined });
    assert.equal(
      last(world),
      "New threads here start with the default model · effort default · bypass.",
    );
    await world.says("/plan on");
    assert.deepEqual(switches(), { mode: "plan", bypass: true }, "plan first, bypass after it");
    assert.equal(
      last(world),
      "New threads here start with the default model · effort default · plan, then bypass.",
    );
    assert.deepEqual(sent(world).at(-1)?.[1], {
      model: "default",
      effort: "default",
      mode: "plan",
      bypass: true,
    });
    await world.says("/bypass-permissions on");
    assert.deepEqual(switches(), { mode: "plan", bypass: true }, "on again changes nothing");
    await world.says("/bypass-permissions off");
    assert.deepEqual(switches(), { mode: "plan", bypass: undefined }, "off ends bypass only");
    await world.says("/bypass-permissions on");
    assert.deepEqual(switches(), { mode: "plan", bypass: true }, "bypass on over plan");
    await world.says("/plan off");
    assert.deepEqual(switches(), { mode: "bypass", bypass: undefined }, "off ends plan only");
    assert.equal(sent(world).length, 6, "and it answers with the defaults as they stand");
    await world.says("/bypass-permissions off");
    assert.deepEqual(switches(), { mode: "normal", bypass: undefined });
    await world.says("/plan on");
    await world.says("/plan off");
    assert.deepEqual(switches(), { mode: "normal", bypass: undefined });
    await world.says("/bypass-permissions off");
    await world.says("/plan off");
    assert.deepEqual(switches(), { mode: "normal", bypass: undefined }, "off with nothing to end");
    // On disk as the two switches: an older bot reads plan alone.
    await world.says("/plan on");
    await world.says("/bypass-permissions on");
    assert.deepEqual(world.state.channel(world.channel)?.defaults, {
      model: "default",
      effort: "default",
      mode: "plan",
      bypass: true,
    });
  },
);

test(
  "an agent with no bypass refuses /bypass-permissions over a plan default, which stays plan alone",
  LIMIT,
  async (t) => {
    const agent = new ModeAgent({ models: true, plan: true, words: WORDS });
    (agent as { capabilities: AgentBackend["capabilities"] }).capabilities = {
      ...agent.capabilities,
      permissionModes: { ...agent.capabilities.permissionModes, bypass: null },
    };
    const world = await worldOf(t, agent);
    await world.says("/plan on");
    await world.says("/bypass-permissions on");
    assert.equal(last(world), named(texts.BYPASS_UNAVAILABLE, PLAIN_NAMES));
    assert.deepEqual(stored(world), { model: "default", effort: "default", mode: "plan" });
  },
);

test("a mode keeps the model and the effort the channel had", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.says("/model big");
  await world.says("/effort full");
  await world.says("/plan on");
  assert.deepEqual(stored(world), { model: "big", effort: "full", mode: "plan" });
  assert.equal(last(world), "New threads here start with big · effort full · plan.");
});

test(
  "an agent with no plan mode refuses /plan, and one with no bypass refuses /bypass-permissions",
  LIMIT,
  async (t) => {
    const world = await worldOf(t, new ModeAgent({ models: true, words: WORDS }));
    await world.says("/plan on");
    assert.equal(last(world), named(texts.PLAN_UNAVAILABLE, PLAIN_NAMES));
    const plain = await worldOf(t, new PlainAgent());
    await plain.says("/bypass-permissions on");
    assert.equal(last(plain), named(texts.BYPASS_UNAVAILABLE, PLAIN_NAMES));
    assert.equal(stored(world), null);
    assert.equal(stored(plain), null);
  },
);

test("a channel with no folder answers UNBOUND, drawn as a refusal", LIMIT, async (t) => {
  const world = await worldOf(t);
  const free = world.chat.openChannel("free");
  for (const typed of ["/model big", "/effort high", "/bypass-permissions on", "/plan on"]) {
    await world.chat.as(OWNER).says(free, typed);
  }
  assert.equal(world.state.channel(free), null);
  assert.deepEqual(sent(world), []);
  assert.equal(world.chat.texts(free).filter((line) => line.includes("not bound")).length, 4);
});

test("each channel keeps its own", LIMIT, async (t) => {
  const world = await worldOf(t);
  const other = world.chat.openChannel("other");
  world.state.bind(other, world.folder);
  await world.says("/model big");
  assert.equal(world.state.channel(other)?.defaults ?? null, null);
  await world.chat.as(OWNER).says(other, "/plan on");
  assert.equal(stored(world)?.mode, "normal");
  assert.equal(world.state.channel(other)?.defaults?.mode, "plan");
});

test("a bind keeps the defaults", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.says("/model big");
  mkdirSync(join(world.folder, "sub"));
  await world.says("/bind sub");
  assert.equal(world.state.channel(world.channel)?.directory, join(world.folder, "sub"));
  assert.equal(stored(world)?.model, "big");
});

test("inside a thread the agent's /model and /effort stay the agent's", LIMIT, async (t) => {
  const world = await worldOf(t);
  const ref = await world.opened();
  await world.says("/model big", ref.thread);
  assert.deepEqual(sent(world), []);
  assert.equal(stored(world), null);
});

test(
  "an agent that names no /model offers no default: the word opens a thread as it did",
  LIMIT,
  async (t) => {
    const world = await worldOf(t, new ModeAgent({ models: true }));
    await world.says("/model big"); // a thread opened, and the word went to its session
    assert.deepEqual(sent(world), []);
    assert.equal(stored(world), null);
  },
);

test("the words are the agent's own names", LIMIT, async (t) => {
  const world = await worldOf(t, agentOf({ model: "mdl", effort: "lvl" }));
  await world.says("/mdl big");
  await world.says("/lvl full");
  assert.deepEqual(stored(world), { model: "big", effort: "full", mode: "normal" });
});

test("the word is read as the owner typed it, spaces and case apart", LIMIT, async (t) => {
  const world = await worldOf(t);
  await world.says("/Model  big");
  assert.equal(stored(world)?.model, "big");
  await world.says("/EFFORT full");
  assert.equal(stored(world)?.effort, "full");
});

test("the words need the capability they set: no model list, no /model", LIMIT, async (t) => {
  const bare = new ModeAgent({ words: WORDS }); // lists no models
  assert.equal(bare.capabilities.models, false);
  const world = await worldOf(t, bare);
  await world.says("/model big"); // a thread opened: the word went to the agent as it did
  assert.deepEqual(sent(world), []);
  assert.equal(stored(world), null);
});

test("the words need the capability they set: no effort levels, no /effort", LIMIT, async (t) => {
  const agent = agentOf();
  (agent as { capabilities: AgentBackend["capabilities"] }).capabilities = Object.freeze({
    ...agent.capabilities,
    effortLevels: [],
  });
  const world = await worldOf(t, agent);
  await world.says("/effort high");
  assert.deepEqual(sent(world), []);
  assert.equal(stored(world), null);
});

test("in a thread that holds no session the words are not the channel's", LIMIT, async (t) => {
  const world = await worldOf(t);
  const outside = world.chat.openThread(world.channel);
  await world.says("/model big", outside.thread);
  assert.equal(world.shown(outside).at(-1), texts.NOT_A_SESSION);
  assert.equal(stored(world), null);
});

test("a value typed with a mark or a mention is drawn as the chat escapes it", LIMIT, async (t) => {
  const world = await worldOf(t);
  t.mock.method(world.provider, "escape", (text: string) => text.replaceAll("<", "&lt;"));
  await world.says("/model <!here>");
  assert.equal(stored(world)?.model, "<!here>", "stored as typed");
  assert.ok(String(sent(world)[0]?.[0]).includes("&lt;!here>"), "drawn escaped");
});

test(
  "a refusal shows what the owner typed as the chat's code span, the word as the agent's",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t, { agent: agentOf(), marked: true });
    await world.opened();
    await world.says("/model my_opsu*");
    assertMarked(last(world) ?? "", ["my_opsu*"]);
    await world.says("/effort tur_bo");
    assertMarked(last(world) ?? "", ["tur_bo"]);
    // The word is the agent's own, between the template's backticks and filled as it is.
    await world.says("/model big with high effort");
    assertMarked(last(world) ?? "", []);
    assert.ok(last(world)?.startsWith("`/model` takes one value"), last(world));
  },
);

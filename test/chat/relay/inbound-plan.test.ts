/**
 * The bot's own settings read back (#514): at the run's first rest the core is told each thread whose
 * newest settings say a plan mode that ended with the process of an earlier run, ahead of the run's prompts. A thread's
 * settings field, when it has one, decides over its texts' settings, except a newer text that says plan
 * (thread fields design 5).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { idOf, toHex } from "../../../src/chat/relay/hex.ts";
import type { ThreadRef, ThreadSettings } from "../../../src/chat/seam.ts";
import { fieldName } from "../../../src/protocol/fields.ts";
import { channel, fill } from "../../protocol/sequence.ts";
import { E1, inc, rig, wait } from "./inbound-rig.ts";

type Rig = ReturnType<typeof rig>;

/** Two threads' roots: the header's `thread` of the texts below. */
const root = { device: fill(9, 32), name: fill(8, 16) };
const other = { device: fill(9, 32), name: fill(7, 16) };
const ref = (at = root): ThreadRef => ({ channel: toHex(channel), thread: idOf(at) });

const settings = (over: object = {}) => ({
  model: "big",
  effort: "full",
  mode: "plan",
  bypass: false,
  ...over,
});

/** A text of the bot's own carrying `value` as its settings, read back from the journal. */
async function wrote(r: Rig, value: unknown, at = root, say = "tell") {
  r.bot.say({
    kind: 1,
    thread: at,
    content: JSON.stringify({
      say,
      markdown: "x",
      ...(value === undefined ? {} : { settings: value }),
    }),
  });
  r.bot.flush(r.seq, E1, inc);
  await r.feed();
}

/** Records what the core is told of lost plan modes. */
function listening(r: Rig): [ThreadRef, ThreadSettings][] {
  const told: [ThreadRef, ThreadSettings][] = [];
  Object.assign(r.target, {
    planLost: async (at: ThreadRef, held: ThreadSettings) => {
      told.push([at, held]);
    },
  });
  return told;
}

const rest = async (r: Rig, first = true) => {
  r.inbound.take({ do: "rest", first });
  await wait();
};

test("a thread whose newest settings read back say plan is told at the first rest, with them", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings({ advisor: "small" }));
  assert.deepEqual(told, [], "nothing before the rest");
  await rest(r);
  assert.deepEqual(told, [[ref(), settings({ advisor: "small" })]]);
});

test("the core takes up what a restart cut only after it was told the lost plan modes", async () => {
  const r = rig();
  const calls: string[] = [];
  Object.assign(r.target, {
    planLost: async () => {
      calls.push("planLost");
    },
    caughtUp: async () => {
      calls.push("caughtUp");
    },
  });
  await wrote(r, settings());
  await rest(r);
  assert.deepEqual(calls, ["planLost", "caughtUp"]);
});

test("a work's end that says plan counts as a line does", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings(), root, "turn-end");
  await rest(r);
  assert.deepEqual(told, [[ref(), settings()]]);
});

test("the logged bypass comes with the settings", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings({ bypass: true }));
  await rest(r);
  assert.deepEqual(told, [[ref(), settings({ bypass: true })]]);
});

test("the newest settings of a thread decide, in log order", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings());
  await wrote(r, settings({ mode: "normal" }));
  await wrote(r, settings({ mode: "normal" }), other);
  await wrote(r, settings({ effort: "brief" }), other);
  await rest(r);
  assert.deepEqual(told, [[ref(other), settings({ effort: "brief" })]]);
});

test("a text with no settings, or with settings that do not read, leaves the newest as it was", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings());
  await wrote(r, undefined);
  await wrote(r, settings({ mode: "turbo" }));
  await wrote(r, { mode: "normal" });
  await wrote(r, "normal");
  await rest(r);
  assert.deepEqual(told, [[ref(), settings()]]);
});

test("plan that stays with a new process is told nothing", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings({ planStays: true }));
  await rest(r);
  assert.deepEqual(told, []);
});

test("every case of the shared thread settings vectors is read back as it says", async () => {
  const { cases } = JSON.parse(
    readFileSync(
      new URL("../../protocol/content-vectors/thread-settings-content.json", import.meta.url),
      "utf8",
    ),
  ) as { cases: { name: string; content: object; settings: ThreadSettings | null }[] };
  assert.ok(cases.some((c) => c.settings?.planStays === true));
  for (const c of cases) {
    const r = rig();
    const told = listening(r);
    r.bot.say({ kind: 1, thread: root, content: JSON.stringify(c.content) });
    r.bot.flush(r.seq, E1, inc);
    await r.feed();
    await rest(r);
    const read = c.settings;
    const lost = read?.mode === "plan" && read.planStays !== true;
    assert.deepEqual(told, lost ? [[ref(), read]] : [], c.name);
  }
});

test("plan written by a bot that knew no `planStays` is told once", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, { model: "big", effort: "full", mode: "plan", bypass: false });
  await rest(r);
  await rest(r);
  assert.equal(told.length, 1);
});

test("a later rest tells nothing, whatever was read since", async () => {
  const r = rig();
  const told = listening(r);
  await rest(r);
  await wrote(r, settings());
  await rest(r, false);
  r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: true, changed: true });
  await rest(r);
  assert.deepEqual(told, []);
});

test("an incarnation that changes before the first rest clears what was read", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings());
  r.inbound.take({ do: "incarnation", incarnation: fill(5, 16), first: true, changed: true });
  await rest(r);
  assert.deepEqual(told, []);
});

test("a redial under the same incarnation keeps what was read", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings());
  r.reconnect();
  await rest(r);
  assert.equal(told.length, 1);
});

test("settings in a message of another device's are not read", async () => {
  const r = rig();
  const told = listening(r);
  r.prompt({ text: "hi", settings: settings() });
  await r.feed();
  await rest(r);
  assert.deepEqual(told, []);
});

test("a prompt that waited for the bot is handed on after the line of its thread's lost plan mode", async () => {
  const r = rig();
  const order: string[] = [];
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  Object.assign(r.target, {
    planLost: async () => {
      order.push("told");
      await gate;
      order.push("posted");
    },
  });
  const message = r.target.message.bind(r.target);
  r.target.message = (m) => {
    order.push("prompt");
    return message(m);
  };
  await wrote(r, settings());
  r.prompt({ text: "change the file" });
  await r.feed();
  await rest(r);
  await r.echo(); // the prompt's start read back: it may run
  assert.deepEqual(order, ["told"], "the hand-on waits on the same chain");
  open();
  await wait();
  assert.deepEqual(order, ["told", "posted", "prompt"]);
});

test("a core that fails on one thread is still told of the next", async () => {
  const r = rig();
  const told: ThreadRef[] = [];
  Object.assign(r.target, {
    planLost: async (at: ThreadRef) => {
      told.push(at);
      if (told.length === 1) throw new Error("no");
    },
  });
  await wrote(r, settings());
  await wrote(r, settings(), other);
  await rest(r);
  assert.deepEqual(told, [ref(), ref(other)]);
});

/** The bot's own settings field (thread fields design 5) carrying `value`, read back from the journal. */
async function field(r: Rig, value: unknown, at = root) {
  r.bot.say({
    kind: 11,
    thread: at,
    re: { device: r.bot.id, name: fieldName(r.bot.platform, at, "settings") },
    content: JSON.stringify({ settings: value }),
  });
  r.bot.flush(r.seq, E1, inc);
  await r.feed();
}

test("a thread's newest settings field decides over an older text's plan and a newer text's normal", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings());
  await field(r, settings({ mode: "normal" }));
  await field(r, settings({ effort: "brief" }), other);
  await wrote(r, settings({ mode: "normal" }), other);
  await rest(r);
  assert.deepEqual(told, [[ref(other), settings({ effort: "brief" })]]);
});

test("a lost plan told by a line whose field never landed is told again at the next start", async () => {
  const r = rig();
  const told = listening(r);
  await field(r, settings());
  await wrote(r, settings({ mode: "normal" }));
  await rest(r);
  assert.deepEqual(told, [[ref(), settings()]]);
});

test("a settings field that does not read leaves the newest as it was", async () => {
  const r = rig();
  const told = listening(r);
  await field(r, settings());
  await field(r, settings({ mode: "turbo" }));
  await field(r, "normal");
  await rest(r);
  assert.deepEqual(told, [[ref(), settings()]]);
});

test("a settings field of another device's is not read", async () => {
  const r = rig();
  const told = listening(r);
  await wrote(r, settings());
  r.app.say({
    kind: 11,
    thread: root,
    re: { device: r.app.id, name: fieldName(r.bot.platform, root, "settings") },
    content: JSON.stringify({ settings: settings({ mode: "normal" }) }),
  });
  r.app.flush(r.seq, E1, inc);
  await r.feed();
  await rest(r);
  assert.deepEqual(told, [[ref(), settings()]]);
});

test("a text that says plan, newer than the newest settings field, is told: its own field was never queued", async () => {
  const r = rig();
  const told = listening(r);
  await field(r, settings({ mode: "normal" }));
  await wrote(r, settings({ effort: "brief" }));
  await rest(r);
  assert.deepEqual(told, [[ref(), settings({ effort: "brief" })]]);
});

test("a newer text's plan that stays is told nothing, and a plan text followed by a normal one leaves the field to decide", async () => {
  const r = rig();
  const told = listening(r);
  await field(r, settings({ mode: "normal" }));
  await wrote(r, settings({ planStays: true }));
  await field(r, settings({ mode: "normal" }), other);
  await wrote(r, settings(), other);
  await wrote(r, settings({ mode: "normal" }), other);
  await rest(r);
  assert.deepEqual(told, []);
});

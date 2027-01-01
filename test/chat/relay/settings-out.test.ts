/**
 * The thread's `settings` of the bot's own lines and turn ends (messages design 14): the text says nothing of
 * them, they are the thread's `settings` field, written when they change. A line that answers a word names the
 * word's turn by `re`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { turnEndContent } from "../../../src/chat/relay/turn-end.ts";
import type { InboundMessage, ThreadSettings, TurnEndFields } from "../../../src/chat/seam.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { botOn, incarnation, provider, rig } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;

const of = async (r: Rig, ...rows: RowName[]) =>
  (await r.held()).messages.filter((m) => rows.includes(rowOf(m) as RowName));

/** A bot with one prompt taken: its thread's chat and the message the core got. */
async function prompted(r: Rig, b: ReturnType<typeof botOn>) {
  b.connection.start();
  await b.rested();
  await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "go" });
  await b.until(() => b.messages.length === 1);
  const message = b.messages[0] as InboundMessage;
  return { message, chat: provider(r, b).thread(message.ref) };
}

test(
  "a tell writes its text alone, and the settings of the core as the thread's field, when they change",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      const { message, chat } = await prompted(r, b);
      const thread = message.ref.thread;
      const settings: ThreadSettings = {
        model: "opus",
        effort: "high",
        mode: "plan",
        bypass: true,
      };
      const long = "a".repeat(65_537);
      await chat.tell(long, { settings });
      await chat.tell("The same.", { settings });
      await chat.tell("No settings.");
      await b.until(async () => (await of(r, "text")).length === 4);
      assert.deepEqual(
        (await of(r, "text")).map((m) => r.body(m as never)),
        ["a".repeat(65_536), "a", "The same.", "No settings."].map((markdown) => ({
          thread,
          say: "tell",
          markdown,
        })),
      );
      await b.until(async () => (await of(r, "settings")).length === 1);
      assert.deepEqual(r.body((await of(r, "settings"))[0] as never), { thread, settings });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a tell that answers a word names the word's turn in every piece", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    const { message, chat } = await prompted(r, b);
    await chat.tell("a".repeat(65_537), { answers: message.id });
    await chat.tell("No word.");
    await b.until(async () => (await of(r, "text")).length === 3);
    const [start] = await of(r, "started");
    assert.deepEqual(
      (await of(r, "text")).map((m) => m.re),
      [{ device: r.botId, name: start?.name }, { device: r.botId, name: start?.name }, undefined],
    );
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "a say writes its text and no settings, whatever its second argument holds",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      const { message } = await prompted(r, b);
      await provider(r, b).thread(message.ref).say("A reference.", { ownerOnly: true });
      await b.until(async () => (await of(r, "text")).length === 1);
      assert.deepEqual(r.body((await of(r, "text"))[0] as never), {
        thread: message.ref.thread,
        say: "say",
        markdown: "A reference.",
      });
      assert.deepEqual(await of(r, "settings"), []);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

const fields = (settings: ThreadSettings): TurnEndFields => ({
  bypass: false,
  planning: false,
  model: null,
  effort: null,
  effortObserved: null,
  folder: null,
  branch: null,
  gitUntrusted: false,
  changes: null,
  sessionTokens: null,
  contextPercent: null,
  sessionLimit: null,
  weekLimit: null,
  account: null,
  accountPlan: null,
  sessionCost: null,
  work: { durationMs: 12_000, doneAt: 1_763_999_820_000 },
  settings,
});

test(
  "a turn's end writes its settings as the thread's field and none in the work-done",
  DARWIN,
  async () => {
    const settings: ThreadSettings = {
      model: "opus",
      effort: "high",
      mode: "normal",
      bypass: false,
    };
    assert.equal("settings" in turnEndContent(fields(settings), 0, false), false);
    const r = await rig();
    const b = botOn(r);
    try {
      const { chat, message } = await prompted(r, b);
      assert.equal(await chat.openReply(() => {}, message.id).showTurnEnd(fields(settings)), true);
      await b.until(async () => (await of(r, "settings")).length === 1);
      assert.deepEqual(r.body((await of(r, "settings"))[0] as never), {
        thread: message.ref.thread,
        settings,
      });
      const [done] = await of(r, "work-done");
      assert.equal("settings" in r.body(done as never), false);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

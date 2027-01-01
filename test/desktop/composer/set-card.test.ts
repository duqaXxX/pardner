/**
 * The card of a typed setting (messages design 9), on the composer's controller: the `set` control it sends, and what the card
 * holds as the channel brings the answer, a refusal or nothing. Which lines are settings is `send.test.ts`'s.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelsState, DraftState, HostApi, Sent } from "../../../app/host-interface.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { Controller } from "../../../app/pages/composer/view/controller.ts";
import { BOT_WORDS } from "../../../app/pages/panels/exchange/exchange.ts";
import { emptyReading, setOwn, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import { head } from "../../../src/protocol/items.ts";
import { hexOf, messageView } from "../reading/fixtures.ts";
import { ALICE, CHANNEL_ID, devices, id, item, MINE, MINI } from "./rig.ts";

const EMPTY: DraftState = { text: "", files: [], generation: 1, entries: [], window: false };
const CONTROL = 0x51;
const START = 0x52;

/** A composer of the channel whose sends answer `sent`, over a reading and a channels' state the test moves. */
async function composing(sent: Sent = { is: "queued", name: hexOf(CONTROL, 16) }, place = {}) {
  let reading = setOwn(emptyReading(), new Set([id(ALICE)]), new Set([id(MINI)]));
  let channels: ChannelsState = { outboxes: {}, unreadable: [], undelivered: {} };
  const listeners = new Set<() => void>();
  const sends: unknown[] = [];
  const acknowledged: unknown[] = [];
  const host = {
    draft: async () => EMPTY,
    setDraft: async () => ({ kept: true, generation: 1 }),
    async send(argument: unknown) {
      sends.push(argument);
      // Each send the store queues has a name of its own.
      if (sent.is !== "queued" || sends.length === 1) return sent;
      return { is: "queued", name: hexOf(CONTROL + 0x10 * sends.length, 16) };
    },
    async acknowledgeUndelivered(argument: unknown) {
      acknowledged.push(argument);
    },
    onComposerChanged: () => () => {},
  } as unknown as HostApi;
  const composers = createComposers({
    host,
    frame: () => () => {},
    world: () => ({ reading, devices: devices(), channels }),
    changes: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    answers: {
      exchange: () => assert.fail("a setting asks no panel"),
      Card: () => null,
    },
  });
  const controller = composers.of({ channel: CHANNEL_ID, ...place });
  await controller.load();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  return {
    controller,
    sends,
    acknowledged,
    async write(text: string) {
      controller.edit({ read: () => ({ text, label: id(MINI), caret: null, first: text }) });
      await controller.send();
      // The send's answer, which the card waits for.
      await new Promise((resolve) => setImmediate(resolve));
    },
    /** The bot starts the control and answers it. */
    deliver(row: "control-answer" | "not-run", json: Record<string, unknown>) {
      const control = [ALICE, CONTROL] as [number, number];
      reading = takeViews(reading, [
        messageView({
          row: "control",
          sender: ALICE,
          name: CONTROL,
          position: 1,
          to: MINI,
          text: { do: "set", model: "opus" },
        }),
        ...(row === "not-run"
          ? [messageView({ row, sender: MINI, name: START, position: 2, re: control, text: json })]
          : [
              messageView({
                row: "started",
                sender: MINI,
                name: START,
                position: 2,
                re: control,
                text: {},
              }),
              messageView({
                row,
                sender: MINI,
                name: 0x53,
                position: 3,
                re: [MINI, START],
                closes: true,
                text: json,
              }),
            ]),
      ]);
      changed();
    },
    refuse(code?: number) {
      const refused = item(CONTROL, "refused", '{"do":"set","model":"opus"}', {
        ...head("control"),
        to: id(MINI),
        ...(code !== undefined && { code }),
      });
      channels = { ...channels, undelivered: { [CHANNEL_ID]: [refused] } };
      changed();
    },
  };
}

/** What the card's panel holds. */
function card(controller: Controller) {
  const answer = controller.get().answer;
  assert.ok(answer, "a card");
  const { step, value, sentence } = answer.panel.snapshot();
  return { line: answer.line, bot: answer.bot, step, value, sentence };
}

const WAITING = { line: "/model opus", bot: id(MINI), step: "waiting" };
const NOTHING = { value: undefined, sentence: undefined };

test("a typed setting is sent as a set, the field is emptied and the card waits for its answer", async () => {
  const c = await composing();
  await c.write("/model opus");
  assert.deepEqual(c.sends, [
    {
      message: {
        is: "control",
        channel: CHANNEL_ID,
        bot: id(MINI),
        do: "set",
        model: "opus",
        files: [],
      },
    },
  ]);
  assert.equal(c.controller.get().text, "");
  assert.deepEqual(card(c.controller), { ...WAITING, ...NOTHING });
});

test("the card holds what the answer says", async () => {
  const c = await composing();
  await c.write("/model opus");
  c.deliver("control-answer", { markdown: "Model: **opus**" });
  const value = "Model: **opus**";
  assert.deepEqual(card(c.controller), { ...WAITING, step: "done", value, sentence: undefined });
});

test("an answer with no words is said unreadable, never drawn as an empty card", async () => {
  const c = await composing();
  await c.write("/model opus");
  c.deliver("control-answer", {});
  const { step, sentence } = card(c.controller);
  assert.deepEqual({ step, sentence }, { step: "failed", sentence: BOT_WORDS.unreadable });
});

test("a control the bot did not run is said in the card", async () => {
  const c = await composing();
  await c.write("/model opus");
  c.deliver("not-run", {});
  const { step, sentence } = card(c.controller);
  assert.equal(step, "failed");
  assert.match(sentence ?? "", / did not read the request\.$/);
});

test("messages rule 3: a control only a newer bot reads asks to update it", async () => {
  const c = await composing();
  await c.write("/model opus");
  c.deliver("not-run", { why: "newer-bot" });
  assert.match(card(c.controller).sentence ?? "", /^Update .+ to use this\.$/);
});

test("a set the relay refused was not saved, said once: the card acknowledges it", async () => {
  const c = await composing();
  await c.write("/model opus");
  c.refuse(1);
  c.refuse(1);
  assert.equal(card(c.controller).sentence, "Not saved. The relay refused it.");
  assert.deepEqual(c.acknowledged, [{ channel: CHANNEL_ID, names: [hexOf(CONTROL, 16)] }]);
});

test("a set that was not queued says why in the card, and gives the line back", async () => {
  const c = await composing({ is: "ended" });
  await c.write("/model opus");
  assert.equal(card(c.controller).sentence, "Pardner is not connected. Try again in a moment.");
  const { text, label } = c.controller.get();
  assert.deepEqual({ text, label }, { text: "/model opus", label: id(MINI) });
});

test("a line typed since is not written over by one that could not be queued", async () => {
  let answer = (_: Sent) => {};
  const c = await composing(
    new Promise<Sent>((resolve) => {
      answer = resolve;
    }) as unknown as Sent,
  );
  await c.write("/model opus");
  c.controller.edit({
    read: () => ({ text: "next", label: undefined, caret: null, first: "next" }),
  });
  answer({ is: "ended" });
  await new Promise((resolve) => setImmediate(resolve));
  c.controller.flush();
  assert.equal(c.controller.get().text, "next");
});

test("a closed card leaves the refusal to the row above the composer", async () => {
  const c = await composing();
  await c.write("/model opus");
  c.controller.closeAnswer();
  c.refuse(1);
  assert.deepEqual(c.acknowledged, []);
});

const IN_THREAD = { device: id(ALICE), name: hexOf(1, 16) };
const RUNS = { model: "sonnet", effort: "high", mode: "normal", bypass: false };

/** A thread's composer, and a press of one of its pickers. */
async function picking() {
  const c = await composing(undefined, { thread: MINE });
  return {
    ...c,
    async press(set: { model?: string; plan?: boolean; bypass?: boolean }) {
      await c.controller.command({
        is: "control",
        channel: CHANNEL_ID,
        bot: id(MINI),
        thread: IN_THREAD,
        do: "set",
        ...set,
        files: [],
      });
    },
    said: () => c.controller.get().refusedSet,
  };
}

test("a set the pickers sent and the bot refused is said under them until the next press", async () => {
  for (const [set, answer] of [
    // Refused before anything: no settings in force are told.
    [{ model: "opus" }, { markdown: "`opus` is not a model." }],
    // A switch that did not take: the settings told hold the old position.
    [{ plan: true }, { markdown: "Plan is not on.", settings: RUNS }],
    [{ bypass: true }, { markdown: "The session is still in default mode.", settings: RUNS }],
  ] as const) {
    const c = await picking();
    await c.press(set);
    assert.equal(c.said(), undefined);
    c.deliver("control-answer", answer);
    assert.equal(c.said(), answer.markdown, JSON.stringify(set));
    await c.press(set);
    assert.equal(c.said(), undefined, "the next press takes it away");
  }
});

test("a set the pickers sent and the bot took says nothing", async () => {
  for (const [set, settings] of [
    [{ model: "opus" }, { ...RUNS, model: "opus" }],
    [{ plan: true }, { ...RUNS, mode: "plan" }],
    [{ plan: false, bypass: false }, RUNS],
    [{ bypass: true }, { ...RUNS, mode: "bypass", bypass: true }],
    // While planning, the bypass switch is what follows the approval.
    [{ bypass: true }, { ...RUNS, mode: "plan", bypass: true }],
  ] as const) {
    const c = await picking();
    await c.press(set);
    c.deliver("control-answer", { markdown: "Done.", settings });
    assert.equal(c.said(), undefined, JSON.stringify([set, settings]));
  }
});

test("a set the pickers sent that the bot did not run is said under them, and one the relay refused keeps its row", async () => {
  const c = await picking();
  await c.press({ model: "opus" });
  c.deliver("not-run", {});
  assert.match(c.said() ?? "", / did not read the request\.$/);

  const other = await picking();
  await other.press({ model: "opus" });
  other.refuse(1);
  assert.equal(other.said(), undefined);
  assert.deepEqual(other.acknowledged, [], "the row above the composer says it was not saved");
});

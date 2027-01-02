/**
 * The card of a word the owner reads alone, on the composer's controller over the panels' real exchange: what is asked, in which
 * channel, what the card holds, and what closing it, a new word or leaving the place does with the request. The card's drawing is
 * `shell.window.ts`'s and the phone's window test's; which lines ask is `send.test.ts`'s.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { DraftState, HostApi } from "../../../app/host-interface.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { Controller } from "../../../app/pages/composer/view/controller.ts";
import { BOT, exchangeRig, fileBytes, PANELS, SERVED, SHOWN, until } from "../panels/rig.ts";

const EMPTY: DraftState = { text: "", files: [], generation: 1, entries: [], window: false };

/** A composer of `SHOWN`, its mention the rig's bot, over the exchange of the rig. */
async function composing(t: TestContext) {
  const r = exchangeRig(t);
  const posted: unknown[] = [];
  const texts: string[] = [];
  const host: HostApi = {
    ...r.host,
    draft: async () => EMPTY,
    async setDraft({ text }) {
      texts.push(text);
      return { kept: true, generation: 1 };
    },
    async sendDraft(argument) {
      posted.push(argument);
      return { is: "sent", entry: "1", generation: 2 };
    },
  };
  const composers = createComposers({
    host,
    frame: (run) => {
      const timer = setImmediate(run);
      return () => clearImmediate(timer);
    },
    world: () => ({ reading: r.reading.snapshot().reading, devices: r.link.get().devices }),
    changes: (listener) => {
      const offReading = r.reading.subscribe(listener);
      const offLink = r.link.subscribe(listener);
      return () => {
        offReading();
        offLink();
      };
    },
    answers: { exchange: () => r.exchange, Card: () => null },
  });
  const controller = composers.of({ channel: SHOWN });
  await controller.load();
  /** The owner writes `text` to the bot and presses Send. */
  const write = async (text: string) => {
    controller.edit({ read: () => ({ text, label: BOT, caret: null, first: text }) });
    await controller.send();
  };
  return { r, composers, controller, write, posted, texts };
}

/** What the card shows, and a view that waits for it, as the drawn card does. */
function drawn(controller: Controller) {
  const card = controller.get().answer;
  assert.ok(card, "a card");
  const off = card.panel.subscribe(() => {});
  return { ...card, held: () => card.panel.snapshot(), off };
}

/** Request `n` answered with `markdown`, and the answer read. */
async function answered(r: ReturnType<typeof exchangeRig>, n: number, markdown: string) {
  r.answers.fetch = [fileBytes(markdown)];
  await r.echo(n);
  r.reply(n, {
    content: { markdown: "", panel: "word" },
    files: [
      {
        blob: new Uint8Array(32).fill(0xb1),
        size: markdown.length,
        type: "application/octet-stream",
        name: "word.md",
      },
    ],
  });
}

test("a word is asked in the Panels channel and nothing is sent to the channel; the card holds the answer and the request goes", async (t) => {
  const { r, controller, write, posted, texts } = await composing(t);
  await write("/status");
  assert.deepEqual(posted, [], "no message of the channel");
  const card = drawn(controller);
  assert.deepEqual([card.bot, card.line], [BOT, "/status"]);
  await r.requests(1);
  assert.deepEqual(r.sent[0], {
    is: "control",
    channel: PANELS,
    bot: BOT,
    files: [],
    panel: "word",
    text: "/status",
    about: { channel: SHOWN },
  });
  // The field is empty, as after a send.
  assert.equal(controller.get().text, "");
  assert.equal(controller.get().label, undefined);
  await answered(r, 0, "**bound** to `work`");
  await until(() => card.held().step === "done", "the answer is read");
  assert.equal(card.held().value, "**bound** to `work`");
  await until(() => r.deleted().has(r.names[0] ?? ""), "the request is deleted");
  assert.equal(r.deleted().size, 3, "the request, its start and the answer");
  await until(() => texts.at(-1) === "", "the main process hears the empty draft");
});

test("a thread's composer asks about its thread", async (t) => {
  const { r, composers } = await composing(t);
  const thread = "06".repeat(32) + "01".repeat(16);
  const root = { device: "06".repeat(32), name: "01".repeat(16) };
  r.deliver(
    r.view(root.device, root.name, "prompt", SHOWN, JSON.stringify({ text: "fix it" }), {
      to: Buffer.from(BOT, "hex"),
    }),
  );
  await until(
    () => r.reading.snapshot().reading.channels.get(SHOWN)?.threads.get(thread)?.root !== undefined,
    "the thread",
  );
  const controller = composers.of({ channel: SHOWN, thread });
  await controller.load();
  controller.edit({ read: () => ({ text: "/memory", caret: null, first: "/memory" }) });
  await controller.send();
  await r.requests(1);
  assert.deepEqual(r.sent[0]?.about, { channel: SHOWN, thread });
  assert.equal(r.sent[0]?.text, "/memory");
});

test("a new word takes the card's place: the old answer goes and the old request is deleted", async (t) => {
  const { r, controller, write } = await composing(t);
  await write("/status");
  const card = drawn(controller);
  await r.requests(1);
  await answered(r, 0, "one");
  await until(() => card.held().value === "one", "the first answer");
  await write("/help");
  assert.equal(controller.get().answer?.line, "/help");
  assert.equal(card.held().value, undefined);
  await r.requests(2);
  assert.equal(r.sent[1]?.text, "/help");
  await write("/guide");
  await r.requests(3);
  await r.echo(1);
  await until(() => r.deleted().has(r.names[1] ?? ""), "the replaced request is deleted");
});

test("closing the card deletes the request a bot that is offline has not answered", async (t) => {
  const { r, controller, write } = await composing(t);
  await write("/status");
  const card = drawn(controller);
  await r.requests(1);
  await r.echo(0);
  assert.equal(card.held().step, "waiting");
  controller.closeAnswer();
  assert.equal(controller.get().answer, undefined);
  await until(() => r.deleted().has(r.names[0] ?? ""), "the request is deleted");
});

test("a composer that shows another place forgets its card; one that moves in the window keeps it", async (t) => {
  const { r, controller, write } = await composing(t);
  const leave = controller.shown();
  await write("/status");
  await r.requests(1);
  await r.echo(0);
  // Moved: the old mount's cleanup and the new mount run in one turn.
  leave();
  const gone = controller.shown();
  await new Promise((done) => setImmediate(done));
  assert.equal(controller.get().answer?.line, "/status");
  gone();
  await new Promise((done) => setImmediate(done));
  assert.equal(controller.get().answer, undefined);
  await until(() => r.deleted().has(r.names[0] ?? ""), "the request is deleted");
});

test("a pairing that ends drops the card with its controller", async (t) => {
  const { r, composers, write } = await composing(t);
  await write("/status");
  await r.requests(1);
  await r.echo(0);
  composers.drop();
  await until(() => r.deleted().has(r.names[0] ?? ""), "the request is deleted");
});

test("a word typed before the bot's profile says it serves it is asked once it does", async (t) => {
  const { r, controller, write } = await composing(t);
  r.profile(["agent"]);
  await write("/status");
  drawn(controller);
  await new Promise((done) => setImmediate(done));
  assert.equal(r.sent.length, 0);
  r.profile(SERVED);
  await r.requests(1);
  assert.equal(r.sent[0]?.text, "/status");
});

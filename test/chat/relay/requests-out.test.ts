import assert from "node:assert/strict";
import { test } from "node:test";
import type { OwnerRequest, ThreadChat } from "../../../src/chat/seam.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { decodeMessage, sealMessage } from "../../../src/protocol/messages.ts";
import type { Out } from "../../../src/protocol/reading.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { fill } from "../../relay/world.ts";
import { botOn, caughtUp, hex, incarnation, provider, rig } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;
type Bot = ReturnType<typeof botOn>;

const HOLD: OwnerRequest = {
  type: "hold",
  requestId: "r-1",
  other: { channel: "c", thread: "t" },
  link: "l",
};

/** The thread of alice's first prompt (sender and name in hex), as the core names it. */
const threadOf = (r: Rig, prompt = fill(100, 16)) => hex(r.alice.first.id) + hex(prompt);

const bodyOf = async (r: Rig, row: RowName) => {
  const held = await r.held();
  return held.messages.filter((m) => rowOf(m) === row);
};
const asked = (chat: ThreadChat, request: OwnerRequest = HOLD, requestId = "r-1") =>
  chat.ask(requestId, request, "A request");

/** A decision of alice's on the request `id` (the message id `ask` returned). */
const reply = (r: Rig, _b: Bot, id: string, answer: unknown) =>
  r.send(
    { ...head("decision"), to: r.botId, re: { device: r.botId, name: Buffer.from(id, "hex") } },
    { answer },
  );
const answer = { type: "hold", send: true };

test(
  "ask writes a request naming the turn of the prompt at work, and the decision reaches the core",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const thread = threadOf(r);
      await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "next", thread });
      await b.until(() => b.messages.length === 1);
      const id = await asked(provider(r, b).thread({ channel: hex(r.channel), thread }));
      await b.until(async () => (await bodyOf(r, "request")).length === 1);
      const [request] = await bodyOf(r, "request");
      const [start] = await bodyOf(r, "started");
      assert.equal(hex(start?.re?.name ?? new Uint8Array()), b.messages[0]?.id.slice(64));
      assert.deepEqual(request?.re, { device: r.botId, name: start?.name });
      assert.equal(hex(request?.name ?? new Uint8Array()), id);
      await reply(r, b, id, answer);
      await b.until(() => b.answers.length === 1);
      assert.deepEqual(b.answers[0], ["r-1", answer]);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("withdraw and rewrite write an outcome naming the request", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    const chat = provider(r, b).thread({ channel: hex(r.channel), thread: threadOf(r) });
    const first = await asked(chat);
    const second = await asked(chat, HOLD, "r-2");
    assert.equal(await chat.withdraw(first), true);
    await chat.rewrite(second, "Done");
    await b.until(async () => (await bodyOf(r, "outcome")).length === 2);
    const edits = await bodyOf(r, "outcome");
    assert.deepEqual(
      edits.map((e) => hex(e.re?.name ?? new Uint8Array())),
      [first, second],
    );
    // A withdrawn request waits no more: a decision on it never reaches the core.
    await reply(r, b, first, answer);
    await caughtUp(r, b);
    assert.deepEqual(b.answers, []);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "a thread's withdrawable notice resolves with its name, which a withdrawal's change names",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const chat = provider(r, b).thread({ channel: hex(r.channel), thread: threadOf(r) });
      const notice = await chat.withdrawableNotice("pardner stops once these background tasks end");
      assert.notEqual(notice, null);
      assert.equal(await chat.withdraw(notice as string), true);
      await b.until(async () => (await bodyOf(r, "change")).length === 1);
      const [text] = await bodyOf(r, "text");
      const [edit] = await bodyOf(r, "change");
      // The id of a text in a thread is the thread's and then its name.
      assert.equal(`${threadOf(r)}${hex(text?.name ?? new Uint8Array())}`, notice);
      assert.equal(`${threadOf(r)}${hex(edit?.re?.name ?? new Uint8Array())}`, notice);
      assert.equal(hex(edit?.re?.device ?? new Uint8Array()), hex(r.botId));
      // The plain notice gives no id: it is not a message the session can take back.
      assert.equal(await chat.notice("a notice that stays"), undefined);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

const TERMINAL: OwnerRequest = { type: "terminal", requestId: "r-1", state: "open" } as never;

test(
  "a terminal's question: ask, answer and the sentence that replaces it come in that order, the sentence its one end",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const chat = provider(r, b).thread({ channel: hex(r.channel), thread: threadOf(r) });
      const id = await asked(chat, TERMINAL);
      await reply(r, b, id, { type: "terminal", go: true });
      await b.until(() => b.answers.length === 1);
      await chat.rewrite(id, "Sent");
      await b.until(async () => (await bodyOf(r, "outcome")).length === 1);
      const rows = (await r.held()).messages.map((m) => rowOf(m));
      assert.deepEqual(
        rows.filter((row) => row === "request" || row === "decision" || row === "outcome"),
        ["request", "decision", "outcome"],
      );
      const [outcome] = await bodyOf(r, "outcome");
      assert.equal(r.body(outcome as never).markdown, "Sent");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

/** The bodies of the outcomes the relay holds, without their thread. */
const ends = async (r: Rig) =>
  (await bodyOf(r, "outcome")).map((m) => {
    const { thread: _thread, ...body } = r.body(m as never);
    return body;
  });

test(
  "a decision the core takes ends its request as answered, and what the core does with it after writes nothing",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const chat = provider(r, b).thread({ channel: hex(r.channel), thread: threadOf(r) });
      const id = await asked(chat);
      await reply(r, b, id, answer);
      await b.until(async () => (await ends(r)).length === 1);
      assert.equal(await chat.withdraw(id), true);
      await chat.keepAnswers(id, [], {});
      await chat.rewrite(id, "Sent");
      // A notice behind them lands after anything they queued.
      await chat.notice("after");
      await b.until(async () => (await bodyOf(r, "text")).length === 1);
      assert.deepEqual(await ends(r), [{ answered: true }]);
      assert.deepEqual(await bodyOf(r, "change"), []);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

for (const taken of [true, false])
  test(
    `a request taken back while the core is handed its decision ends ${taken ? "as answered" : "as withdrawn when the core refuses it"}`,
    DARWIN,
    async () => {
      const r = await rig();
      let chat: ThreadChat;
      let id = "";
      // As the core does: it takes the request's message back before `answer` resolves.
      const b = botOn(r, { taken, answered: async () => void (await chat.withdraw(id)) });
      try {
        b.connection.start();
        await b.rested();
        chat = provider(r, b).thread({ channel: hex(r.channel), thread: threadOf(r) });
        id = await asked(chat);
        await reply(r, b, id, answer);
        await b.until(async () => (await ends(r)).length === 1);
        await chat.notice("after");
        await b.until(async () => (await bodyOf(r, "text")).length === 1);
        assert.deepEqual(await ends(r), [taken ? { answered: true } : { withdrawn: true }]);
      } finally {
        await b.stop();
        await r.stop();
      }
    },
  );

test("a decision the core does not take writes no end", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r, { taken: false });
  try {
    b.connection.start();
    await b.rested();
    const chat = provider(r, b).thread({ channel: hex(r.channel), thread: threadOf(r) });
    const id = await asked(chat);
    await reply(r, b, id, answer);
    await b.until(() => b.answers.length === 1);
    await chat.notice("after");
    await b.until(async () => (await bodyOf(r, "text")).length === 1);
    assert.deepEqual(await ends(r), []);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "after a restart a request left open is withdrawn, and a later decision on it is not handed on",
  DARWIN,
  async () => {
    const r = await rig();
    const first = botOn(r);
    let next: Bot | undefined;
    try {
      first.connection.start();
      await first.rested();
      const id = await asked(
        provider(r, first).thread({ channel: hex(r.channel), thread: threadOf(r) }),
      );
      await first.until(async () => (await bodyOf(r, "request")).length === 1);
      await first.until(() => first.queued().length === 0);
      await first.stop();
      next = botOn(r);
      next.connection.start();
      await next.rested();
      await next.until(async () => (await bodyOf(r, "outcome")).length === 1);
      const [outcome] = await bodyOf(r, "outcome");
      assert.equal(hex(outcome?.re?.name ?? new Uint8Array()), id);
      assert.deepEqual(r.body(outcome as never).withdrawn, true);
      await reply(r, next, id, answer);
      await caughtUp(r, next);
      assert.deepEqual(next.answers, []);
    } finally {
      await next?.stop();
      await r.stop();
    }
  },
);

test(
  "a request or an outcome from another sender leaves what waits unchanged",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const chat = provider(r, b).thread({ channel: hex(r.channel), thread: threadOf(r) });
      const id = await asked(chat);
      await b.until(async () => (await bodyOf(r, "request")).length === 1);
      // No app writes a request, so both messages are handed to the bot's reading
      // as if read in the sequence, sealed under a key it holds.
      const key = fill(1, 32);
      const prompt = { device: r.alice.first.id, name: fill(100, 16) };
      const read = (row: RowName, re: typeof prompt, content: object, name: number) => {
        const signed = sealMessage(
          platform,
          key,
          {
            channel: r.channel,
            counter: 900 + name,
            epoch: fill(2, 32),
            sender: r.alice.first.id,
            run: fill(4, 16),
            incarnation: fill(5, 16),
            time: 1_700_000_000_000,
            ...head(row),
            re,
            name: fill(name, 16),
          },
          { files: [], content: JSON.stringify(content) },
        );
        const decoded = decodeMessage(signed);
        assert.ok(decoded.ok);
        const place = { epoch: fill(2, 32), member: true, key, log: [], length: 0 };
        b.inbound.take({
          do: "message",
          message: decoded.value,
          place,
          position: name,
        } as unknown as Out);
      };
      read("request", prompt, { at: 0, request: { type: "hold" }, title: "x" }, 60);
      read("outcome", { device: r.botId, name: Buffer.from(id, "hex") }, { withdrawn: true }, 61);
      assert.deepEqual(
        [...b.inbound.waiting.values()].map((w) => w.requestId),
        ["r-1"],
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a withdrawal before a restart is read back: a late decision is not handed on",
  DARWIN,
  async () => {
    const r = await rig();
    const first = botOn(r);
    let next: Bot | undefined;
    try {
      first.connection.start();
      await first.rested();
      const chat = provider(r, first).thread({ channel: hex(r.channel), thread: threadOf(r) });
      const id = await asked(chat);
      assert.equal(await chat.withdraw(id), true);
      await first.until(async () => (await bodyOf(r, "outcome")).length === 1);
      await first.until(() => first.queued().length === 0);
      await first.stop();
      next = botOn(r);
      next.connection.start();
      await next.rested();
      await reply(r, next, id, answer);
      await caughtUp(r, next);
      assert.deepEqual(next.answers, []);
    } finally {
      await next?.stop();
      await r.stop();
    }
  },
);

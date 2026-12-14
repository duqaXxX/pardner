/**
 * `Reply.last` and `Reply.overtaken` on the relay (relay reply-last design 3): a reply is last when no row the
 * app draws at the bottom of the thread was placed after its newest one. Each test runs on a real relay and
 * reads the order from what the relay holds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import type {
  OwnerRequest,
  Reply,
  TaskUpdate,
  ThreadChat,
  TurnEndFields,
} from "../../../src/chat/seam.ts";
import { decodeMessage } from "../../../src/protocol/messages.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { botOn, hex, incarnation, rig } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;
type Bot = ReturnType<typeof botOn>;

const provider = (b: Bot, r: Rig) =>
  new RelayProvider(r.botId, b.outbox, b.inbound, platform, b.order, undefined, undefined, b.clock);

const HOLD: OwnerRequest = {
  type: "hold",
  requestId: "r-1",
  other: { channel: "c", thread: "t" },
  link: "l",
};

const line = (over: Partial<TaskUpdate> = {}): TaskUpdate => ({
  id: "toolu_1",
  title: "Bash(ls)",
  status: "in_progress",
  details: null,
  output: null,
  name: "Bash",
  task: false,
  message: false,
  agent: null,
  calls: 0,
  preview: null,
  folded: null,
  startedAt: null,
  ...over,
});

const turnEnd: TurnEndFields = {
  bypass: false,
  planning: false,
  model: null,
  advisor: null,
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
};

/** The bot has read the message `name` (the Outs are told to the tracker as they come). */
const seen = (b: Bot, name: string) =>
  b.until(() => b.outs.some((o) => o.do === "message" && hex(o.message.header.name) === name));

/** Everything of the bot's that is queued has been read back. */
const settled = (b: Bot) => b.until(() => b.queued().length === 0);

/** alice's prompt starts the thread; the bot's first reply for it. */
async function started(r: Rig, b: Bot) {
  const sent = await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "go" });
  await b.until(() => b.messages.length === 1);
  const message = b.messages[0] as (typeof b.messages)[number];
  const chat = provider(b, r).thread(message.ref);
  return { message, chat, reply: chat.openReply(() => {}, message.id), sent };
}

/** alice writes in the thread and the bot reads it. */
async function says(r: Rig, b: Bot, thread: string, body: object = {}, header: object = {}) {
  const sent = await r.send(
    { to: r.botId, incarnation: incarnation(b), ...header },
    { text: "later", thread, ...body },
  );
  await seen(b, sent.name);
  return sent;
}

/** The reply writes a text, held in its buffer until `settle` queues it. */
async function writes(reply: Reply, text = "words") {
  await reply.text(text);
  await reply.settle();
}

/** What the relay holds of the thread, in order: the kind of each message and its `say`. */
async function order(r: Rig) {
  return (await r.held()).messages.map(
    (m) => `${m.kind}${r.body(m).say ? `:${r.body(m).say}` : ""}`,
  );
}

test(
  "a reply that wrote nothing is not last, one that wrote a part is, and another reply's rows overtake it",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { chat, reply, message } = await started(r, b);
      assert.deepEqual([reply.last, reply.overtaken], [false, false]);
      await writes(reply);
      assert.deepEqual([reply.last, reply.overtaken], [true, false]);
      const other = chat.openReply(() => {}, message.id);
      await writes(other);
      assert.deepEqual(
        [reply.last, reply.overtaken],
        [false, true],
        "the other reply wrote below it",
      );
      assert.deepEqual([other.last, other.overtaken], [true, false]);
      await writes(reply);
      assert.deepEqual([reply.last, reply.overtaken], [true, false]);
      assert.deepEqual([other.last, other.overtaken], [false, true]);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "alice's message read after the reply's part makes it not last, and its next part is last again",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await writes(reply);
      await settled(b);
      assert.equal(reply.last, true, "read back, nothing below");
      await says(r, b, message.ref.thread);
      assert.equal(reply.last, false);
      await writes(reply);
      assert.equal(reply.last, true);
      await settled(b);
      assert.equal(reply.last, true, "and it stays so once read back");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a part queued and not yet read back stays last over a message read meanwhile, and the relay places it below",
  DARWIN,
  async () => {
    const r = await rig();
    let gate: Promise<void> | undefined;
    const b = botOn(r, {
      submit: (real) => async (kind, signed, sig) => {
        await gate;
        return real(kind, signed, sig);
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await settled(b);
      let open: () => void = () => {};
      gate = new Promise<void>((resolve) => (open = resolve));
      await writes(reply);
      await says(r, b, message.ref.thread);
      assert.equal(reply.last, true, "the part is queued: it lands below alice's message");
      open();
      await settled(b);
      assert.equal(reply.last, true);
      assert.deepEqual(
        (await order(r)).filter((k) => k === "2" || k === "4").slice(-2),
        ["2", "4"],
        "the relay holds alice's message, then the part",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a notice, a say, a tell, a request card and a file each make the reply not last",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { chat, reply } = await started(r, b);
      const acts: [string, (c: ThreadChat) => Promise<unknown> | undefined][] = [
        ["notice", (c) => c.notice("a notice")],
        ["say", (c) => c.say("a word")],
        ["tell", (c) => c.tell("a word")],
        ["request", (c) => c.ask("r-1", HOLD, "A request")],
        [
          "file",
          (c) => c.share?.({ name: "a.txt", title: "A file", content: Uint8Array.from([1, 2, 3]) }),
        ],
      ];
      for (const [what, act] of acts) {
        await writes(reply);
        assert.equal(reply.last, true, `before the ${what}`);
        await act(chat);
        assert.equal(reply.last, false, `after the ${what}`);
      }
      await settled(b);
      assert.equal(reply.last, false, "read back, still below");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a line edit, a title, a next hint and an image are no row: the reply stays last",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { reply, message } = await started(r, b);
      const p = provider(b, r);
      await reply.task(line());
      assert.equal(reply.last, true, "a line's text is a row");
      await reply.task(line({ status: "complete" }));
      await p.titleThread(message.ref, "A title");
      await p.thread(message.ref).suggestNext?.("what next");
      const image = { mediaType: "image/png", data: Uint8Array.from([137, 80, 78, 71]) };
      await reply.image?.("toolu_1", [image]);
      await b.until(async () => (await order(r)).includes("1:image"));
      assert.equal(reply.last, true);
      await settled(b);
      assert.equal(reply.last, true);
      // And with alice's message below, an edit of the line does not bring the reply back to the bottom.
      await says(r, b, message.ref.thread);
      await reply.task(line({ status: "error", output: "failed" }));
      assert.equal(reply.last, false);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "another sender's text or prompt counts, its title, its lines and a click do not",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      const thread = message.ref.thread;
      const text = async (body: object) => {
        // The bot's own row is read back first, so another sender's row lands below it.
        await settled(b);
        const sent = await r.send({ kind: 1 }, { thread, ...body });
        await seen(b, sent.name);
      };
      await writes(reply);
      await text({ say: "title", markdown: "A title" });
      await text({ say: "task", markdown: "another bot's line" });
      await says(r, b, thread, { text: "/open a.txt", open: true });
      assert.equal(reply.last, true, "a title, another bot's line and a click are not rows");
      // The app draws another sender's turn-end message as a message, even with no text, under the older word
      // `footer` and the new one.
      await text({ say: "footer", markdown: "" });
      assert.equal(reply.last, false, "another sender's message with the older word is drawn");
      await writes(reply);
      await text({ say: "turn-end", markdown: "" });
      assert.equal(reply.last, false, "another sender's turn-end message is drawn");
      await writes(reply);
      await text({ say: "say", markdown: "a member writes" });
      assert.equal(reply.last, false, "a text of another sender is");
      await writes(reply);
      assert.equal(reply.last, true);
      await text({ markdown: "a text with no say" });
      assert.equal(reply.last, false, "a text with no say is drawn too");
      await writes(reply);
      await settled(b);
      await says(r, b, thread);
      assert.equal(reply.last, false, "a prompt is");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a message of another thread changes nothing here", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    const { reply } = await started(r, b);
    await writes(reply);
    // A top-level prompt opens a thread of its own.
    const sent = await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "elsewhere" });
    await seen(b, sent.name);
    assert.equal(reply.last, true);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "a restart: the replayed history leaves a new reply last after its first row, and not before",
  DARWIN,
  async () => {
    const r = await rig();
    const first = botOn(r);
    let next: Bot | undefined;
    try {
      first.connection.start();
      await first.rested();
      const { message, reply } = await started(r, first);
      await writes(reply);
      await says(r, first, message.ref.thread);
      await settled(first);
      await first.stop();
      next = botOn(r);
      next.connection.start();
      await next.rested();
      const again = provider(next, r)
        .thread(message.ref)
        .openReply(() => {}, message.id);
      assert.equal(again.last, false, "no row of this process yet");
      await writes(again);
      assert.equal(again.last, true);
      // Its row is read back before alice writes: a row of hers read while the bot's is still on
      // its way lands above it, and leaves the reply last.
      await settled(next);
      await says(r, next, message.ref.thread);
      assert.equal(again.last, false);
    } finally {
      await next?.stop();
      await r.stop();
    }
  },
);

test("a changed incarnation leaves no reply last until its next row", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    const { reply } = await started(r, b);
    await writes(reply);
    await settled(b);
    assert.equal(reply.last, true);
    b.order.take({
      do: "incarnation",
      incarnation: new Uint8Array(16),
      first: false,
      changed: true,
    });
    assert.equal(reply.last, false);
    await writes(reply);
    assert.equal(reply.last, true);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "reply A closing out with its answer leaves reply B, which wrote after it, last",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { chat, message, reply } = await started(r, b);
      await writes(reply);
      await says(r, b, message.ref.thread);
      await b.until(() => b.messages.length === 2);
      const other = chat.openReply(() => {}, b.messages[1]?.id);
      await writes(other);
      await reply.closeOut();
      message.handled?.(true);
      await b.until(async () => (await order(r)).includes("5"));
      await settled(b);
      assert.equal(other.last, true, "the answer's text is drawn inside the reply's own parts");
      assert.equal(reply.last, false);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a row the outbox dropped after it was queued is forgotten at rest: its reply is not last",
  DARWIN,
  async () => {
    const r = await rig();
    let refuse = false;
    let gate: Promise<void> | undefined;
    const b = botOn(r, {
      submit: (real) => async (kind, signed, sig) => {
        const header = decodeMessage(signed);
        if (!refuse || !header.ok || header.value.header.kind !== 4) return real(kind, signed, sig);
        await gate;
        return 8;
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await settled(b);
      refuse = true;
      let open: () => void = () => {};
      gate = new Promise<void>((resolve) => (open = resolve));
      await writes(reply);
      assert.equal(reply.last, true, "queued, not yet refused");
      open();
      await b.until(async () => (await reply.settle()) === false);
      // A later message makes the reading rest again.
      await says(r, b, message.ref.thread);
      await b.until(() => reply.last === false);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a row the relay refuses at the submit, with no rest after it, is no tail: its reply is not last",
  DARWIN,
  async () => {
    const r = await rig();
    let gate: Promise<void> | undefined;
    let refuse = false;
    const b = botOn(r, {
      submit: (real) => async (kind, signed, sig) => {
        const header = decodeMessage(signed);
        if (!refuse || !header.ok || header.value.header.kind !== 4) return real(kind, signed, sig);
        await gate;
        return 8; // too large: the item is dropped, and nothing is read afterwards
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await settled(b);
      let open: () => void = () => {};
      gate = new Promise<void>((resolve) => (open = resolve));
      refuse = true;
      await writes(reply);
      await says(r, b, message.ref.thread);
      assert.equal(reply.last, true, "the part is queued: it would land below alice's message");
      await b.until(() => b.outs.at(-1)?.do === "rest"); // the reading rests after alice's message
      const rests = b.outs.filter((o) => o.do === "rest").length;
      open();
      // The wait ends when the outbox drops the item, before the reading can rest again.
      assert.equal(await reply.waitLanded(), false);
      assert.equal(b.outs.filter((o) => o.do === "rest").length, rests, "no rest followed yet");
      assert.equal(reply.last, false, "the part was refused: alice's message is the newest row");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a row the outbox refuses at the queue is no tail: its reply is not last",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await writes(reply);
      assert.equal(reply.last, true);
      // The same reply through an outbox that refuses its parts, lines and turn-end messages.
      const refusing = new Proxy(b.outbox, {
        get: (target, key) => {
          if (key === "queue") return () => Promise.resolve(false);
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const through = new RelayProvider(
        r.botId,
        refusing,
        b.inbound,
        platform,
        b.order,
        undefined,
        undefined,
        b.clock,
      );
      const refused = through.thread(message.ref).openReply(() => {}, message.id);
      await writes(refused);
      assert.equal(refused.last, false, "a part it queued and was refused");
      assert.equal(reply.last, false, "and the reply before it is no longer the tail");
      await refused.task(line());
      assert.equal(refused.last, false, "a line refused");
      assert.equal(await refused.showTurnEnd(turnEnd), false);
      assert.equal(refused.last, false, "a turn-end message refused");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "an answer Inbound writes itself, after the reply's newest row, makes the reply not last",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await writes(reply);
      // A prompt with a file the rules refuse: its answer is written when the core asks for its content.
      const sent = await r.send(
        { to: r.botId, incarnation: incarnation(b) },
        { text: "see", thread: message.ref.thread },
        [{ bytes: Buffer.from("MZ"), type: "application/x-msdownload", name: "bad.exe" }],
      );
      await seen(b, sent.name);
      await b.until(() => b.messages.length === 2);
      await writes(reply);
      assert.equal(reply.last, true, "written after alice's prompt");
      assert.equal(await b.messages[1]?.content(), null);
      assert.equal(reply.last, false, "the refusal is an answer below it");
      await settled(b);
      assert.equal(reply.last, false);
      assert.ok((await order(r)).includes("5"));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a turn-end message read back is named: another member's text then ends the reply's lastness",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await writes(reply);
      assert.equal(await reply.waitLanded(), true);
      assert.equal(await reply.showTurnEnd(turnEnd), true);
      assert.equal(reply.last, true, "the turn-end message is the reply's own row");
      await settled(b);
      assert.equal(reply.last, true);
      const sent = await r.send(
        { kind: 1 },
        { thread: message.ref.thread, say: "say", markdown: "hi" },
      );
      await seen(b, sent.name);
      assert.equal(reply.last, false, "the turn-end message was matched on read-back");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a turn-end message with no work is written but is no row of the app's: it does not make the reply last",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const { message, reply } = await started(r, b);
      await writes(reply);
      assert.equal(await reply.waitLanded(), true);
      await says(r, b, message.ref.thread);
      assert.equal(reply.last, false);
      assert.equal(await reply.showTurnEnd({ ...turnEnd, work: null }), true);
      await settled(b);
      assert.equal(
        reply.last,
        false,
        "the turn-end message has no text: the app draws nothing for it",
      );
      assert.ok((await order(r)).includes("1:turn-end"), "and the relay holds it");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a closed thread forgets its tail", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    const { chat, reply } = await started(r, b);
    await writes(reply);
    assert.equal(reply.last, true);
    await chat.close();
    assert.equal(reply.last, false);
  } finally {
    await b.stop();
    await r.stop();
  }
});

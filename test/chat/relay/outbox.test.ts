/**
 * What the bot sends (design 3.6) against a real relay in a child process: a message built and sent in
 * an open epoch, the epochs the bot starts, the relay's results, and a restart that sends the stored
 * bytes again. The bot's connection and reading are the real ones; a test that needs an answer the
 * relay never gives replaces `submit` alone.
 */
import assert from "node:assert/strict";
import { createServer, connect as tcp } from "node:net";
import { test } from "node:test";
import { type Clock, Connection } from "../../../src/chat/relay/connection.ts";
import { Outbox } from "../../../src/chat/relay/outbox.ts";
import { botPlatform, loadPairing } from "../../../src/chat/relay/pairing.ts";
import { identityOf, Store } from "../../../src/chat/relay/store.ts";
import { bytesEqual } from "../../../src/protocol/bytes.ts";
import {
  checkDeviceEntry,
  decodeDeviceEntry,
  encodeDeviceEntry,
  idKey,
  type LoggedEntry,
} from "../../../src/protocol/device-log.ts";
import { decodeEpochEntry, type LoggedEpoch } from "../../../src/protocol/epochs.ts";
import { readingSealInfo, sealSecret } from "../../../src/protocol/generations.ts";
import { deviceId, signedId } from "../../../src/protocol/ids.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import {
  checkMemberEntry,
  type LoggedMember,
  spaceNonce,
} from "../../../src/protocol/member-log.ts";
import { decodeMessage } from "../../../src/protocol/messages.ts";
import { DELETION_TYPE, deletionItem, Run } from "../../../src/protocol/outbox.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import type { Out } from "../../../src/protocol/reading.ts";
import type { Sequence } from "../../../src/relay/sequence.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import {
  addBody,
  epochEntry,
  fill,
  keyed,
  memberEntry,
  person,
  signedBy,
} from "../../relay/world.ts";
import { dial } from "../../support/scripted-device/link.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { pair } from "./pair.ts";

const hex = (b: Bytes) => Buffer.from(b).toString("hex");
type Submit = (kind: 2 | 3 | 4 | 6, signed: Bytes, sig: Bytes) => Promise<number | undefined>;
const text = { ...head("text"), content: JSON.stringify({ markdown: "hi" }) };

let counter = 0;
/** A relay, alice with the bot added and a channel with its first epoch sealed to both. */
async function rig() {
  const tag = `send${++counter}`;
  const relay = new RelayProcess();
  const target = await relay.open();
  const alice = person(keyed("app", `${tag}-app`), keyed("app", `${tag}-sheet`));
  const dir = tempDirSync("pardner-test-chat-");
  const bot = await pair(dir, alice.id, target.relay);
  const log: LoggedEntry[] = [];
  const members: LoggedMember[] = [];
  const epochs: LoggedEpoch[] = [];
  const as = async <T>(use: (link: Awaited<ReturnType<typeof dial>>) => Promise<T>) => {
    const link = await dial(platform, target.port, target.relay);
    link.enrol(target.secret as Bytes, alice.genesis);
    assert.equal(
      (await link.proveActive(alice.id, alice.first.id, alice.first.sign)).type,
      "served",
    );
    try {
      return await use(link);
    } finally {
      link.close();
    }
  };
  const put = async (kind: 1 | 2 | 3, e: { signed: Bytes; sig: Bytes }) => {
    const answer = await as((link) => link.submit(kind, e));
    assert.deepEqual(answer, { type: "result", request: 1, code: 0 });
  };
  const genesis = checkDeviceEntry(platform, [], alice.genesis.signed, alice.genesis.sig);
  assert.ok(genesis.ok);
  log.push(genesis.value);
  const device = async (body: Record<string, unknown>, e = alice.entry(log, body)) => {
    await put(1, e);
    const v = checkDeviceEntry(platform, log, e.signed, e.sig);
    assert.ok(v.ok);
    log.push(v.value);
  };
  await device({ kind: "add", device: bot.device, proof: bot.proof });
  const create = memberEntry(alice, [], { kind: "create", nonce: fill(3, 16) });
  await put(2, create);
  const channel = signedId(platform, create.signed);
  const m = checkMemberEntry(platform, [], create.signed, create.sig, log);
  assert.ok(m.ok);
  members.push(m.value);
  /** alice's next epoch at the heads she holds. */
  const epoch = async () => {
    const seq = {
      channels: new Map([[idKey(channel), { members, epochs }]]),
      devices: new Map([[idKey(alice.id), log]]),
    } as unknown as Sequence;
    const e = epochEntry(seq, channel, { person: alice, device: alice.first }, [alice]);
    await put(3, e);
    epochs.push({ entry: e.entry, id: signedId(platform, e.signed) });
  };
  await epoch();
  // The person's space exists from setup (personal space design 3): a bot that found none would make one.
  const home = memberEntry(alice, [], { kind: "create", nonce: spaceNonce(platform, alice.id) });
  await put(2, home);
  const space = checkMemberEntry(platform, [], home.signed, home.sig, log);
  assert.ok(space.ok);
  const homeEpoch = epochEntry(
    {
      channels: new Map([
        [idKey(signedId(platform, home.signed)), { members: [space.value], epochs: [] }],
      ]),
      devices: new Map([[idKey(alice.id), log]]),
    } as unknown as Sequence,
    signedId(platform, home.signed),
    { person: alice, device: alice.first },
    [alice],
  );
  await put(3, homeEpoch);
  return {
    relay,
    dir,
    channel,
    space: signedId(platform, home.signed),
    alice,
    port: target.port,
    epoch,
    /** alice adds a device of her own and renews her reading key, which closes the epoch; the device comes back. */
    close: async () => {
      const more = keyed("app", `${tag}-more`);
      await device({ ...addBody(alice, more) });
      await device({ kind: "renew" });
      return more;
    },
    /** A new reading key of alice's whose seal to the bot alone holds another secret, as a stolen device can write. */
    sealBotWrong: async () => {
      const read = decodeDeviceEntry(alice.entry(log, { kind: "renew" }).signed);
      assert.ok(read.ok && read.value.kind === "renew");
      const made = read.value;
      const to = deviceId(platform, bot.device);
      const wrong = sealSecret(
        platform,
        bot.device,
        readingSealInfo(made, to),
        platform.random(32),
      );
      assert.ok(wrong.ok);
      made.reading.seals = made.reading.seals.map((x) =>
        bytesEqual(x.to, to) ? { to, ...wrong.value } : x,
      );
      await device({}, signedBy(alice.first, encodeDeviceEntry(made)));
    },
    /** alice removes `device` from her log. */
    remove: (other: { id: Bytes }) => device({ kind: "remove", device: other.id }),
    /** What the relay holds, decoded: the epoch entries and the bot's messages. */
    async held() {
      const pass = await as((link) => link.read(0));
      assert.equal(pass.type, "pass");
      const items = (pass as { items: { kind: number; signed: Bytes }[] }).items;
      return {
        // The conversation channel's: the space beside it has epochs of its own.
        epochs: items
          .filter((i) => {
            const d = decodeEpochEntry(i.signed);
            return i.kind === 3 && d.ok && bytesEqual(d.value.channel, channel);
          })
          .map((i) => signedId(platform, i.signed)),
        messages: items
          .filter((i) => i.kind === 4)
          .map((i) => {
            const d = decodeMessage(i.signed);
            assert.ok(d.ok);
            return { ...d.value.header, signed: i.signed };
          }),
      };
    },
    stop: () => relay.act("stop", { op: "act", line: 0 }),
  };
}

/** A bot on `dir`; `submit` wraps the connection's, and `now` is the outbox platform's clock. */
function botOn(
  r: Awaited<ReturnType<typeof rig>>,
  over: {
    submit?: (real: Submit) => Submit;
    now?: () => number;
    port?: number;
    clock?: Clock;
  } = {},
) {
  const pairing = loadPairing(r.dir);
  const held = botPlatform(r.dir);
  const store = Store.open(r.dir, identityOf(held, pairing.device, pairing.relay));
  const lines: string[] = [];
  const outs: Out[] = [];
  const connection: Connection = new Connection({
    address: () => ({ host: "127.0.0.1", port: over.port ?? r.port }),
    ...(over.clock ? { clock: over.clock } : {}),
    pairing,
    platform: held,
    store,
    log: (l) => lines.push(l),
    on: (out) => {
      outs.push(out);
      outbox.take(out);
    },
  });
  const real: Submit = (k, s, g) => connection.submit(k, s, g);
  const outbox: Outbox = new Outbox({
    hosts: "GitHub",
    platform: over.now ? { ...held, now: over.now } : held,
    pairing,
    store,
    reading: connection.reading,
    run: new Run(held),
    submit: over.submit?.(real) ?? real,
    put: (id, bytes) => connection.putBlob(id, bytes),
    log: (l) => lines.push(l),
  });
  const until = async (done: () => boolean | Promise<boolean>) => {
    for (
      const end = Date.now() + 20_000;
      !(await done());
      await new Promise((s) => setTimeout(s, 25))
    )
      assert.ok(Date.now() < end, `waited for what never came: ${lines.join(" | ")}`);
  };
  const queued = () => store.saved.outboxes.get(hex(r.channel)) ?? [];
  return {
    connection,
    outbox,
    store,
    self: deviceId(held, pairing.device),
    lines,
    outs,
    until,
    queued,
    rested: () => until(() => outs.some((o) => o.do === "rest")),
    async stop() {
      await connection.stop();
      held.erase();
    },
  };
}

test(
  "a message is built and sent in the open epoch and leaves the outbox when read back",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      // Nothing is sent before the reading is at rest: `submit` has no connection to use.
      assert.equal(await b.connection.submit(4, new Uint8Array(1), new Uint8Array(64)), undefined);
      assert.equal(await b.outbox.queue(r.channel, text), true);
      assert.equal(b.queued().length, 1);
      b.connection.start();
      await b.until(() => b.queued().length === 0);
      const held = await r.held();
      assert.equal(held.messages.length, 1);
      assert.deepEqual(held.messages[0]?.epoch, held.epochs[0]);
      assert.equal(held.messages[0]?.counter, 1);
      assert.deepEqual(
        b.lines.filter((l) => !l.startsWith("relay: read") && !l.includes("incarnation")),
        [],
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a queued message is in the store's saved outboxes before the call is awaited (the seam's ordering, #69)",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      const queued = b.outbox.queue(r.channel, text);
      assert.equal(b.queued().length, 1);
      assert.equal(await queued, true);
      assert.equal(b.queued().length, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "C13: a closed channel gets no build; the bot starts the next epoch and sends in it",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      await r.close(); // alice adds a device of her own, and starts no epoch
      await b.until(
        () => b.connection.reading.sendable && b.connection.reading.devices.length === 3,
      );
      await b.outbox.queue(r.channel, text);
      await b.until(() => b.queued().length === 0);
      const held = await r.held();
      assert.equal(held.epochs.length, 2);
      assert.deepEqual(
        held.messages[0]?.epoch,
        held.epochs[1],
        "built in the epoch the bot started",
      );
      assert.ok(b.lines.includes("relay: an epoch was started (closed)"));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a bot whose seal does not open says it holds no reading key and starts no epoch (keys design 4 and 5)",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      await r.sealBotWrong();
      await b.until(async () => b.lines.some((line) => line.includes("holds no reading key")));
      assert.equal((await r.held()).epochs.length, 1);
      assert.equal(b.lines.includes("relay: an epoch was started (closed)"), false);
      await r.close(); // the next good generation
      await b.until(async () => (await r.held()).epochs.length === 2);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a closed channel with nothing queued gets a new epoch at rest", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    await r.close();
    await b.until(async () => (await r.held()).epochs.length === 2);
    assert.ok(b.lines.includes("relay: an epoch was started (closed)"));
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "the bot answers in an epoch the app started, and starts none of its own",
  DARWIN,
  async () => {
    const r = await rig();
    let gate: Promise<void> | undefined;
    const b = botOn(r, {
      // The app's epoch reaches the relay before the bot's own start is sent: the bot's is refused at its position.
      submit: (real) => async (kind, signed, sig) => {
        const entry = kind === 3 ? decodeEpochEntry(signed) : undefined;
        if (entry?.ok && bytesEqual(entry.value.channel, r.channel) && !gate) gate = r.epoch();
        await gate;
        return real(kind, signed, sig);
      },
    });
    try {
      b.connection.start();
      await b.rested();
      await r.close();
      await b.until(async () => (await r.held()).epochs.length === 2);
      await b.outbox.queue(r.channel, text);
      await b.until(() => b.queued().length === 0);
      const held = await r.held();
      assert.equal(held.epochs.length, 2, "the app's epoch is the only one");
      assert.deepEqual(
        held.messages[0]?.epoch,
        held.epochs[1],
        "built in the epoch the app started",
      );
      // The one epoch the bot starts is the space's: the app started the conversation channel's.
      assert.equal(b.lines.filter((l) => l.startsWith("relay: an epoch was started")).length, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("an epoch keeps its key whatever its age", DARWIN, async () => {
  const r = await rig();
  let now = 1_700_000_000_000;
  const b = botOn(r, { now: () => now });
  try {
    b.connection.start();
    await b.rested();
    await b.outbox.queue(r.channel, text);
    await b.until(() => b.queued().length === 0);
    now += 400 * 24 * 60 * 60 * 1000;
    await b.outbox.queue(r.channel, text);
    await b.until(() => b.queued().length === 0);
    const held = await r.held();
    assert.equal(held.epochs.length, 1);
    assert.deepEqual(held.messages[1]?.epoch, held.epochs[0]);
  } finally {
    await b.stop();
    await r.stop();
  }
});

for (const [name, change] of [
  ["ended (4)", (r: Awaited<ReturnType<typeof rig>>) => r.epoch()],
  ["closed (3)", (r: Awaited<ReturnType<typeof rig>>) => r.close()],
] as const) {
  test(
    `result ${name}: the message is built again in the next epoch with a counter of its own`,
    DARWIN,
    async () => {
      const r = await rig();
      const built: Bytes[] = [];
      let once = true;
      const b = botOn(r, {
        submit: (real) => async (k, s, g) => {
          if (k === 4) built.push(s);
          if (once && k === 4) {
            once = false;
            await change(r); // the relay moves before the bot's message reaches it
          }
          return real(k, s, g);
        },
      });
      try {
        b.connection.start();
        await b.rested();
        await b.outbox.queue(r.channel, text);
        await b.until(() => b.queued().length === 0);
        const held = await r.held();
        assert.equal(held.messages.length, 1, "the first build was never accepted");
        assert.ok(built.length >= 2, "built again");
        assert.notDeepEqual(built[0], built.at(-1));
        const seen = built.map((s) => {
          const d = decodeMessage(s);
          assert.ok(d.ok);
          return `${hex(d.value.header.epoch)}|${d.value.header.counter}`;
        });
        assert.equal(new Set(seen).size, seen.length, "no epoch and counter twice");
      } finally {
        await b.stop();
        await r.stop();
      }
    },
  );
}

test(
  "what the sender may not write, or the channel does not take, is not queued: the channel goes on",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      const self = deviceId(platform, loadPairing(r.dir).device);
      const content = JSON.stringify({ text: "p" });
      const prompt = { ...head("prompt"), to: self, content }; // a prompt is an app's
      assert.equal(await b.outbox.queue(r.channel, prompt), false);
      assert.equal(await b.outbox.queue(r.space, text), false); // a conversation's row, in the space
      assert.equal(await b.outbox.queue(r.channel, text), true);
      await b.until(() => b.queued().length === 0);
      assert.equal((await r.held()).messages.length, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "result 1: the message leaves the outbox and the channel goes on, with no fault",
  DARWIN,
  async () => {
    const r = await rig();
    let first = true;
    const b = botOn(r, {
      submit: (real) => async (k, s, g) => {
        if (k === 4 && first) {
          first = false;
          return 1;
        }
        return real(k, s, g);
      },
    });
    try {
      b.connection.start();
      await b.rested();
      await b.outbox.queue(r.channel, text);
      await b.outbox.queue(r.channel, text);
      await b.until(() => b.queued().length === 0);
      assert.equal((await r.held()).messages.length, 1);
      assert.ok(
        b.lines.includes("relay: a message was refused, not delivered"),
        b.lines.join(" | "),
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a refused item that ends a turn is followed by a short `ended: failed`, and that one refused is only logged",
  DARWIN,
  async () => {
    const r = await rig();
    const sent: { name: string; content: string }[] = [];
    const b = botOn(r, {
      submit: (real) => async (k, s, g) => {
        if (k !== 4) return real(k, s, g);
        const item = b.queued()[0];
        sent.push({ name: hex(item?.name as Bytes), content: item?.content as string });
        return 1;
      },
    });
    try {
      b.connection.start();
      await b.rested();
      const re = { device: b.self, name: fill(8, 16) };
      // Of a thread that holds no session, which the short ending says too.
      const content = JSON.stringify({ texts: ["x"], session: false });
      await b.outbox.queue(r.channel, { ...head("closing"), re, content });
      await b.until(() => b.queued().length === 0);
      assert.deepEqual(
        sent.map((i) => i.content),
        [content, '{"ended":"failed","session":false}'],
      );
      assert.notEqual(sent[0]?.name, sent[1]?.name);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "messages rule 8: a new key the relay refuses: what waits for it is not delivered and never sent by itself, a deletion still goes, and the next connection asks again",
  DARWIN,
  async () => {
    const r = await rig();
    let refuse = false;
    let asked = 0;
    let deletions = 0;
    const b = botOn(r, {
      submit: (real) => async (k, s, g) => {
        if (k === 6) {
          deletions++;
          return 0;
        }
        const epoch = k === 3 ? decodeEpochEntry(s) : undefined;
        if (!refuse || !epoch?.ok || !bytesEqual(epoch.value.channel, r.channel))
          return real(k, s, g);
        asked++;
        return 1;
      },
    });
    try {
      b.connection.start();
      await b.rested();
      refuse = true;
      await r.close(); // a renewed reading key closes the epoch: the channel needs a new one
      await b.until(() => asked === 1);
      const deletion = deletionItem(fill(9, 16), new Uint8Array([1]), new Uint8Array([2]));
      await b.store.change((s) => s.outboxes.set(hex(r.channel), [deletion]));
      const re = { device: b.self, name: fill(8, 16) };
      await b.outbox.queue(r.channel, text);
      await b.outbox.queue(r.channel, {
        ...head("closing"),
        re,
        content: JSON.stringify({ texts: ["x"] }),
      });
      await b.until(() => b.queued().every((i) => i.type === DELETION_TYPE) && deletions > 0);
      refuse = false;
      await b.outbox.queue(r.channel, text); // the same connection: not asked again
      await b.until(() => b.queued().every((i) => i.type === DELETION_TYPE));
      assert.equal(asked, 1);
      assert.deepEqual((await r.held()).messages, []);
      assert.equal(
        b.lines.filter((l) => /epoch entry was refused \(1\), what waits/.test(l)).length,
        1,
        b.lines.join(" | "),
      );
      const incarnation = b.store.saved.incarnation as Bytes;
      b.outbox.take({ do: "incarnation", incarnation, first: false, changed: false });
      await b.outbox.queue(r.channel, text);
      await b.until(async () => (await r.held()).messages.length === 1);
      await b.until(() => b.queued().every((i) => i.type === DELETION_TYPE));
      assert.equal((await r.held()).messages.length, 1, "nothing of before is sent");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("result 8: not delivered, and the next message goes", DARWIN, async () => {
  const r = await rig();
  let first = true;
  const b = botOn(r, {
    submit: (real) => async (k, s, g) => {
      if (k === 4 && first) {
        first = false;
        return 8;
      }
      return real(k, s, g);
    },
  });
  try {
    b.connection.start();
    await b.rested();
    await b.outbox.queue(r.channel, text);
    await b.outbox.queue(r.channel, text);
    await b.until(() => b.queued().length === 0);
    assert.equal((await r.held()).messages.length, 1);
    assert.ok(b.lines.includes("relay: a message was too large, not delivered"));
  } finally {
    await b.stop();
    await r.stop();
  }
});

test("`flushed` resolves once the relay took what was queued, and no sooner", DARWIN, async () => {
  const r = await rig();
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let asked = false;
  let taken = false;
  const b = botOn(r, {
    submit: (real) => async (k, s, g) => {
      if (k !== 4) return real(k, s, g);
      asked = true;
      await gate;
      const code = await real(k, s, g);
      taken = code === 0;
      return code;
    },
  });
  try {
    b.connection.start();
    await b.rested();
    await b.outbox.flushed(new AbortController().signal); // nothing is queued: nothing to wait for
    await b.outbox.queue(r.channel, text);
    let done = false;
    const flushed = b.outbox.flushed(new AbortController().signal).then(() => {
      done = true;
    });
    await b.until(() => asked);
    assert.equal(done, false, "the relay has not answered");
    open();
    await flushed;
    assert.equal(taken, true);
    assert.equal((await r.held()).messages.length, 1);
  } finally {
    open();
    await b.stop();
    await r.stop();
  }
});

test(
  "`flushed` ends at its signal, and at a stop, when the relay takes nothing",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      await b.outbox.queue(r.channel, text); // never connected: nothing is sent
      const limit = new AbortController();
      const aborted = b.outbox.flushed(limit.signal);
      limit.abort();
      await aborted;
      await b.outbox.flushed(limit.signal); // a signal that had aborted already
      const stopped = b.outbox.flushed(new AbortController().signal);
      b.outbox.release();
      await stopped;
      await b.outbox.flushed(new AbortController().signal); // and after the stop
      assert.equal(b.queued().length, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "C6: a restart sends the stored bytes again, identical, and builds nothing new",
  DARWIN,
  async () => {
    const r = await rig();
    const sent: Bytes[] = [];
    const first = botOn(r, {
      submit: () => async (_k, s) => {
        sent.push(s);
        return undefined;
      },
    });
    first.connection.start();
    await first.rested();
    await first.outbox.queue(r.channel, text);
    await first.until(() => sent.length === 1);
    await first.stop();
    assert.equal((await r.held()).messages.length, 0);
    const second = botOn(r);
    try {
      assert.equal(second.queued()[0]?.built?.signed.length, sent[0]?.length);
      second.connection.start();
      await second.until(() => second.queued().length === 0);
      const held = await r.held();
      assert.equal(held.messages.length, 1);
      assert.deepEqual(held.messages[0]?.signed, sent[0], "the bytes built once");
    } finally {
      await second.stop();
      await r.stop();
    }
  },
);

test("a start in the outbox is dropped when the bot starts again", DARWIN, async () => {
  const r = await rig();
  const first = botOn(r);
  try {
    await first.outbox.queue(r.channel, {
      ...head("started"),
      re: { device: fill(1), name: fill(2, 16) },
      content: "{}",
    });
    await first.outbox.queue(r.channel, text);
    assert.equal(first.queued().length, 2);
    const again = botOn(r);
    assert.deepEqual(
      again.queued().map((i) => rowOf(i)),
      ["text"],
    );
    await again.stop();
  } finally {
    await first.stop();
    await r.stop();
  }
});

test(
  "a message is sent only after a write of the store holds its built bytes",
  DARWIN,
  async () => {
    const r = await rig();
    let sent = 0;
    const b = botOn(r, {
      submit: () => async () => {
        sent++;
        return undefined;
      },
    });
    const { store } = b;
    const real = store.change.bind(store);
    let failed = 0;
    (store as unknown as { change: typeof store.change }).change = async (edit) => {
      const draft = structuredClone(store.saved);
      edit(draft, { append: () => {}, decide: () => {} });
      if ((draft.outboxes.get(hex(r.channel)) ?? []).some((i) => i.built) && failed === 0) {
        failed++;
        await real(edit); // the memory holds the change, the disk does not
        throw new Error("simulated: the write failed");
      }
      return real(edit);
    };
    try {
      b.connection.start();
      await b.rested();
      await b.outbox.queue(r.channel, text);
      await b.until(() => b.lines.some((l) => l.startsWith("relay: sending stopped")));
      assert.equal(sent, 0, "nothing was sent after the failed write");
      b.outbox.pump(); // the next rest: the bytes are in memory, the write is made again first
      await b.until(() => sent === 1);
      assert.equal(failed, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a draft over the frame limit is not delivered", DARWIN, async () => {
  const r = await rig();
  const b = botOn(r);
  try {
    b.connection.start();
    await b.rested();
    await b.outbox.queue(r.channel, { ...head("text"), content: "x".repeat(2_000_000) });
    await b.outbox.queue(r.channel, text);
    await b.until(() => b.queued().length === 0);
    assert.equal((await r.held()).messages.length, 1);
    assert.ok(b.lines.includes("relay: a message was too large, not delivered"));
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "result 1 on a rule of the draft alone (`re`) is not delivered and no fault",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      // An answer names its own sender in `re`; this one names another device.
      await b.outbox.queue(r.channel, {
        ...head("piece"),
        re: { device: fill(7), name: fill(8, 16) },
        content: JSON.stringify({ at: 0, markdown: "x" }),
      });
      await b.outbox.queue(r.channel, text);
      await b.until(() => b.queued().length === 0);
      assert.equal((await r.held()).messages.length, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a submit with no answer within 30 s is a drop: sent again, read back after the next rest",
  DARWIN,
  async () => {
    const r = await rig();
    const hop = createServer((client) => {
      const up = tcp(r.port, "127.0.0.1");
      for (const x of [client, up]) x.on("error", () => {});
      client.on("data", (d) => up.write(d));
      client.on("close", () => up.destroy());
      up.on("close", () => client.destroy());
      up.on("data", (d) => {
        if (!mute) client.write(d);
      });
    });
    let mute = false;
    await new Promise<void>((resolve) => hop.listen(0, "127.0.0.1", () => resolve()));
    const timers = new Set<{ ms: number; resolve: (late: boolean) => void }>();
    const clock: Clock = {
      now: () => 0,
      wait: async (_ms, signal) => !signal.aborted,
      idle: (ms, signal) =>
        new Promise((resolve) => {
          if (signal.aborted) return resolve(false);
          const t = { ms, resolve };
          timers.add(t);
          signal.addEventListener(
            "abort",
            () => {
              timers.delete(t);
              resolve(false);
            },
            { once: true },
          );
        }),
    };
    const b = botOn(r, { port: (hop.address() as { port: number }).port, clock });
    try {
      b.connection.start();
      await b.rested();
      mute = true; // the relay's answers and pushes no longer reach the bot
      await b.outbox.queue(r.channel, text);
      await b.until(async () => (await r.held()).messages.length === 1);
      mute = false;
      for (const t of [...timers]) if (t.ms === 30_000) t.resolve(true);
      await b.until(() => b.queued().length === 0);
      assert.equal((await r.held()).messages.length, 1);
      assert.equal(b.outs.filter((o) => o.do === "incarnation").length, 2, "a second connection");
    } finally {
      await b.stop();
      hop.close();
      await r.stop();
    }
  },
);

test(
  "a failed write of a rebuild does not let the next build go out unstored",
  DARWIN,
  async () => {
    const r = await rig();
    const kinds4: Bytes[] = [];
    let once = true;
    const b = botOn(r, {
      submit: (real) => async (k, s, g) => {
        if (k === 4) kinds4.push(s);
        if (k === 4 && once) {
          once = false;
          await r.epoch(); // the relay moves on: this submit is answered 4
        }
        return real(k, s, g);
      },
    });
    const { store } = b;
    const real = store.change.bind(store);
    const onDisk = new Set<string>(); // built bytes some successful write held
    let failed = 0;
    (store as unknown as { change: typeof store.change }).change = async (edit) => {
      const key = hex(r.channel);
      const draft = structuredClone(store.saved);
      edit(draft, { append: () => {}, decide: () => {} });
      const wasBuilt = (store.saved.outboxes.get(key) ?? []).some((i) => i.built);
      const nowUnbuilt = (draft.outboxes.get(key) ?? []).some((i) => !i.built);
      if (wasBuilt && nowUnbuilt && failed === 0) {
        failed++;
        await real(edit); // memory takes the rebuild, the disk does not
        throw new Error("simulated: the write failed");
      }
      await real(edit);
      for (const i of store.saved.outboxes.get(key) ?? [])
        if (i.built) onDisk.add(hex(i.built.signed));
    };
    try {
      b.connection.start();
      await b.rested();
      await b.outbox.queue(r.channel, text);
      await b.until(
        () => failed === 1 && b.lines.some((l) => l.startsWith("relay: sending stopped")),
      );
      b.outbox.pump(); // the next rest
      await b.until(() => kinds4.length >= 2);
      const second = hex(kinds4[1] as Bytes);
      assert.equal(onDisk.has(second), true, "the second build was sent before any write held it");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

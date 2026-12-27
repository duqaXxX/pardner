/**
 * The bot's pushes to its owner's phones (push design 3 to 6, model rules R3 to R5) against a real relay: what rings, which
 * phones, with what, and when nothing does. The envelope is opened with the phone's own push key, as the phone opens it.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { referenceOf, toHex } from "../../../src/chat/relay/hex.ts";
import { relayChat } from "../../../src/chat/relay/module.ts";
import { loadPairing } from "../../../src/chat/relay/pairing.ts";
import { type Link, RelayProvider } from "../../../src/chat/relay/provider.ts";
import { Pushes, type PushOptions } from "../../../src/chat/relay/push.ts";
import type { ChatInbound, InboundMessage, ThreadRef } from "../../../src/chat/seam.ts";
import type { ChatContext } from "../../../src/core/port.ts";
import { setWriter } from "../../../src/log.ts";
import { doneNoteId, requestNoteId } from "../../../src/notification/note-id.ts";
import { RING_CODE } from "../../../src/protocol/frames.ts";
import {
  KIND_ARRANGEMENT,
  KIND_DEVICE_NAME,
  KIND_EDIT,
  KIND_PROMPT,
  KIND_REPLY,
  KIND_REQUEST,
  KIND_START,
  KIND_TEXT,
} from "../../../src/protocol/kinds.ts";
import type { Ring } from "../../../src/protocol/link.ts";
import { spaceNonce } from "../../../src/protocol/member-log.ts";
import { decodeMessage, type Reference, sealMessage } from "../../../src/protocol/messages.ts";
import { openPush, type PushNote, pushRegistrationJson } from "../../../src/protocol/push.ts";
import { Reading } from "../../../src/protocol/reading.ts";
import { addChannel, play, scene } from "../../protocol/reading-world.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { addBody, fill, keyed, signedBy, signedDeletion } from "../../relay/world.ts";
import { heapUsed } from "../../support/heap.ts";
import { botOn, caughtUp, heldDecisions, hex, rig, settled } from "./relay-rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;
type BotOptions = NonNullable<Parameters<typeof botOn>[1]>;

const FOLDER = "/work/demo";
const HOUR = 60 * 60 * 1000;

/** Over a scripted reading every step of a push is a microtask: a turn of the event loop ends them all. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A rig with a space, and a thread of alice's in its conversation channel, opened by a prompt. */
async function world() {
  const r = await rig({ space: true });
  const home = r.home as NonNullable<Rig["home"]>;
  let epochs = 1; // of the space, and of the conversation channel
  const signing = loadPairing(r.dir).device.signing;

  /** The next epoch of both channels, sealed to the devices alice has now. */
  const epoch = async () => {
    await home.epoch();
    await r.talk.epoch();
    epochs++;
  };

  /** A device of alice's that registers for pushes: her phone. */
  async function phone(n: number) {
    const device = keyed("app", `push-${hex(r.channel).slice(0, 8)}-${n}`);
    await r.entry(addBody(r.alice, device));
    await epoch();
    const keyName = `${device.sign}.push`;
    const key = platform.makeKeyPair(keyName, "receive");
    assert.ok(key.ok);
    const registration = {
      token: fill(n, 32),
      environment: "sandbox" as const,
      topic: "example.pardner",
      key: key.value,
    };
    const named = (body: object) =>
      home.send({ kind: KIND_DEVICE_NAME }, body, [], { by: device, epoch: epochs - 1 });
    const self = {
      device,
      id: device.id,
      registration,
      /** Its name, with its push registration as `change` alters it. */
      register: (change: Partial<typeof registration> = {}) =>
        named({ name: "Phone", push: pushRegistrationJson({ ...registration, ...change }) }),
      /** A message it writes in the channel, to no bot. */
      say: (text: string) =>
        r.send({ kind: KIND_TEXT }, { markdown: text }, [], { by: device, epoch: epochs - 1 }),
      /** Its name alone: it takes no push any more. */
      unregister: () => named({ name: "Phone" }),
      /** What `push` says, opened as this phone opens it; `undefined` when it is not for it. */
      open(push: Ring): PushNote | undefined {
        const bot = { id: r.botId, signing };
        const note = openPush(platform, keyName, device.id, bot, push.envelope);
        return note.ok ? note.value : undefined;
      },
    };
    await self.register();
    return self;
  }

  /** The arrangement of the space with `notify`, built over `base`; answers what the next one builds over. */
  async function toggles(notify: object, base: { sender: string; name: string } | null = null) {
    const { name } = await home.send(
      { kind: KIND_ARRANGEMENT },
      { base, sections: [], notify },
      [],
      { epoch: epochs - 1 },
    );
    return { sender: hex(r.alice.first.id), name };
  }

  /** A thread a prompt of alice's opens: its reference and the prompt's name. */
  async function thread(text = "\n \nFix the build\nplease"): Promise<ThreadRef> {
    const header = { to: r.botId, incarnation: await r.incarnation() };
    const { name } = await r.send(header, { text }, [], { epoch: epochs - 1 });
    return { channel: hex(r.talk.channel), thread: hex(r.alice.first.id) + name };
  }

  /** What alice answers on her Mac to the request `asked` of the thread `ref`. */
  async function reply(ref: ThreadRef, asked: string, answer: object) {
    const re = { device: r.botId, name: Buffer.from(asked, "hex") };
    const header = { kind: KIND_REPLY, to: r.botId, re, thread: referenceOf(ref.thread) };
    await r.send(header, { answer }, [], { epoch: epochs - 1 });
  }

  return { r, home, epoch, phone, toggles, thread, reply };
}

/** A bot that rings, what it rang, and its provider. `answers` are what the next rings are answered; 0 past them. `core` is what its core was answered. */
async function ringing(r: Rig, over: BotOptions = {}) {
  const rung: Ring[] = [];
  const answers: (number | "busy")[] = [];
  const bot = botOn(r, {
    pushes: {
      ring: async (push) => {
        rung.push(push);
        return answers.shift() ?? 0;
      },
      folder: () => FOLDER,
    },
    ...over,
  });
  bot.connection.start();
  await bot.rested();
  const chat = new RelayProvider(r.botId, bot.outbox, bot.inbound, platform, bot.order, {
    pushes: bot.pushes,
  } as unknown as Link);
  const shell = (ref: ThreadRef, command = "ls -la") =>
    chat
      .thread(ref)
      .ask("r-1", { type: "shell", requestId: "r-1", command, folder: FOLDER }, "Run");
  return { ...bot, core: bot.answers, rung, answers, chat, shell };
}

/** The names of the bot's messages of `kind` the relay holds. */
const sentOf = async (r: Rig, kind: number) =>
  (await r.held()).messages
    .filter((m) => m.kind === kind && hex(m.sender) === hex(r.botId))
    .map((m) => hex(m.name));

const collapse = (id: string) => hex(platform.sha256(platform.utf8Encode(id)));

test(
  "a request rings each phone that registered, once the relay has it, sealed to that phone alone",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    const [first, second] = [await phone(1), await phone(2)];
    let release = () => {};
    let gate = Promise.resolve();
    const b = await ringing(r, {
      submit: (real) => async (kind, signed, sig) => {
        if (kind === 4) await gate;
        return real(kind, signed, sig);
      },
    });
    try {
      const ref = await thread();
      await b.until(() => b.messages.length === 1);
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const id = await b.shell(ref);
      await caughtUp(r, b);
      assert.equal(b.rung.length, 0, "rung before the relay had the request");
      const before = Date.now();
      release();
      await b.until(() => b.rung.length === 2);

      const notes = [first, second].map((p) => {
        const push = b.rung.find((x) => hex(x.token) === hex(p.registration.token)) as Ring;
        assert.equal(push.environment, "sandbox");
        assert.equal(push.topic, "example.pardner");
        assert.ok(push.expiry >= before + 24 * HOUR - 60_000, "too short an expiry");
        assert.ok(push.expiry <= Date.now() + 24 * HOUR, "too long an expiry");
        assert.equal(
          hex(push.collapse),
          collapse(requestNoteId(ref, hex(r.botId) + id)),
          "the name the Mac gives the same request",
        );
        return p.open(push) as PushNote;
      });
      for (const note of notes) {
        assert.equal(hex(note.channel), ref.channel);
        assert.equal(hex(note.thread.device) + hex(note.thread.name), ref.thread);
        assert.equal(hex(note.request as Uint8Array), id);
        assert.equal(note.title, "Fix the build");
        assert.ok(note.chip !== "");
        assert.match(note.body, /ls -la/);
      }
      // Each envelope opens with its own phone's key alone.
      const own = b.rung.find((x) => hex(x.token) === hex(first.registration.token)) as Ring;
      assert.equal(second.open(own), undefined);
    } finally {
      release();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a work that ended rings with how long it took, under the title the bot gave its thread, also after a restart",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    const mine = await phone(1);
    const first = await ringing(r);
    let ref: ThreadRef;
    try {
      ref = await thread();
      await first.until(() => first.messages.length === 1);
      await first.chat.titleThread(ref, "Build repair");
      await first.until(async () => (await sentOf(r, KIND_TEXT)).length === 1);
    } finally {
      await first.stop();
    }
    const b = await ringing(r);
    try {
      await b.chat.thread(ref).workEnded?.(65_000);
      await b.until(() => b.rung.length === 1);
      const [push] = b.rung as [Ring];
      const note = mine.open(push) as PushNote;
      assert.equal(note.title, "Build repair");
      assert.match(note.body, /^Done · .*1m/);
      assert.equal(note.request, undefined);
      assert.equal(note.chip, "");
      const done = (await sentOf(r, KIND_TEXT)).at(-1) as string;
      assert.equal(hex(push.collapse), collapse(doneNoteId(ref, done)));

      await b.chat.thread(ref).workEnded?.(null);
      await b.until(() => b.rung.length === 2);
      assert.equal(mine.open(b.rung[1] as Ring)?.body, "Done");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a held message rings with the title of the session at work, a file with its path from the channel's folder",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    const mine = await phone(1);
    const b = await ringing(r);
    try {
      const busy = await thread("Deploy the site");
      const ref = await thread("And the docs");
      await b.until(() => b.messages.length === 2);
      await b.chat
        .thread(ref)
        .ask("r-1", { type: "hold", requestId: "r-1", other: busy, link: "l" }, "Held");
      await b.until(() => b.rung.length === 1);
      const held = mine.open(b.rung[0] as Ring) as PushNote;
      assert.equal(held.title, "And the docs");
      assert.match(held.body, /Deploy the site/);

      await b.chat.thread(ref).ask(
        "r-2",
        {
          type: "permission",
          callId: null,
          toolName: "Read",
          input: { file_path: `${FOLDER}/src/a.ts` },
          title: null,
          description: null,
          plan: null,
          subject: { key: "file_path", is: "file", quiet: [] },
        },
        "Read a file",
      );
      await b.until(() => b.rung.length === 2);
      const read = mine.open(b.rung[1] as Ring) as PushNote;
      assert.match(read.body, /src\/a\.ts/);
      assert.ok(!read.body.includes(FOLDER), read.body);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a thread is headed as the app heads it: by the first line of whatever opened it, until it is titled and once the title is emptied",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    const another = await r.addBot(); // before the phone, whose epoch is sealed to it too
    const mine = await phone(1);
    const channel = hex(r.talk.channel);
    const botId = hex(r.botId);
    const alice = hex(r.alice.first.id);
    const incarnation = await r.incarnation();
    const first = await ringing(r);
    const roots: [ref: ThreadRef, title: string][] = [];
    const opened = (sender: string, name: string, title: string) =>
      roots.push([{ channel, thread: sender + name }, title]);
    try {
      // A prompt to the bot, titled and then untitled.
      const titled = await thread("Fix the build");
      await first.until(() => first.messages.length === 1);
      await first.chat.titleThread(titled, "Build repair");
      await first.chat.titleThread(titled, "");
      roots.push([titled, "Fix the build"]);
      // A prompt to another bot, which heads a thread of that bot's and keeps nothing here, and a text of the owner's. A title
      // of this bot heads neither, as the app takes one from the thread's bot alone.
      const header = { to: another.id, incarnation };
      const other = await r.send(header, { text: "\nAsk the other\nmore" }, [], { epoch: 1 });
      opened(alice, other.name, "");
      const said = await r.send(
        { kind: KIND_TEXT },
        { say: "say", markdown: "Said by the owner\nmore" },
        [],
        { epoch: 1 },
      );
      opened(alice, said.name, "Said by the owner");
      for (const [ref] of roots.slice(-2)) await first.chat.titleThread(ref, "Not its bot's");
      // Texts of the bot in the channel's list, one of them rewritten since.
      await first.chat.channel(channel).say("Nightly summary\nmore");
      await first.chat.channel(channel).say("Restarting now");
      await first.until(async () => (await sentOf(r, KIND_TEXT)).length >= 6); // four of them titles
      const [summary, notice] = (await sentOf(r, KIND_TEXT)).slice(-2) as [string, string];
      await first.chat.channel(channel).rewrite(notice, "Restarted\nmore");
      await first.until(async () => (await sentOf(r, KIND_EDIT)).length >= 1);
      await first.until(() => first.queued().length === 0);
      opened(botId, summary, "Nightly summary");
      opened(botId, notice, "Restarted");
    } catch (error) {
      await r.stop();
      throw error;
    } finally {
      await first.stop();
    }
    const b = await ringing(r);
    try {
      for (const [n, [ref, title]] of roots.entries()) {
        await b.chat.thread(ref).workEnded?.(1);
        await b.until(() => b.rung.length === n + 1);
        assert.equal(mine.open(b.rung[n] as Ring)?.title, title);
      }
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

/**
 * A sequence written by hand, for what the real relay does not place or orders by itself. `put` writes a message of `by`, and
 * `pushesOn` reads what stands with the bot's `Pushes` as its connection does, with no `active`.
 */
function scripted() {
  const s = scene();
  const home = addChannel(s, spaceNonce(platform, s.alice.id));
  let count = 0;
  const put = (
    by: ReturnType<typeof keyed>,
    channel: Uint8Array,
    epoch: { id: Uint8Array; key: Uint8Array },
    kind: number,
    body: object,
    more: { to?: Uint8Array; re?: Reference; thread?: Reference } = {},
  ) => {
    const name = fill(20 + ++count, 16);
    const header = {
      channel,
      counter: count,
      epoch: epoch.id,
      sender: by.id,
      run: fill(4, 16),
      incarnation: s.wire.incarnation,
      time: 1_700_000_000_000,
      kind,
      name,
      ...more,
    };
    const content = { files: [], content: JSON.stringify(body) };
    s.wire.put(4, signedBy(by, sealMessage(platform, epoch.key, header, content)));
    return { sender: hex(by.id), name: hex(name), ref: { device: by.id, name } };
  };
  /** Writes `device`'s name with a push registration; answers how it opens a push. */
  const register = (device: ReturnType<typeof keyed>, epoch: ReturnType<typeof home.epoch>) => {
    const keyName = `${device.sign}.push`;
    const key = platform.makeKeyPair(keyName, "receive");
    assert.ok(key.ok);
    const push = pushRegistrationJson({
      token: fill(1, 32),
      environment: "sandbox",
      topic: "example.pardner",
      key: key.value,
    });
    put(device, home.id, epoch, KIND_DEVICE_NAME, { name: "Phone", push });
    return (ring: Ring): PushNote => {
      const bot = { id: s.bot.id, signing: s.bot.keys.signing };
      const note = openPush(platform, keyName, device.id, bot, ring.envelope);
      assert.ok(note.ok);
      return note.value;
    };
  };
  const pushesOn = (over: Partial<PushOptions> = {}) => {
    const reading = new Reading(s.who);
    const rung: Ring[] = [];
    const pushes = new Pushes({
      platform: { ...platform, sign: (_, bytes) => platform.sign(s.bot.sign, bytes) },
      self: s.bot.id,
      reading,
      outbox: { landed: async () => true },
      ring: async (p) => {
        rung.push(p);
        return 0;
      },
      folder: () => undefined,
      settled: async () => {},
      waits: () => true,
      log: (line) => assert.fail(line),
      ...over,
    });
    const take = (frames: Parameters<typeof play>[1]) => {
      for (const out of play(reading, frames)) pushes.take(out);
      assert.equal(reading.state, "rest");
    };
    return { pushes, reading, rung, take };
  };
  return { s, home, put, register, pushesOn };
}

/**
 * A removal is read by a scripted relay, one at fault: an honest one places nothing a removed device writes. The bot reads the
 * sequence as its connection does, with no `active`, so the removed device's message reaches `Pushes`.
 */
test("an arrangement a device writes once it is removed takes no part, and what it wrote before holds its place", async () => {
  const { s, home, put, register, pushesOn } = scripted();
  const stolen = keyed("app", "push-stolen");
  const phone = keyed("app", "push-phone");
  s.entry(s.alice.add(s.log, stolen));
  s.entry(s.alice.add(s.log, phone));
  const old = home.epoch(); // sealed to the device to be removed too
  register(phone, old);
  const notify = (toggles: object, base: { sender: string; name: string } | null) => ({
    base,
    sections: [],
    notify: toggles,
  });
  const arranged = (by: typeof phone, epoch: typeof old, body: object) =>
    put(by, home.id, epoch, KIND_ARRANGEMENT, body);
  const { sender, name } = arranged(stolen, old, notify({ done: false }, null));
  const before = { sender, name };
  s.entry(s.alice.remove(s.log, stolen));
  const now = home.epoch();
  arranged(stolen, old, notify({}, before)); // would turn `Work done` on again
  // The owner's Mac does not take that one, so it builds over the one before: `Work done` on again, `Waiting` off.
  arranged(s.alice.first, now, notify({ waiting: false }, before));

  const { pushes, rung, take } = pushesOn();
  take([s.wire.served(), ...s.wire.read()]);
  const ref = { channel: hex(s.channel), thread: hex(s.alice.first.id) + hex(fill(6, 16)) };
  pushes.request(ref, fill(10, 16), "{}", "Run");
  pushes.done(ref, fill(9, 16), 1000);
  await turn();
  assert.deepEqual(
    rung.map((x) => hex(x.collapse)),
    [collapse(doneNoteId(ref, hex(fill(9, 16))))],
    "a work's end alone, as the owner last set it",
  );
});

for (const meanwhile of ["the bot stops", "the reading leaves its rest"] as const)
  test(`a push that waits for the inbound side is not sent when ${meanwhile}`, async () => {
    const { s, home, register, pushesOn } = scripted();
    const phone = keyed("app");
    s.entry(s.alice.add(s.log, phone));
    register(phone, home.epoch());
    s.epoch();
    let release = () => {};
    const behind = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { pushes, reading, rung, take } = pushesOn({ settled: () => behind });
    const ref = { channel: hex(s.channel), thread: hex(s.alice.first.id) + hex(fill(6, 16)) };
    take([s.wire.served(), ...s.wire.read()]);
    pushes.request(ref, fill(10, 16), "{}", "Run");
    await turn();
    let atRest = true;
    Object.defineProperty(reading, "sendable", { get: () => atRest });
    const stops = meanwhile === "the bot stops";
    if (stops) pushes.stop();
    else atRest = false;
    release();
    await turn();
    assert.equal(rung.length, 0);
    atRest = true;
    pushes.take({ do: "rest", first: false });
    await turn();
    assert.equal(rung.length, stops ? 0 : 1, "rung at the next rest, unless the bot stopped");
  });

test("what heads a thread is dropped with the thread, and with its channel", async () => {
  const { s, home, put, register, pushesOn } = scripted();
  const phone = keyed("app");
  s.entry(s.alice.add(s.log, phone));
  const open = register(phone, home.epoch());
  const talk = s.epoch();
  const asked = (text: string) =>
    put(s.alice.first, s.channel, talk, KIND_PROMPT, { text }, { to: s.bot.id });
  const [first, second] = [asked("First thread\nmore"), asked("Second thread")];
  const title = { say: "title", markdown: "Titled" };
  put(s.bot, s.channel, talk, KIND_TEXT, title, { thread: second.ref });
  const gone = (n: number, targets: Reference[]) =>
    s.wire.put(
      6,
      signedDeletion(s.alice.first, {
        channel: s.channel,
        signerPerson: s.alice.id,
        name: fill(n, 16),
        targets,
      }),
    );
  const { pushes, rung, take } = pushesOn();
  const titles = async () => {
    const titles: string[] = [];
    for (const root of [first, second]) {
      const ref = { channel: hex(s.channel), thread: root.sender + root.name };
      const n = rung.length;
      pushes.done(ref, fill(9, 16), null);
      await turn();
      titles.push(open(rung[n] as Ring).title);
    }
    return titles;
  };
  take([s.wire.served(), ...s.wire.read()]);
  assert.deepEqual(await titles(), ["First thread", "Titled"]);
  let read = s.wire.items.length;
  gone(60, [first.ref]);
  take(s.wire.push(read));
  assert.deepEqual(await titles(), ["", "Titled"]);
  read = s.wire.items.length;
  gone(61, []);
  take(s.wire.push(read));
  assert.deepEqual(await titles(), ["", ""]);
});

test("a kept first line holds no more of its message", () => {
  const s = scene();
  addChannel(s, spaceNonce(platform, s.alice.id));
  const reading = new Reading(s.who);
  play(reading, [s.wire.served(), ...s.wire.read()]);
  const log = reading.devices;
  const key = fill(7, 32);
  const pushes = new Pushes({
    platform,
    self: s.bot.id,
    reading: { key: () => key, sendable: true, space: () => undefined, devices: log },
    outbox: { landed: async () => true },
    ring: async () => 0,
    folder: () => undefined,
    settled: async () => {},
    waits: () => true,
    log: () => {},
  });
  const [messages, size] = [100, 50_000];
  const take = (n: number, kind: number) => {
    const header = {
      channel: s.channel,
      counter: n + 1,
      epoch: fill(3, 32),
      sender: s.alice.first.id,
      run: fill(4, 16),
      incarnation: s.wire.incarnation,
      time: 1_700_000_000_000,
      kind,
      name: Uint8Array.of(n & 255, n >> 8, ...fill(1, 14)),
      ...(kind === KIND_PROMPT && { to: s.bot.id }),
    };
    const line = `A first line of an ordinary length, number ${n}\n${"x".repeat(size)}`;
    const body = kind === KIND_PROMPT ? { text: line } : { say: "say", markdown: line };
    const content = { files: [], content: JSON.stringify(body) };
    const message = decodeMessage(sealMessage(platform, key, header, content));
    assert.ok(message.ok);
    const place = { log, length: log.length };
    pushes.take({ do: "message", message: message.value, place, position: n + 1 } as never);
  };
  let n = 0;
  for (const kind of [KIND_PROMPT, KIND_TEXT]) {
    take(n++, kind); // what a first message of its kind allocates once is not counted
    const before = heapUsed();
    for (let i = 0; i < messages; i++) take(n++, kind);
    const each = Math.round((heapUsed() - before) / messages);
    assert.ok(each < size / 10, `${each} bytes held for a line of under 60, of kind ${kind}`);
  }
  pushes.stop();
});

test("R3 and R4: only an active device of the owner that registers is rung", DARWIN, async () => {
  const { r, epoch, phone, thread } = await world();
  const kept = await phone(1);
  const left = await phone(2);
  const removed = await phone(3);
  await left.unregister();
  const b = await ringing(r);
  try {
    const ref = await thread();
    await b.until(() => b.messages.length === 1);
    await b.shell(ref);
    await b.until(() => b.rung.length === 2);
    await caughtUp(r, b);
    assert.deepEqual(b.rung.map((x) => x.token[0]).sort(), [
      kept.registration.token[0],
      removed.registration.token[0],
    ]);

    await r.entry({ kind: "remove", device: removed.id });
    await epoch();
    await b.shell(ref, "pwd");
    await b.until(() => b.rung.length === 3);
    await caughtUp(r, b);
    assert.equal(b.rung.length, 3);
    assert.ok(kept.open(b.rung[2] as Ring));
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "of two phones that registered one token, the one written last alone is rung (iPhone push design 11.3)",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    const old = await phone(1);
    const paired = await phone(2);
    // Paired again: the same token, on a new device id.
    await paired.register({ token: old.registration.token });
    const b = await ringing(r);
    try {
      const ref = await thread();
      await b.until(() => b.messages.length === 1);
      await b.shell(ref);
      await b.until(() => b.rung.length === 1);
      await settled(r, b);
      assert.equal(b.rung.length, 1);
      assert.ok(paired.open(b.rung[0] as Ring), "sealed to the phone registered last");

      // The old one writes again: it is now the one written last.
      await old.register();
      await b.shell(ref);
      await b.until(() => b.rung.length === 2);
      await settled(r, b);
      assert.equal(b.rung.length, 2);
      assert.ok(old.open(b.rung[1] as Ring));

      // Its registration goes: the other one of that token is rung again (design, case 52).
      await old.unregister();
      await b.shell(ref);
      await b.until(() => b.rung.length === 3);
      await settled(r, b);
      assert.equal(b.rung.length, 3);
      assert.ok(paired.open(b.rung[2] as Ring));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a token Apple called dead is tried again after the next message that phone signs, and no other's",
  DARWIN,
  async () => {
    const { r, phone, thread, reply } = await world();
    const mine = await phone(1);
    const other = await phone(2);
    await other.unregister();
    const b = await ringing(r);
    try {
      const ref = await thread();
      await b.until(() => b.messages.length === 1);
      b.answers.push(RING_CODE.dead);
      await b.shell(ref);
      await b.until(() => b.lines.some((l) => l.includes("no longer knows")));

      // Neither the owner's Mac nor another phone writing says anything of this one.
      await reply(ref, await b.shell(ref), { type: "shell", run: false });
      await other.unregister();
      await b.shell(ref);
      await settled(r, b);
      assert.equal(b.rung.length, 1, "rung at a dead token");

      // Any message it signs: its app ran, so it asked iOS for its token.
      await mine.say("on my way");
      await caughtUp(r, b);
      await b.shell(ref);
      await b.until(() => b.rung.length === 2);
      assert.equal(hex(b.rung[1]?.token as Uint8Array), hex(mine.registration.token));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("R5: nothing the owner turned off rings", DARWIN, async () => {
  const { r, phone, toggles, thread } = await world();
  const mine = await phone(1);
  let base = await toggles({ done: false });
  const b = await ringing(r);
  const rings = () => b.rung.map((x) => ((mine.open(x) as PushNote).request ? "waiting" : "done"));
  try {
    const ref = await thread();
    await b.until(() => b.messages.length === 1);
    // What rings after stands for the wait: a push of what is off would have come first.
    await b.chat.thread(ref).workEnded?.(1);
    await b.shell(ref);
    await b.until(() => b.rung.length === 1);
    assert.deepEqual(rings(), ["waiting"]);

    base = await toggles({ waiting: false }, base);
    await b.shell(ref);
    await b.chat.thread(ref).workEnded?.(1);
    await b.until(() => b.rung.length === 2);
    assert.deepEqual(rings(), ["waiting", "done"]);

    base = await toggles({ on: false }, base);
    await b.shell(ref);
    await b.chat.thread(ref).workEnded?.(1);
    await settled(r, b);
    assert.deepEqual(rings(), ["waiting", "done"]);

    await toggles({}, base);
    await b.chat.thread(ref).workEnded?.(1);
    await b.until(() => b.rung.length === 3);
    assert.deepEqual(rings(), ["waiting", "done", "done"]);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test("R5: nothing rings while the owner's settings wait for their key", DARWIN, async () => {
  const { r, epoch, phone, toggles, thread } = await world();
  await toggles({});
  const other = await r.addBot(); // no epoch of before is sealed to it
  await epoch();
  const mine = await phone(1);
  const b = await ringing(r, { dir: other.dir });
  const first = botOn(r);
  try {
    const ref = await thread();
    await b.chat.thread(ref).workEnded?.(1);
    await b.until(async () =>
      (await r.held()).messages.some(
        (m) => m.kind === KIND_TEXT && hex(m.sender) === hex(other.id),
      ),
    );
    await settled(r, b);
    assert.equal(b.rung.length, 0);

    first.connection.start(); // it gives the new bot the history seals of before
    const early = () => b.connection.reading.channel(r.channel)?.epochs[0]?.id as Uint8Array;
    await b.until(() => b.connection.reading.key(r.channel, early()) !== undefined);
    await b.chat.thread(ref).workEnded?.(1);
    await b.until(() => b.rung.length === 1);
    assert.equal(hex(b.rung[0]?.token as Uint8Array), hex(mine.registration.token));
  } finally {
    await first.stop();
    await b.stop();
    await r.stop();
  }
});

test(
  "a token Apple no longer knows waits for a new registration, and a relay with no key is said once",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    const mine = await phone(1);
    const b = await ringing(r);
    try {
      const ref = await thread();
      await b.until(() => b.messages.length === 1);
      b.answers.push(RING_CODE.off);
      await b.shell(ref);
      await b.until(() => b.rung.length === 1);
      b.answers.push(RING_CODE.off);
      await b.shell(ref);
      await b.until(() => b.rung.length === 2);
      b.answers.push(RING_CODE.failed);
      await b.shell(ref);
      await b.until(() => b.rung.length === 3);
      b.answers.push(RING_CODE.dead);
      await b.shell(ref);
      await b.until(() => b.lines.some((l) => l.includes("no longer knows")));
      await b.shell(ref);
      await settled(r, b);
      assert.equal(b.rung.length, 4, "rung at a dead token");

      await mine.register({ token: fill(9, 32) });
      await b.shell(ref);
      await b.until(() => b.rung.length === 5);
      assert.equal(hex(b.rung[4]?.token as Uint8Array), hex(fill(9, 32)));

      assert.equal(b.lines.filter((l) => l.includes("no APNs key")).length, 1);
      assert.equal(b.lines.filter((l) => l.includes("it failed")).length, 1);
      const secrets = [hex(mine.registration.token), hex(b.rung[0]?.envelope as Uint8Array)];
      assert.ok(!b.lines.some((l) => secrets.some((s) => l.includes(s))));
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a push the link could not send is asked again, and one of a bot that stopped is dropped",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    await phone(1);
    let release = () => {};
    let gate = Promise.resolve();
    const b = await ringing(r, {
      submit: (real) => async (kind, signed, sig) => {
        if (kind === 4) await gate;
        return real(kind, signed, sig);
      },
    });
    try {
      const ref = await thread();
      await b.until(() => b.messages.length === 1);
      b.answers.push("busy");
      await b.shell(ref);
      await b.until(() => b.rung.length === 2);
      await settled(r, b);
      assert.equal(b.rung.length, 2, "asked again once");

      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await b.shell(ref);
      b.pushes?.stop();
      release();
      await b.until(async () => (await sentOf(r, KIND_REQUEST)).length === 2);
      await settled(r, b);
      assert.equal(b.rung.length, 2);
    } finally {
      release();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a message the relay refuses rings nothing, and a sequence that starts again forgets what was read",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    await phone(1);
    let refuse = false;
    const b = await ringing(r, {
      submit: (real) => async (kind, signed, sig) =>
        kind === 4 && refuse ? 8 : real(kind, signed, sig), // too large: dropped, and no fault
    });
    try {
      const ref = await thread();
      await b.until(() => b.messages.length === 1);
      refuse = true;
      await b.shell(ref);
      await b.until(() => b.queued().length === 0);
      await settled(r, b);
      assert.equal(b.rung.length, 0);
      refuse = false;
      await b.shell(ref);
      await b.until(() => b.rung.length === 1);

      const again = { incarnation: fill(1, 16), first: false, changed: true };
      b.pushes?.take({ do: "incarnation", ...again });
      await b.shell(ref);
      await b.until(async () => (await sentOf(r, KIND_REQUEST)).length === 2);
      await settled(r, b);
      assert.equal(b.rung.length, 1, "a registration of the sequence before");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a request the bot ended before the relay had it is not rung", DARWIN, async () => {
  const { r, phone, thread } = await world();
  const mine = await phone(1);
  let release = () => {};
  let gate = Promise.resolve();
  const b = await ringing(r, {
    submit: (real) => async (kind, signed, sig) => {
      if (kind === 4) await gate;
      return real(kind, signed, sig);
    },
  });
  try {
    const ref = await thread();
    await b.until(() => b.messages.length === 1);
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await b.chat.thread(ref).withdraw(await b.shell(ref));
    await b.chat.thread(ref).keepAnswers(await b.shell(ref), [], {});
    const open = await b.shell(ref, "pwd");
    release();
    await b.until(() => b.rung.length >= 1);
    await settled(r, b);
    assert.deepEqual(
      b.rung.map((x) => hex((mine.open(x) as PushNote).request as Uint8Array)),
      [open],
    );
  } finally {
    release();
    await b.stop();
    await r.stop();
  }
});

type World = Awaited<ReturnType<typeof world>>;

/**
 * A bot whose link is down at the first ring of a shell request of `ref`: `meanwhile` happens, and the ring is asked
 * again. Answers the bot, whose `rung` holds what was rung after that, and the request's name.
 */
async function ringingAfter(
  w: World,
  ref: ThreadRef,
  meanwhile: (bot: Awaited<ReturnType<typeof ringing>>, asked: string) => Promise<void>,
  over: BotOptions = {},
) {
  let down = true;
  let asked = "";
  let asking = () => {};
  const read = new Promise<void>((resolve) => {
    asking = resolve;
  });
  let answered = () => {};
  let failed = (_error: unknown) => {};
  const again = new Promise<void>((resolve, reject) => {
    answered = resolve;
    failed = reject;
  });
  // Pushes logs what `ring` throws and goes on: the caller that awaits `again` fails with it, and no other sees it.
  again.catch(() => {});
  const rung: Ring[] = [];
  const b = await ringing(w.r, {
    ...over,
    pushes: {
      folder: () => FOLDER,
      ring: async (push) => {
        if (!down) return rung.push(push) && 0;
        down = false;
        await read;
        try {
          await meanwhile(b, asked);
        } catch (error) {
          failed(error);
          throw error;
        }
        answered();
        return "busy";
      },
    },
  });
  await b.until(() => b.messages.length === 1);
  asked = await b.shell(ref);
  asking();
  return { ...b, rung, asked, again };
}

const bytes = (name: string) => Buffer.from(name, "hex");

const replyRead = (b: Awaited<ReturnType<typeof ringing>>) =>
  b.until(() => b.outs.some((o) => o.do === "message" && o.message.header.kind === KIND_REPLY));

const threadThrows = async () => {
  throw new Error("cancelled");
};

for (const [how, answer, over] of [
  ["of a shape the bot does not read", { type: "from-a-newer-app" }, {}],
  ["the core throws on", { type: "shell", run: true }, { answered: threadThrows }],
] as const)
  test(`a request whose reply is ${how} still waits, and is rung`, DARWIN, async () => {
    const w = await world();
    await w.phone(1);
    const ref = await w.thread();
    const b = await ringingAfter(
      w,
      ref,
      async (bot, asked) => {
        await w.reply(ref, asked, answer);
        await replyRead(bot);
      },
      over,
    );
    try {
      await b.until(() => b.rung.length === 1);
      assert.equal(b.inbound.waits(bytes(b.asked)), true);
    } finally {
      await b.stop();
      await w.r.stop();
    }
  });

test(
  "a request whose reply's sender is removed before the bot acts on it still waits, and is rung",
  DARWIN,
  async () => {
    const w = await world();
    await w.phone(1);
    const other = await w.phone(2);
    await other.unregister();
    const ref = await w.thread();
    let release = () => {};
    let gate = Promise.resolve();
    const b = await ringingAfter(
      w,
      ref,
      async (bot, asked) => {
        // The reply waits behind a prompt whose file is fetched, and the removal is read before the fetch ends.
        gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const file = { bytes: fill(3, 8), type: "text/plain", name: "a.txt" };
        await w.r.send(
          { to: w.r.botId, incarnation: await w.r.incarnation() },
          { text: "see" },
          [file],
          {
            epoch: 2,
          },
        );
        const re = { device: w.r.botId, name: bytes(asked) };
        const header = { kind: KIND_REPLY, to: w.r.botId, re, thread: referenceOf(ref.thread) };
        await w.r.send(header, { answer: { type: "shell", run: true } }, [], {
          epoch: 2,
          by: other.device,
        });
        await w.r.entry({ kind: "remove", device: other.id } as never);
        await bot.until(() => bot.outs.some((o) => o.do === "removed"));
        release();
      },
      {
        fetch: (real) => async (id, size) => {
          await gate;
          return real(id, size);
        },
      },
    );
    try {
      await b.until(() => b.rung.length === 1);
      assert.equal(b.core.length, 0, "the removed device's answer reached the core");
    } finally {
      release();
      await b.stop();
      await w.r.stop();
    }
  },
);

/**
 * A request answered on the Mac while the bot's link was down is not rung, wherever the inbound side holds the reply when
 * the push is asked again: each case holds it at one place, until `release`.
 */
function held() {
  let release = () => {};
  let gate: Promise<void> | undefined;
  return {
    wait: () => gate,
    hold: () => {
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    release: () => release(),
  };
}

for (const where of [
  "in the core",
  "behind a message whose file is fetched",
  "behind a removal that stops its thread",
] as const)
  test(
    `a request answered on the Mac is not rung while the reply is ${where}`,
    DARWIN,
    async () => {
      const w = await world();
      await w.phone(1);
      const other = await w.phone(2);
      await other.unregister();
      const ref = await w.thread();
      const gate = held();
      const removal = where === "behind a removal that stops its thread";
      const b = await ringingAfter(
        w,
        ref,
        async (bot, asked) => {
          gate.hold();
          if (where === "behind a message whose file is fetched") {
            const file = { bytes: fill(3, 8), type: "text/plain", name: "a.txt" };
            const header = { to: w.r.botId, incarnation: await w.r.incarnation() };
            await w.r.send(header, { text: "see" }, [file], { epoch: 2 });
          }
          if (removal) {
            // The other device made the request's thread work: its removal stops that thread.
            const header = { to: w.r.botId, incarnation: await w.r.incarnation() };
            await w.r.send(header, { text: "and", thread: ref.thread }, [], {
              epoch: 2,
              by: other.device,
            });
            await bot.until(() => bot.messages.length === 2);
            await w.r.entry({ kind: "remove", device: other.id } as never);
            await bot.until(() => bot.outs.some((o) => o.do === "removed"));
            await w.epoch();
          }
          await w.reply(ref, asked, { type: "shell", run: true });
          await replyRead(bot);
          if (where === "in the core") await bot.until(() => bot.core.length === 1);
        },
        {
          ...(where === "in the core" && { answered: async () => gate.wait() }),
          ...(removal && { stopped: async () => gate.wait() }),
          fetch: (real) => async (id, size) => {
            await gate.wait();
            return real(id, size);
          },
        },
      );
      try {
        await replyRead(b);
        await b.again;
        await caughtUp(w.r, b);
        assert.equal(b.rung.length, 0, "rung before the reply was handled");
        assert.equal(b.inbound.waits(bytes(b.asked)), true, "nothing held the reply");
        gate.release();
        await b.until(() => !b.inbound.waits(bytes(b.asked)));
        // A request that waits is rung as before, and it alone.
        const open = await b.shell(ref, "pwd");
        await b.until(() => b.rung.length >= 1);
        await settled(w.r, b);
        assert.deepEqual(
          b.rung.map((x) => hex(x.collapse)),
          [collapse(requestNoteId(ref, hex(w.r.botId) + open))],
        );
      } finally {
        gate.release();
        await b.stop();
        await w.r.stop();
      }
    },
  );

test(
  "what is settled takes in a reply that still waits its turn in the queue",
  DARWIN,
  async () => {
    const w = await world();
    const b = await ringing(w.r);
    try {
      const ref = await w.thread();
      await b.until(() => b.messages.length === 1);
      const asked = await b.shell(ref);
      let waits: Promise<boolean> | undefined;
      const take = b.inbound.take.bind(b.inbound);
      // Asked in the step in which the start of the reply is read back, before the queue has handed it on.
      b.inbound.take = (out) => {
        take(out);
        if (out.do === "message" && out.message.header.kind === KIND_START)
          waits = b.inbound.settled(bytes(asked)).then(() => b.inbound.waits(bytes(asked)));
      };
      await w.reply(ref, asked, { type: "shell", run: true });
      await b.until(() => waits !== undefined);
      assert.equal(await waits, false);
    } finally {
      await b.stop();
      await w.r.stop();
    }
  },
);

test("what is settled for a request does not wait for the reply to another", DARWIN, async () => {
  const w = await world();
  const gate = held();
  const b = await ringing(w.r, { answered: async () => gate.wait() });
  try {
    const ref = await w.thread();
    await b.until(() => b.messages.length === 1);
    const asked = await b.shell(ref);
    const other = await b.shell(ref, "pwd");
    gate.hold();
    await w.reply(ref, other, { type: "shell", run: true });
    await b.until(() => b.core.length === 1);
    let own = false;
    let others = false;
    void b.inbound.settled(bytes(asked)).then(() => (own = true));
    void b.inbound.settled(bytes(other)).then(() => (others = true));
    // Its own ends at once: were it held by the answer to another request, this would not come.
    await b.until(() => own);
    assert.equal(others, false, "did not wait for the core's answer");
    gate.release();
    await b.until(() => others);
  } finally {
    gate.release();
    await b.stop();
    await w.r.stop();
  }
});

test(
  "what is settled takes in a deletion that still waits its turn in the queue",
  DARWIN,
  async () => {
    const w = await world();
    const b = await ringing(w.r);
    let release = () => {};
    try {
      const ref = await w.thread();
      await b.until(() => b.messages.length === 1);
      const asked = await b.shell(ref);
      // The next prompt's hand-on does not end, and the deletion's step waits its turn behind it.
      const hand = heldDecisions(b);
      release = hand.release;
      await w.thread("Another");
      await b.until(() => hand.count() > 0);
      const deletion = signedDeletion(w.r.alice.first, {
        channel: w.r.talk.channel,
        signerPerson: w.r.alice.id,
        name: fill(7, 16),
        targets: [referenceOf(ref.thread) as Reference],
      });
      await w.r.as((link) => link.submit(6, deletion));
      await b.until(() => b.outs.some((o) => o.do === "deletion"));
      const waits = b.inbound.settled(bytes(asked)).then(() => b.inbound.waits(bytes(asked)));
      await caughtUp(w.r, b);
      assert.equal(b.inbound.waits(bytes(asked)), true, "the deletion was not held in the queue");
      release();
      assert.equal(await waits, false);
    } finally {
      release();
      await b.stop();
      await w.r.stop();
    }
  },
);

test(
  "what is settled takes in a reply read while it waits for an earlier one",
  DARWIN,
  async () => {
    const w = await world();
    const core = held();
    const start = held();
    let calls = 0;
    const b = await ringing(w.r, {
      // The first answer is one the core throws on, so the request waits on and the owner answers again.
      answered: async () => {
        if (calls++ > 0) return;
        await core.wait();
        throw new Error("cancelled");
      },
      submit: (real) => async (kind, signed, sig) => {
        if (kind === 4) await start.wait();
        return real(kind, signed, sig);
      },
    });
    try {
      const ref = await w.thread();
      await b.until(() => b.messages.length === 1);
      const asked = await b.shell(ref);
      core.hold();
      await w.reply(ref, asked, { type: "shell", run: true });
      await b.until(() => b.core.length === 1);
      let ended = false;
      void b.inbound.settled(bytes(asked)).then(() => (ended = true));
      await caughtUp(w.r, b);
      start.hold();
      await w.reply(ref, asked, { type: "shell", run: true });
      const replies = () =>
        b.outs.filter((o) => o.do === "message" && o.message.header.kind === KIND_REPLY).length;
      await b.until(() => replies() === 2);
      core.release();
      await caughtUp(w.r, b);
      assert.equal(ended, false, "the second reply is read and its start is not read back");
      start.release();
      await b.until(() => ended);
      assert.equal(b.inbound.waits(bytes(asked)), false);
    } finally {
      core.release();
      start.release();
      await b.stop();
      await w.r.stop();
    }
  },
);

test(
  "as in the app, the title an older bot's text says heads a thread until its title field is read",
  DARWIN,
  async () => {
    const { r, phone, thread } = await world();
    const mine = await phone(1);
    let fields = false; // whether the relay takes the field a title writes beside its text
    const b = await ringing(r, {
      submit: (real) => async (kind, signed, sig) => {
        const message = kind === 4 ? decodeMessage(signed) : undefined;
        const field = message?.ok && message.value.header.kind === KIND_EDIT;
        return field && !fields ? 8 : real(kind, signed, sig); // too large: dropped, and no fault
      },
    });
    /** Titles `ref`, and reads the title a work's end rings with once the bot read its own message back. */
    const titled = async (ref: ThreadRef, title: string) => {
      const own = () =>
        b.outs.filter((o) => o.do === "message" && hex(o.message.header.sender) === hex(r.botId))
          .length;
      const before = own();
      await b.chat.titleThread(ref, title);
      await b.until(() => b.queued().length === 0 && own() >= before + (fields ? 2 : 1));
      const n = b.rung.length;
      await b.chat.thread(ref).workEnded?.(1);
      await b.until(() => b.rung.length === n + 1);
      return mine.open(b.rung[n] as Ring)?.title;
    };
    try {
      const ref = await thread("Fix the build");
      await b.until(() => b.messages.length === 1);
      assert.equal(await titled(ref, "Older words"), "Older words");
      fields = true;
      assert.equal(await titled(ref, "Build repair"), "Build repair");
      fields = false;
      assert.equal(await titled(ref, "Later words"), "Build repair");
      fields = true;
      assert.equal(await titled(ref, ""), "Fix the build");
      fields = false;
      assert.equal(await titled(ref, "Words again"), "Fix the build");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("the relay that holds no key answers a bot's real ring", DARWIN, async () => {
  const { r, phone, thread } = await world();
  await phone(1);
  let connection: ReturnType<typeof botOn>["connection"] | undefined;
  const b = await ringing(r, {
    pushes: {
      ring: async (push) => (await connection?.ring(push)) ?? undefined,
      folder: () => undefined,
    },
  });
  connection = b.connection;
  try {
    const ref = await thread();
    await b.until(() => b.messages.length === 1);
    await b.shell(ref);
    await b.until(() => b.lines.some((l) => l.includes("no APNs key")));
  } finally {
    await b.stop();
    await r.stop();
  }
});

test("the module's provider rings its owner's phones", DARWIN, async () => {
  const { r, phone } = await world();
  await phone(1);
  const context = {
    variables: {
      RELAY_ADDRESS: `127.0.0.1:${r.port}`,
      RELAY_KEY: toHex(r.relayKey),
      RELAY_OWNER: toHex(r.alice.id),
      PARDNER_BOT_HANDLE: "wired",
    },
    configDir: r.dir,
    scratchDir: join(r.dir, "uploads"),
  } as unknown as ChatContext;
  const messages: InboundMessage[] = [];
  let told = false;
  const core = {
    message: async (m: InboundMessage) => {
      messages.push(m);
    },
    caughtUp: async () => {
      told = true;
    },
  } as unknown as ChatInbound;
  const lines: string[] = [];
  const previous = setWriter((line) => lines.push(line));
  const until = async (done: () => boolean) => {
    for (const end = Date.now() + 20_000; !done(); await new Promise((s) => setTimeout(s, 25)))
      assert.ok(Date.now() < end, `waited for what never came: ${lines.join(" | ")}`);
  };
  const provider = await relayChat().build(context);
  try {
    await provider.start(core);
    await until(() => told);
    const header = { to: r.botId, incarnation: await r.incarnation() };
    await r.send(header, { text: "hi" }, [], { epoch: 1 });
    await until(() => messages.length === 1);
    const { ref } = messages[0] as InboundMessage;
    const rung = () => lines.filter((l) => l.includes("no APNs key"));
    const request = { type: "shell", requestId: "r-1", command: "ls", folder: FOLDER } as const;
    await provider.thread(ref).ask("r-1", request, "Run");
    await until(() => rung().length === 1);
  } finally {
    await provider.stop();
    await provider.close();
    setWriter(previous);
    await r.stop();
  }
});

test(
  "a bot added later opens the owner's earlier names once the history seals arrive",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const home = r.home;
    assert.ok(home);
    await home.send({ kind: KIND_DEVICE_NAME }, { name: "Phone" });
    await home.send({ kind: KIND_ARRANGEMENT }, { base: null, sections: [] });
    const other = await r.addBot();
    await home.epoch();
    const second = botOn(r, { dir: other.dir });
    second.connection.start();
    await second.rested();
    const view = () => second.connection.reading.channel(home.channel);
    const earlier = view()?.epochs[0]?.id as Uint8Array;
    const read = second.outs.filter(
      (o) =>
        o.do === "message" &&
        [KIND_DEVICE_NAME, KIND_ARRANGEMENT].includes(o.message.header.kind as 16 | 17),
    );
    assert.equal(read.length, 2, "both are handed to the bot, unopened");
    assert.equal(second.connection.reading.key(home.channel, earlier), undefined);
    const first = botOn(r); // it holds the first epoch's key, and gives the new bot its history seal
    first.connection.start();
    await second.until(() => second.connection.reading.key(home.channel, earlier) !== undefined);
    await first.stop();
    await second.stop();
    await r.stop();
  },
);

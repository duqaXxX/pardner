import assert from "node:assert/strict";
import { join } from "node:path";
import type { BlobFiles } from "../../../src/chat/relay/blob-files.ts";
import { BotStateWriters } from "../../../src/chat/relay/bot-state.ts";
import { CardFile } from "../../../src/chat/relay/card.ts";
import { type Clock, Connection } from "../../../src/chat/relay/connection.ts";
import { idOf, referenceOf, senderOf } from "../../../src/chat/relay/hex.ts";
import { Inbound } from "../../../src/chat/relay/inbound.ts";
import { relayOrder } from "../../../src/chat/relay/order.ts";
import { Outbox } from "../../../src/chat/relay/outbox.ts";
import { botPlatform, loadPairing, pair } from "../../../src/chat/relay/pairing.ts";
import { ProfileWriter } from "../../../src/chat/relay/profile.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import { Pushes, type PushOptions } from "../../../src/chat/relay/push.ts";
import { identityOf, Store } from "../../../src/chat/relay/store.ts";
import type { ChatInbound, Gone, InboundMessage, OwnerAnswer } from "../../../src/chat/seam.ts";
import { bytesEqual } from "../../../src/protocol/bytes.ts";
import { checkDeviceEntry, idKey, type LoggedEntry } from "../../../src/protocol/device-log.ts";
import type { LoggedEpoch } from "../../../src/protocol/epochs.ts";
import { decodeEpochEntry, openEpochSeal } from "../../../src/protocol/epochs.ts";
import { sealBlob } from "../../../src/protocol/files.ts";
import { deviceId, signedId } from "../../../src/protocol/ids.ts";
import {
  checkMemberEntry,
  type LoggedMember,
  spaceNonce,
} from "../../../src/protocol/member-log.ts";
import {
  decodeMessage,
  type MessageHeader,
  openMessage,
  type Reference,
  sealMessage,
} from "../../../src/protocol/messages.ts";
import { Run } from "../../../src/protocol/outbox.ts";
import { decodePairingString } from "../../../src/protocol/pairing-string.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import type { Profile } from "../../../src/protocol/profile.ts";
import type { Out } from "../../../src/protocol/reading.ts";
import type { Sequence } from "../../../src/relay/sequence.ts";
import { Code } from "../../../src/relay/sequence.ts";
import { platform } from "../../relay/support.ts";
import {
  addBody,
  epochEntry,
  fill,
  type Keyed,
  keyed,
  memberEntry,
  person,
  signedBy,
} from "../../relay/world.ts";
import { IMAGE_LIMITS } from "../../support/image-limits.ts";
import { dial } from "../../support/scripted-device/link.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";

export const hex = (b: Bytes) => Buffer.from(b).toString("hex");
export type Submit = (
  kind: 2 | 3 | 4 | 6,
  signed: Bytes,
  sig: Bytes,
) => Promise<number | undefined>;
export type Put = (id: Bytes, bytes: Bytes) => Promise<number | undefined>;
export type Fetch = (id: Bytes, size: number) => Promise<Bytes | undefined>;

export let counter = 0;
export let sent = 0;
/**
 * How long alice's link waits for the relay's hello and for each answer. It ends at the answer, so a passing test never
 * waits it out: the link's own 5 s ran out on a put of a 1.4 MB blob while two full suites loaded the Mac (2026-12-12),
 * where the same put answers in under 50 ms on a quiet one.
 */
const PATIENCE_MS = 60_000;
/**
 * A relay, alice with the bot added and a channel with its first epoch sealed to both. With
 * `space`, that channel is alice's space (personal space design 2.1) and `talk` is a conversation
 * channel beside it, which `send` writes into: a space holds no text. A rig has a space unless
 * it is `bare`, as a person set up before the space has none.
 */
export async function rig(options: { space?: boolean; bare?: boolean } = {}) {
  const tag = `in${++counter}`;
  const relay = new RelayProcess();
  const target = await relay.open();
  const alice = person(keyed("app", `${tag}-app`), keyed("app", `${tag}-sheet`));
  const dir = tempDirSync("pardner-test-chat-");
  const string = await pair(dir, alice.id, target.relay, "alice");
  const bot = decodePairingString(platform, string);
  assert.ok(bot.ok);
  const log: LoggedEntry[] = [];
  const everyKey: Bytes[] = []; // the key of every epoch of every channel, for `body`
  let relayIncarnation: Bytes = new Uint8Array(16);
  const as = async <T>(
    use: (link: Awaited<ReturnType<typeof dial>>) => Promise<T>,
    by: Keyed = alice.first,
  ) => {
    const link = await dial(platform, target.port, target.relay, PATIENCE_MS);
    link.enrol(target.secret as Bytes, alice.genesis);
    const served = await link.proveActive(alice.id, by.id, by.sign);
    assert.equal(served.type, "served");
    relayIncarnation = (served as unknown as { incarnation: Bytes }).incarnation;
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
  const device = async (body: Record<string, unknown>) => {
    const e = alice.entry(log, body);
    await put(1, e);
    const v = checkDeviceEntry(platform, log, e.signed, e.sig);
    assert.ok(v.ok);
    log.push(v.value);
  };
  await device({ kind: "add", device: bot.value.device, proof: bot.value.proof });
  /** A channel of alice's with its first epoch, sealed to alice and the bot. */
  const open = async (nonce: number | Bytes) => {
    const members: LoggedMember[] = [];
    const epochs: LoggedEpoch[] = [];
    const keys: Bytes[] = [];
    const create = memberEntry(alice, [], {
      kind: "create",
      nonce: typeof nonce === "number" ? fill(nonce, 16) : nonce,
    });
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
      const answer = await as((link) => link.submit(3, e));
      let placed = { entry: e.entry, id: signedId(platform, e.signed) };
      let key = e.key;
      // `position`: another device of alice's, the app of a test, saw the channel with no epoch and was
      // first (security design 5.7). Its epoch is the channel's: fetch it and open alice.first's seal.
      if ((answer as { code: number }).code === Code.position) {
        const pass = await as((link) => link.read(0));
        const { items } = pass as { items: { kind: number; signed: Bytes }[] };
        const theirs = items
          .filter((item) => item.kind === 3)
          .map((item) => ({
            read: decodeEpochEntry(item.signed),
            id: signedId(platform, item.signed),
          }))
          .find(
            ({ read }) =>
              read.ok &&
              bytesEqual(read.value.channel, channel) &&
              read.value.seq === epochs.length,
          );
        assert.ok(theirs?.read.ok, "position, with no epoch of another device at that place");
        placed = { entry: theirs.read.value, id: theirs.id };
        const sealed = alice.first.sign.replace(/\.s$/, ".r");
        const opened = openEpochSeal(platform, sealed, placed, alice.first.id);
        assert.ok(opened.ok);
        key = opened.value;
      } else assert.deepEqual(answer, { type: "result", request: 1, code: 0 });
      epochs.push(placed);
      keys.push(key);
      everyKey.push(key);
    };
    await epoch();

    /**
     * A message of alice's in the channel's first epoch. A caller names its thread as the body's `thread`, the
     * root's sender and name in hex, as it did before the header held it (paged-history design 4.7): the rig
     * writes it in the header, where the bot reads it, and leaves the body without it. `from` writes it as
     * another device of hers, or under the channel's `epoch`th key.
     */
    const send = async (
      header: Partial<MessageHeader>,
      content: object,
      files: { bytes: Bytes; type: string; name: string }[] = [],
      from: { by?: Keyed; epoch?: number } = {},
    ): Promise<{ name: string; blobs: Bytes[] }> => {
      const { thread: named, ...rest } = content as { thread?: string };
      if (named !== undefined) {
        header = { thread: referenceOf(named) as Reference, ...header };
        content = rest;
      }
      const [epoch, by] = [epochs[from.epoch ?? 0] as LoggedEpoch, from.by ?? alice.first];
      // Each file is sealed and put to the relay first, as an app does (SD 5.12), and the body lists them sorted by blob.
      const sealed = files
        .map((f) => ({
          ...sealBlob(platform, f.bytes),
          size: f.bytes.length,
          type: f.type,
          name: f.name,
        }))
        .sort((a, b) => hex(a.id).localeCompare(hex(b.id)));
      for (const f of sealed) {
        const put = (await as((link) => link.putBlob(f.id, f.blob))) as { code: number };
        assert.equal(put.code, 0);
      }
      const signed = sealMessage(
        platform,
        keys[from.epoch ?? 0] as Bytes,
        {
          channel,
          counter: ++sent,
          epoch: epoch.id,
          sender: by.id,
          run: fill(4, 16),
          incarnation: fill(5, 16),
          time: 1_700_000_000_000,
          kind: 2,
          name: fill(100 + sent, 16),
          ...header,
        },
        {
          files: sealed.map((f) => ({
            blob: f.id,
            fileKey: f.key,
            size: f.size,
            type: f.type,
            name: f.name,
          })),
          content: JSON.stringify(content),
        },
      );
      const e = signedBy(by, signed);
      assert.equal(((await as((link) => link.submit(4, e), by)) as { code: number }).code, 0);
      const decoded = decodeMessage(signed);
      assert.ok(decoded.ok);
      return { name: hex(decoded.value.header.name), blobs: decoded.value.header.blobs };
    };
    return { channel, epoch, send };
  };
  // A person's space exists from setup: a bot that found none would make one at its first rest.
  const home = options.bare ? undefined : await open(spaceNonce(platform, alice.id));
  /** A message `held` gave, decoded and opened in the first epoch's key that opens it. */
  const unsealed = (m: { signed: Bytes }) => {
    const d = decodeMessage(m.signed);
    assert.ok(d.ok);
    for (const key of everyKey) {
      const opened = openMessage(platform, key, d.value);
      if (opened.ok) return { header: d.value.header, ...opened.value };
    }
    return assert.fail("no epoch's key opens the message");
  };
  const first = options.space ? (home as Awaited<ReturnType<typeof open>>) : await open(3);
  const talk = options.space ? await open(3) : first;
  return {
    relay,
    dir,
    /** A connection of alice's first device: what `use` sends, it sends as her. */
    as,
    channel: first.channel,
    /** The conversation channel of a rig with a space: the rig's own channel without one. */
    talk,
    /** Another channel of alice's, its first epoch sealed to alice and the bot. */
    open,
    alice,
    botId: deviceId(platform, bot.value.device.signing, bot.value.device.receiving),
    send: talk.send,
    /** The person's space of a rig that has one: what a device writes about itself and its settings. */
    home,
    epoch: first.epoch,
    /** The relay's incarnation, as a device proving itself is told it. */
    async incarnation(): Promise<Bytes> {
      await as(async () => {});
      return relayIncarnation;
    },
    port: target.port,
    /** The relay's public key, as `RELAY_KEY` gives it. */
    relayKey: target.relay,
    /** The content of a message `held` gave, opened in the first epoch's key, as the device would, with the header's thread as `thread` in hex. */
    body(m: { signed: Bytes }): Record<string, unknown> {
      const opened = unsealed(m);
      // The thread lives in the header alone: a body that still carries one is not lifted.
      const { thread: _ignored, ...content } = JSON.parse(opened.content);
      const { thread } = opened.header;
      return { ...content, ...(thread && { thread: idOf(thread) }) };
    },
    /** The files a message `held` gave lists, each with the key that opens its blob. */
    files: (m: { signed: Bytes }) => unsealed(m).files,
    close: () => device({ ...addBody(alice, keyed("app", `${tag}-more`)) }),
    /** The next entry of alice's device log, signed by her first device: how a test adds a device of its own. */
    entry: device,
    /** A second bot of alice's, paired in a folder of its own and added to her log; an epoch after it is sealed to it too. */
    async addBot(): Promise<{ dir: string; id: Bytes }> {
      const other = tempDirSync("pardner-test-chat-");
      const paired = decodePairingString(
        platform,
        await pair(other, alice.id, target.relay, "alice"),
      );
      assert.ok(paired.ok);
      await device({ kind: "add", device: paired.value.device, proof: paired.value.proof });
      const { signing, receiving } = paired.value.device;
      return { dir: other, id: deviceId(platform, signing, receiving) };
    },
    /** What the relay holds, decoded: the epoch entries and the bot's messages, and the head it gives. */
    async held() {
      const pass = await as((link) => link.read(0));
      assert.equal(pass.type, "pass");
      const { items, head } = pass as {
        items: { kind: number; signed: Bytes }[];
        head: { n: number };
      };
      return {
        head: head.n,
        epochs: items.filter((i) => i.kind === 3).map((i) => signedId(platform, i.signed)),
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

/** A bot on `dir`; `submit` wraps the connection's, and `now` is the time the outbox counts epochs by. */
export function botOn(
  r: Awaited<ReturnType<typeof rig>>,
  over: {
    submit?: (real: Submit) => Submit;
    /** `Connection.putBlob`, wrapped. */
    put?: (real: Put) => Put;
    /** `Connection.getBlob`, wrapped. */
    fetch?: (real: Fetch) => Fetch;
    /** The blob files, to watch the order of their writes. */
    blobs?: BlobFiles;
    now?: () => number;
    port?: number;
    clock?: Clock;
    /** What the fake core answers to an answer: false for a request it no longer waits on. */
    taken?: boolean;
    /** What the fake core does with an answer before it says whether it took it. */
    answered?: () => Promise<void>;
    /** What a thread's stop takes in the fake core, when a removal reaches it. */
    stopped?: () => Promise<void>;
    /** The fake core's `message` rejects after it took the prompt, as a `Cancelled` of a stop does. */
    rejects?: boolean;
    /** The configured name and icon of a bot that writes its profile; absent, it writes none. */
    profile?: Omit<Profile, "account" | "models">;
    /** The clock of the profile's one-minute interval (session settings design 3.9); real time by default. */
    profileClock?: Clock;
    /** The bot writes its usage and its channels' state (paged-history design 4.8); `botState` is given a source by the test. */
    botState?: boolean;
    /** The clock of the one-minute interval of those writes; real time by default. */
    stateClock?: Clock;
    /** The profile's first decision waits for the folder scan (session settings design 3.8). */
    scansFolders?: boolean;
    /** The bot rings its owner's phones: what stands for `Connection.ring`, and the folder of a channel. */
    pushes?: Pick<PushOptions, "ring" | "folder">;
    /** The folder of another bot of alice's (`addBot`); the rig's own by default. */
    dir?: string;
    /** The inbound knows whose bot it is, as the module's does: what a check of a channel's members reads. */
    owner?: boolean;
    /** What the fake core does when told of a deletion, after it is recorded. */
    deleted?: (gone: Gone) => Promise<void>;
  } = {},
) {
  const dir = over.dir ?? r.dir;
  const pairing = loadPairing(dir);
  const held = botPlatform(dir);
  const store = Store.open(dir, identityOf(held, pairing.device, pairing.relay));
  const lines: string[] = [];
  const outs: Out[] = [];
  let restedOn = -1;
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
      order.take(out);
      inbound.take(out);
      profile?.take(out);
      botState?.take(out);
      pushes?.take(out);
      // Set once every part was told of the rest: what each decides at it is decided.
      if (out.do === "rest") restedOn = connection.reading.kept.head?.head.n ?? restedOn;
    },
  });
  const run = new Run(held);
  const real: Submit = (k, s, g) => connection.submit(k, s, g);
  const realPut: Put = (id, bytes) => connection.putBlob(id, bytes);
  const realFetch: Fetch = (id, size) => connection.getBlob(id, size);
  const outbox: Outbox = new Outbox({
    hosts: "GitHub",
    platform: over.now ? { ...held, now: over.now } : held,
    pairing,
    store,
    reading: connection.reading,
    run,
    submit: over.submit?.(real) ?? real,
    giveSeal: (seal, sig) => connection.giveSeal(seal, sig),
    put: over.put?.(realPut) ?? realPut,
    ...(over.blobs ? { blobs: over.blobs } : {}),
    log: (l) => lines.push(l),
  });
  const self = deviceId(held, pairing.device.signing, pairing.device.receiving);
  const order = relayOrder(held, self, connection.reading, outbox);
  const inbound = new Inbound({
    platform: held,
    self,
    store,
    outbox,
    order,
    run,
    fetch: over.fetch?.(realFetch) ?? realFetch,
    uploads: join(dir, "uploads"),
    images: IMAGE_LIMITS,
    card: (request) => profile?.card(request),
    devices: () => connection.reading.devices,
    log: (l) => lines.push(l),
    ...(over.owner ? { owner: { person: pairing.person, reading: connection.reading } } : {}),
  });
  const profile =
    over.profile &&
    new ProfileWriter({
      platform: held,
      self,
      run,
      reading: connection.reading,
      outbox,
      store,
      cards: new CardFile(dir, identityOf(held, pairing.device, pairing.relay)),
      configured: over.profile,
      ...(over.profileClock ? { clock: over.profileClock } : {}),
      ...(over.scansFolders ? { scansFolders: true } : {}),
      log: (l) => lines.push(l),
    });
  const botState =
    over.botState === true
      ? new BotStateWriters({
          platform: held,
          self,
          run,
          reading: connection.reading,
          outbox,
          store,
          ...(over.stateClock ? { clock: over.stateClock } : {}),
          log: (l) => lines.push(l),
        })
      : undefined;
  const pushes =
    over.pushes &&
    new Pushes({
      platform: held,
      self,
      reading: connection.reading,
      outbox,
      ...over.pushes,
      settled: (name) => inbound.settled(name),
      waits: (name) => inbound.waits(name),
      log: (l) => lines.push(l),
    });
  const messages: InboundMessage[] = [];
  const gone: Gone[] = [];
  const answers: [string, OwnerAnswer][] = [];
  const target = {
    message: async (m: InboundMessage) => {
      messages.push(m);
      if (over.rejects) throw new Error("cancelled");
    },
    deleted: async (g: Gone) => {
      gone.push(g);
      await over.deleted?.(g);
    },
    answer: async (_ref: unknown, id: string, a: OwnerAnswer) => {
      answers.push([id, a]);
      await over.answered?.();
      return over.taken ?? true;
    },
    // Every thread a removed device wrote in, as if its work were still in the agent.
    removed: (origins: ReadonlySet<string>) =>
      messages
        .filter((m) => origins.has(senderOf(m.id as string) ?? ""))
        .map((m) => ({ ref: m.ref, closes: true, done: Promise.resolve(over.stopped?.()) })),
  };
  inbound.start(target as unknown as ChatInbound);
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
    /** The clock the connection runs on; a provider built for the bot takes it too (design 2.5). */
    clock: over.clock,
    outbox,
    /** The thread tails a provider built for the bot answers `last` from (pass it as the provider's last argument). */
    order,
    profile,
    /** The writers of the bot's usage and its channels' state, when `botState` was asked for. */
    botState,
    pushes,
    store,
    inbound,
    messages,
    /** What the fake core was told was deleted, in order. */
    gone,
    answers,
    lines,
    outs,
    until,
    queued,
    rested: () => until(() => outs.some((o) => o.do === "rest")),
    /** The head of the relay the bot last rested on, -1 before its first rest. */
    restedOn: () => restedOn,
    async stop() {
      profile?.stop();
      botState?.stop();
      pushes?.stop();
      await connection.stop();
      held.erase();
    },
  };
}

/** A clock whose time moves when a test says so: a wait ends in `advance`, or is dropped by its signal. */
export function stepClock() {
  let now = 1_000_000;
  const waits = new Set<{ due: number; done: (passed: boolean) => void }>();
  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      if (signal.aborted) return resolve(false);
      const w = { due: now + ms, done: resolve };
      waits.add(w);
      signal.addEventListener(
        "abort",
        () => {
          waits.delete(w);
          resolve(false);
        },
        { once: true },
      );
    });
  const clock: Clock = { now: () => now, wait, idle: wait };
  return {
    clock,
    /** The waits not yet ended. */
    waiting: () => waits.size,
    advance(ms: number) {
      now += ms;
      for (const w of [...waits])
        if (w.due <= now) {
          waits.delete(w);
          w.done(true);
        }
    },
  };
}

export const incarnation = (b: ReturnType<typeof botOn>) =>
  (b.outs.find((o) => o.do === "incarnation") as { incarnation: Bytes }).incarnation;

type Rig = Awaited<ReturnType<typeof rig>>;
/** What a barrier reads of a bot, whatever else its test keeps on it. */
type Bot = Pick<ReturnType<typeof botOn>, "connection" | "until" | "restedOn" | "store">;

/** A blob no relay holds: the answer to a get of it comes after the relay took all sent before it. */
const NO_BLOB = fill(7, 32);

async function restedOnAll(r: Rig, bots: Bot[], also: () => boolean): Promise<void> {
  await (bots[0] as Bot).until(async () => {
    await Promise.all(bots.map((b) => b.connection.getBlob(NO_BLOB, 116)));
    const { head } = await r.held();
    return bots.every((b) => b.restedOn() >= head) && also();
  });
}

/**
 * Waits until the relay took what each of `bots` sent, and each rested on all the relay then holds: the
 * barrier a test puts before saying that something did not happen. A writer decides in the call, the
 * clock's wait or the rest that asks it, or a microtask later, all of which end before the relay's answer
 * is read here, and it queues or sends in that step.
 */
export const caughtUp = (r: Rig, ...bots: Bot[]) => restedOnAll(r, bots, () => true);

/** `caughtUp`, with the outboxes empty: what the bots queued was read back, so the relay holds it. */
export const settled = (r: Rig, ...bots: Bot[]) =>
  restedOnAll(r, bots, () =>
    bots.every((b) => [...b.store.saved.outboxes.values()].every((items) => items.length === 0)),
  );

/**
 * Holds, until `release`, the end of every write of the store that records a decision of the reader's:
 * a hand-on waits behind such a write. The write itself lands, and the reading, whose writes record no
 * decision, goes on, so a test reads a deletion while the hand-on waits, however long that takes.
 */
export function heldDecisions(b: Pick<ReturnType<typeof botOn>, "store">) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let count = 0;
  const change = b.store.change.bind(b.store);
  b.store.change = (edit) => {
    let decides = false;
    const written = change((saved, lists) =>
      edit(saved, {
        append: (kept) => lists.append(kept),
        decide: (changes) => {
          decides ||= changes.size > 0;
          lists.decide(changes);
        },
      }),
    );
    if (!decides) return written;
    count++;
    return Promise.all([written, released]).then(() => {});
  };
  return { release, count: () => count };
}

/** The chat provider over the bot `b` of the rig `r`, on the bot's own clock. */
export const provider = (r: Awaited<ReturnType<typeof rig>>, b: ReturnType<typeof botOn>) =>
  new RelayProvider(r.botId, b.outbox, b.inbound, platform, b.order, undefined, undefined, b.clock);

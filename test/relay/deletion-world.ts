/**
 * What the tests of the relay's duty 7 (deletion design 3.5) share: alice's channel with an app, a bot and a
 * first epoch, served over fake connections, and the checks of the journal's bytes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bytesEqual } from "../../src/protocol/bytes.ts";
import { type Deletion, encodeDeletion } from "../../src/protocol/deletion.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import { answerName, decodeMessage, type Reference } from "../../src/protocol/messages.ts";
import { Blobs } from "../../src/relay/blobs.ts";
import { start } from "../../src/relay/start.ts";
import { type Device, relayOver, settle } from "./session.ts";
import { fakeSeam, platform, track } from "./support.ts";
import { channelled, epochEntry, fill, keyed, memberEntry, message, signedBy } from "./world.ts";

export const DARWIN = {
  skip: process.platform === "darwin" ? false : "the directory lock is the macOS mechanism",
};
export const MEMBER = 2;
export const EPOCH = 3;
export const MESSAGE = 4;
export const DELETION = 6;
export const DELETED = 12;
export type Signed = { signed: Uint8Array; sig: Uint8Array };
export type Item = Extract<Frame, { type: "item" }>;
export const name = (n: number) => fill(n, 16);
export const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
export const has = (file: string, e: Signed) => readFileSync(file).includes(Buffer.from(e.signed));

/** Alice's channel with an app (her first device), a bot, and the first epoch on disk; a second channel is `other()`. */
export async function world() {
  let blobs: Blobs | undefined;
  const w = await channelled((b) => blobs?.held(b) ?? true);
  const bot = keyed("bot");
  w.join(bot);
  const epoch = w.open();
  await w.flush();
  blobs = new Blobs(platform, w.s.rounds, w.s.seam, join(w.dir, "blobs"));
  const relay = await relayOver(w, {}, blobs);
  const me = await relay.connect().prove(w.alice.first, w.alice);
  const botConn = await relay.connect().prove(bot, w.alice);
  let request = 0;
  let counter = 0;
  const submit = (d: Device, kind: number, e: Signed) => {
    d.frame({ type: "submit", request: ++request, kind: kind as 1, ...e });
    return request;
  };
  /** A message goes over its sender's connection: the relay refuses another's. */
  const carrier = (e: Signed) => {
    const m = decodeMessage(e.signed);
    return m.ok && bytesEqual(m.value.header.sender, bot.id) ? botConn : me;
  };
  /** The code a `submit` is answered with, once it is. */
  const code = async (kind: number, e: Signed, d: Device = carrier(e)) => {
    const id = submit(d, kind, e);
    await settle();
    return results(d).find((r) => r.request === id)?.code;
  };
  const sent = async (...list: Signed[]) => {
    for (const e of list) assert.equal(await code(MESSAGE, e), 0);
  };
  const ref = (n: number): Reference => ({ device: w.alice.first.id, name: name(n) });
  /** The answer's part, named after the prompt `n`, and so tied to it before the answer is placed. */
  const answer = (n: number) => ({ device: bot.id, name: answerName(platform, ref(n)) });
  const make = {
    /** The owner's prompt `n`. */
    prompt: (n: number, files: Uint8Array[] = []) =>
      message(
        w.alice.first,
        w.channel,
        epoch,
        { counter: ++counter, kind: 2, to: bot.id, name: name(n) },
        files,
      ),
    /** A text of the owner. */
    text: (n: number, over = {}, files: Uint8Array[] = []) =>
      message(
        w.alice.first,
        w.channel,
        epoch,
        { counter: ++counter, name: name(n), ...over },
        files,
      ),
    /** A bot's message of `kind`, as the closure sees it: `re` names the prompt or the answer. */
    bot: (n: number, kind: number, re: Reference, over = {}) =>
      message(bot, w.channel, epoch, { counter: ++counter, kind, re, name: name(n), ...over }),
  };
  /** A deletion of `targets` in `channel`, signed by `by`. */
  const deletion = (
    n: number,
    targets: Reference[],
    over: Partial<Deletion> = {},
    by = w.alice.first,
  ) =>
    signedBy(
      by,
      encodeDeletion({
        channel: w.channel,
        signerPerson: w.alice.id,
        signer: by.id,
        name: name(n),
        scope: targets.length > 0 ? "messages" : "channel",
        targets,
        ...over,
      }),
    );
  /** A second channel of alice's with its epoch placed; its first message is `text`. */
  const other = async () => {
    const create = memberEntry(w.alice, [], { kind: "create", nonce: fill(30, 16) });
    assert.equal(w.send(w.a, MEMBER, create).code, 0);
    const channel = platform.sha256(create.signed);
    const entry = epochEntry(w.seq, channel, { person: w.alice, device: w.alice.first }, [w.alice]);
    assert.equal(w.send(w.a, EPOCH, entry).code, 0);
    const epoch2 = { id: platform.sha256(entry.signed), key: entry.key };
    const text = (n: number) =>
      message(w.alice.first, channel, epoch2, { counter: ++counter, name: name(n) });
    await w.flush();
    return { channel, epoch: epoch2, text };
  };
  /** A `put-blob` of the whole of `data`, in one chunk; returns the code it is answered with. */
  const put = async (data: Uint8Array) => {
    const id = ++request;
    me.frame({
      type: "put-blob",
      request: id,
      blob: platform.sha256(data),
      size: data.length,
      offset: 0,
      chunk: data,
    });
    await settle();
    return results(me).find((r) => r.request === id)?.code;
  };
  return {
    ...relay,
    bot,
    epoch,
    nextEpoch: () => w.epoch(),
    me,
    submit,
    code,
    sent,
    ref,
    answer,
    make,
    deletion,
    other,
    put,
  };
}
export type World = Awaited<ReturnType<typeof world>>;
export const results = (d: Device) =>
  d.sent.filter((f): f is Extract<Frame, { type: "result" }> => f.type === "result");
export const items = (d: Device) => d.sent.filter((f): f is Item => f.type === "item");
export const read = async (d: Device, from = 0) => {
  d.frame({ type: "read", from });
  await settle();
};
/** The kind of each position of the journal, as the relay indexes it. */
export const kinds = (w: World) => w.journal.placed.map((p) => p.kind);
export const tombstoneAt = (d: Device, position: number) => {
  const f = items(d).findLast((i) => i.position === position);
  return f?.kind === 5 ? f.tombstone : undefined;
};

/** What a start of `dir` serves: the relay as `serve` builds it. */
export async function started(dir: string) {
  const s = fakeSeam();
  const found = await start(dir, {
    seam: s.seam,
    log: s.log,
    exec: () => {},
    platform,
    os: "darwin",
  });
  assert.equal(found.state, "serving");
  if (found.state !== "serving") throw new Error("not serving");
  track(found.lock);
  return found;
}

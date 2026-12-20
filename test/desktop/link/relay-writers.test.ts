/**
 * The app's rows of the model's writers table (P1 design 2.6: kinds 1, 2 and 10, and the thread's note, a kind 11) against a real
 * relay: each message is sent through the link's `channels:send` over a paired connection, and read
 * back by the scripted device, which checks the header's `thread` and the content it opens.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { ArgOf, Results } from "../../../desktop/host-interface.ts";
import { createChannels } from "../../../desktop/link/channels.ts";
import { Hub } from "../../../desktop/link/hub.ts";
import type { LinkHooks, PairingCore } from "../../../desktop/link/pairing.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { fieldName } from "../../../src/protocol/fields.ts";
import { deviceId } from "../../../src/protocol/ids.ts";
import { SIGN } from "../../../src/protocol/index.ts";
import { rig } from "../../chat/relay/relay-rig.ts";
import { makeProof } from "../../protocol/proof.ts";
import { connection, device, isDo, stopAll } from "./driver-rig.ts";

type Message = ArgOf<"channels:send">["message"];

/**
 * The scripted device's relay, and the app's device added to its person with a connection of its own
 * under the link's handlers. `sent` sends one message through them and gives what the relay holds of
 * it, as the scripted device reads and opens it.
 */
async function paired(t: TestContext) {
  const r = await rig({ space: true });
  t.after(async () => {
    await stopAll();
    await r.stop();
    await r.relay.close();
  });
  // A root the scripted device posts while its epoch is the current one: the thread the app writes in.
  const root = { device: toHex(r.alice.first.id), name: (await r.send({ kind: 1 }, {})).name };
  const app = device();
  const keys = { kind: "app" as const, signing: app.signing, receiving: app.receiving };
  await r.entry({
    kind: "add",
    device: keys,
    proof: makeProof(app.platform, SIGN, r.alice.id, keys),
  });
  // An epoch of each channel sealed to the app too: what it writes, the scripted device can open.
  await r.epoch();
  await r.talk.epoch();

  let hooks: LinkHooks = {};
  const made = connection({
    device: app,
    host: "localhost",
    port: r.port,
    pin: r.relayKey,
    person: r.alice.id,
    heard: (event) => hooks.heard?.(event),
  });
  const { handlers } = createChannels({
    env: { hub: new Hub(() => {}) },
    connection: () => made.connection,
    platform: () => app.platform,
    use: (added: LinkHooks) => {
      hooks = added;
    },
  } as unknown as PairingCore);
  made.connection.start();
  await made.wait(isDo("loaded"), 0, 60);

  const sent = async (message: Message) => {
    let answer: Results["channels:send"] | undefined;
    // `not-member` and `not-ready` stand until the link has read the channel.
    for (let tries = 0; tries < 200 && answer?.is !== "queued"; tries++, await delay(50))
      answer = await handlers["channels:send"]({ message }, 1);
    assert.ok(answer?.is === "queued", JSON.stringify(answer));
    const { name } = answer;
    for (let tries = 0; tries < 200; tries++, await delay(50)) {
      const held = (await r.held()).messages.find((m) => toHex(m.name) === name);
      if (held) return { header: held, content: r.body(held) };
    }
    return assert.fail("the relay never held the message");
  };
  const self = deviceId(app.platform, app.signing, app.receiving);
  return { r, channel: toHex(r.talk.channel), root, sent, app, self };
}

const hexRef = (ref: { device: Uint8Array; name: Uint8Array } | undefined) =>
  ref && { device: toHex(ref.device), name: toHex(ref.name) };

test("writers row 1: a text of the link's has the page's thread in its header, and none at the top", {
  timeout: 300_000,
}, async (t) => {
  const { channel, root, sent } = await paired(t);
  const top = await sent({ is: "text", channel, text: "hello", files: [] });
  assert.deepEqual(
    [top.header.kind, top.header.thread, top.content],
    [1, undefined, { markdown: "hello" }],
  );
  const bytes = new Uint8Array([1, 2, 3]);
  const reply = await sent({
    is: "text",
    channel,
    thread: root,
    text: "in the thread",
    files: [{ bytes, type: "image/png", name: "a.png" }],
  });
  assert.equal(reply.header.kind, 1);
  assert.deepEqual(hexRef(reply.header.thread), root);
  assert.equal(reply.content.markdown, "in the thread");
  assert.equal(reply.header.blobs.length, 1);
});

test("writers row 2: a prompt of the link's is to the bot, in the page's thread, with its image's digest", {
  timeout: 300_000,
}, async (t) => {
  const { r, channel, root, sent } = await paired(t);
  const bytes = new Uint8Array([7, 8, 9]);
  const prompt = await sent({
    is: "prompt",
    channel,
    bot: toHex(r.botId),
    thread: root,
    text: "look ",
    files: [{ bytes, type: "image/png", name: "image-1.png" }],
    images: [{ at: 5, name: "image-1.png" }],
  });
  assert.equal(prompt.header.kind, 2);
  assert.deepEqual(prompt.header.to, r.botId);
  assert.deepEqual(hexRef(prompt.header.thread), root);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const { thread: _header, ...content } = prompt.content; // `body` adds the header's thread
  assert.deepEqual(content, { text: "look ", images: [{ at: 5, name: "image-1.png", sha256 }] });
});

test("writers row 10: a reply of the link's names the request, goes to its sender and stays in its thread", {
  timeout: 300_000,
}, async (t) => {
  const { r, channel, root, sent } = await paired(t);
  const request = { device: toHex(r.botId), name: "ab".repeat(16) };
  const reply = await sent({
    is: "reply",
    channel,
    request,
    thread: root,
    answer: { type: "permission", allow: true },
  });
  assert.equal(reply.header.kind, 10);
  assert.deepEqual(reply.header.to, r.botId);
  assert.deepEqual(hexRef(reply.header.re), request);
  assert.deepEqual(hexRef(reply.header.thread), root);
  assert.deepEqual(reply.content.answer, { type: "permission", allow: true });
});

test("writers row 11: a note of the link's is the field message of its thread's root, sent by this device", {
  timeout: 300_000,
}, async (t) => {
  const { app, channel, root, sent, self } = await paired(t);
  const rootRef = { device: Buffer.from(root.device, "hex"), name: Buffer.from(root.name, "hex") };
  const name = toHex(fieldName(app.platform, rootRef, "note"));
  for (const text of ["Why it exists\nand where I left off", ""]) {
    const note = await sent({ is: "note", channel, thread: root, text });
    assert.equal(note.header.kind, 11);
    assert.equal(note.header.to, undefined);
    assert.deepEqual(hexRef(note.header.thread), root);
    assert.deepEqual(hexRef(note.header.re), { device: toHex(self), name });
    assert.deepEqual(note.header.sender, self);
    const { thread: _header, ...content } = note.content; // `body` adds the header's thread
    assert.deepEqual(content, { note: text });
  }
});

test("writers row 11: a state of the link's is the field message of its thread's root, sent by this device", {
  timeout: 300_000,
}, async (t) => {
  const { app, channel, root, sent, self } = await paired(t);
  const rootRef = { device: Buffer.from(root.device, "hex"), name: Buffer.from(root.name, "hex") };
  const name = toHex(fieldName(app.platform, rootRef, "state"));
  for (const state of ["done", "active"] as const) {
    const made = await sent({ is: "state", channel, thread: root, state });
    assert.equal(made.header.kind, 11);
    assert.equal(made.header.to, undefined);
    assert.deepEqual(hexRef(made.header.thread), root);
    assert.deepEqual(hexRef(made.header.re), { device: toHex(self), name });
    assert.deepEqual(made.header.sender, self);
    const { thread: _header, ...content } = made.content; // `body` adds the header's thread
    assert.deepEqual(content, { state });
  }
});

/**
 * A prompt with files against a real relay in a child process, through the real `Link` (design 3.3 of the
 * attachments design): the blob is fetched by its sealed size, a start waits while a message waits for a blob,
 * a bot restarted mid-fetch reads the prompt again, and every end of a get but a drop is `undefined`.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { relayChat } from "../../../src/chat/relay/module.ts";
import type { ChatInbound, InboundMessage } from "../../../src/chat/seam.ts";
import type { ChatContext } from "../../../src/core/port.ts";
import { rowOf } from "../../../src/protocol/items.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { until } from "../../relay/bot-rig.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { fill } from "../../relay/world.ts";
import { PLAIN_CAPABILITIES } from "../../support/plain-agent.ts";
import { png } from "../../support/png.ts";
import { hop } from "./hop.ts";
import { botOn, caughtUp, incarnation, rig, settled } from "./relay-rig.ts";
import { storedDecisions } from "./stored.ts";

const file = (n: number, size = 100) => ({
  bytes: Uint8Array.from({ length: size }, (_, i) => (i + n) % 251),
  type: "image/png",
  name: `${n}.png`,
});
const rows = async (r: Awaited<ReturnType<typeof rig>>) =>
  (await r.held()).messages.map((m) => rowOf(m));

test(
  "a prompt with a file is fetched through the link by its sealed size, and runs once",
  DARWIN,
  async () => {
    const r = await rig();
    const fetched: { size: number; got: number | undefined }[] = [];
    const b = botOn(r, {
      fetch: (real) => async (id, size) => {
        const bytes = await real(id, size);
        fetched.push({ size, got: bytes?.length });
        return bytes;
      },
    });
    try {
      b.connection.start();
      await b.rested();
      await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "see" }, [
        file(1),
        file(2, 70_000),
      ]);
      await b.until(() => b.messages.length === 1);
      await settled(r, b);
      assert.deepEqual(
        fetched.map((f) => f.size).sort((x, y) => x - y),
        [116, 70_016],
        "the file's size and the seal's 16 bytes, which the link checks the stream against",
      );
      assert.ok(fetched.every((f) => f.got === f.size));
      assert.equal(b.messages.length, 1);
      assert.deepEqual(await rows(r), ["prompt", "started"]);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "while a message waits for a blob no start is sent, and the start held goes the moment the wait ends",
  DARWIN,
  async () => {
    const r = await rig();
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const b = botOn(r, {
      fetch: (real) => async (id, size) => {
        await gate;
        return real(id, size);
      },
    });
    try {
      // Both are on the relay before the bot reads: P's start would be read back behind M.
      const to = { to: r.botId, incarnation: await r.incarnation() };
      await r.send(to, { text: "p" });
      await r.send(to, { text: "m" }, [file(1)]);
      b.connection.start();
      await b.rested();
      await caughtUp(r, b);
      assert.deepEqual(await rows(r), ["prompt", "prompt"], "P's start is held behind M's wait");
      assert.equal(b.messages.length, 0);
      open();
      await b.until(async () => (await rows(r)).filter((k) => k === "started").length === 2);
      await b.until(() => b.messages.length === 2);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a prompt without files read before a waiting one runs after a stop in the middle of the fetch",
  DARWIN,
  async () => {
    const r = await rig();
    const first = botOn(r, { fetch: () => () => new Promise(() => {}) }); // the relay never answers
    try {
      const to = { to: r.botId, incarnation: await r.incarnation() };
      await r.send(to, { text: "p" });
      await r.send(to, { text: "m" }, [file(1)]);
      first.connection.start();
      await first.rested();
      await caughtUp(r, first);
      assert.deepEqual(await rows(r), ["prompt", "prompt"]);
      assert.equal(storedDecisions(first.store).size, 0);
    } finally {
      await first.stop();
    }
    const again = botOn(r);
    try {
      again.connection.start();
      await again.until(() => again.messages.length === 2);
      assert.deepEqual(again.messages.map((m) => m.text).sort(), ["m", "p"]);
      await again.until(async () => (await rows(r)).filter((k) => k === "started").length === 2);
      assert.deepEqual(
        (await rows(r)).filter((k) => k === "closing" || k === "ended" || k === "not-run"),
        [],
        "neither is said cut or not read",
      );
    } finally {
      await again.stop();
      await r.stop();
    }
  },
);

test(
  "a drop of the connection in the middle of a fetch resumes it on the next, and the prompt runs once",
  DARWIN,
  async () => {
    const r = await rig();
    const via = await hop(() => r.port);
    const b = botOn(r, { port: via.port });
    try {
      b.connection.start();
      await b.rested();
      const to = { to: r.botId, incarnation: incarnation(b) };
      const at = via.state.last;
      via.state.cutAt = at + 700_000; // inside the stream of a 1.4 MB blob, which is far larger than anything else on the wire
      await r.send(to, { text: "big" }, [file(3, 1_400_000)]);
      await b.until(() => b.messages.length === 1);
      assert.equal(via.state.cut, 1, "the connection was cut");
      assert.ok(via.state.connections >= 2, "and dialed again");
      assert.equal(b.messages.length, 1);
    } finally {
      await b.stop();
      await r.stop();
      via.close();
    }
  },
);

test(
  "a get the relay refuses, a blob it lacks and a link that ends answer undefined",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r);
    try {
      b.connection.start();
      await b.rested();
      assert.equal(
        await b.connection.getBlob(fill(7, 32) as Bytes, 116),
        undefined,
        "no such blob",
      );
      assert.equal(await b.connection.getBlob(fill(7, 31) as Bytes, 116), undefined, "not an id");
      await r.send({ to: r.botId, incarnation: incarnation(b) }, { text: "m" }, [file(1)]);
      const [id] = (await r.held()).messages.flatMap((m) => m.blobs);
      assert.ok(id);
      assert.equal(await b.connection.getBlob(id, 99), undefined, "the stream is of another size");
      assert.equal((await b.connection.getBlob(id, 116))?.length, 116);
      const ended = b.connection.getBlob(fill(8, 32) as Bytes, 116);
      await b.connection.stop();
      assert.equal(await ended, undefined, "the link ended");
      assert.equal(await b.connection.getBlob(id, 116), undefined, "and takes no more");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "the module applies the context's image limits to a prompt's files: an image within them reaches the core",
  DARWIN,
  async () => {
    const r = await rig();
    const picture = png(20, 10);
    const context = {
      variables: {
        RELAY_ADDRESS: `127.0.0.1:${r.port}`,
        PARDNER_BOT_HANDLE: "wired",
      },
      configDir: r.dir,
      scratchDir: join(r.dir, "uploads"),
      images: PLAIN_CAPABILITIES.images,
    } as unknown as ChatContext;
    const messages: InboundMessage[] = [];
    let told = 0;
    const core = {
      message: async (m: InboundMessage) => {
        messages.push(m);
      },
      caughtUp: async () => {
        told++;
      },
    } as unknown as ChatInbound;
    const provider = await relayChat().build(context);
    try {
      await provider.start(core);
      await until(() => told === 1, "the catch-up");
      await r.send({ to: r.botId, incarnation: await r.incarnation() }, { text: "see" }, [
        { bytes: picture, type: "image/png", name: "s.png" },
      ]);
      await until(() => messages.length === 1, "the prompt");
      assert.deepEqual(await messages[0]?.content(), [
        { type: "text", text: "see" },
        { type: "image", mediaType: "image/png", data: Buffer.from(picture).toString("base64") },
      ]);
    } finally {
      await provider.stop();
      await provider.close();
      await r.stop();
    }
  },
);

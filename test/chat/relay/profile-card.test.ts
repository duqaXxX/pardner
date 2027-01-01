/**
 * The bot's card against a real relay in a child process (bot card design 3): the profile says the
 * bot takes one, a request of the owner's is stored and written in the profile without waiting the
 * minute, and the card is kept across a restart and a lost `card.json`.
 */

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CardFile } from "../../../src/chat/relay/card.ts";
import { loadPairing } from "../../../src/chat/relay/pairing.ts";
import { identityOf } from "../../../src/chat/relay/store.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { icon } from "../../support/icon.ts";
import { botOn, rig, settled, stepClock } from "./relay-rig.ts";

const ENV = icon(1);
const PICTURE = icon(2);
const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const file = { bytes: PICTURE, type: "image/png", name: "picture" };

type Rig = Awaited<ReturnType<typeof rig>>;

/** The bot's profiles the relay holds, in its order, each with what a device opens of it. */
async function profiles(r: Rig) {
  const { messages } = await r.held();
  return messages
    .filter((m) => rowOf(m) === "profile")
    .map((m) => {
      const { card, icon } = r.body(m) as { card?: unknown; icon?: string };
      return { card, icon };
    });
}

/** The answers the bot wrote to card requests: the text of each, and how many blobs it carries. */
async function answers(r: Rig) {
  const { messages } = await r.held();
  return messages
    .filter((m) => rowOf(m) === "control-answer")
    .map((m) => {
      const { markdown } = r.body(m) as { markdown: string };
      return { markdown, blobs: m.blobs.length };
    });
}

/** A card request of alice's app, under the relay's incarnation, as a control. */
const ask = async (r: Rig, fields: object, files: (typeof file)[] = []) =>
  r.send(
    { ...head("control"), to: r.botId, incarnation: await r.incarnation() },
    { panel: "card", ...fields },
    files,
  );

test(
  "a card request is stored and in the profile at once, the owner's picture as its icon; a removal gives the configured icon back; a seed counts only with no card",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const start = () =>
      botOn(r, { profile: { name: "mini", icon: ENV }, profileClock: time.clock, owner: true });
    let b = start();
    const written = async (count: number) => {
      await b.until(async () => (await profiles(r)).length === count);
      return (await profiles(r))[count - 1];
    };
    try {
      b.connection.start();
      await b.rested();
      assert.deepEqual(await written(1), { card: true, icon: base64(ENV) });

      await ask(r, { card: { picture: true }, seed: { name: "Rosie", description: "Old line" } }, [
        file,
      ]);
      // No clock is advanced: the minute of the first write has not passed.
      assert.deepEqual(await written(2), {
        card: { name: "Rosie", description: "Old line", picture: true },
        icon: base64(PICTURE),
      });
      assert.deepEqual(await answers(r), [{ markdown: "", blobs: 1 }]);
      await b.stop();

      b = start();
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "what it holds is what it wrote");
      await ask(r, { card: { picture: null }, seed: { name: "Another Mac's" } });
      assert.deepEqual(await written(3), {
        card: { name: "Rosie", description: "Old line" },
        icon: base64(ENV),
      });

      // card.json lost: the card is the newest profile's, so a seed still brings nothing back.
      await b.stop();
      rmSync(join(r.dir, "card.json"));
      b = start();
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await profiles(r)).length, 3);
      await ask(r, { card: { description: null }, seed: { name: "Another Mac's" } });
      assert.deepEqual(await written(4), { card: { name: "Rosie" }, icon: base64(ENV) });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a card stored and not yet in the profile is written at the next start; a card.json lost with the picture keeps the profile's icon",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const start = () => botOn(r, { profile: { name: "mini", icon: ENV }, owner: true });
    let b = start();
    try {
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      await b.stop();
      const pairing = loadPairing(r.dir);
      new CardFile(r.dir, identityOf(platform, pairing.device, pairing.relay)).save({
        name: "Rosie",
        picture: PICTURE,
      });
      b = start();
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 2);
      const mine = { card: { name: "Rosie", picture: true }, icon: base64(PICTURE) };
      assert.deepEqual((await profiles(r))[1], mine);

      await b.stop();
      rmSync(join(r.dir, "card.json"));
      b = start();
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "the newest profile's card and picture are held");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

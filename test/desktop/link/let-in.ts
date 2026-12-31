/** Alice, of the chat's relay rig, letting an app of a window test in by a text (entry design 7). */
import assert from "node:assert/strict";
import { openEntryBox } from "../../../src/protocol/entry-box.ts";
import {
  encodeEntryText,
  entrySealingKey,
  entryTextHash,
  entryToken,
  entryTokenHash,
} from "../../../src/protocol/entry-text.ts";
import type { rig } from "../../chat/relay/relay-rig.ts";
import { platform } from "../../relay/support.ts";
import { type PageSide, phase } from "./page-side.ts";

/**
 * The unpaired `app` enters alice's devices by a text she opens at the rig's relay (entry design 7): she adds what its knock
 * asks, and `Yes` is pressed. Gives what the knock asked, once the app is paired.
 */
export async function letIn(r: Awaited<ReturnType<typeof rig>>, app: PageSide) {
  const secret = new Uint8Array(32).fill(9);
  const text = {
    address: `localhost:${r.port}`,
    relay: r.relayKey,
    person: r.alice.id,
    secret,
  };
  const invite = {
    type: "invite",
    hashed: entryTokenHash(platform, entryToken(platform, secret)),
  } as const;
  // The relay holds what alice opened for an hour, past this connection's end; a round trip shows it has it.
  await r.as(async (link) => {
    link.send(invite);
    await link.read(0);
  });
  const from = await app.mark();
  assert.deepEqual(
    await app.call("enterText", { text: encodeEntryText(platform, text), pasted: true }),
    {},
  );
  await app.until(
    "the code, once the knock is at the relay",
    (h) => phase("entering")(h) && h.value.code !== undefined,
    from,
  );
  // The same text opened again gives back the box the knock left.
  const box = await r.as(async (link) => {
    link.send(invite);
    for (;;) {
      const frame = await link.next();
      assert.ok(frame.type !== "closed" && frame.type !== "silent", frame.type);
      if (frame.type === "invite-is" && frame.box) return frame.box;
    }
  });
  const read = openEntryBox(
    platform,
    entrySealingKey(platform, secret),
    entryTextHash(platform, text),
    box,
  );
  assert.ok(read.ok);
  const { request } = read.value;
  await r.entry({ kind: "add", device: request.device, proof: request.proof });
  await app.until("the question", (h) => phase("entering")(h) && h.value.asking === true, from);
  await app.call("confirmEntry");
  await app.until("paired", phase("paired"), from, 60_000);
  return request;
}

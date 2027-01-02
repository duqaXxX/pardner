/**
 * The link's driver as a person's first device on a fresh relay: it enrols with the secret, makes a
 * channel, sends a message with a file and reads it back, fetches, pages and searches it, then starts
 * again from its store with no secret and is served. The relay is reached by name.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { RelayEvent } from "../../../app/link/connection.ts";
import { LinkStore, StoreClaimed } from "../../../app/link/link-store.ts";
import { StoreBusy } from "../../../app/link/store-disk.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { testHost } from "../../support/link-host.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { connection, delivered, device, isDo, stopAll } from "./driver-rig.ts";
import { enrolment } from "./relay-rig.ts";

const messages = (events: RelayEvent[]): MessageView[] =>
  events.flatMap((e) =>
    e.do === "delivered" ? e.views.filter((v): v is MessageView => v.do === "message") : [],
  );

/** Asks `call` again while it is refused for a moment: not at rest yet, or busy. */
async function settled<T extends { is: string; why?: unknown }>(call: () => Promise<T>) {
  for (let tries = 0; ; tries++) {
    const answer = await call();
    if (answer.is !== "refused" || !["busy", "not-ready"].includes(String(answer.why)))
      return answer;
    assert.ok(tries < 200, `still ${String(answer.why)}`);
    await delay(50);
  }
}

test("the link's driver enrols a first device, sends and reads a file, and stays served after a restart", {
  timeout: 300_000,
}, async (t) => {
  const relay = new RelayProcess();
  const printed = t.mock.method(console, "error", () => {});
  try {
    const target = await relay.open();
    const d = device();
    const { enrol, person } = enrolment(d, target);
    const where = { device: d, host: "localhost", port: target.port, pin: target.relay, person };

    const first = connection({ ...where, enrol, typedName: "Alice", ownName: "Mac" });
    first.connection.start();
    await first.wait(isDo("enrolled"), 0, 60);
    await first.wait(isDo("loaded"), 0, 60);

    // One connection holds the store, and one process the folder.
    assert.throws(() => connection({ ...where, store: first.store }), StoreClaimed);
    assert.throws(
      () => new LinkStore(testHost(), d.folder, first.store.identity, () => {}),
      StoreBusy,
    );

    // A channel, a message with a file of three frames, read back and fetched.
    const made = await settled(() => first.connection.createChannel("general"));
    assert.ok(made.is === "created", made.is);
    const channel: Bytes = made.channel;
    const file = new Uint8Array(randomBytes(1_200_000));
    const sent = await settled(() =>
      first.connection.send(channel, {
        ...head("text"),
        content: '{"markdown":"hello"}',
        files: [{ bytes: file, type: "application/octet-stream", name: "data.bin" }],
      }),
    );
    assert.ok(sent.is === "queued", sent.is);
    const named = (m: MessageView) => Buffer.from(m.name).equals(sent.name) && m.files?.length;
    await first.wait(
      (e) => e.do === "delivered" && messages([e]).some((m) => Boolean(named(m))),
      0,
      60,
    );
    const view = messages(first.events).find((m) => Boolean(named(m))) as MessageView;
    const fetched = await first.connection.fetch(channel, view.files?.[0]?.blob as Bytes);
    assert.ok(fetched.is === "file", fetched.is);
    assert.ok(Buffer.from(fetched.bytes).equals(file), "the file comes back as it was sent");
    assert.equal(await first.connection.aloneIn(channel), true);

    // A page of the channel, then a search that finds the message.
    const page = await settled(() => first.connection.page(channel));
    assert.ok(page.is === "asked", page.is);
    await first.wait((e) => e.do === "page" && e.page === page.page, 0, 30);
    assert.equal(typeof (await first.connection.floor(channel)), "number");
    const ask = { scope: { channel }, older: true };
    const hits: [number, string][] = [];
    for (let left: string | undefined = "copy"; left; ) {
      const since = first.events.length;
      assert.deepEqual(await first.connection.searchOpen(1, "HELL", ask), { is: "asked" });
      await first.wait((e) => e.do === "found", since, 30);
      const found = first.events.slice(since).find((e) => e.do === "found");
      hits.push(...(found?.hits ?? []).map((h): [number, string] => [h.position, h.snippet]));
      left = found?.left;
    }
    assert.deepEqual(hits, [[view.position, "hello"]]);
    await first.connection.searchStop(1);

    const reading = await first.connection.recoveryReading();
    assert.ok(reading?.current && reading.epochs.length > 0);
    await first.connection.stop();

    // The secret is in no file of the store, and in nothing the link wrote out.
    const forms = [
      Buffer.from(enrol.secret),
      Buffer.from(Buffer.from(enrol.secret).toString("hex")),
      Buffer.from(Buffer.from(enrol.secret).toString("base64").replace(/=+$/, "")),
    ];
    const files = readdirSync(d.folder);
    assert.ok(files.includes("link.json") && files.includes("outbox.json"), files.join(", "));
    for (const name of files) {
      const held = readFileSync(join(d.folder, name));
      assert.ok(!forms.some((form) => held.includes(form)), `${name} holds the secret`);
    }
    const said = [...first.words, ...printed.mock.calls.flatMap((call) => call.arguments)].join(
      " ",
    );
    assert.ok(!forms.slice(1).some((form) => said.includes(form.toString())));

    // The next run is given what this one stored, and needs no secret.
    const stored = JSON.parse(readFileSync(join(d.folder, "link.json"), "utf8")) as {
      head: { n: number };
    };
    assert.ok(stored.head.n > 0, "the head read is stored");
    const again = connection(where);
    again.connection.start();
    const rested = await again.wait(delivered("rest"), 0, 60);
    await again.wait(isDo("loaded"), 0, 60);
    const incarnation = again.events
      .slice(0, rested + 1)
      .flatMap((e) => (e.do === "delivered" ? e.views : []))
      .find((v) => v.do === "incarnation");
    assert.equal(
      (incarnation as { first?: boolean } | undefined)?.first,
      false,
      "the stored incarnation was given back",
    );
    assert.ok(!again.events.some((e) => e.do === "enrol-refused" || e.do === "enrolled"));
  } finally {
    await stopAll();
    await relay.close();
  }
});

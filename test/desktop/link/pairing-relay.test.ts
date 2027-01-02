/**
 * The pairing controller against a real relay:
 * a fresh relay is set up, the sheet confirmed, the first device enrolled, and a restart with no
 * secret stays paired. Then what the device's copy shows with the relay down. The relay is reached by name.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Events, Phase, Reading } from "../../../app/host-interface.ts";
import { Hub } from "../../../app/link/hub.ts";
import { openStores } from "../../../app/link/stores.ts";
import { createLink } from "../../../app/link/table.ts";
import type { ToMain } from "../../../app/link-wire.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { encodeEntryText } from "../../../src/protocol/entry-text.ts";
import type { View } from "../../../src/protocol/index.ts";
import { testHost } from "../../support/link-host.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { until } from "./driver-rig.ts";

/** The link as its process makes it, with the real connection. */
function link(data: string) {
  const said: ToMain[] = [];
  const hub = new Hub((message) => said.push(message));
  const { pairing, table } = createLink({
    host: testHost(),
    data,
    set: "dev",
    device: "Mac",
    ownName: "Mac",
    hub,
    openStores: () => openStores(data, testHost()),
  });
  const last = <E extends keyof Events>(event: E) =>
    said
      .flatMap((m) => (m.is === "event" && m.event === event ? [m.payload as Events[E]] : []))
      .at(-1);
  const wait = (matches: () => boolean) =>
    until(matches, 60, () => `the phase stayed ${JSON.stringify(pairing.core.phase())}`);
  const phase = (is: Phase["is"]) => wait(() => pairing.core.phase().is === is);
  /** The words of each message the pages were told, in order. */
  const texts = () =>
    said
      .flatMap((m) =>
        m.is === "event" && m.event === "link:reading" ? [m.payload as Reading] : [],
      )
      .flatMap((e) => (e.is === "delivered" ? (e.views as unknown as View[]) : []))
      .flatMap((v) => (v.do === "message" && v.text !== undefined ? [v.text] : []));
  return { pairing, table, said, last, wait, phase, texts };
}

test("the controller sets up a first device on a fresh relay, and a restart stays paired", {
  timeout: 300_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.mock.method(console, "error", () => {});
  const data = join(tempDirSync("pardner-test-pairing-relay-"), "data");
  const first = link(data);
  let again: ReturnType<typeof link> | undefined;
  try {
    const target = await relay.open();
    assert.ok(target.secret, "the fresh relay gave no enrolment secret");
    await first.pairing.launch();
    await first.phase("unpaired");

    const text = encodeEntryText(createNodePlatform(), {
      address: `localhost:${target.port}`,
      relay: target.relay,
      secret: target.secret,
    });
    const asked = first.table["pairing:enter"]({ text, pasted: true, name: "Alice" }, 1);
    await first.phase("sheet");
    await first.table["pairing:sheet-answer"]({ confirmed: true }, 1);
    assert.deepEqual(await asked, {});
    await first.phase("paired");
    await first.wait(() => first.last("link:light") === "connected");
    const stored = first.pairing.core.stores().pairing.load();
    assert.equal(stored?.stage, "paired");
    assert.equal(stored?.genesis, undefined);
    assert.equal(toHex(stored?.relay.key as Uint8Array), toHex(target.relay));
    await first.pairing.stop();

    again = link(data);
    await again.pairing.launch();
    assert.deepEqual(again.pairing.core.phase(), { is: "paired" });
    const served = again;
    await served.wait(() => served.last("link:light") === "connected");
    assert.deepEqual(served.pairing.core.phase(), { is: "paired" });
    // The link's store is given back once the connection ended: an erase right after it opens it.
    await served.pairing.core.eraseAll();
    assert.equal(served.pairing.core.stores().pairing.load(), undefined);
  } finally {
    await first.pairing.stop();
    await again?.pairing.stop();
    await relay.close();
  }
});

test("a launch with the relay down shows the conversation from the device's copy, which no file holds in clear", {
  timeout: 300_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.mock.method(console, "error", () => {});
  const data = join(tempDirSync("pardner-test-pairing-relay-"), "data");
  const first = link(data);
  let again: ReturnType<typeof link> | undefined;
  const words = "kept on this device";
  try {
    const target = await relay.open();
    assert.ok(target.secret, "the fresh relay gave no enrolment secret");
    await first.pairing.launch();
    const text = encodeEntryText(createNodePlatform(), {
      address: `localhost:${target.port}`,
      relay: target.relay,
      secret: target.secret,
    });
    const entering = first.table["pairing:enter"]({ text, pasted: true, name: "Alice" }, 1);
    await first.phase("sheet");
    await first.table["pairing:sheet-answer"]({ confirmed: true }, 1);
    await entering;
    await first.wait(() => first.last("link:light") === "connected");
    const made = await first.table["channels:create"]({ name: "docs" }, 1);
    assert.ok(made.is === "created", made.is);
    await first.wait(() => first.last("link:channels")?.creating === undefined);
    const message = { is: "text" as const, channel: made.channel, text: words, files: [] };
    const sent = await first.table["channels:send"]({ message }, 1);
    assert.equal(sent.is, "queued");
    await first.wait(() => first.texts().some((text) => text.includes(words)));
    await first.pairing.stop();
    await relay.close();

    const folder = join(data, "copy");
    const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) =>
      f.isFile(),
    );
    assert.ok(files.length > 2, "a key, the state and a thread");
    for (const file of files)
      assert.ok(!readFileSync(join(file.parentPath, file.name)).includes(words), file.name);

    again = link(data);
    const offline = again;
    await offline.pairing.launch();
    await offline.wait(() => offline.last("link:relay")?.reachable === false);
    // A plain message comes by the channel's page, which the main window asks at `loaded`.
    const asked = await offline.table["history:page"]({ channel: made.channel }, 1);
    assert.equal(asked.is, "asked");
    await offline.wait(() => offline.texts().some((text) => text.includes(words)));
    assert.ok(
      !offline.said.some(
        (m) =>
          m.is === "event" && m.event === "link:reading" && (m.payload as Reading).is === "reached",
      ),
    );
  } finally {
    await first.pairing.stop();
    await again?.pairing.stop();
    await relay.close();
  }
});

/**
 * The pairing controller against a real relay, ported from the frozen app's `FirstDeviceRelayTests`:
 * a fresh relay is set up, the sheet confirmed, the first device enrolled, and a restart with no
 * secret stays paired. The relay is reached by name.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { Events, Phase } from "../../../desktop/host-interface.ts";
import { Hub } from "../../../desktop/link/hub.ts";
import { openStores } from "../../../desktop/link/stores.ts";
import { createLink } from "../../../desktop/link/table.ts";
import type { ToMain } from "../../../desktop/link-wire.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { until } from "./driver-rig.ts";

/** The link as its process makes it, with the real connection. */
function link(data: string) {
  const said: ToMain[] = [];
  const hub = new Hub((message) => said.push(message));
  const { pairing, table } = createLink({
    data,
    set: "dev",
    ownName: "Mac",
    hub,
    openStores: () => openStores(data, fakeAddon()),
  });
  const last = <E extends keyof Events>(event: E) =>
    said
      .flatMap((m) => (m.is === "event" && m.event === event ? [m.payload as Events[E]] : []))
      .at(-1);
  const wait = (matches: () => boolean) =>
    until(matches, 60, () => `the phase stayed ${JSON.stringify(pairing.core.phase())}`);
  const phase = (is: Phase["is"]) => wait(() => pairing.core.phase().is === is);
  return { pairing, table, last, wait, phase };
}

test("the controller sets up a first device on a fresh relay, and a restart stays paired", {
  timeout: 180_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.mock.method(console, "error", () => {});
  const data = join(tempDirSync("pardner-pairing-relay-"), "data");
  const first = link(data);
  let again: ReturnType<typeof link> | undefined;
  try {
    const target = await relay.open();
    assert.ok(target.secret, "the fresh relay gave no enrolment secret");
    await first.pairing.launch();
    await first.phase("unpaired");

    const asked = first.table["pairing:set-up"](
      {
        address: `localhost:${target.port}`,
        relayKey: toHex(target.relay),
        secret: toHex(target.secret),
        name: "Alice",
      },
      1,
    );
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

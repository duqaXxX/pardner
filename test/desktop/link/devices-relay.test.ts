/**
 * Two devices of one person on a real relay, ported from the frozen app's `DevicesRelayTests`: the
 * first sets up, the second joins with the three values and shows its pairing string, the first
 * checks and confirms the add, both lists show both devices, a bot is added the same way, and the
 * first removes the second, which ends removed. The channels and files of that Swift test are the
 * channels' and the driver's own scenarios.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { DevicesState, Events, Phase } from "../../../desktop/host-interface.ts";
import { Hub } from "../../../desktop/link/hub.ts";
import { openStores } from "../../../desktop/link/stores.ts";
import { createLink } from "../../../desktop/link/table.ts";
import type { ToMain } from "../../../desktop/link-wire.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { pairingString, SIGN } from "../../../src/protocol/index.ts";
import { makeProof } from "../../protocol/proof.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { device, until } from "./driver-rig.ts";

/** The link as its process makes it, with the real connection. */
function link(ownName: string) {
  const data = join(tempDirSync("pardner-devices-relay-"), "data");
  const said: ToMain[] = [];
  const hub = new Hub((message) => said.push(message));
  const { pairing, table } = createLink({
    data,
    set: "dev",
    ownName,
    hub,
    openStores: () => openStores(data, fakeAddon()),
  });
  const list = (): DevicesState => {
    const told = said.flatMap((m) =>
      m.is === "event" && m.event === "link:devices" ? [m.payload as Events["link:devices"]] : [],
    );
    return told.at(-1) as DevicesState;
  };
  const wait = (matches: () => boolean, what: string) =>
    until(matches, 60, () => `${what}: ${JSON.stringify(pairing.core.phase())}`);
  const phase = (is: Phase["is"]) => wait(() => pairing.core.phase().is === is, `not ${is}`);
  return { pairing, table, list, wait, phase };
}

test("a second device joins, is added by the first and is removed by it", {
  timeout: 240_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.mock.method(console, "error", () => {});
  const first = link("First Mac");
  const second = link("Second Mac");
  try {
    const target = await relay.open();
    assert.ok(target.secret, "the fresh relay gave no enrolment secret");
    await first.pairing.launch();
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
    await first.wait(() => first.list().rows.length === 1, "the first device reads its log");
    const values = await first.table["devices:handoff"](null, 1);
    assert.ok(values);
    assert.equal(values.relayAddress, `localhost:${target.port}`);
    assert.equal(values.relayKey, toHex(target.relay));

    // The second joins with the values; the relay does not know it yet.
    await second.pairing.launch();
    assert.deepEqual(
      await second.table["pairing:join"](
        {
          address: values.relayAddress,
          relayKey: values.relayKey,
          person: values.person,
          name: "Second Mac",
        },
        1,
      ),
      {},
    );
    const joining = () => second.pairing.core.phase();
    await second.wait(() => {
      const now = joining();
      return now.is === "joining" && now.waiting;
    }, "not told to wait");
    const now = joining();
    assert.ok(now.is === "joining");

    const shown = await first.table["devices:inspect"]({ pairingString: now.pairingString }, 1);
    assert.ok(shown.is === "candidate", JSON.stringify(shown));
    assert.equal(shown.name, "Second Mac");
    assert.equal(shown.shortForm, now.shortForm, "the two screens show one short form");
    assert.deepEqual(await first.table["devices:confirm-add"]({ token: shown.token }, 1), {});

    await second.phase("paired");
    await first.wait(
      () => first.list().rows.length === 2 && !first.list().pendingEntry,
      "the first list lacks the second device",
    );
    await second.wait(() => second.list().rows.length === 2, "the second list lacks the first");
    const ids = (s: DevicesState) => s.rows.map((row) => row.id).sort();
    assert.deepEqual(ids(first.list()), ids(second.list()));
    const added = first.list().rows.find((row) => !row.isThisMac);
    assert.equal(added?.label, "Second Mac");
    assert.equal(added?.shortForm, now.shortForm);
    const self = (s: DevicesState) => s.rows.find((row) => row.isThisMac)?.id;
    assert.notEqual(self(first.list()), self(second.list()));
    const stored = first.pairing.core.stores().pairing.load();
    assert.equal(toHex(stored?.device as Uint8Array), self(first.list()));

    // A bot is a device of the person that a pairing string adds.
    const bot = device();
    const keys = { kind: "bot" as const, signing: bot.signing, receiving: bot.receiving };
    const proof = makeProof(bot.platform, SIGN, Buffer.from(values.person, "hex"), keys);
    const text = pairingString(bot.platform, keys, proof, "Helper");
    assert.ok(text.ok);
    const botShown = await first.table["devices:inspect"]({ pairingString: text.value }, 1);
    assert.ok(botShown.is === "candidate", JSON.stringify(botShown));
    assert.equal(botShown.kind, "bot");
    assert.deepEqual(await first.table["devices:confirm-add"]({ token: botShown.token }, 1), {});
    const botRow = () => first.list().rows.find((row) => row.kind === "bot");
    await first.wait(
      () => botRow()?.active === true && !first.list().pendingEntry,
      "the bot is not in the list",
    );
    assert.equal(
      await first.table["bots:set-note"]({ bot: botRow()?.id as string, name: "Helper" }, 1),
      "saved",
    );

    const other = added?.id as string;
    assert.deepEqual(
      await first.table["devices:confirm-removal"]({ chosen: [other], clicked: other }, 1),
      {},
    );
    await second.phase("removed");
    await first.wait(
      () =>
        first.list().removing.length === 0 &&
        first.list().rows.find((row) => row.id === other)?.active === false,
      "the removal did not end",
    );
    await first.wait(
      () => first.pairing.core.stores().pairing.load()?.removal === undefined,
      "the act is still stored",
    );
  } finally {
    await first.pairing.stop();
    await second.pairing.stop();
    await relay.close();
  }
});

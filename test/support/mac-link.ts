/**
 * The link as a Mac's process makes it, with the real connection and a stand-in enclave: the other
 * device of a test that runs on a real relay.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { encode } from "../../app/codec.ts";
import type { DevicesState, Events, Phase } from "../../app/host-interface.ts";
import { Hub } from "../../app/link/hub.ts";
import { openStores } from "../../app/link/stores.ts";
import { createLink } from "../../app/link/table.ts";
import type { ToMain } from "../../app/link-wire.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { until } from "../desktop/link/driver-rig.ts";
import { testHost } from "./link-host.ts";
import type { Target } from "./scripted-device/script.ts";
import { tempDirSync } from "./temp.ts";

export function macLink(ownName: string) {
  const data = join(tempDirSync("pardner-test-mac-link-"), "data");
  const said: ToMain[] = [];
  const hub = new Hub((message) => said.push(message));
  const { pairing, table } = createLink({
    host: testHost(),
    data,
    set: "dev",
    ownName,
    hub,
    openStores: () => openStores(data, testHost()),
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
  /** Whether a reading the link told holds `text`. */
  const read = (text: string) =>
    said.some(
      (m) => m.is === "event" && m.event === "link:reading" && encode(m.payload).includes(text),
    );
  /**
   * Sets the person up with this Mac as their first device on the fresh relay `target`, dialled at
   * `address`; returns the values the next device joins with.
   */
  const setUp = async (address: string, target: Target) => {
    assert.ok(target.secret, "the fresh relay gave no enrolment secret");
    await pairing.launch();
    const asked = table["pairing:set-up"](
      { address, relayKey: toHex(target.relay), secret: toHex(target.secret), name: "Alice" },
      1,
    );
    await phase("sheet");
    await table["pairing:sheet-answer"]({ confirmed: true }, 1);
    assert.deepEqual(await asked, {});
    await phase("paired");
    await wait(() => list().rows.length === 1, "the first device did not read its log");
    const values = await table["devices:handoff"](null, 1);
    assert.ok(values);
    return values;
  };
  /** Who `pairingString` says the device to add is, with the token `add` takes. */
  const inspect = async (pairingString: string) => {
    const shown = await table["devices:inspect"]({ pairingString }, 1);
    assert.ok(shown.is === "candidate", JSON.stringify(shown));
    return shown;
  };
  /** Confirms the add of the device `inspect` gave `token` for; the caller waits for what it needs of it. */
  const add = async (token: string) =>
    assert.deepEqual(await table["devices:confirm-add"]({ token }, 1), {});
  return { pairing, table, list, wait, phase, said, read, setUp, inspect, add };
}

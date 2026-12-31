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
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { encodeEntryText } from "../../src/protocol/entry-text.ts";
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
    device: "Mac",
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
  /** Sets the person up with this Mac as their first device on the fresh relay `target`, dialled at `address`. */
  const setUp = async (address: string, target: Target) => {
    assert.ok(target.secret, "the fresh relay gave no enrolment secret");
    await pairing.launch();
    const text = encodeEntryText(createNodePlatform(), {
      address,
      relay: target.relay,
      secret: target.secret,
    });
    const asked = table["pairing:enter"]({ text, pasted: true, name: "Alice" }, 1);
    await phase("sheet");
    await table["pairing:sheet-answer"]({ confirmed: true }, 1);
    assert.deepEqual(await asked, {});
    await phase("paired");
    await wait(() => list().rows.length === 1, "the first device did not read its log");
  };
  /** The text that lets a device or a bot in. */
  const openEntry = async () => {
    const opened = await table["devices:entry-open"](null, 1);
    assert.ok(opened?.text, JSON.stringify(opened));
    return opened.text;
  };
  /** `Add` for the device that asks, its `code` typed; returns the name it gave. The caller waits for what it needs of the add. */
  const add = async (code: string) => {
    await wait(() => list().entry?.step === "asked", "no device asked to join");
    const name = list().entry?.device?.name;
    assert.deepEqual(await table["devices:entry-add"]({ code }, 1), {});
    return name;
  };
  return { pairing, table, list, wait, phase, said, read, setUp, openEntry, add };
}

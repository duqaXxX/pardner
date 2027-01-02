/**
 * Two devices of one person on a real relay: the
 * first sets up, the second enters by the first's text and code, both lists show both devices, a bot
 * enters the same way, and the first removes the second, which ends removed. Channels and files are the
 * channels' and the driver's own scenarios.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DevicesState } from "../../../app/host-interface.ts";
import { enterByText } from "../../../src/chat/relay/enter.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { entryCodeText } from "../../../src/protocol/symbols.ts";
import { macLink } from "../../support/mac-link.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";

test("a second device joins, is added by the first and is removed by it", {
  timeout: 300_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.mock.method(console, "error", () => {});
  const first = macLink("First Mac");
  const second = macLink("Second Mac");
  try {
    const target = await relay.open();
    await first.setUp(`localhost:${target.port}`, target);

    // The second pastes the first's text, which types its code and adds it; the second is asked before it reads.
    await second.pairing.launch();
    assert.deepEqual(
      await second.table["pairing:enter"]({ text: await first.openEntry(), pasted: true }, 1),
      {},
    );
    const entering = () => {
      const phase = second.pairing.core.phase();
      return phase.is === "entering" ? phase : undefined;
    };
    await second.wait(() => entering()?.code !== undefined, "no code");
    assert.equal(await first.add(entering()?.code ?? ""), "Second Mac");
    await second.wait(() => entering()?.asking === true, "not told added");
    await second.table["pairing:confirm-entry"](null, 1);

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
    const self = (s: DevicesState) => s.rows.find((row) => row.isThisMac)?.id;
    assert.notEqual(self(first.list()), self(second.list()));
    const stored = first.pairing.core.stores().pairing.load();
    assert.equal(toHex(stored?.device as Uint8Array), self(first.list()));

    // A bot is a device of the person that enters by a text too.
    const entry = enterByText({
      directory: tempDirSync("pardner-test-devices-bot-"),
      text: await first.openEntry(),
      name: "Helper",
      changed: () => {},
    });
    assert.ok("done" in entry, JSON.stringify(entry));
    t.after(() => entry.stop());
    await first.wait(() => entry.view().code !== undefined, "the bot has no code");
    assert.equal(
      await first.add(entryCodeText(entry.view().code as Uint8Array<ArrayBuffer>)),
      "Helper",
    );
    assert.equal(first.list().entry?.device?.kind, "bot");
    await first.wait(() => entry.view().asking, "the bot was not told added");
    entry.yes();
    await entry.done;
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

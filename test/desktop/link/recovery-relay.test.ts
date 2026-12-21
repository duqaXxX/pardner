/**
 * A recovery on a real relay: a first device sets up, creates a channel and quits; a second Mac
 * recovers with the recovery key, distrusting the first and making a new key, opens the past and is
 * declared done.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { DevicesState, Events, Phase, RecoveryStep } from "../../../desktop/host-interface.ts";
import { Hub } from "../../../desktop/link/hub.ts";
import { openStores } from "../../../desktop/link/stores.ts";
import { createLink } from "../../../desktop/link/table.ts";
import type { ToMain } from "../../../desktop/link-wire.ts";
import { formatRecoveryKey } from "../../../desktop/recovery-text.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { until } from "./driver-rig.ts";

/** The link as its process makes it, with the real connection. */
function link() {
  const data = join(tempDirSync("pardner-test-recovery-relay-"), "data");
  const said: ToMain[] = [];
  const hub = new Hub((message) => said.push(message));
  const { pairing, table } = createLink({
    data,
    set: "dev",
    ownName: "Mac",
    hub,
    openStores: () => openStores(data, fakeAddon()),
  });
  const told = <E extends keyof Events>(event: E) =>
    said.flatMap((m) => (m.is === "event" && m.event === event ? [m.payload as Events[E]] : []));
  const list = () => told("link:devices").at(-1) as DevicesState;
  const wait = (matches: () => boolean, what: string) =>
    until(matches, 60, () => `${what}: ${JSON.stringify(pairing.core.phase())}`);
  const phase = (is: Phase["is"]) => wait(() => pairing.core.phase().is === is, `not ${is}`);
  const step = async (is: RecoveryStep["is"]) => {
    await wait(() => {
      const now = pairing.core.phase();
      return now.is === "recovering" && now.step.is === is;
    }, `not at ${is}`);
    return (pairing.core.phase() as Extract<Phase, { is: "recovering" }>).step;
  };
  const shownKey = async () => {
    await phase("sheet");
    const key = await table["pairing:recovery-key"](null, 1);
    assert.ok(key);
    return formatRecoveryKey(key);
  };
  return { pairing, table, told, list, wait, phase, step, shownKey };
}

test("a second Mac recovers with the key, removes the first, takes a new key and ends done", {
  timeout: 300_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.mock.method(console, "error", () => {});
  const first = link();
  const second = link();
  try {
    const target = await relay.open();
    assert.ok(target.secret, "the fresh relay gave no enrolment secret");
    const address = `localhost:${target.port}`;
    const relayKey = toHex(target.relay);
    await first.pairing.launch();
    const asked = first.table["pairing:set-up"](
      { address, relayKey, secret: toHex(target.secret), name: "Alice" },
      1,
    );
    const start = await first.shownKey();
    await first.table["pairing:sheet-answer"]({ confirmed: true }, 1);
    await asked;
    await first.phase("paired");
    await first.wait(() => first.list().rows.length === 1, "the first device reads its log");
    const values = await first.table["devices:handoff"](null, 1);
    assert.ok(values);
    const created = await first.table["channels:create"]({ name: "docs" }, 1);
    assert.equal(created.is, "created", JSON.stringify(created));
    await first.wait(() => {
      const channels = first.told("link:channels");
      return (
        channels.some((state) => state.creating !== undefined) &&
        channels.at(-1)?.creating === undefined
      );
    }, "the channel is not created at the relay");
    await first.pairing.stop();

    await second.pairing.launch();
    const recovering = second.table["pairing:recover"](
      { person: values.person, address, relayKey },
      1,
    );
    await second.step("type-key");
    await second.table["pairing:key-answer"]({ key: start }, 1);
    assert.deepEqual(await recovering, {});
    const question = await second.step("ask-devices");
    assert.ok(question.is === "ask-devices");
    assert.deepEqual(
      question.devices.map((d) => [d.kind, d.position, d.earlier]),
      [["app", 0, false]],
    );
    assert.equal(question.length, 1);
    assert.equal(await second.table["pairing:answer-devices"]({ kept: [] }, 1), true);
    const answering = second.table["pairing:answer-new-key"]({ make: true }, 1);
    const next = await second.shownKey();
    assert.notEqual(next, start);
    await second.table["pairing:sheet-answer"]({ confirmed: true }, 1);
    assert.deepEqual(await answering, {});

    const done = await second.step("done");
    assert.ok(done.is === "done");
    assert.equal(done.keep, undefined, "the key typed to start is not the current one");
    assert.equal(done.destroyable.length, 1);
    const stored = second.pairing.core.stores().pairing.load();
    assert.equal(stored?.stage, "paired");
    assert.equal(stored?.recovery, undefined);
    await second.table["pairing:recovery-done"](null, 1);
    await second.phase("paired");
    await second.wait(
      () => second.list().rows.filter((row) => row.active).length === 1,
      "the first device is still listed as active",
    );
    assert.equal(second.list().rows.length, 2);
  } finally {
    await first.pairing.stop();
    await second.pairing.stop();
    await relay.close();
  }
});

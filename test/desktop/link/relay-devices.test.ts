/**
 * Two of the link's drivers on one relay (device pairing design 3.4, 3.6, 3.9): the second device is
 * refused until the first adds it with the entry it built, then is served, and after its removal is
 * refused as removed. The relay is reached by name.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type {
  DeviceRequest,
  RelayConnection,
  RelayEvent,
} from "../../../desktop/link/connection.ts";
import { SIGN, type View } from "../../../src/protocol/index.ts";
import { makeProof } from "../../protocol/proof.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { connection, delivered, device, isDo, stopAll } from "./driver-rig.ts";
import { enrolment } from "./relay-rig.ts";

const refusedWith = (reason: number) => (e: RelayEvent) =>
  e.do === "delivered" &&
  e.views.some((v: View) => v.do === "refused" && (v as { reason?: number }).reason === reason);

/** The entry `request` asks for, built and sent: asked again while the log is not at rest. */
async function signed(c: RelayConnection, request: DeviceRequest) {
  for (let tries = 0; tries < 200; tries++, await delay(50)) {
    const built = await c.build(request);
    if (built.is === "refused" && built.why === "busy") continue;
    assert.ok(built.is === "built", JSON.stringify(built));
    const code = await c.submit(1, built.entry.signed, built.entry.sig);
    if (code === "busy") continue;
    assert.equal(code, 0);
    return;
  }
  assert.fail("the log never came to rest");
}

test("the link's drivers of two devices: the second is added, served, removed and then refused", {
  timeout: 180_000,
}, async () => {
  const relay = new RelayProcess();
  try {
    const target = await relay.open();
    const where = { host: "localhost", port: target.port, pin: target.relay };
    const one = device();
    const { enrol, person } = enrolment(one, target);
    const first = connection({ ...where, device: one, person, enrol });
    first.connection.start();
    await first.wait(isDo("loaded"), 0, 60);

    const two = device();
    const second = connection({
      ...where,
      device: two,
      person,
      constants: { first: 500, max: 2000, ask: 1000 },
    });
    second.connection.start();
    await second.wait(refusedWith(2), 0, 60); // a device the log does not name

    const added = { kind: "app" as const, signing: two.signing, receiving: two.receiving };
    const pairing = { device: added, proof: makeProof(two.platform, SIGN, person, added) };
    let checked = await first.connection.build({ act: "check", ...pairing });
    for (let tries = 0; tries < 200 && checked.is === "refused"; tries++, await delay(50))
      checked = await first.connection.build({ act: "check", ...pairing });
    assert.deepEqual(checked, { is: "checked" });
    await signed(first.connection, { act: "add", ...pairing });

    await second.wait(delivered("rest"), 0, 60);
    const devices = await first.wait(
      (e) => e.do === "devices" && e.devices.filter((d) => d.active).length === 2,
      0,
      60,
    );
    const told = first.events[devices] as Extract<RelayEvent, { do: "devices" }>;
    const target2 = told.devices.find((d) => !Buffer.from(d.id).equals(told.self));
    assert.ok(target2);
    assert.deepEqual(await first.connection.build({ act: "check", ...pairing }), {
      is: "refused",
      why: "named",
    });

    const mark = second.events.length;
    await signed(first.connection, { act: "remove", target: target2.id });
    await second.wait(refusedWith(1), mark, 60);
  } finally {
    await stopAll();
    await relay.close();
  }
});

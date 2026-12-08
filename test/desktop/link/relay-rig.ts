/** What the scenarios against the real relay share: a first device's enrolment. */
import assert from "node:assert/strict";
import { buildGenesis, SIGN } from "../../../src/protocol/index.ts";
import type { Target } from "../../support/scripted-device/script.ts";
import type { Device } from "./driver-rig.ts";

/** Entry 0 of `d`'s person with recovery keys made for it, and the relay's secret: what the link sends until first served. */
export function enrolment(d: Device, target: Target) {
  assert.ok(target.secret, "the fresh relay gave no enrolment secret");
  const recovery = d.platform.makeKeyPair("recovery.sign", "sign");
  const receiving = d.platform.makeKeyPair("recovery.receive", "receive");
  assert.ok(recovery.ok && receiving.ok);
  const genesis = buildGenesis(
    d.platform,
    SIGN,
    { kind: "app", signing: d.signing, receiving: d.receiving },
    { signing: recovery.value, receiving: receiving.value },
  );
  assert.ok(genesis.ok);
  const { signed, sig, id } = genesis.value;
  return { enrol: { secret: target.secret, signed, sig }, person: id };
}

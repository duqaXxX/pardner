/** A device's proof of possession and short form (device pairing design 3.2, 3.4) on real keys and real signatures. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import type { DeviceKeys } from "../../src/protocol/device-log.ts";
import { deviceId } from "../../src/protocol/ids.ts";
import {
  checkPairingProof,
  makePairingProof,
  shortForm,
} from "../../src/protocol/pairing-string.ts";
import { makeProof } from "./proof.ts";

const platform = createNodePlatform();
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
let counter = 0;

/** A device whose keys the platform holds, its person id and its proof for that person. */
function made(kind: "app" | "bot" = "app") {
  const n = counter++;
  const signing = platform.makeKeyPair(`pair.${n}.s`, "sign");
  const receiving = platform.makeKeyPair(`pair.${n}.r`, "receive");
  const message = kind === "bot" ? platform.makeKeyPair(`pair.${n}.m`, "p256-sign") : undefined;
  assert.ok(signing.ok && receiving.ok && (!message || message.ok));
  const device: DeviceKeys = {
    kind,
    signing: signing.value,
    receiving: receiving.value,
    ...(message?.ok && { message: message.value }),
  };
  const person = platform.random(32);
  return {
    device,
    person,
    name: `pair.${n}.s`,
    proof: makeProof(platform, `pair.${n}.s`, person, device),
  };
}

test("the short form is four groups of four, and its first 8 digits are the window's short id", () => {
  const m = made();
  const form = shortForm(platform, m.device);
  assert.match(form, /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
  const id = deviceId(platform, m.device);
  assert.equal(form.replaceAll("-", ""), hex(id).slice(0, 16));
  assert.equal(form.replaceAll("-", "").slice(0, 8), hex(id.slice(0, 4)));
});

test("the proof checks for the person it was made for, and for no other person or device", () => {
  const m = made();
  const other = made();
  assert.ok(checkPairingProof(platform, m.person, m.device, m.proof));
  assert.ok(!checkPairingProof(platform, platform.random(32), m.device, m.proof));
  assert.ok(!checkPairingProof(platform, m.person, other.device, m.proof));
  const asBot = { ...m.device, kind: "bot" as const, message: made("bot").device.message };
  assert.ok(!checkPairingProof(platform, m.person, asBot as DeviceKeys, m.proof));
  assert.ok(!checkPairingProof(platform, m.person, m.device, m.proof.slice(0, 3308)));
});

test("a joining device signs its proof once, and a key it does not hold is a failure (design 3.7)", () => {
  const m = made();
  const made1 = makePairingProof(platform, m.name, m.person, m.device);
  assert.ok(made1.ok);
  assert.ok(checkPairingProof(platform, m.person, m.device, made1.value));
  assert.deepEqual(makePairingProof(platform, "no.such.key", m.person, m.device), {
    ok: false,
    error: "no-such-key",
  });
});

test("a malformed value across the boundary is a failure and not a throw (crypto rule 9)", () => {
  const m = made();
  const short = { ...m.device, signing: new Uint8Array(3) };
  assert.deepEqual(makePairingProof(platform, m.name, new Uint8Array(5), m.device), {
    ok: false,
    error: "bad-input",
  });
  assert.deepEqual(makePairingProof(platform, m.name, m.person, short), {
    ok: false,
    error: "bad-input",
  });
});

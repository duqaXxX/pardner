import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { encodeSigned, keyIdOf, openManifest } from "../../../desktop/main/app-manifest.ts";
import { UPDATE_KEYS } from "../../../desktop/main/update-keys.ts";

test("the shipped keys are at most two, distinct, and each opens as a P-256 key", () => {
  assert.ok(UPDATE_KEYS.length <= 2);
  assert.equal(new Set(UPDATE_KEYS).size, UPDATE_KEYS.length);
  // Opening throws on a key that is not P-256 or not canonical base64.
  assert.equal(openManifest(new Uint8Array(64), UPDATE_KEYS).ok, false);
});

test("a manifest signed by a key of the test's own opens nothing under the shipped keys", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const signed = encodeSigned({
    keyId: keyIdOf(spki),
    version: "0.19.0",
    arch: 1,
    size: 1,
    sha256: new Uint8Array(32),
    botMin: "",
    relayMin: "",
  });
  const bytes = Buffer.concat([
    signed,
    sign("sha256", signed, { key: privateKey, dsaEncoding: "ieee-p1363" }),
  ]);
  assert.deepEqual(openManifest(bytes, UPDATE_KEYS), { ok: false, reason: "signature" });
  // The same bytes open under the key itself: the refusal is the key's, not the manifest's.
  assert.ok(openManifest(bytes, [spki.toString("base64")]).ok);
});

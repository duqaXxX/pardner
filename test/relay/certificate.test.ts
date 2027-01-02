import assert from "node:assert/strict";
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  X509Certificate,
} from "node:crypto";
import { test } from "node:test";
import { createSecureContext } from "node:tls";
import { makeCertificate } from "../../src/relay/certificate.ts";
import { platform } from "./support.ts";

test("the certificate is made around a key of its own, parses, and names nothing (3.3)", () => {
  const { key, cert: pem } = makeCertificate(platform.random(16));
  const pair = { privateKey: createPrivateKey(key), publicKey: createPublicKey(key) };
  const cert = new X509Certificate(pem);
  assert.equal(cert.subject, "CN=relay");
  assert.equal(cert.checkPrivateKey(pair.privateKey), true);
  assert.equal(cert.verify(pair.publicKey), true, "self-signed under its own key");
  assert.deepEqual(
    cert.publicKey.export({ type: "spki", format: "der" }),
    pair.publicKey.export({ type: "spki", format: "der" }),
  );
  const again = makeCertificate(platform.random(16));
  assert.notEqual(cert.serialNumber, new X509Certificate(again.cert).serialNumber);
  assert.notEqual(again.key, key, "each call makes a key");
  assert.ok(new Date(cert.validTo).getFullYear() > 9000, "dates are not what a device checks");
  const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey;
  assert.equal(cert.verify(other), false);
});

test("a serial whose first byte is 0x00, 0x80 or 0xff still makes a certificate OpenSSL loads (3.3, 2-C1)", () => {
  for (const first of [0x00, 0x80, 0xff]) {
    const serial = new Uint8Array(16).fill(0x11);
    serial[0] = first;
    serial[1] = 0x05;
    const tls = makeCertificate(serial);
    assert.doesNotThrow(() => new X509Certificate(tls.cert), `first byte ${first}`);
    assert.doesNotThrow(() => createSecureContext(tls), `first byte ${first}`);
  }
});

import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject, sign, verify } from "node:crypto";
import { test } from "node:test";
import { es256Jwt, isP256, p256PrivateKey } from "../../src/platform-node/es256.ts";

const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pemOf = (key: KeyObject) => key.export({ type: "pkcs8", format: "pem" }) as string;

test("a private P-256 key is read from its PEM, PKCS#8 or SEC1", () => {
  for (const type of ["pkcs8", "sec1"] as const) {
    const key = p256PrivateKey(pair.privateKey.export({ type, format: "pem" }) as string);
    assert.ok(key?.type === "private" && isP256(key), type);
  }
});

test("any other text is no private P-256 key", () => {
  const others = {
    empty: "",
    text: "not a key",
    public: pair.publicKey.export({ type: "spki", format: "pem" }) as string,
    encrypted: pair.privateKey.export({
      type: "pkcs8",
      format: "pem",
      cipher: "aes-256-cbc",
      passphrase: "made for this test",
    }) as string,
    "P-384": pemOf(generateKeyPairSync("ec", { namedCurve: "secp384r1" }).privateKey),
    Ed25519: pemOf(generateKeyPairSync("ed25519").privateKey),
    RSA: pemOf(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey),
  };
  for (const [what, pem] of Object.entries(others))
    assert.equal(p256PrivateKey(pem), undefined, what);
});

test("a token is its header and claims in base64url, signed as r then s", () => {
  const header = { alg: "ES256", kid: "KEY" };
  const claims = { iss: "équipe", iat: 0 };
  const token = es256Jwt(header, claims, (data) =>
    sign("sha256", data, { key: pair.privateKey, dsaEncoding: "ieee-p1363" }),
  );
  assert.match(token, /^[\w-]+\.[\w-]+\.[\w-]+$/);
  const [head, body, signature] = token.split(".") as [string, string, string];
  const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  assert.deepEqual(read(head), header);
  assert.deepEqual(read(body), claims);
  const bytes = Buffer.from(signature, "base64url");
  assert.equal(bytes.length, 64);
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${head}.${body}`),
      { key: pair.publicKey, dsaEncoding: "ieee-p1363" },
      bytes,
    ),
  );
});

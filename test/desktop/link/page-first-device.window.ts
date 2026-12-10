/**
 * The app's first device on a real relay, as a page makes it (P1 design 8; the scenarios of
 * `test/protocol/app-first-device.test.ts` and of `app-relay`'s enrolment and pin): the running app,
 * its router and its link, the relay reached by name while the app's resolver rule is on. The keys
 * are the Secure Enclave's, in the run's own data folder.
 */
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { blobs, openApp } from "./app-driver.ts";
import { light, phase, reading, view } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** A relay on a fresh directory, and the setup form of its first device. */
async function freshRelay(t: TestContext) {
  const relay = new RelayProcess();
  t.after(() => relay.close());
  const target = await relay.open();
  assert.ok(target.secret, "the fresh relay gave no enrolment secret");
  return {
    address: `localhost:${target.port}`,
    relayKey: hex(target.relay),
    secret: hex(target.secret),
  };
}

const keyBlobs = (userData: string) => blobs(join(userData, "keys"));
const stored = (userData: string) =>
  JSON.parse(readFileSync(join(userData, "pairing", "pairing.json"), "utf8")) as {
    stage: string;
    genesis?: unknown;
  };

test("a page sets up a first device on a fresh relay, and a restarted app stays paired", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const form = await freshRelay(t);
  const first = openApp(t);
  // The rule is on: the name the link dials is one Chromium does not resolve.
  assert.match(await first.chromium(), /ERR_NAME_NOT_RESOLVED/);
  await first.until("the unpaired screen", phase("unpaired"));
  await first.setUp({ ...form, name: "Alice" });
  const paired = await first.until("paired", phase("paired"), 0, 60_000);
  await first.until("the connected light", light("connected"));
  await first.until("what the relay holds, read", view("rest"));
  assert.ok(
    first.heard.slice(0, paired).some((h) => h.event === "phase" && h.value.is === "enrolling"),
    "enrolling comes before paired",
  );
  const relayNow = first.heard.findLast((h) => h.event === "relay")?.value;
  assert.deepEqual(relayNow, {
    reachable: true,
    relay: { address: form.address, key: form.relayKey },
  });
  assert.equal(await first.call("recoveryKey"), null, "no sheet shows: the key is given no more");
  await first.close();
  assert.equal(stored(first.userData).stage, "paired");
  assert.equal(stored(first.userData).genesis, undefined, "entry 0 is placed, and kept no more");
  const keys = keyBlobs(first.userData);
  assert.equal(keys.length, 2, keys.map(([file]) => file).join());

  // A restart holds no enrolment secret: the stored pairing and its keys alone are served.
  const second = openApp(t, first.userData);
  await second.until("paired again", phase("paired"));
  await second.launched();
  await second.until("the connected light", light("connected"));
  await second.until("what the relay holds, read", view("rest"));
  await second.until(
    "the stored incarnation given back",
    view("incarnation", (v) => v.first === false),
  );
  const phases = second.heard.filter((h) => h.event === "phase").map((h) => h.value.is);
  assert.deepEqual([...new Set(phases)], ["paired"], "no other screen was shown");
  await second.close();
  assert.deepEqual(keyBlobs(first.userData), keys, "no key was made again");
});

test("a refused enrolment secret is asked for again, and the retyped one pairs", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const form = await freshRelay(t);
  const app = openApp(t);
  await app.setUp({ ...form, secret: "00".repeat(32) });
  const asked = await app.until(
    "the secret asked for",
    (h) => phase("enrolling")(h) && h.value.asksSecret === true,
  );
  const from = await app.mark();
  assert.deepEqual(await app.call("retypeSecret", { text: "not a secret" }), {
    refused: "enrolmentSecret",
  });
  assert.deepEqual(await app.call("retypeSecret", { text: form.secret }), { retyped: true });
  await app.until("paired", phase("paired"), from);
  assert.ok(!app.heard.slice(0, asked).some(phase("paired")));
  await app.close();
  assert.equal(stored(app.userData).stage, "paired");
});

test("a relay whose key is not the one typed is refused before anything is read", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const form = await freshRelay(t);
  const other = createECDH("prime256v1");
  const app = openApp(t);
  await app.setUp({ ...form, relayKey: other.generateKeys("hex") });
  await app.until("the light of another key", light("other-key"));
  await app.until("the relay unreached", reading("unreached"));
  await app.until(
    "the relay's state",
    (h) => h.event === "relay" && h.value.reachable === false && Boolean(h.value.relay),
  );
  assert.ok(!app.heard.some(reading("delivered")), "nothing of this relay reached the page");
  assert.ok(!app.heard.some(light("connected")));
  assert.ok(!app.heard.some(phase("paired")));
  assert.deepEqual(await app.call("cancel", { confirmedUnreachable: false }), {
    is: "confirm-unreachable",
  });
  const from = await app.mark();
  assert.deepEqual(await app.call("cancel", { confirmedUnreachable: true }), { is: "erased" });
  await app.until("the unpaired screen", phase("unpaired"), from);
  const { link } = await app.close();
  assert.match(link.stderr, /^pardner link: relay-other-key$/m, "the link says it in its log");
  assert.deepEqual(keyBlobs(app.userData), [], "the attempt's keys are removed");
});

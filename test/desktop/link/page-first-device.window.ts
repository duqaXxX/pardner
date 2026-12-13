/**
 * The app's first device on a real relay, as a page makes it (P1 design 8), and a second one
 * that recovers with the first one's recovery key (P9 design 5): the running app, its router and its
 * link, the relay reached by name while the app's resolver rule is on. The keys are the Secure
 * Enclave's, in the run's own data folder, which is read after the sheet for the recovery key
 * (transition design 4.3's marker check).
 */
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { formatRecoveryKey } from "../../../desktop/recovery-text.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { literal } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";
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

type App = ReturnType<typeof openApp>;

/** The window's own screens, by what they show (`pages/pairing/screens`). */
const shows = (app: App, said: string) =>
  waitFor(
    `the screen ${said}`,
    () =>
      app.evaluate<boolean>(
        `document.querySelector(".pd-pairing h1")?.textContent === ${literal(said)}`,
      ),
    60_000,
  );

/** Presses the screen's button that reads `said`, once it is there and on. */
const press = (app: App, said: string) =>
  waitFor(`the button ${said}`, () =>
    app.evaluate<boolean>(
      `(() => { const b = [...document.querySelectorAll(".pd-pairing button")]
          .find((b) => b.textContent === ${literal(said)} && !b.disabled);
        b?.click(); return b !== undefined; })()`,
    ),
  );

const INPUT = (label: string) =>
  `[...document.querySelectorAll(".pd-pairing input")].find((i) => (i.labels[0]?.textContent ?? i.ariaLabel) === ${literal(label)})`;

/** The field's value replaced, as a paste is told. */
const fill = (app: App, label: string, text: string) =>
  app.evaluate(
    `(() => { const input = ${INPUT(label)};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${literal(text)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true })); })()`,
  );

const held = (app: App, label: string) => app.evaluate<string>(`${INPUT(label)}.value`);

/** The key typed into the field that is there, as the person would write it down. */
const typeKey = (app: App, secret: Buffer) =>
  app.evaluate(
    `(() => { const field = document.querySelector(".pd-typed-key");
      for (const key of ${literal(formatRecoveryKey(secret).replaceAll("-", ""))})
        field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); })()`,
  );

/**
 * The recovery key's sheet used as the person uses it: the key read as they would write it down, typed into the field, and
 * `Confirm` pressed once it is on. Gives the key's bytes.
 */
async function confirmSheet(app: App, from: number): Promise<Buffer> {
  await app.until("the recovery key's sheet", phase("sheet"), from);
  await waitFor("the typed field focused", () =>
    app.evaluate<boolean>("document.activeElement?.matches('.pd-typed-key') === true"),
  );
  const key = await app.call<string>("recoveryKey");
  assert.match(key, /^[0-9a-f]{64}$/);
  const secret = Buffer.from(key, "hex");
  await typeKey(app, secret);
  await waitFor("Confirm", () =>
    app.evaluate<boolean>(
      `(() => { const b = [...document.querySelectorAll(".pd-dialog button")]
          .find((b) => b.textContent === "Confirm" && !b.disabled);
        b?.click(); return b !== undefined; })()`,
    ),
  );
  return secret;
}

/** The files under `folder` that hold one of `markers`. */
const holding = (folder: string, markers: Buffer[]) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => {
      const content = readFileSync(file);
      return markers.some((marker) => content.includes(marker));
    });

/** A recovery key in each form it could be written in: its bytes, and its texts in the encodings a store writes. */
function forms(secret: Buffer): Buffer[] {
  const written = formatRecoveryKey(secret);
  const texts = [
    secret.toString("hex"),
    secret.toString("hex").toUpperCase(),
    secret.toString("base64"),
    secret.toString("base64url"),
    written,
    written.replaceAll("-", ""),
  ];
  return [secret, ...texts.flatMap((text) => [Buffer.from(text), Buffer.from(text, "utf16le")])];
}

const paired = async (app: App) => {
  await waitFor(
    "the main window in place of the pairing's screens",
    () =>
      app.evaluate<boolean>(
        "document.querySelector('.pd-gate') === null && document.querySelector('.pd-side') !== null",
      ),
    60_000,
  );
};

test("the pairing's screens set up a first device on a fresh relay", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const form = await freshRelay(t);
  const app = openApp(t);
  await app.launched();
  const from = await app.mark();
  await press(app, "This is my first device");
  await shows(app, "Your first device");
  await fill(app, "Relay address", form.address);
  await fill(app, "Relay public key", form.relayKey);
  await fill(app, "Enrolment secret", form.secret);
  await fill(app, "Your name", "Alice");
  await press(app, "Set up");
  const secret = await confirmSheet(app, from);
  await app.until("paired", phase("paired"), from, 60_000);
  await paired(app);
  await app.close();
  assert.equal(stored(app.userData).stage, "paired");
  // The scan reads the app's files: it finds what the pairing does hold.
  assert.notDeepEqual(holding(app.userData, [Buffer.from('"stage"')]), []);
  assert.deepEqual(holding(app.userData, forms(secret)), [], "the recovery key is on no disk");
});

test("the screens ask a refused secret again, and a cancel from it reopens the form filled", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const form = await freshRelay(t);
  const app = openApp(t);
  await app.launched();
  const from = await app.mark();
  await press(app, "This is my first device");
  await fill(app, "Relay address", form.address);
  await fill(app, "Relay public key", form.relayKey);
  await fill(app, "Enrolment secret", "00".repeat(32));
  await press(app, "Set up");
  await confirmSheet(app, from);
  await shows(app, "The relay did not take the enrolment secret");
  // After a refusal it erases at once; the link says the relay is gone before it says the phase.
  await press(app, "Cancel");
  await shows(app, "Your first device");
  assert.equal(await held(app, "Relay address"), form.address);
  assert.equal(await held(app, "Relay public key"), form.relayKey);
  assert.equal(await held(app, "Enrolment secret"), "");
  const again = await app.mark();
  await fill(app, "Enrolment secret", "11".repeat(32));
  await press(app, "Set up");
  await confirmSheet(app, again);
  await shows(app, "The relay did not take the enrolment secret");
  await fill(app, "Enrolment secret", form.secret);
  await press(app, "Send the secret");
  await app.until("paired", phase("paired"), again, 60_000);
  await paired(app);
  await app.close();
  assert.equal(stored(app.userData).stage, "paired");
});

test("a second app recovers through the screens with the recovery key and ends done", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const form = await freshRelay(t);
  const first = openApp(t);
  const start = Buffer.from(await first.setUp({ ...form, name: "Alice" }), "hex");
  // The three lines the sheet's `Copy` gives.
  const sheet = first.heard.find((h) => h.event === "phase" && h.value.is === "sheet");
  const copied = sheet?.value.context as string;
  await first.until("paired", phase("paired"), 0, 60_000);
  await first.until("what the relay holds, read", view("rest"));
  await first.close();

  const app = openApp(t);
  await app.launched();
  const from = await app.mark();
  await press(app, "Recover with your recovery key");
  await shows(app, "Recover with your recovery key");
  await app.evaluate(
    `(() => { const data = new DataTransfer(); data.setData("text/plain", ${literal(copied)});
      ${INPUT("Person id")}.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); })()`,
  );
  assert.equal(await held(app, "Relay address"), form.address);
  assert.equal(await held(app, "Relay public key"), form.relayKey);
  await press(app, "Continue");
  await shows(app, "Type your recovery key");
  await waitFor("the typed field focused", () =>
    app.evaluate<boolean>("document.activeElement?.matches('.pd-typed-key') === true"),
  );
  await typeKey(app, start);
  await press(app, "Use this key");
  await shows(app, "Could someone else have one of your devices?");
  await press(app, "Yes");
  await shows(app, "Make a new recovery key?");
  await press(app, "Make a new recovery key");
  const next = await confirmSheet(app, from);
  assert.notDeepEqual(next, start);
  await shows(app, "The recovery is done");
  assert.ok(
    await app.evaluate<boolean>(
      `[...document.querySelectorAll(".pd-pairing p")].some((p) =>
        p.textContent.startsWith("You can destroy this recovery key: "))`,
    ),
  );
  await press(app, "Done");
  await app.until("paired", phase("paired"), from, 60_000);
  await paired(app);
  await app.close();
  assert.equal(stored(app.userData).stage, "paired");
  assert.deepEqual(
    holding(app.userData, [...forms(start), ...forms(next)]),
    [],
    "neither recovery key is on a disk",
  );
});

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
  // The relay answers the app's `about` at about this time: the version is waited for, and the rest is what the owner set up.
  await first.until(
    "the relay's version",
    (h) => h.event === "relay" && typeof h.value.relay?.version === "string",
  );
  const relayNow = first.heard.findLast((h) => h.event === "relay")?.value;
  assert.equal(typeof relayNow?.relay?.version, "string");
  assert.deepEqual(relayNow, {
    reachable: true,
    relay: { address: form.address, key: form.relayKey, version: relayNow?.relay?.version },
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

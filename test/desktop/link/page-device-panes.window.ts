/**
 * Adding and removing through the Devices and Bots panes against a real relay (P9 design 5, U6): a
 * second device joins and is added from the pane, a bot is added from Bots, and both are removed from
 * the confirmation. The pages' own rules are in `settings/devices.window.ts` and `settings/bots.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pair } from "../../../src/chat/relay/pairing.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { literal } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";
import { openApp } from "./app-driver.ts";
import { type Heard, phase } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;

type App = ReturnType<typeof openApp>;

const find = (selector: string) => `document.querySelector(${literal(selector)})`;
const label = (name: string) => `button[aria-label=${literal(name)}]`;
const texts = (app: App, selector: string) =>
  app.inSettings<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((one) => one.textContent)`,
  );
const see = (app: App, what: string, expression: string) =>
  waitFor(what, () => app.inSettings<boolean>(expression), 60_000);

/** Presses the button a screen reader calls `name`, once it is there and on. */
async function press(app: App, name: string): Promise<void> {
  await see(app, `the button ${name}`, `${find(label(name))}?.disabled === false`);
  await app.inSettings(`${find(label(name))}.click()`);
}

/** The add page of the pane shown: pastes `pairing`, checks it, and gives what the candidate says. */
async function check(app: App, open: string, pairing: string): Promise<string[]> {
  await press(app, open);
  const field = find("input[aria-label='Pairing string']");
  await see(app, "the add page", `${field} !== null`);
  await app.inSettings(
    `(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(${field}, ${literal(pairing)}),
      ${field}.dispatchEvent(new InputEvent("input", { bubbles: true })))`,
  );
  await press(app, "Check the pairing string");
  await see(app, "the candidate", `${find(".pd-devices-candidate")} !== null`);
  return texts(app, ".pd-devices-candidate p");
}

/** Waits for the list of `title`, with a row for `name` or without one. */
const listed = (app: App, title: string, name: string, holds = true) =>
  see(
    app,
    `${name} ${holds ? "in" : "gone from"} the list`,
    `${find(".pd-pane h2")}.textContent === ${literal(title)} &&
      (${find(label(`Remove “${name}”`))} !== null) === ${holds}`,
  );
/** Waits for the link to say that no device of `kind` but this one is active. */
const removed = (app: App, kind: "app" | "bot", from: number) =>
  app.until(
    `the ${kind} removed`,
    (h) =>
      h.event === "devices" &&
      h.value.removing.length === 0 &&
      h.value.rows.some(
        (row: { kind: string; active: boolean }) => row.kind === kind && !row.active,
      ),
    from,
    60_000,
  );
const pane = (app: App, number: number) =>
  app.inSettings(`${find(`nav button:nth-of-type(${number})`)}.click()`);

test("a device and a bot are added and removed through the Devices and Bots panes", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.after(() => relay.close());
  const target = await relay.open();
  assert.ok(target.secret, "the fresh relay gave no enrolment secret");
  const address = `localhost:${target.port}`;
  const relayKey = Buffer.from(target.relay).toString("hex");

  const first = openApp(t);
  await first.setUp({ address, relayKey, secret: Buffer.from(target.secret).toString("hex") });
  await first.until("paired", phase("paired"), 0, 60_000);
  await first.call("openWindow", { content: { kind: "settings", pane: "Devices" } });

  // The add page gives the three values a new device is told.
  await press(first, "Add a device");
  await see(
    first,
    "the three values",
    "document.querySelectorAll('.pd-settings-value').length === 3",
  );
  const [shownAddress, shownKey, person] = await texts(first, ".pd-settings-value");
  assert.deepEqual([shownAddress, shownKey], [address, relayKey]);
  // The main process draws their QR code with its own addon.
  await see(first, "the QR code", `${find(".pd-devices-qr")}?.naturalWidth > 0`);
  await press(first, "Back to the devices");

  const second = openApp(t);
  await second.launched();
  assert.deepEqual(
    await second.call("join", { address, relayKey, person, name: "Second Mac" }),
    {},
  );
  const asked = await second.until(
    "the wait for the other device",
    (h) => phase("joining")(h) && h.value.waiting === true,
  );
  const joining = (second.heard[asked] as Heard).value as {
    pairingString: string;
    shortForm: string;
  };

  const candidate = await check(first, "Add a device", joining.pairingString);
  assert.deepEqual(candidate.slice(0, 2), ["App“Second Mac”", joining.shortForm]);
  await press(first, "Add this device");
  await second.until("the second paired", phase("paired"), asked, 60_000);
  await listed(first, "Devices", "Second Mac");

  // A bot, made as `pardner` makes its own pairing string.
  const botString = await pair(
    tempDirSync("pardner-test-panes-bot-"),
    Buffer.from(person as string, "hex"),
    target.relay,
    "Helper",
  );
  await pane(first, 5);
  await see(first, "no bot yet", "document.body.textContent.includes('No bots yet.')");
  assert.equal((await check(first, "Add a bot", botString))[0], "Bot“Helper”");
  await press(first, "Add this device");
  await listed(first, "Bots", "Helper");
  const bot = await first.mark();
  await press(first, "Remove “Helper”");
  await press(first, "Remove the chosen devices");
  await removed(first, "bot", bot);
  await listed(first, "Bots", "Helper", false);

  await pane(first, 3);
  const removal = await second.mark();
  await press(first, "Remove “Second Mac”");
  await press(first, "Remove the chosen devices");
  await second.until("the removed screen", phase("removed"), removal, 60_000);
  await listed(first, "Devices", "Second Mac", false);

  await first.close();
  await second.close();
});

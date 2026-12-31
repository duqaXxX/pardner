/**
 * Adding and removing through the Devices and Bots panes against a real relay (P9 design 5, U6): a
 * second device is let in from the pane, a bot from Bots, and both are removed from
 * the confirmation. The pages' own rules are in `settings/devices.window.ts` and `settings/bots.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { enterByText } from "../../../src/chat/relay/enter.ts";
import { entryCodeText } from "../../../src/protocol/symbols.ts";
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

/** Presses the button whose text is `said`, once it is there and on. */
async function push(app: App, said: string): Promise<void> {
  const button = `[...document.querySelectorAll("button")].find((b) => b.textContent === ${literal(said)})`;
  await see(app, `the button ${said}`, `${button}?.disabled === false`);
  await app.inSettings(`${button}.click()`);
}

/** Opens the add page of the pane shown and gives the text it holds. */
async function textOf(app: App, open: string): Promise<string> {
  await press(app, open);
  await see(app, "the text", `${find(".pd-devices-text")} !== null`);
  return (await texts(app, ".pd-devices-text"))[0] as string;
}

/** Types the code the new device shows, once the add page asks it, and presses Add. Gives the page's title, which names it. */
async function typeCode(app: App, code: string): Promise<string> {
  const field = find("input[aria-label='The code the new device shows']");
  await see(app, "the code's field", `${field} !== null`);
  const [title] = await texts(app, ".pd-pane h2");
  await app.inSettings(
    `(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(${field}, ${literal(code)}),
      ${field}.dispatchEvent(new InputEvent("input", { bubbles: true })))`,
  );
  await push(app, "Add");
  return title as string;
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

  // The add page shows the text a new device is given, and the main process draws its QR code with its own addon.
  const given = await textOf(first, "Add a device");
  await see(first, "the QR code", `${find(".pd-devices-qr")}?.naturalWidth > 0`);

  const second = openApp(t);
  await second.launched();
  const asked = await second.mark();
  assert.deepEqual(await second.call("enterText", { text: given, pasted: true }), {});
  const shows = await second.until(
    "the code to type",
    (h) => phase("entering")(h) && h.value.code !== undefined,
    asked,
  );
  const title = await typeCode(first, (second.heard[shows] as Heard).value.code);
  const name = /^“(.*)” wants to join$/.exec(title)?.[1];
  assert.ok(name, title);
  await second.until("the question", (h) => phase("entering")(h) && h.value.asking === true, asked);
  await second.call("confirmEntry");
  await second.until("the second paired", phase("paired"), asked, 60_000);
  await push(first, "Done");
  await listed(first, "Devices", name);

  // A bot, entering by the text of its own page as `pardner setup` does.
  await pane(first, 5);
  await see(first, "no bot yet", "document.body.textContent.includes('No bots yet.')");
  let changed = () => {};
  const entry = enterByText({
    directory: tempDirSync("pardner-test-panes-bot-"),
    text: await textOf(first, "Add a bot"),
    name: "Helper",
    changed: () => changed(),
  });
  assert.ok(!("refused" in entry), JSON.stringify(entry));
  t.after(() => entry.stop());
  const holds = (matches: () => boolean) =>
    new Promise<void>((resolve) => {
      changed = () => {
        if (matches()) resolve();
      };
      changed();
    });
  await holds(() => entry.view().code !== undefined);
  assert.equal(
    await typeCode(first, entryCodeText(entry.view().code as Uint8Array<ArrayBuffer>)),
    "“Helper” wants to join",
  );
  await holds(() => entry.view().asking);
  entry.yes();
  assert.equal(await entry.done, "added");
  await push(first, "Done");
  await listed(first, "Bots", "Helper");
  const bot = await first.mark();
  await press(first, "Remove “Helper”");
  await press(first, "Remove the chosen devices");
  await removed(first, "bot", bot);
  await listed(first, "Bots", "Helper", false);

  await pane(first, 3);
  const removal = await second.mark();
  await press(first, `Remove “${name}”`);
  await press(first, "Remove the chosen devices");
  await second.until("the removed screen", phase("removed"), removal, 60_000);
  await listed(first, "Devices", name, false);

  await first.close();
  await second.close();
});

/**
 * Two of the app's devices on a real relay, as their pages see them (P1 design 8): the first sets
 * up, the second enters by the first's text and is added by its code, the first removes
 * it, adds a bot, makes a channel, sends a file and loses its disk. The relay is behind a TCP hop, so that the test can hold the channel's
 * creation in the outbox. The keys are the Secure Enclave's, each app's in its own data folder.
 */
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ChannelsState, DevicesState, Results } from "../../../app/host-interface.ts";
import { STORE_FAILED } from "../../../app/link/advice.ts";
import { enterByText } from "../../../src/chat/relay/enter.ts";
import { entryCodeText } from "../../../src/protocol/symbols.ts";
import { hop } from "../../chat/relay/hop.ts";
import { pair } from "../../chat/relay/pair.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { literal } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";
import { blobs, openApp } from "./app-driver.ts";
import { type Heard, light, type PageSide, phase, view } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;
/** More than one chunk of the relay's blobs, 512 KiB (#215). */
const FILE_BYTES = 600 * 1024;

/** The last payload of `event` the page has heard. */
const latest = <T>(app: PageSide, event: Heard["event"]) =>
  app.heard.findLast((h) => h.event === event)?.value as T | undefined;

/** Waits until the last payload of `event` holds, and gives it. */
async function state<T>(
  app: PageSide,
  event: Heard["event"],
  what: string,
  holds: (now: T) => boolean,
): Promise<T> {
  await waitFor(
    what,
    async () => {
      await app.mark();
      const now = latest<T>(app, event);
      return now !== undefined && holds(now);
    },
    60_000,
  );
  return latest<T>(app, event) as T;
}
const devices = (app: PageSide, what: string, holds: (now: DevicesState) => boolean) =>
  state(app, "devices", what, holds);

/** The text the add page holds, the page opened as the Add window does. */
async function openEntry(app: ReturnType<typeof openApp>): Promise<string> {
  const opened = await app.callSettings<Results["devices:entry-open"]>("openEntry");
  assert.ok(opened.text, JSON.stringify(opened));
  return opened.text;
}

/** Adds the device that knocked with `code`, once `app` asks for it; gives what its page asked. */
async function add(app: ReturnType<typeof openApp>, code: string) {
  const shown = await devices(app, "the code asked for", (now) => now.entry?.step === "asked");
  assert.deepEqual(await app.callSettings("addEntry", { code }), {});
  return shown.entry?.device;
}

test("a second device is let in and removed; a channel, a file, a refused write", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.after(() => relay.close());
  const target = await relay.open();
  assert.ok(target.secret, "the fresh relay gave no enrolment secret");
  const through = await hop(() => target.port);
  t.after(() => {
    through.cut(true);
    through.close();
  });
  const address = `localhost:${through.port}`;
  const relayKey = Buffer.from(target.relay).toString("hex");

  const first = openApp(t);
  await first.setUp({ address, relayKey, secret: Buffer.from(target.secret).toString("hex") });
  await first.until("paired", phase("paired"), 0, 60_000);
  await devices(first, "the first device reads its log", (now) => now.rows.length === 1);
  const values = await first.callSettings<NonNullable<Results["devices:handoff"]>>("handoff");
  assert.deepEqual(Object.keys(values), ["person"]);

  // The second enters by the text and shows its code; the relay does not know it yet.
  const second = openApp(t);
  await second.launched();
  const asked = await second.mark();
  assert.deepEqual(
    await second.call("enterText", { text: await openEntry(first), pasted: true }),
    {},
  );
  const coded = await second.until(
    "the code to type",
    (h) => phase("entering")(h) && h.value.code !== undefined,
    asked,
  );
  const shown = await add(first, (second.heard[coded] as Heard).value.code);
  assert.ok(shown);
  await second.until("the question", (h) => phase("entering")(h) && h.value.asking === true, asked);
  await second.call("confirmEntry");
  await second.until("the second paired", phase("paired"), asked, 60_000);
  await first.callSettings("leaveEntry");
  const ours = await devices(
    first,
    "the first list shows the second",
    (now) => now.rows.length === 2 && !now.pendingEntry,
  );
  const theirs = await devices(
    second,
    "the second list shows the first",
    (now) => now.rows.length === 2,
  );
  const ids = (now: DevicesState) => now.rows.map((row) => row.id).sort();
  assert.deepEqual(ids(ours), ids(theirs));
  const added = ours.rows.find((row) => !row.isThisMac);
  assert.ok(added);
  assert.equal(added.label, shown.name);
  const own = (now: DevicesState) => now.rows.filter((row) => row.isThisMac).map((row) => row.id);
  assert.deepEqual(own(theirs), [added.id], "each list marks its own Mac");
  assert.equal(own(ours).length, 1);
  const secondKeys = blobs(join(second.userData, "keys"));
  assert.equal(secondKeys.length, 2, "the second device holds its own keys");
  assert.notDeepEqual(secondKeys, blobs(join(first.userData, "keys")));

  // The refusals come back to the page: a name the rule refuses, and a channel nobody knows.
  assert.deepEqual(await first.call("createChannel", { name: "Not Allowed" }), {
    is: "refused",
    why: "bad-input",
  });
  const text = (channel: string) => ({ message: { is: "text", channel, text: "hi", files: [] } });
  assert.deepEqual(await first.call("send", text("09".repeat(32))), {
    is: "refused",
    why: "not-member",
  });

  // The first removes the second, which ends removed.
  const removal = await second.mark();
  assert.deepEqual(
    await first.callSettings("confirmRemoval", { chosen: [added.id], clicked: added.id }),
    {},
  );
  await second.until("the removed screen", phase("removed"), removal, 60_000);
  await devices(
    first,
    "the removal ends",
    (now) =>
      now.removing.length === 0 && now.rows.find((row) => row.id === added.id)?.active === false,
  );
  // The list says so before the act leaves the store, and no add starts behind a stored act.
  await waitFor("the act no longer stored", () => {
    const stored = readFileSync(join(first.userData, "pairing", "pairing.json"), "utf8");
    return (JSON.parse(stored) as { removal?: unknown }).removal === undefined;
  });

  // A bot is a device of the person that enters by a text, as `pardner setup` does.
  let changed = () => {};
  const entry = enterByText({
    directory: tempDirSync("pardner-test-devices-bot-"),
    text: await openEntry(first),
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
  const asks = await add(first, entryCodeText(entry.view().code as Uint8Array<ArrayBuffer>));
  assert.equal(asks?.kind, "bot");
  await holds(() => entry.view().asking);
  entry.yes();
  assert.equal(await entry.done, "added");
  await first.callSettings("leaveEntry");
  const withBot = await devices(
    first,
    "the bot in the list",
    (now) => now.rows.some((row) => row.kind === "bot" && row.active) && !now.pendingEntry,
  );
  const bot = withBot.rows.find((row) => row.kind === "bot")?.id as string;

  // With the relay out of reach the creation rests in the outbox, where it is read.
  const lost = await first.mark();
  through.cut(true);
  await first.until("the light of a lost relay", light("reconnecting", "unreached"), lost);
  const made = await first.answered("created", () =>
    first.call<{ is: string; channel: string }>("createChannel", { name: "docs" }),
  );
  const stored = JSON.parse(readFileSync(join(first.userData, "link", "outbox.json"), "utf8")) as {
    version: number;
    pending: unknown;
    channels: { channel: string; items: unknown[] }[];
    names: unknown[];
  };
  assert.equal(stored.version, 1);
  assert.ok(stored.pending, "the creation is stored before it is submitted");
  const inStore = Buffer.from(made.channel, "hex").toString("base64");
  assert.deepEqual(
    stored.channels.find((c) => c.channel === inStore)?.items ?? [],
    [],
    "no bind prompt and no first message",
  );
  assert.equal(stored.names.length, 1, "the name is kept with the first entry");
  const channels = (what: string, holds: (now: ChannelsState) => boolean) =>
    state(first, "channels", what, holds);
  await channels("the creation told", (now) => now.creating === made.channel);
  const back = await first.mark();
  through.cut(false);
  await first.until("the relay again", light("connected"), back, 60_000);
  const idle = (now: ChannelsState) => Object.keys(now.outboxes).length === 0;
  await channels(
    "the channel created at the relay",
    (now) => now.creating === undefined && idle(now),
  );

  // A file of two chunks: sent, read back with its blob, and fetched with the same bytes. The page
  // makes and compares them, so that they do not cross the driver's pipe.
  const from = await first.mark();
  const bytes = `Uint8Array.from({ length: ${FILE_BYTES} }, (_, i) => i % 251)`;
  const message = { is: "prompt", channel: made.channel, bot, text: "file" };
  const queued = await first.evaluate<{ is: string; name: string }>(
    `host.send({ message: { ...${literal(message)},
      files: [{ bytes: ${bytes}, type: "application/octet-stream", name: "big.bin" }] } })`,
  );
  assert.equal(queued.is, "queued", JSON.stringify(queued));
  const sent = (v: { name: string; blobs: string[] }) =>
    v.name === queued.name && v.blobs.length === 1;
  const delivered = await first.until(
    "the message with its file, back",
    view("message", sent),
    from,
    60_000,
  );
  const [blob] = (first.heard[delivered] as Heard).value.views.find(
    (v: { do: string; name: string }) => v.do === "message" && v.name === queued.name,
  ).blobs as string[];
  assert.deepEqual(
    await first.evaluate(
      `host.fetchFile(${literal({ channel: made.channel, blob })}).then((file) => {
        const sent = ${bytes};
        return { is: file.is, length: file.bytes?.length,
          same: file.bytes?.every((byte, i) => byte === sent[i]) };
      })`,
    ),
    { is: "file", length: FILE_BYTES, same: true },
  );
  const after = await channels("the outbox empty", idle);
  assert.deepEqual(after.undelivered, {}, "nothing was refused");

  // A write the disk refuses: the message is not saved and the link ends in a fault.
  const folder = join(first.userData, "link");
  const refusal = await first.mark();
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  const refused = await first.call<{ is: string; why?: string }>("send", text(made.channel));
  // Both mean "not saved": `not-ready` when an earlier write of the app had already failed.
  assert.ok(
    refused.is === "not-saved" || (refused.is === "refused" && refused.why === "not-ready"),
    JSON.stringify(refused),
  );
  const fault = await first.until("the fault", phase("fault"), refusal);
  assert.deepEqual((first.heard[fault] as Heard).value, {
    is: "fault",
    kind: "failed",
    advice: STORE_FAILED,
  });
  await first.close();
  await second.close();
});

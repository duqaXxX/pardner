/**
 * A permission request of a bot against a real relay, from the app's side (P10 design 5): the menu bar's hidden panel
 * raises its notification, with no button, a press on it takes it away and brings the app forward on the card, and `Allow`
 * there answers the bot. The bot is the daemon's relay chat module; the notification maker is a fake, so nothing reaches
 * macOS.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { decodePairingString } from "../../../src/protocol/pairing-string.ts";
import { botOn, incarnation, rig } from "../../chat/relay/relay-rig.ts";
import { platform } from "../../relay/support.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { waitFor } from "../window/wait.ts";
import { type Notices, openApp } from "./app-driver.ts";
import { type Heard, light, phase, reading } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;

test("a bot's permission request is notified, and a press on it opens the card whose `Allow` answers the bot", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const r = await rig({ space: true });
  let bot: ReturnType<typeof botOn> | undefined;
  t.after(async () => {
    await bot?.stop();
    await r.stop();
    await r.relay.close();
  });
  const app = openApp(t);
  await app.until("the unpaired screen", phase("unpaired"));
  await app.launched();
  await app.call("join", {
    address: `localhost:${r.port}`,
    relayKey: toHex(r.relayKey),
    person: toHex(r.alice.id),
    name: "Mac mini",
  });
  const asked = await app.until(
    "the wait for the other device",
    (h) => phase("joining")(h) && h.value.waiting === true,
  );
  const joiner = decodePairingString(
    platform,
    ((app.heard[asked] as Heard).value as { pairingString: string }).pairingString,
  );
  assert.ok(joiner.ok);
  await r.entry({ kind: "add", device: joiner.value.device, proof: joiner.value.proof });
  await app.until("paired", phase("paired"), asked, 60_000);
  await app.until("the connected light", light("connected"));
  await app.until("the start of the history read", reading("loaded"));

  // A channel made after the add: its first epoch is sealed to the app and to the bot.
  const talk = await r.open(7);
  await talk.send({ kind: 14 }, { name: "general" });
  const b = botOn(r);
  bot = b;
  b.connection.start();
  await b.rested();
  await talk.send({ to: r.botId, incarnation: incarnation(b) }, { text: "list the files" });
  await b.until(() => b.messages.length === 1);
  // The panel raises only what comes after its own start: a request it reads at its start, or before the thread's root, counts as
  // seen (notifier.ts: `seen`). It lists the thread once it has read the opening message, which comes after the history it read at
  // its start, so the bot asks only then (issue #458).
  await waitFor("the panel to list the thread", async () =>
    (await app.panel()).includes("list the files"),
  );
  const thread = new RelayProvider(r.botId, b.outbox, b.inbound, platform, b.order).thread(
    (b.messages[0] as (typeof b.messages)[number]).ref,
  );
  await thread.ask(
    "approval-1",
    {
      type: "permission",
      callId: null,
      toolName: "Bash",
      input: { command: "ls -la" },
      subject: { key: "command", is: "command", quiet: ["description", "timeout"] },
      title: null,
      description: null,
      plan: null,
    },
    "List the files",
  );

  let notices: Notices | undefined;
  try {
    await waitFor(
      "the request's notification",
      async () => {
        notices = await app.notices();
        return notices.made.length > 0;
      },
      60_000,
    );
  } catch (error) {
    // For a red run's message (issue #458): what the panel showed and what the maker was asked.
    await app.mark();
    throw new Error(
      `${(error as Error).message}; the panel showed ${JSON.stringify(await app.panel())}; the maker's log ${JSON.stringify(notices?.log)}; the app last heard ${JSON.stringify(app.heard.slice(-6)).slice(-1500)}`,
    );
  }
  const [raised] = notices?.made ?? [];
  assert.ok(raised);
  assert.deepEqual(raised.buttons, []);
  assert.equal(raised.body, "Bash ls -la");
  assert.equal(raised.closed, false);

  await app.click(raised.id);
  await waitFor("the notification's removal", async () => {
    notices = await app.notices();
    return notices.log.includes(`close ${raised.number}`);
  });
  assert.deepEqual(notices?.log.slice(-2), [`remove ${raised.id}`, `close ${raised.number}`]);
  const allow = `[...document.querySelectorAll("button")].find((b) => b.textContent === "Allow")`;
  await waitFor("the request's card", () => app.evaluate<boolean>(`${allow} !== undefined`));
  assert.equal((await app.notices()).activated, 1, "the press brought the app forward");
  await app.evaluate(`${allow}.click()`);
  await b.until(() => b.answers.length === 1);
  assert.deepEqual(b.answers, [["approval-1", { type: "permission", allow: true }]]);
  assert.equal((await app.notices()).made.length, 1, "nothing was raised again");
  await app.close();
});

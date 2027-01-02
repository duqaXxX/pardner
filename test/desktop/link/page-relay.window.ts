/**
 * The app against a real relay, as a page sees it (P1 design 8): it joins a person the scripted device owns, follows what that
 * device writes, sends a message of its own, reads on after the relay restarts, and learns it was
 * removed. The relay is reached by name while the app's resolver rule is on. The keys are the
 * Secure Enclave's, in the run's own data folder.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../../src/protocol/bytes.ts";
import { deviceId } from "../../../src/protocol/ids.ts";
import { head } from "../../../src/protocol/items.ts";
import { rig } from "../../chat/relay/relay-rig.ts";
import { platform } from "../../relay/support.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { openApp } from "./app-driver.ts";
import { letIn } from "./let-in.ts";
import { type Heard, light, phase, reading, view } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;

test("a page's app joins a relay's person, follows, sends, reads on after a restart and a removal", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const r = await rig({ space: true });
  t.after(async () => {
    await r.stop();
    await r.relay.close();
  });
  const app = openApp(t);
  assert.match(await app.chromium(), /ERR_NAME_NOT_RESOLVED/);
  await app.until("the unpaired screen", phase("unpaired"));
  await app.launched();
  // The proof binds the exporter of this connection: the relay reads it, and refuses a device its log does not name.
  const joined = await letIn(r, app);
  await app.until("the connected light", light("connected"));

  // A channel made after the add: its first epoch is sealed to the app too.
  const talk = await r.open(7);
  const channel = toHex(talk.channel);
  const alice = toHex(r.alice.first.id);
  const opened = (sender: string, messageName: string, content: object) =>
    view(
      "message",
      (v) => v.sender === sender && v.name === messageName && v.text === JSON.stringify(content),
    );
  const followed = await talk.send(head("text"), { markdown: "follow" });
  await app.until(
    "the other device's message",
    opened(alice, followed.name, { markdown: "follow" }),
  );
  await talk.send(head("channel-name"), { name: "general" });
  await app.until(
    "the channel's name",
    (h) => reading("names")(h) && JSON.stringify(h.value.value).includes("general"),
  );

  // A message of the page's own: the relay holds it, the other device opens it, and it comes back.
  const id = deviceId(platform, joined.device);
  const self = toHex(id);
  const send = (text: string) =>
    app.answered("queued", () =>
      app.call<{ is: string; name: string }>("send", {
        message: { is: "text", channel, text, files: [] },
      }),
    );
  const own = await send("own");
  await app.until("the page's own message back", opened(self, own.name, { markdown: "own" }));
  const held = (await r.held()).messages.find((m) => toHex(m.name) === own.name);
  assert.ok(held, "the relay holds the message");
  assert.deepEqual(r.body(held), { markdown: "own" });
  await app.until("the start of the history read", reading("loaded"));

  // The relay stops and serves again on its port, under a new incarnation.
  const restart = await app.mark();
  await r.relay.act("restart-same-port", { op: "act", line: 0 });
  await app.until("the light of a lost relay", light("reconnecting", "unreached"), restart);
  const again = await app.until(
    "a read under the new incarnation",
    view("incarnation", (v) => v.changed === true),
    restart,
    60_000,
  );
  await app.until("connected again", light("connected"), again, 60_000);
  await app.until("the start of the history read again", reading("loaded"), again, 60_000);
  const after = await talk.send(head("text"), { markdown: "after" });
  await app.until("a message after the restart", opened(alice, after.name, { markdown: "after" }));
  assert.ok(!app.heard.slice(restart).some((h) => h.event === "phase"), "the screen stayed paired");

  // The other device removes this one.
  const removal = await app.mark();
  await r.entry({ kind: "remove", device: id });
  await app.until("the removed screen", phase("removed"), removal);
  await app.until("the ended light", light("ended"), removal);
  assert.ok(
    app.heard.slice(removal).some(view("refused", (v) => v.reason === 1)),
    "the relay refused the removed device",
  );
  assert.deepEqual(
    await app.call("send", { message: { is: "text", channel, text: "late", files: [] } }),
    {
      is: "ended",
    },
  );
  await app.close();
});

/**
 * A paired session whose link crashes with a message still waiting (P1 design 3.4, 4 and 8): the
 * next link sends it from the outbox with the stored pairing; no file outside the outbox holds what
 * was written, no file holds a secret, and the link's processes print no argument. The relay is
 * behind a TCP hop, so that the test can make it unreachable. The keys are the Secure Enclave's.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { hop } from "../../chat/relay/hop.ts";
import { platform } from "../../relay/support.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { formatRecoveryKey } from "../../support/recovery-text.ts";
import { fakeRelay } from "../../support/scripted-device/fake-relay.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { literal } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";
import { openApp } from "./app-driver.ts";
import { marked } from "./marker.ts";
import { light, phase, reading, view } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;
const MARKER = "pardner-marker-5c0e18d2a9f4";
const OUTBOX = join("link", "outbox.json");

test("after a crash of a paired session's link, what was written is in the outbox alone", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.after(() => relay.close());
  const target = await relay.open();
  assert.ok(target.secret);
  const through = await hop(() => target.port);
  t.after(() => {
    through.cut(true);
    through.close();
  });
  const form = {
    address: `localhost:${through.port}`,
    relayKey: Buffer.from(target.relay).toString("hex"),
    secret: Buffer.from(target.secret).toString("hex"),
    // The pairing store keeps the name typed at setup (names design 4.2): it is not marked.
    name: "Alice Scenario",
  };

  const app = openApp(t);
  const recovery = Buffer.from(await app.setUp(form), "hex");
  await app.until("paired", phase("paired"), 0, 60_000);
  await app.until("the connected light", light("connected"));
  const made = await app.answered("created", () =>
    app.call<{ is: string; channel: string }>("createChannel", { name: `${MARKER}-channel` }),
  );
  /** A message as the composer sends it, its text and, with `image`, a file's name and bytes marked. */
  const send = (text: string, image: boolean) =>
    app.answered("queued", () => {
      const message = { is: "text", channel: made.channel, text };
      const files = image
        ? `[{ bytes: new TextEncoder().encode(${literal(MARKER)}), type: "image/png",
             name: ${literal(`${MARKER}.png`)} }]`
        : "[]";
      return app.evaluate<{ is: string; name: string }>(
        `host.send({ message: { ...${literal(message)}, files: ${files} } })`,
      );
    });
  const cameBack = (name: string) => view("message", (v) => v.name === name);
  /** Everything queued was sent and read back, the app's own messages (the channel's name) too. */
  const emptyOutbox = () =>
    waitFor("an empty outbox", async () => {
      await app.mark();
      const channels = app.heard.findLast((h) => h.event === "channels")?.value;
      return Object.values(channels?.outboxes ?? {}).flat().length === 0;
    });
  const first = await send(`${MARKER} sent`, true);
  await app.until("the first message back", cameBack(first.name));
  await emptyOutbox();

  const lost = await app.mark();
  through.cut(true);
  await app.until("the light of a lost relay", light("reconnecting", "unreached"), lost);
  // Two wait for the relay: the text rests in the outbox; one with a file stays in memory, since no
  // byte of a file reaches the disk (attachments design D1), and it ends with its process.
  const waiting = await send(`${MARKER} waiting`, false);
  const filed = await send(`${MARKER} filed`, true);
  const crash = await app.mark();
  await app.crash();
  // The main process says `starting` once the link ended: what comes after is the next link's.
  const down = await app.until("the starting screen", phase("starting"), crash);
  await app.until("paired from the stored pairing", phase("paired"), down);
  await app.launched();
  await app.until("a reading from the start", reading("reset"), down);
  // The text waits for the relay in the next link too, and the outbox is where it rests.
  const told = await app.until(
    "the waiting message, read back from the disk",
    (h) => h.event === "channels" && (h.value.outboxes[made.channel]?.length ?? 0) > 0,
    down,
  );
  assert.deepEqual(
    app.heard[told]?.value.outboxes[made.channel].map((i: { name: string }) => i.name),
    [waiting.name],
  );
  assert.deepEqual(marked(app.userData, MARKER), [OUTBOX], "the outbox alone, while it waits");
  assert.deepEqual(marked(app.userData, `${MARKER} filed`), [], `${filed.name} is on no disk`);

  const back = await app.mark();
  through.cut(false);
  await app.until("the relay again", light("connected"), back, 60_000);
  await app.until("the waiting message, sent and back", cameBack(waiting.name), back, 60_000);
  await emptyOutbox();
  // The address changed to a server with a key of its own: the link logs it, which shows that what
  // the link forked after the crash prints is read here.
  const other = await fakeRelay(platform, () => {});
  t.after(() => other.close());
  const moved = await app.mark();
  assert.deepEqual(
    await app.callSettings("changeRelay", { address: `localhost:${other.port}` }),
    {},
  );
  await app.until("the light of another key", light("other-key"), moved);
  const { link, main } = await app.close();

  assert.deepEqual(
    marked(app.userData, MARKER).filter((file) => file !== OUTBOX),
    [],
  );
  const secrets: [string, string | Uint8Array][] = [
    ["the enrolment secret", target.secret],
    ["the enrolment secret in hex", form.secret],
    ["the recovery key", recovery],
    ["the recovery key in hex", recovery.toString("hex")],
    ["the recovery key as the sheet shows it", formatRecoveryKey(recovery)],
  ];
  for (const [what, secret] of secrets)
    assert.deepEqual(marked(app.userData, secret), [], `${what} is in no file`);

  // The link writes its log's words to standard error, and nothing else anywhere.
  assert.equal(link.stdout, "", "the link prints nothing on standard output");
  const lines = link.stderr.split("\n").filter(Boolean);
  assert.ok(lines.includes("pardner link: relay-other-key"), "the next link's output was read");
  assert.deepEqual(
    lines.filter((line) => !/^pardner link: [a-z-]+$/.test(line)),
    [],
    "every line is a word of the link's log",
  );
  const said = [MARKER, form.name, form.address, form.relayKey, made.channel];
  for (const value of [...said, ...secrets.map(([, secret]) => secret)])
    if (typeof value === "string") {
      assert.ok(!link.stderr.includes(value), "no argument in what the link printed");
      assert.ok(!`${main.stdout}\n${main.stderr}`.includes(value), "nor in the main process's");
    }
});

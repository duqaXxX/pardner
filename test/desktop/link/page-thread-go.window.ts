/**
 * A thread's `Go to #channel` and the menu bar panel's `#channel` (#620) on a thread older than what the main window reads at a
 * start: the whole app against a real relay. The messages are written while the app is shut, so that none of them is a live event.
 * The main window can scroll to such a thread because the app holds one copy of the messages: a window of the thread reads it for
 * both, and a drop of the older history spares it (`desktop/main/detached.ts`).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import { botPlatform, MESSAGE, RECEIVE, SIGN } from "../../../src/chat/relay/pairing.ts";
import { PAGE } from "../../../src/protocol/app-history.ts";
import { bytesEqual, toHex } from "../../../src/protocol/bytes.ts";
import { checkDeviceEntry, idKey, type LoggedEntry } from "../../../src/protocol/device-log.ts";
import { decodeEpochEntry, openEpochSeal } from "../../../src/protocol/epochs.ts";
import { secretsOf } from "../../../src/protocol/generations.ts";
import { signedId } from "../../../src/protocol/ids.ts";
import { head } from "../../../src/protocol/items.ts";
import { type Reference, sealMessage } from "../../../src/protocol/messages.ts";
import { rig } from "../../chat/relay/relay-rig.ts";
import { platform } from "../../relay/support.ts";
import { enclaveAddon, NO_ENCLAVE } from "../../support/enclave-addon.ts";
import { dial } from "../../support/scripted-device/link.ts";
import { literal } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";
import { openApp } from "./app-driver.ts";
import { letIn } from "./let-in.ts";
import { type Heard, phase, reading } from "./page-side.ts";

const skip = enclaveAddon() === undefined && NO_ENCLAVE;

test("a thread older than what the main window read is reached from its own window and by `#channel`", {
  skip,
  timeout: 600_000,
}, async (t) => {
  const r = await rig({ space: true });
  t.after(async () => {
    await r.stop();
    await r.relay.close();
  });

  // The app joins, sees the channel made, and is shut.
  const first = openApp(t);
  await first.until("the unpaired screen", phase("unpaired"));
  await first.launched();
  const asked = await first.mark();
  await letIn(r, first);
  const talk = await r.open(7);
  const channel = toHex(talk.channel);
  await first.until("the start of the history read", reading("loaded"), asked, 60_000);
  await first.close();

  await talk.send(head("channel-name"), { name: "general" });
  // The bot's own answers, sealed with its keys: without one a session waits, and the link keeps a waiting session.
  const held = botPlatform(r.dir);
  const pass = await r.as((link) => link.read(0));
  const found = (pass as { items: { kind: number; signed: Uint8Array }[] }).items
    .filter((item) => item.kind === 3)
    .map((item) => ({
      read: decodeEpochEntry(item.signed),
      id: signedId(platform, item.signed),
    }))
    .find(({ read }) => read.ok && bytesEqual(read.value.channel, talk.channel));
  assert.ok(found?.read.ok);
  const epoch = { entry: found.read.value, id: found.id };
  const log: LoggedEntry[] = [];
  for (const item of (pass as { items: { kind: number; signed: Uint8Array; sig: Uint8Array }[] })
    .items) {
    const done = item.kind === 1 && checkDeviceEntry(held, log, item.signed, item.sig);
    if (done && done.ok) log.push(done.value);
  }
  const mine = secretsOf(held, log, [{ id: r.botId, receiving: RECEIVE }]);
  const epochKey = openEpochSeal(held, (g) => mine.get(idKey(g)), epoch, r.alice.id);
  assert.ok(epochKey.ok);
  let counter = 0;
  /** One item of the bot, under the name given. */
  const said = async (
    header: ReturnType<typeof head> & { name: Uint8Array; re: Reference; thread?: Reference },
    content: object,
  ) => {
    const signed = sealMessage(
      held,
      epochKey.value,
      {
        channel: talk.channel,
        counter: ++counter,
        epoch: epoch.id,
        sender: r.botId,
        run: randomBytes(16),
        incarnation: randomBytes(16),
        time: 1_700_000_000_000,
        ...header,
      },
      { files: [], content: JSON.stringify(content) },
    );
    const sig = held.sign(MESSAGE, signed);
    assert.ok(sig.ok);
    // The relay takes a message from its sender alone: the bot's own connection.
    const link = await dial(held, r.port, r.relayKey);
    try {
      assert.equal((await link.proveActive(r.alice.id, r.botId, SIGN)).type, "served");
      const answered = await link.submit(4, { signed, sig: sig.value });
      assert.equal((answered as { code: number }).code, 0);
    } finally {
      link.close();
    }
  };
  /** The bot's turn of the prompt `root`: its start and its closing text. */
  const answer = async (root: Reference) => {
    const start = randomBytes(16);
    await said({ ...head("started"), name: start, re: root }, {});
    await said(
      {
        ...head("closing"),
        name: randomBytes(16),
        re: { device: r.botId, name: start },
        thread: root,
      },
      { texts: ["Done."] },
    );
  };
  /** A session asked, answered and, with `done`, set aside: a `Done` one is the one kind of thread a drop of the older history takes. */
  const opening = async (markdown: string, done = true) => {
    const { name } = await talk.send(
      { ...head("prompt"), name: randomBytes(16), to: r.botId },
      { text: markdown },
    );
    const root = { device: r.alice.first.id, name: Buffer.from(name, "hex") };
    await answer(root);
    if (done) {
      await talk.send({ ...head("state"), name: randomBytes(16), thread: root }, { state: "done" });
    }
    return refKey({ device: toHex(root.device), name });
  };
  const own = await opening("old thread one");
  const detached = await opening("old thread two");
  const panel = await opening("old thread three");
  // More than a launch reads: the board's page of the channel and the page its column asks when it is shown, and two more
  // the app may ask by itself (another `loaded` of its window, the older-messages row in sight).
  // Each named here: the rig's own names come round after some 150 messages.
  for (let n = 0; n < 4 * PAGE; n++)
    await talk.send({ ...head("text"), name: randomBytes(16) }, { markdown: `newer ${n}` });
  // Not `Done`: the column opens it below, after an untick of `Done` has let go of every thread set so.
  const recent = await opening("a recent thread", false);

  const app = openApp(t, first.userData);
  const block = (key: string) => `.pd-block[data-message="${key}"]`;
  const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
  const press = (selector: string) => `document.querySelector(${literal(selector)}).click()`;
  const main = (what: string, expression: string) =>
    waitFor(what, async () => (await app.evaluate(expression)) === true, 60_000);
  const inSight = (key: string) =>
    main(
      "the thread's message in sight",
      `((b) => b !== null && b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().bottom <= innerHeight)(document.querySelector(${literal(block(key))}))`,
    );
  const toBoard = async () => {
    await app.evaluate(press(`[data-nav="board:"]`));
    await main("the sessions board", has(".pd-board"));
  };
  const openWindow = (content: object) => app.call("openWindow", { content });
  /** Waits for the channel's filter to say `words`; a hidden unread reply adds to the button's name. */
  const filterSays = (words: string) =>
    main(
      `the filter at ${words}`,
      has(`.pd-channel-header [data-chip="state"][aria-label^="Status: ${words}"]`),
    );
  const toggleDone = async (then: string) => {
    await app.evaluate(press(`.pd-channel-header [data-chip="state"]`));
    await main("the status menu", has(".pd-results-chip-menu"));
    await app.evaluate(
      `[...document.querySelectorAll(".pd-results-chip-choice")].find((c) => c.lastChild.textContent === "Done").click()`,
    );
    await filterSays(then);
  };
  /** What the channel shows until `Done` is ticked, which hides this test's `Done` sessions. */
  const UNTICKED = "Active, To verify, To publish";
  /** `Go to #channel` on a `Done` thread, which the channel hides: the press ticks `Done`. */
  const goTo = async () => {
    await waitFor(
      "`Go to` in the thread's window",
      () => app.inThread<boolean>(has(".pd-thread-go")),
      60_000,
    );
    await app.inThread(press(".pd-thread-go"));
    await main("the board left", `!(${has(".pd-board")})`);
    await filterSays("All");
  };
  /** Closes the thread's window and waits until it is gone: the driver takes the one that is open. */
  const closeThreadWindow = async () => {
    await app.inThread("(setTimeout(() => host.closeWindow()), true)");
    await waitFor("the thread's window gone", async () => !(await app.threadOpen()), 60_000);
  };

  /** Waits for the thread's window to draw its thread: it has read it. */
  const drawn = () =>
    waitFor(
      "the thread in its window",
      () => app.inThread<boolean>(has(".pd-thread-head")),
      60_000,
    );

  // A launch takes the sessions board. The channel then holds its newest messages and none of the three old threads.
  await main("the sessions board", has(".pd-board"));
  await app.evaluate(press(`[data-nav="channel:${channel}"]`));
  await main("the newest message", has(block(recent)));
  await filterSays(UNTICKED);
  // The filter would hide the old threads even when held: looked for with `Done` ticked.
  await toggleDone("All");
  await main("the channel with `Done` ticked", has(block(recent)));
  for (const key of [own, detached, panel])
    assert.equal(await app.evaluate(has(block(key))), false, "not loaded");
  await toggleDone(UNTICKED);

  // A thread the main window never read, in its own window.
  await toBoard();
  await openWindow({ kind: "thread", channel, thread: own });
  await goTo();
  await inSight(own);
  assert.equal(await app.evaluate(has("#pd-panel")), false, "the thread stays in its window");
  await closeThreadWindow();
  // Unticked again, so that the next `Go to` starts from a channel that hides its thread.
  await toggleDone(UNTICKED);

  // Attached to the column, which holds it, then detached again: the column closes and lets the older pages go, but those of a
  // thread with a window.
  const attach = async (thread: string) => {
    await openWindow({ kind: "thread", channel, thread });
    await drawn();
    await app.inThread("(setTimeout(() => host.attachThread()), true)");
    await main("the thread beside", has("#pd-panel .pd-thread-head"));
  };
  await attach(detached);
  await openWindow({ kind: "thread", channel, thread: detached });
  await main("the column closed", `!(${has("#pd-panel")})`);
  await drawn();
  // A later close of the column, with the window long done reading: its drop spares the window's thread, or nothing brings it back.
  await openWindow({ kind: "main", channel, thread: recent });
  await main("another thread beside", has("#pd-panel .pd-thread-head"));
  await app.evaluate(press(`#pd-panel [aria-label="Close the thread"]`));
  await main("the column closed again", `!(${has("#pd-panel")})`);
  await toBoard();
  await goTo();
  await inSight(detached);
  await closeThreadWindow();

  // The panel's `#channel` for a thread held below the floor with no window: the column takes it.
  await openWindow({ kind: "thread", channel, thread: panel });
  await drawn();
  await closeThreadWindow();
  await toBoard();
  await openWindow({ kind: "main", channel, thread: panel, inChannel: true });
  await main("the board left", `!(${has(".pd-board")})`);
  await inSight(panel);
  await app.close();
});

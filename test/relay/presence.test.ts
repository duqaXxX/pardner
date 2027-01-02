/**
 * The bot lights, the relay's side (connection lights design 3.2 to 3.5, security design 5.14): which of
 * a person's bots are connected, told to the person's apps that `watch`. Each test that is about the
 * disk holds the round with `hold`. A `present` is built at a round's completion, after the removals
 * that round covers.
 */
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { idKey } from "../../src/protocol/device-log.ts";
import type { Frame } from "../../src/protocol/frames.ts";
import type { Outbox } from "../../src/relay/outbox.ts";
import { Presence } from "../../src/relay/presence.ts";
import type { Rounds } from "../../src/relay/round.ts";
import type { Peer } from "../../src/relay/server.ts";
import { type Device, hold, relayOver, settle } from "./session.ts";
import { addBody, enrolled, fill, type Keyed, keyed, type Person } from "./world.ts";

const DEVICE = 1;
type Present = Extract<Frame, { type: "present" }>;

/** The ids as a `present` lists them: ascending as unsigned bytes. */
const ascending = (...keys: Keyed[]) => keys.map((k) => k.id).sort((a, b) => Buffer.compare(a, b));
const presents = (d: Device) => d.sent.filter((f): f is Present => f.type === "present");
/** What the last `present` of `d` lists. */
const listed = (d: Device) => presents(d).at(-1)?.bots;

/** A relay with alice, whose first device is an app and is served as `me`. */
async function lights() {
  const w = await enrolled();
  await w.flush();
  const relay = await relayOver(w);
  const me = await relay.connect().prove(w.alice.first, w.alice);
  let request = 0;
  const submit = (d: Device, e: { signed: Uint8Array; sig: Uint8Array }) => {
    d.frame({ type: "submit", request: ++request, kind: DEVICE, ...e });
  };
  /** A device of `kind` that alice's log names and the disk holds. */
  const join = async (kind: "app" | "bot") => {
    const key = keyed(kind);
    w.join(key);
    await w.flush();
    return key;
  };
  /** The device served on a new connection. */
  const dial = (key: Keyed, of: Person = w.alice) => relay.connect().prove(key, of);
  /** The proof of `key` sent on a new connection: its `served` waits for the round, as a held one does. */
  const proving = (key: Keyed) => {
    const d = relay.connect();
    d.frame(d.proveFrame(key, w.alice));
    return d;
  };
  const watch = async (d: Device) => {
    d.frame({ type: "watch" });
    await settle();
  };
  return { ...w, ...relay, me, submit, join, dial, proving, watch };
}

test("3.3 watch: an app is told which bots are connected now and at each change: a first connection, a last one closed, and a second connection of a bot changes nothing", async () => {
  const w = await lights();
  const [one, two] = [await w.join("bot"), await w.join("bot")];
  await w.watch(w.me);
  assert.deepEqual(presents(w.me), [{ type: "present", bots: [] }], "now: no bot");
  const first = await w.dial(one);
  assert.deepEqual(listed(w.me), [one.id], "a bot's first served connection");
  const again = await w.dial(one);
  assert.equal(presents(w.me).length, 2, "a second connection of the same bot changes nothing");
  const other = await w.dial(two);
  assert.deepEqual(listed(w.me), ascending(one, two), "ascending");
  first.closed();
  await settle();
  assert.equal(presents(w.me).length, 3, "one of a bot's two connections closed changes nothing");
  again.closed();
  await settle();
  assert.deepEqual(listed(w.me), [two.id], "its last connection closed");
  other.closed();
  await settle();
  assert.deepEqual(listed(w.me), [], "every bot off");
  assert.equal(presents(w.me).length, 5);
});

test("3.3 watch: a second watch asks for the current set again, and an app's connection is never listed", async () => {
  const w = await lights();
  const [bot, app] = [await w.join("bot"), await w.join("app")];
  await w.watch(w.me);
  await w.dial(bot);
  await w.dial(app);
  assert.deepEqual(listed(w.me), [bot.id], "an app connected is no bot (P1)");
  assert.equal(presents(w.me).length, 2, "an app's connection is no change of the set");
  await w.watch(w.me);
  assert.deepEqual(presents(w.me).at(-1), { type: "present", bots: [bot.id] });
  assert.equal(presents(w.me).length, 3);
});

test("3.3 watch: every watching connection of the person gets each set, and a connection that did not watch gets none", async () => {
  const w = await lights();
  const [other, quiet, bot] = [await w.join("app"), await w.join("app"), await w.join("bot")];
  const [watcher, silent] = [await w.dial(other), await w.dial(quiet)];
  await w.watch(w.me);
  await w.watch(watcher);
  await w.dial(bot);
  assert.deepEqual([listed(w.me), listed(watcher)], [[bot.id], [bot.id]]);
  assert.deepEqual(presents(silent), [], "no watch, no present");
});

test("3.3 watch: a closed watcher is sent nothing, and a new connection of the same app asks again", async () => {
  const w = await lights();
  const [other, bot] = [await w.join("app"), await w.join("bot")];
  const gone = await w.dial(other);
  await w.watch(gone);
  gone.closed();
  await w.dial(bot);
  assert.equal(presents(gone).length, 1, "nothing after it closed");
  const next = await w.dial(other);
  await w.watch(next);
  assert.deepEqual(listed(next), [bot.id]);
});

test("7.2 watch from a bot: the connection closes with no answer", async () => {
  const w = await lights();
  const d = await w.dial(await w.join("bot"));
  const seen = d.sent.length;
  assert.equal(d.frame({ type: "watch" }), false);
  await settle();
  assert.equal(d.calls.closed, true);
  assert.deepEqual(d.sent.slice(seen), [], "no present and no refusal");
  assert.deepEqual(w.s.stops, [], "no fault of the relay");
});

test("3.3 watch: on a recovery connection it closes the connection", async () => {
  const w = await lights();
  const rec = await w.connect().recover(keyed(), w.alice);
  assert.equal(rec.frame({ type: "watch" }), false);
  assert.equal(rec.calls.closed, true);
  assert.deepEqual(presents(rec), []);
});

test("3.3 watch: from a connection that proved nothing it closes the connection", async () => {
  const w = await lights();
  const d = w.connect();
  assert.equal(d.frame({ type: "watch" }), false);
  assert.equal(d.calls.closed, true);
});

test("3.5 ordering: a removal placed, a bot connects, the round completes: the first present lacks the removed bot and lists the new one, after the removed bot is told", async () => {
  const w = await lights();
  const [gone, fresh] = [await w.join("bot"), await w.join("bot")];
  const goneConn = await w.dial(gone);
  await w.watch(w.me);
  assert.deepEqual(listed(w.me), [gone.id]);
  const release = hold(w);
  w.submit(w.me, w.alice.remove(w.log(), gone));
  const freshConn = w.proving(fresh);
  await settle();
  assert.equal(presents(w.me).length, 1, "no present while the round is held (P2)");
  assert.deepEqual(freshConn.sent, [], "the new bot is not told served before the round either");
  await release();
  assert.deepEqual(
    presents(w.me)
      .slice(1)
      .map((p) => p.bots),
    [[fresh.id]],
    "one present, and the removed bot is not in it",
  );
  assert.deepEqual(goneConn.sent.at(-1), { type: "refused", reason: 1 });
  assert.equal(freshConn.types()[0], "served");
});

test("3.3 ordering: two removals in one round: no present lists either removed bot, and one is built after both are told", async () => {
  const w = await lights();
  const [a, b] = [await w.join("bot"), await w.join("bot")];
  const [aConn, bConn] = [await w.dial(a), await w.dial(b)];
  await w.watch(w.me);
  const seen = presents(w.me).length;
  const release = hold(w);
  w.submit(w.me, w.alice.remove(w.log(), a));
  w.submit(w.me, w.alice.remove(w.log(), b));
  await settle();
  await release();
  assert.deepEqual(
    w.me.sent.filter((f) => f.type === "result").map((f) => f.code),
    [0, 0],
    "both removals accepted",
  );
  assert.deepEqual(
    presents(w.me)
      .slice(seen)
      .map((p) => p.bots),
    [[]],
    "one present, built after both removals",
  );
  assert.deepEqual(aConn.sent.at(-1), { type: "refused", reason: 1 });
  assert.deepEqual(bConn.sent.at(-1), { type: "refused", reason: 1 });
});

test("3.3 ordering: a watch held behind a paused connection, handed over inside the round's waits, builds no set before the removal is told", async () => {
  const w = await lights();
  const a = await w.join("bot");
  await w.dial(a);
  await w.watch(w.me);
  const seen = presents(w.me).length;
  const release = hold(w);
  w.submit(w.me, w.alice.remove(w.log(), a));
  // Answers waiting for the round pause the connection (WAITING_MAX 64): a watch sent now is held until the resume.
  for (let i = 0; i < 65; i++) w.me.frame({ type: "read", from: 0 });
  assert.ok(w.me.calls.pause >= 1, "the connection is paused");
  w.me.frame({ type: "watch" });
  await settle();
  await release();
  assert.deepEqual(
    w.me.sent.filter((f) => f.type === "result").map((f) => f.code),
    [0],
    "the removal accepted",
  );
  const after = presents(w.me).slice(seen);
  assert.ok(after.length > 0, "the held watch is answered");
  for (const p of after) assert.deepEqual(p.bots, [], "the removed bot is not listed");
});

test("3.5 ordering: a watcher removed in memory gets no present at the round that removes it, whatever changed meanwhile", async () => {
  const w = await lights();
  const [gone, bot] = [await w.join("app"), await w.join("bot")];
  const goneConn = await w.dial(gone);
  await w.watch(goneConn);
  await w.watch(w.me);
  const seen = goneConn.sent.length;
  const release = hold(w);
  w.submit(w.me, w.alice.remove(w.log(), gone));
  w.proving(bot); // the set changes, and waits for the round
  await settle();
  await release();
  assert.deepEqual(goneConn.sent.slice(seen), [{ type: "refused", reason: 1 }], "told, no set");
  assert.deepEqual(listed(w.me), [bot.id], "the watcher that stays is told");
});

test("3.3 watch: from a device removed in memory it gets no set and no refusal of its own, and at its removal's round it is told it is removed", async () => {
  const w = await lights();
  const gone = await w.join("app");
  const goneConn = await w.dial(gone);
  const seen = goneConn.sent.length;
  const release = hold(w);
  w.submit(w.me, w.alice.remove(w.log(), gone));
  await settle();
  assert.equal(goneConn.frame({ type: "watch" }), true, "no refusal of its own");
  await settle();
  assert.deepEqual(goneConn.sent.slice(seen), [], "no set");
  assert.equal(goneConn.calls.closed, false);
  await release();
  assert.deepEqual(
    goneConn.sent.slice(seen),
    [{ type: "refused", reason: 1 }],
    "told at the round",
  );
});

test("3.3 watch: a watcher the round removed is sent nothing after it, before its socket even reports closed", async () => {
  const w = await lights();
  const [gone, bot] = [await w.join("app"), await w.join("bot")];
  const goneConn = await w.dial(gone);
  await w.watch(goneConn);
  const release = hold(w);
  w.submit(w.me, w.alice.remove(w.log(), gone));
  await release();
  const seen = goneConn.sent.length;
  await w.dial(bot);
  assert.deepEqual(goneConn.sent.slice(seen), []);
});

test("3.3 a present queued behind a full socket is dropped when its watcher is removed in memory before the drain", async () => {
  const w = await lights();
  const [gone, one, two] = [await w.join("app"), await w.join("bot"), await w.join("bot")];
  const goneConn = await w.dial(gone);
  await w.watch(goneConn);
  goneConn.block();
  await w.dial(one); // written: the socket is full from here on
  await w.dial(two); // queued
  const seen = goneConn.sent.length;
  const release = hold(w);
  w.submit(w.me, w.alice.remove(w.log(), gone));
  await goneConn.flush();
  assert.deepEqual(goneConn.sent.slice(seen), [], "no set for a device removed in memory");
  await release();
  assert.deepEqual(goneConn.sent.slice(seen), [{ type: "refused", reason: 1 }]);
});

test("3.3 a present waits for the round of what it depends on: a bot whose add is not on disk is listed once it is", async () => {
  const w = await lights();
  await w.watch(w.me);
  const bot = keyed("bot");
  const release = hold(w);
  w.extend(addBody(w.alice, bot)); // placed, not on disk
  const d = w.proving(bot);
  await settle();
  assert.equal(presents(w.me).length, 1, "nothing before the round");
  assert.deepEqual(d.sent, [], "and the bot is not told served before it");
  await release();
  assert.equal(d.types()[0], "served");
  assert.deepEqual(listed(w.me), [bot.id]);
  assert.equal(presents(w.me).length, 2);
});

test("3.3 a present asked while the disk is caught up is built at once", async () => {
  const w = await lights();
  const bot = await w.join("bot");
  await w.watch(w.me);
  w.proving(bot);
  await settle();
  assert.deepEqual(listed(w.me), [bot.id]);
});

test("3.3 the outbox holds one present per connection: a full socket gets the newest set at the drain, never a backlog", async () => {
  const w = await lights();
  const bots = [await w.join("bot"), await w.join("bot"), await w.join("bot")] as const;
  await w.watch(w.me);
  w.me.block();
  const conns = [];
  for (const b of bots) conns.push(await w.dial(b));
  conns[0]?.closed();
  await settle();
  assert.equal(
    presents(w.me).length,
    2,
    "the first write fills the socket, nothing more is written",
  );
  await w.me.flush();
  assert.equal(presents(w.me).length, 3, "one present at the drain, not one for each change since");
  assert.deepEqual(listed(w.me), ascending(bots[1], bots[2]), "the newest set");
});

test("3.3 a present goes in the outbox's answers, before the pass of the follow of the same round", async () => {
  const w = await lights();
  const botConn = await w.dial(await w.join("bot"));
  w.me.frame({ type: "read", from: 0 });
  await settle();
  await w.watch(w.me);
  const seen = w.me.sent.length;
  const release = hold(w);
  w.submit(w.me, w.alice.entry(w.log(), addBody(w.alice, keyed())));
  botConn.closed();
  await release();
  assert.deepEqual(w.me.types(seen), ["result", "present", "item", "head"]);
});

test("3.3 a start forgets every watcher: the relay that follows sends a set to a connection that watched since", async () => {
  const w = await lights();
  const bot = await w.join("bot");
  await w.watch(w.me);
  const next = await relayOver(w);
  const app = await next.connect().prove(w.alice.first, w.alice);
  await next.connect().prove(bot, w.alice);
  assert.deepEqual(presents(app), [], "its watch was of the first relay");
  await w.watch(app);
  assert.deepEqual(listed(app), [bot.id]);
});

test("3.3 the set is of the connection's own person: another person's bots are not listed to it, and a change of one person's bots is no news to the other's watchers", () => {
  // One person per relay in version 1 (relay design 8): a second person's devices are fed to `Presence` itself.
  const [alice, bob] = [fill(1), fill(2)];
  const [aliceBot, bobBot, aliceApp, bobApp] = [fill(0x11), fill(0x12), fill(0x13), fill(0x14)];
  const served = new Map<string, Set<Peer>>();
  const rounds = { written: 0, synced: 0 } as Rounds;
  const presence = new Presence(
    served,
    rounds,
    () => true,
    () => false,
  );
  const connect = (id: Uint8Array, kind: "app" | "bot", person: Uint8Array) => {
    served.set(idKey(id), new Set([{} as Peer]));
    presence.connected(id, kind, person);
  };
  const told: { to: string; bots: Uint8Array[] }[] = [];
  const watcher = (name: string, id: Uint8Array, person: Uint8Array) => {
    const out = {
      answer: (job: () => void) => job(),
      send: (f: Frame) => f.type === "present" && told.push({ to: name, bots: f.bots }),
    } as unknown as Outbox;
    const watching = presence.watch({ person, device: id }, out, () => false);
    assert.ok(watching);
    watching.ask();
  };
  connect(aliceApp, "app", alice);
  connect(bobApp, "app", bob);
  connect(aliceBot, "bot", alice);
  connect(bobBot, "bot", bob);
  watcher("alice", aliceApp, alice);
  watcher("bob", bobApp, bob);
  assert.deepEqual(told, [
    { to: "alice", bots: [aliceBot] },
    { to: "bob", bots: [bobBot] },
  ]);
  told.length = 0;
  served.delete(idKey(aliceBot));
  presence.closed(idKey(aliceBot));
  assert.deepEqual(told, [{ to: "alice", bots: [] }], "alice's bot closing is no news to bob");
});

test("6.5 a relay that failed closed sends no present: the watcher is told refused 6 and nothing else", async () => {
  const w = await lights();
  const bot = await w.join("bot");
  await w.watch(w.me);
  const seen = w.me.sent.length;
  const release = hold(w);
  const uploader = w.connect();
  const { head, mark } = w.headOf(w.journal.placed.length + 3, fill(4));
  uploader.upload(keyed(), head, mark);
  uploader.frame({ type: "upload-done", request: 9, head, mark });
  w.proving(bot);
  await settle();
  await release();
  await settle();
  assert.deepEqual(w.me.sent.slice(seen), [{ type: "refused", reason: 6 }]);
});

test("3.7 rule 11: a present is built only while the directory is what the relay wrote", async () => {
  const w = await lights();
  const bot = await w.join("bot");
  await w.watch(w.me);
  const seen = w.me.sent.length;
  appendFileSync(join(w.dir, "journal"), "a copy put by hand");
  w.proving(bot);
  await settle();
  assert.equal(w.me.sent.length, seen, "nothing is sent from a directory that changed");
  assert.deepEqual(w.s.stops, [75]);
});

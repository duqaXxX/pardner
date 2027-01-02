/**
 * Entering by one text (entry design 7 and 9) on the link. The knock's relay is scripted over the host's dial and timer; the
 * connection that reads the log is a stand-in; the text, the box, the code and the relay's proof are the package's own.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Phase } from "../../../app/host-interface.ts";
import type { LinkHost } from "../../../app/link/host.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { openEntryBox } from "../../../src/protocol/entry-box.ts";
import {
  decodeEntryText,
  encodeEntryText,
  entrySealingKey,
  entryTextHash,
  entryToken,
} from "../../../src/protocol/entry-text.ts";
import { decodeFrame, encodeFrame, type Frame, FrameCutter } from "../../../src/protocol/frames.ts";
import { deviceId } from "../../../src/protocol/ids.ts";
import { RECEIVE, SIGN } from "../../../src/protocol/index.ts";
import { entryCodeText } from "../../../src/protocol/symbols.ts";
import { relayKeys } from "../../../src/relay/directory.ts";
import { fill, until } from "./driver-rig.ts";
import {
  devices,
  dialing,
  PERSON,
  type Rig,
  type RigOptions,
  reached,
  refused,
  rig,
  stored,
  unreached,
} from "./pairing-rig.ts";

const platform = createNodePlatform();
const relayKey = relayKeys(fill(4));
const stranger = relayKeys(fill(6));
const SECRET = fill(8);
const ADDRESS = "relay.example:8443";

/** A new device's text, or with `person: undefined` the first device's. */
const textFor = (more: Partial<Parameters<typeof encodeEntryText>[1]> = {}) =>
  encodeEntryText(platform, {
    address: ADDRESS,
    relay: relayKey.id,
    person: PERSON,
    secret: SECRET,
    ...more,
  });

/** The host's dial and timer, which the test drives: one `Dial` for each socket the knock asked for. */
function wire() {
  interface Dial {
    events: Parameters<LinkHost["dial"]>[1];
    sent: Frame[];
    closed: boolean;
    host: string;
    port: number;
  }
  const dials: Dial[] = [];
  const timers: { ms: number; fire: () => void; on: boolean }[] = [];
  let now = 0;
  let starts = true;
  let broken = false;
  const watching = new Set<() => void>();
  const host: Partial<LinkHost> = {
    onNetworkUp(up) {
      watching.add(up);
      return () => void watching.delete(up);
    },
    dial(options, events) {
      if (broken) throw new Error("no socket at all");
      if (!starts) return { is: "failed" };
      const cutter = new FrameCutter();
      const made: Dial = {
        events,
        sent: [],
        closed: false,
        host: options.host,
        port: options.port,
      };
      dials.push(made);
      return {
        is: "socket",
        socket: {
          send(bytes) {
            cutter.push(bytes);
            const cut = cutter.next(false);
            assert.ok(cut.ok && cut.value);
            const read = decodeFrame(cut.value, false, "relay");
            assert.ok(read.ok);
            made.sent.push(read.value);
          },
          close: () => {
            made.closed = true;
          },
        },
      };
    },
    monotonic: () => now,
    timer(ms, fire) {
      const armed = { ms, fire, on: true };
      timers.push(armed);
      return () => {
        armed.on = false;
      };
    },
  };
  const last = () => {
    const made = dials.at(-1);
    assert.ok(made, "nothing was dialled");
    return made;
  };
  return {
    host,
    dials,
    last,
    /** How many watch the network. */
    watched: () => watching.size,
    networkUp: () => {
      for (const up of watching) up();
    },
    breakDials: (broke = true) => {
      broken = broke;
    },
    refuseDials: (refuse = true) => {
      starts = !refuse;
    },
    /** The relay of the newest dial proves the text's key. */
    prove(dial = last()) {
      dial.events.opened(fill(1), fill(2));
      const nonce = fill(3);
      dial.events.received(
        encodeFrame({ type: "hello", relayNonce: nonce, ...relayKey.proof(nonce, fill(2)) }, false),
      );
    },
    /** It proves itself and answers the knock. */
    answer(state: "waiting" | "added" | "closed", dial = last()) {
      this.prove(dial);
      dial.events.received(encodeFrame({ type: "knock-is", state }, false));
    },
    /** Fires the soonest armed timer, its time reached. */
    wake() {
      const [next] = timers.filter((t) => t.on).sort((a, b) => a.ms - b.ms);
      assert.ok(next, "no timer is armed");
      next.on = false;
      now += next.ms;
      next.fire();
    },
  };
}

type Wired = Rig & { wire: ReturnType<typeof wire> };
type Entering = Extract<Phase, { is: "entering" }>;

/** A rig launched over a scripted relay, stopped after the test. */
async function mac(t: TestContext, o: RigOptions = {}): Promise<Wired> {
  const w = wire();
  const r = rig({ ...o, host: w.host });
  t.after(() => r.stop());
  await r.pairing.launch();
  return Object.assign(r, { wire: w });
}

const enter = async (r: Rig, text = textFor(), pasted = true, name?: string) =>
  await r.table["pairing:enter"]({ text, pasted, ...(name !== undefined && { name }) }, 1);
const yes = async (r: Rig) => await r.table["pairing:confirm-entry"](null, 1);
const cancel = async (r: Rig) =>
  await r.table["pairing:cancel"]({ confirmedUnreachable: false }, 1);
function shown(r: Rig): Entering {
  const phase = r.phase();
  assert.equal(phase.is, "entering", JSON.stringify(phase));
  return phase as Entering;
}
const self = (r: Rig) => deviceId(platform, r.core.deviceKeys());
const noKeys = (r: Rig) => !r.has(SIGN) && !r.has(RECEIVE);
/** The connection that reads the log, once it started. */
async function reading(r: Rig, made = 1) {
  await until(
    () => r.links.length === made,
    5,
    () => `${r.links.length} connections`,
  );
  return r.link();
}

/** A paste, the relay's `waiting` and, after a new dial, its `added`: the question is on screen. */
async function asking(t: TestContext) {
  const r = await mac(t);
  assert.deepEqual(await enter(r), {});
  r.wire.answer("added");
  assert.equal(shown(r).asking, true);
  return r;
}

test("a pasted text makes this Mac's keys, keeps the entry without its secret, and knocks", async (t) => {
  const r = await mac(t);
  assert.deepEqual(await enter(r), {});
  assert.deepEqual(shown(r), {
    is: "entering",
    address: ADDRESS,
    name: "mini",
    asking: false,
    reading: false,
    closed: false,
    unanswered: false,
  });
  const kept = r.load();
  assert.equal(kept?.stage, "joining");
  assert.equal(kept?.name, "mini");
  assert.equal(kept?.proof, undefined);
  assert.equal(toHex(kept?.person ?? fill(0)), toHex(PERSON));
  assert.equal(toHex(kept?.relay.key ?? fill(0)), toHex(relayKey.id));
  assert.equal(toHex(kept?.entry?.token ?? fill(0)), toHex(entryToken(platform, SECRET)));
  assert.deepEqual(
    { pasted: kept?.entry?.pasted, shown: kept?.entry?.shown, asking: kept?.entry?.asking },
    { pasted: true, shown: false, asking: false },
  );
  const file = readFileSync(join(r.data, "pairing", "pairing.json"), "utf8");
  for (const secret of [SECRET, entrySealingKey(platform, SECRET)])
    assert.ok(!file.includes(toHex(secret)), "no secret on disk");

  assert.deepEqual(
    { host: r.wire.last().host, port: r.wire.last().port },
    {
      host: "relay.example",
      port: 8443,
    },
  );
  r.wire.answer("waiting");
  const [knock] = r.wire.last().sent;
  assert.equal(knock?.type, "knock");
  assert.ok(knock?.type === "knock");
  assert.equal(toHex(knock.device), toHex(self(r)));
  const text = decodeEntryText(platform, textFor());
  assert.ok(text.ok);
  const opened = openEntryBox(
    platform,
    entrySealingKey(platform, SECRET),
    entryTextHash(platform, text.value),
    knock.box,
  );
  assert.ok(opened.ok);
  assert.equal(opened.value.request.name, "mini");
  assert.equal(shown(r).code, entryCodeText(opened.value.code));
  assert.equal(r.load()?.entry?.shown, true);
  assert.equal(r.links.length, 0, "no connection before it is added");
});

test("after a paste nothing connects before `Yes`; a log that holds this Mac pairs it and ends the knock", async (t) => {
  const r = await asking(t);
  assert.equal(r.load()?.entry?.asking, true);
  await r.handled();
  assert.equal(r.links.length, 0);
  const knocked = r.wire.last();
  await yes(r);
  await yes(r); // a second press changes nothing
  const link = await reading(r);
  assert.equal(knocked.closed, true);
  assert.equal(link.started, true);
  assert.equal(link.options.typedName, "mini");
  assert.equal(shown(r).asking, true);
  const id = self(r);
  link.emit(devices(id));
  await r.wait((phase) => phase.is === "paired");
  const kept = r.load();
  assert.equal(kept?.stage, "paired");
  assert.equal(kept?.entry, undefined);
  assert.equal(toHex(kept?.device ?? fill(0)), toHex(id));
  assert.equal(link.stopped, false);
  // The old socket's late end says nothing.
  knocked.events.closed();
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.equal(r.links.length, 1);
  assert.equal(r.wire.dials.length, 1);
});

test("after a scan `added` reads the log at once, with no question", async (t) => {
  const r = await mac(t);
  await enter(r, textFor(), false);
  r.wire.answer("added");
  assert.equal(shown(r).asking, false);
  (await reading(r)).emit(devices(self(r)));
  await r.wait((phase) => phase.is === "paired");
});

test("a log that does not hold this Mac, is refused, put back or at fault sends the same entry on", async (t) => {
  const r = await asking(t);
  const id = self(r);
  const outcomes = {
    "not listed": devices(id, false),
    "another person's": devices(id, true, fill(2)),
    "unknown device": refused(2),
    removed: refused(1),
    "put back": { do: "delivered", views: [{ do: "put-back" }] },
    "at fault": { do: "delivered", views: [{ do: "fault" }] },
  } as const;
  let made = 0;
  for (const [what, event] of Object.entries(outcomes)) {
    await yes(r);
    const link = await reading(r, ++made);
    // What an earlier try left in the link's folder is gone before the next connection reads.
    const mark = join(r.data, "link", "link.json");
    assert.equal(existsSync(mark), false, what);
    writeFileSync(mark, "{}", { mode: 0o600 });
    link.emit(event as never);
    await r.handled();
    assert.equal(link.stopped, true, what);
    assert.equal(shown(r).asking, true, what);
    assert.equal(shown(r).unlisted, true, what);
    assert.equal(r.load()?.stage, "joining", what);
    assert.equal(r.load()?.copyOwed, undefined, what);
    assert.equal(link.copyLeft, true, what); // the next try erases what this one read
    const dials = r.wire.dials.length;
    r.wire.wake(); // the knock dials again, after its delay
    assert.equal(r.wire.dials.length, dials + 1, what);
    r.wire.answer("added");
    assert.equal(toHex(self(r)), toHex(id), what);
  }
});

test("messages rule 6: a relay that asks a newer Pardner while the log is read keeps the entry under way", async (t) => {
  const r = await asking(t);
  await yes(r);
  const link = await reading(r);
  link.emit(refused(7));
  await r.handled();
  assert.equal(link.stopped, false, "the log's connection stays, and dials again later");
  assert.equal(shown(r).reading, true);
  assert.equal(shown(r).unlisted, undefined);
  assert.equal(r.load()?.stage, "joining");
  assert.equal(r.last("link:relay")?.relay?.update, "required");
});

test("a scanned entry whose log does not hold it yet reads it again at the next `added`", async (t) => {
  const r = await mac(t);
  await enter(r, textFor(), false);
  r.wire.answer("added");
  const first = await reading(r);
  first.emit(devices(self(r), false));
  await r.handled();
  assert.equal(shown(r).asking, false);
  r.wire.wake();
  r.wire.answer("added");
  (await reading(r, 2)).emit(devices(self(r)));
  await r.wait((phase) => phase.is === "paired");
});

test("a relay that stops answering while the log is read is said", async (t) => {
  for (const [what, events] of [
    ["unreached", [dialing, unreached()]],
    ["reached, then silent", [dialing, reached, dialing]],
  ] as const) {
    const r = await asking(t);
    await yes(r);
    const link = await reading(r);
    link.emit(dialing, reached);
    await r.handled();
    if (what === "unreached") assert.equal(shown(r).unanswered, false);
    link.emit(...events);
    await r.handled();
    assert.equal(shown(r).unanswered, true, what);
    link.emit(refused(2));
    await r.handled();
    assert.equal(shown(r).unanswered, false, `${what}, then an answer`);
  }
});

test("a relay that does not answer the knock is said, and tried again", async (t) => {
  const r = await mac(t);
  r.wire.refuseDials();
  await enter(r);
  r.wire.wake(); // the dial that could not start, told later
  assert.equal(shown(r).unanswered, true);
  r.wire.refuseDials(false);
  r.wire.wake();
  r.wire.answer("waiting");
  assert.equal(shown(r).unanswered, false);
});

test("the network back, or a wake, cuts the knock's wait short and leaves its connection", async (t) => {
  const r = await mac(t);
  await enter(r);
  r.wire.networkUp(); // a dial in flight is left alone
  r.pairing.networkUp();
  assert.equal(r.wire.dials.length, 1);
  for (const [made, up] of [r.wire.networkUp, () => r.pairing.networkUp()].entries()) {
    r.wire.last().events.closed();
    up();
    assert.equal(r.wire.dials.length, made + 2);
  }
  r.wire.answer("waiting");
  r.wire.networkUp();
  r.pairing.networkUp();
  assert.equal(r.wire.dials.length, 3, "a held connection stays");
  await cancel(r);
  assert.equal(r.wire.watched(), 0, "the watch ends with the entry");
});

test("the phase says that the log is being read, from `Yes` until it does not hold this Mac", async (t) => {
  const r = await asking(t);
  assert.equal(shown(r).reading, false);
  await yes(r);
  assert.equal(shown(r).reading, true);
  assert.equal(shown(r).unlisted, undefined);
  (await reading(r)).emit(devices(self(r), false));
  await r.handled();
  assert.equal(shown(r).reading, false);
  assert.equal(shown(r).unlisted, true);
});

test("a relay reached again while the log is read is no longer said not to answer", async (t) => {
  const r = await asking(t);
  r.wire.last().events.closed();
  r.wire.wake();
  r.wire.last().events.closed(); // the knock's own dial got no answer
  assert.equal(shown(r).unanswered, true);
  await yes(r);
  const link = await reading(r);
  link.emit(dialing, reached);
  await r.handled();
  assert.equal(shown(r).unanswered, false, "the knock's silence");
  link.emit(dialing, unreached(), dialing);
  await r.handled();
  assert.equal(shown(r).unanswered, true);
  link.emit(reached);
  await r.handled();
  assert.equal(shown(r).unanswered, false, "the log's connection's silence");
});

test("`closed` shows no code before `waiting` and keeps it after, and the knock goes on", async (t) => {
  const r = await mac(t);
  await enter(r);
  r.wire.answer("closed");
  assert.equal(shown(r).closed, true);
  assert.equal(shown(r).code, undefined);
  r.wire.wake();
  r.wire.answer("waiting");
  const { code } = shown(r);
  assert.ok(code);
  r.wire.last().events.closed();
  r.wire.wake();
  r.wire.answer("closed");
  assert.deepEqual([shown(r).closed, shown(r).code], [true, code]);
});

test("Cancel ends an entry whole: no keys, no pairing, no dial, and a late end draws nothing", async (t) => {
  for (const [what, to] of [
    ["before an answer", async (r: Wired) => r.wire.prove()],
    ["with a code", async (r: Wired) => r.wire.answer("waiting")],
    ["at the question", async (r: Wired) => r.wire.answer("added")],
    [
      "while the log is read",
      async (r: Wired) => {
        r.wire.answer("added");
        await yes(r);
        await reading(r);
      },
    ],
    [
      "as `Yes` is taken",
      async (r: Wired) => {
        r.wire.answer("added");
        await yes(r);
      },
    ],
  ] as const) {
    const r = await mac(t);
    await enter(r);
    await to(r);
    const knocked = r.wire.last();
    assert.deepEqual(await cancel(r), { is: "erased" }, what);
    assert.ok(noKeys(r), what);
    assert.equal(r.pairingFile(), false, what);
    assert.ok(
      r.links.every((link) => link.stopped),
      what,
    );
    const links = r.links.length;
    knocked.events.closed();
    await r.handled();
    await yes(r);
    assert.deepEqual(r.phase(), { is: "unpaired" }, what);
    assert.equal(r.links.length, links, what);
    assert.equal(r.wire.dials.length, 1, what);
  }
});

test("an entry goes on at the next start with its keys, its code and its question", async (t) => {
  const first = await mac(t);
  await enter(first);
  first.wire.answer("waiting");
  const { code } = shown(first);
  const id = self(first);
  await first.stop();
  assert.equal(first.wire.last().closed, true, "a quit ends the knock");

  const second = await mac(t, { data: first.data });
  assert.equal(shown(second).code, code, "drawn before the relay answers");
  assert.equal(toHex(self(second)), toHex(id));
  second.wire.answer("added");
  await yes(second);
  await reading(second);
  await second.stop(); // a stop after `Yes` and before the log is read

  const third = await mac(t, { data: first.data });
  assert.equal(shown(third).asking, true);
  await yes(third); // before the relay answered
  (await reading(third)).emit(devices(self(third)));
  await third.wait((phase) => phase.is === "paired");
  assert.equal(toHex(self(third)), toHex(id), "the same device");
});

test("an entry whose keys are gone says so, and one a stop left at its keys starts over", async (t) => {
  const first = await mac(t);
  await enter(first);
  const kept = first.load();
  assert.ok(kept);
  await first.stop();
  const locked = () => {
    throw new Error("locked");
  };
  const lost = await mac(t, { data: first.data, addon: { mldsaPublic: locked } });
  const fault = lost.phase();
  assert.equal(fault.is, "fault", "keys that cannot be read are not no keys");
  assert.equal(lost.wire.dials.length, 0);
  // Retry reads the same keys: `Pair again` is the way out.
  assert.equal(fault.is === "fault" && fault.pairAgain, true);
  assert.equal(await lost.table["pairing:retry"](null, 1), true);
  assert.equal(await lost.table["pairing:pair-again"](null, 1), true);
  assert.deepEqual(lost.phase(), { is: "unpaired" });
  assert.equal(lost.load(), undefined);
  await lost.stop();

  const gone = await mac(t, { state: kept });
  assert.equal(gone.phase().is, "keys-missing");

  const half = await mac(t, {
    keys: true,
    state: stored("keys-made", { intent: "join", person: PERSON }),
  });
  assert.deepEqual(half.phase(), { is: "unpaired" });
  assert.ok(noKeys(half));
});

test("a pairing that cannot be saved while knocking is a fault that late events leave, and Retry resumes", async (t) => {
  const r = await mac(t);
  await enter(r);
  const folder = join(r.data, "pairing");
  const knocked = r.wire.last();
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  r.wire.answer("waiting");
  assert.equal(r.phase().is, "fault");
  assert.equal(knocked.closed, true);
  knocked.events.closed();
  assert.equal(r.phase().is, "fault");
  chmodSync(folder, 0o700);
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(shown(r).code, undefined);
  r.wire.answer("waiting");
  assert.ok(shown(r).code);
});

test("a paired Mac that cannot be saved is a fault, and Retry ends on the same device", async (t) => {
  const r = await asking(t);
  const id = self(r);
  await yes(r);
  const link = await reading(r);
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  link.emit(devices(id));
  await r.wait((phase) => phase.is === "fault");
  chmodSync(folder, 0o700);
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(shown(r).asking, true);
  await yes(r);
  (await reading(r, 2)).emit(devices(id));
  await r.wait((phase) => phase.is === "paired");
  assert.equal(toHex(self(r)), toHex(id));
});

test("a knock that cannot start at the paste is a fault with the entry kept, and Retry knocks", async (t) => {
  const r = await mac(t);
  r.wire.breakDials();
  const answer = await enter(r);
  const next = /Retry: joining goes on where it stopped\.$/;
  assert.match(answer.failed ?? "", /^Joining could not finish: /);
  assert.match(answer.failed ?? "", next);
  const fault = r.phase();
  assert.equal(fault.is, "fault");
  assert.match(fault.is === "fault" ? fault.advice : "", next);
  assert.equal(r.load()?.stage, "joining");
  r.wire.breakDials(false);
  assert.equal(r.wire.watched(), 0, "no watch is left under the fault");
  r.pairing.networkUp();
  assert.equal(r.wire.dials.length, 0, "nor a knock that dials");
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  r.wire.answer("waiting");
  assert.ok(shown(r).code);
});

test("an entry that cannot connect to read its log is a fault that Retry resumes", async (t) => {
  const r = await asking(t);
  r.failing.connect = new Error("no connection");
  await yes(r);
  await r.wait((phase) => phase.is === "fault");
  r.failing.connect = undefined as never;
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(shown(r).asking, true);
});

test("a text that does not read, an address that does not, or a second entry is refused with nothing made", async (t) => {
  const r = await mac(t);
  const text = textFor();
  for (const [given, why] of [
    ["", "not-a-text"],
    ["hello there", "not-a-text"],
    [text.slice(0, -3), "damaged"],
    [textFor({ address: "relay.example" }), "address"],
  ] as const)
    assert.deepEqual(await enter(r, given), { refused: why }, given);
  assert.ok(noKeys(r));
  assert.equal(r.pairingFile(), false);
  assert.equal(r.wire.dials.length, 0);
  await yes(r);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  await enter(r, `  ${text}\n`);
  assert.deepEqual(await enter(r), { refused: "notReady" });
});

test("an entry that cannot make its keys leaves nothing", async (t) => {
  const r = await mac(t, {
    addon: {
      makeMldsa: () => {
        throw new Error("no key");
      },
    },
  });
  const answer = await enter(r);
  assert.match(answer.failed ?? "", /^Joining could not finish: .*\. Try again\.$/);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.ok(noKeys(r));
  assert.equal(r.pairingFile(), false);
});

test("the name is the computer's or the phone's, fitted, and `Mac` or `iPhone` when nothing is left", async (t) => {
  for (const [ownName, device, name] of [
    ["x".repeat(80), "Mac", "x".repeat(64)],
    ["é".repeat(40), "Mac", "é".repeat(32)],
    ["  \u0007 ", "Mac", "Mac"],
    [undefined, "Mac", "Mac"],
    [undefined, "iPhone", "iPhone"],
    ["Carol's iPhone", "iPhone", "Carol's iPhone"],
  ] as const) {
    const r = await mac(t, { ownName, device });
    await enter(r);
    assert.equal(shown(r).name, name, `${ownName} ${device}`);
    assert.equal(r.load()?.name, name);
  }
});

test("the first device's text asks the person's name, then sets up with the text's three values", async (t) => {
  const r = await mac(t);
  const text = textFor({ person: undefined });
  assert.deepEqual(await enter(r, text), { asksName: true });
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.ok(noKeys(r));
  assert.deepEqual(await enter(r, text, true, "bad\u0007"), { refused: "name" });
  const answer = enter(r, text, true, "Sam");
  await r.wait((phase) => phase.is === "sheet");
  await r.table["pairing:sheet-answer"]({ confirmed: true }, 1);
  assert.deepEqual(await answer, {});
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
  const link = await reading(r);
  assert.equal(toHex(link.options.enrol?.secret ?? fill(0)), toHex(SECRET));
  assert.equal(link.options.typedName, "Sam");
  assert.equal(r.load()?.relay.host, "relay.example");
  assert.equal(r.wire.dials.length, 0, "no knock: nobody is in yet");
});

test("while enrolling, the relay's text gives its secret again, and no other relay's does", async (t) => {
  const r = await mac(t, {
    keys: true,
    state: stored("enrolling", {
      relay: {
        host: "relay.example",
        port: 8443,
        key: relayKey.id,
      },
    }),
  });
  const link = r.link();
  assert.deepEqual(await enter(r, textFor({ person: undefined, relay: stranger.id })), {
    refused: "relayKey",
  });
  assert.deepEqual(await enter(r, textFor()), { refused: "device-text" });
  assert.equal(link.retyped.length, 0, "no other text's secret is sent to the relay");
  assert.deepEqual(await enter(r, textFor({ person: undefined })), { retyped: true });
  assert.equal(toHex(link.retyped[0]?.secret ?? fill(0)), toHex(SECRET));
});

test("an iPhone cannot be the first device", async (t) => {
  const r = await mac(t, { device: "iPhone" });
  assert.deepEqual(await enter(r, textFor({ person: undefined }), false, "Sam"), {
    refused: "first-device",
  });
  assert.ok(noKeys(r));
  assert.equal(r.pairingFile(), false);
});

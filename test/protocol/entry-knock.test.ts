/**
 * The one that enters (entry design 7), the app and the bot alike: what it keeps of a text, and the knock as a state machine
 * driven here with a clock and a transport of the test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { openEntryBox } from "../../src/protocol/entry-box.ts";
import {
  driveKnock,
  type EntryRecord,
  Knock,
  type KnockEffect,
  type KnockHost,
  newEntry,
} from "../../src/protocol/entry-knock.ts";
import { entrySealingKey, entryTextHash, entryToken } from "../../src/protocol/entry-text.ts";
import { decodeFrame, encodeFrame, type Frame } from "../../src/protocol/frames.ts";
import { deviceId, relayKeyId } from "../../src/protocol/ids.ts";
import { fitPairingName } from "../../src/protocol/name-rule.ts";
import { encodeRelayProof } from "../../src/protocol/proofs.ts";

const platform = createNodePlatform();
const fill = (byte: number, length = 32) => new Uint8Array(length).fill(byte);
const text = { address: "relay:4433", relay: fill(1), person: fill(2), secret: fill(3) };
const keys = { kind: "app" as const, signing: fill(4, 1952), receiving: fill(5, 1249) };
const device = { device: keys, proof: fill(6, 3309), name: "Mac" };
const id = deviceId(platform, keys);
const entry = (pasted = false) => newEntry(platform, text, pasted, () => device);

test("the keys are made once the text is read, and the record holds the box and the code, never the secret", () => {
  const asked: Uint8Array[] = [];
  const record = newEntry(platform, text, true, (person) => {
    asked.push(person);
    return device;
  });
  assert.deepEqual(asked, [text.person]);
  assert.deepEqual(record.token, entryToken(platform, text.secret));
  const opened = openEntryBox(
    platform,
    entrySealingKey(platform, text.secret),
    entryTextHash(platform, text),
    record.box,
  );
  assert.ok(opened.ok);
  assert.deepEqual(opened.value, { request: device, code: record.code });
  const { code, box, ...rest } = record;
  assert.deepEqual(rest, {
    relay: text.relay,
    address: text.address,
    person: text.person,
    token: record.token,
    device: id,
    pasted: true,
    shown: false,
    asking: false,
  });
  const held = JSON.stringify(record, (_, v) =>
    v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v,
  );
  assert.equal(held.includes(Buffer.from(text.secret).toString("hex")), false);
});

/** A knock with its clock and transport: what the effects did, and the connection dialed last. */
function driven(record: EntryRecord = entry()) {
  const knock = new Knock(record);
  let now = 0;
  let conn = 0;
  let wake: number | undefined;
  const seen: KnockEffect[] = [];
  const run = (effects: KnockEffect[]) => {
    for (const e of effects) {
      if (e.do === "dial") conn = e.conn;
      if (e.do === "wake") wake = e.at;
    }
    seen.push(...effects);
    return effects.map((e) => e.do);
  };
  const at = {
    knock,
    record,
    seen,
    run,
    get conn() {
      return conn;
    },
    get now() {
      return now;
    },
    start: () => run(knock.start(now)),
    proven: () => run(knock.proven(conn, now)),
    answer: (state: "waiting" | "added" | "closed") =>
      run(knock.frame(conn, { type: "knock-is", state }, now)),
    drop: () => run(knock.closed(conn, now)),
    /** To the next wake: the time waited, and what it did. */
    wait() {
      const waited = (wake as number) - now;
      now = wake as number;
      return { waited, did: run(knock.tick(now)) };
    },
  };
  return at;
}

test("it sends nothing before the relay proved itself, then the knock with its token, its id and its box", () => {
  const d = driven();
  assert.deepEqual(d.start(), ["dial", "wake"]);
  assert.deepEqual(
    d.run(d.knock.proven(d.conn + 1, 0)),
    ["wake"],
    "a connection that is not current",
  );
  assert.deepEqual(d.proven(), ["send", "wake"]);
  const { token, box } = d.record;
  assert.deepEqual(
    d.seen.find((e) => e.do === "send"),
    {
      do: "send",
      conn: d.conn,
      frame: { type: "knock", token, device: id, box },
    },
  );
});

test("an answer on a connection that did not prove the relay is not believed", () => {
  const d = driven();
  d.start();
  assert.deepEqual(d.answer("waiting"), ["close", "wake"]);
  assert.equal(d.knock.view().code, undefined);
});

test("the code is shown only after `waiting`, and then it stays", () => {
  const d = driven();
  d.start();
  d.proven();
  assert.equal(d.knock.view().code, undefined, "not before `waiting`");
  assert.deepEqual(d.answer("closed"), ["close", "wake"]);
  assert.deepEqual(d.knock.view(), {
    code: undefined,
    asking: false,
    reading: false,
    closed: true,
    unanswered: false,
  });
  d.wait();
  d.proven();
  assert.deepEqual(d.answer("waiting"), ["store"]);
  assert.deepEqual(d.knock.view(), {
    code: d.record.code,
    asking: false,
    reading: false,
    closed: false,
    unanswered: false,
  });
  assert.equal(d.knock.record.shown, true);
  d.drop();
  d.wait();
  d.proven();
  d.answer("closed");
  assert.deepEqual(d.knock.view(), {
    code: d.record.code,
    asking: false,
    reading: false,
    closed: true,
    unanswered: false,
  });
});

test("it dials again only after a drop or `closed`, after 1 second doubled up to 60, from 1 again at each `waiting`", () => {
  const d = driven();
  d.start();
  const delays: number[] = [];
  const once = (end: () => void) => {
    d.proven();
    end();
    const { waited, did } = d.wait();
    assert.deepEqual(did, ["dial", "wake"]);
    delays.push(waited / 1000);
  };
  for (let i = 0; i < 8; i++) once(() => d.answer("closed"));
  once(() => d.drop());
  assert.deepEqual(delays, [1, 2, 4, 8, 16, 32, 60, 60, 60], "closed is never final");
  delays.length = 0;
  once(() => {
    d.answer("waiting");
    d.drop();
  });
  once(() => d.drop());
  assert.deepEqual(delays, [1, 2]);
  d.proven();
  d.answer("waiting");
  const dials = d.seen.filter((e) => e.do === "dial").length;
  d.run(d.knock.tick(d.now + 3_600_000));
  assert.equal(d.seen.filter((e) => e.do === "dial").length, dials, "a waiting connection is kept");
});

test("a relay that does not answer is told on the view, and given up after 30 seconds", () => {
  const d = driven();
  d.start();
  d.drop();
  assert.equal(d.knock.view().unanswered, true);
  d.wait();
  assert.deepEqual(d.wait(), { waited: 30_000, did: ["close", "wake"] }, "no proof of the relay");
  d.wait();
  d.proven();
  assert.deepEqual(d.wait(), { waited: 30_000, did: ["close", "wake"] }, "no answer to the knock");
  d.wait();
  d.proven();
  d.answer("waiting");
  assert.equal(d.knock.view().unanswered, false);
});

test("after a scan `added` goes on at once", () => {
  const d = driven();
  d.start();
  d.proven();
  d.answer("waiting");
  assert.deepEqual(d.answer("added"), ["close", "enter"]);
  assert.equal(d.knock.view().asking, false);
  assert.deepEqual(d.run(d.knock.tick(d.now + 100_000)), [], "nothing while the log is read");
});

test("after a paste nothing is done before `Yes`, and the question survives a dropped connection", () => {
  const d = driven(entry(true));
  d.start();
  assert.deepEqual(d.run(d.knock.yes()), ["wake"], "not asked");
  d.proven();
  d.answer("waiting");
  assert.deepEqual(d.answer("added"), ["store"]);
  assert.equal(d.knock.view().asking, true);
  assert.equal(d.knock.record.asking, true);
  d.drop();
  d.wait();
  d.proven();
  assert.deepEqual(d.answer("added"), [], "it asks once, and enters nowhere");
  assert.deepEqual(d.run(d.knock.yes()), ["close", "enter"]);
  assert.deepEqual(d.run(d.knock.yes()), [], "a second click");
});

test("the log is believed, not the word `added`: not in it, the same box is knocked with again and the code stays", () => {
  for (const pasted of [false, true]) {
    const d = driven(entry(pasted));
    d.start();
    d.proven();
    d.answer("waiting");
    d.answer("added");
    if (pasted) d.run(d.knock.yes());
    assert.equal(d.knock.view().reading, true, "the log is read");
    assert.equal(d.knock.view().unlisted, undefined);
    assert.deepEqual(d.run(d.knock.notIn(d.now)), ["wake"]);
    assert.equal(d.knock.view().reading, false);
    assert.equal(d.knock.view().unlisted, true, "the failed read is told");
    assert.deepEqual(d.run(d.knock.notIn(d.now)), ["wake"], "once");
    assert.equal(d.wait().waited, 1000);
    d.seen.length = 0;
    d.proven();
    const sent = d.seen.find((e) => e.do === "send");
    assert.equal(
      sent?.do === "send" && sent.frame.type === "knock" && sent.frame.box,
      d.record.box,
    );
    assert.deepEqual(d.knock.view().code, d.record.code);
  }
});

test("the network back cuts a wait between two dials short, and nothing else", () => {
  const d = driven(entry(true));
  assert.deepEqual(d.run(d.knock.networkUp(d.now)), [], "not started");
  d.start();
  assert.deepEqual(d.run(d.knock.networkUp(d.now)), ["wake"], "a dial in flight");
  d.drop();
  assert.deepEqual(d.run(d.knock.networkUp(d.now)), ["dial", "wake"]);
  d.proven();
  d.answer("added");
  assert.deepEqual(d.run(d.knock.networkUp(d.now)), [], "a held connection");
  d.run(d.knock.yes());
  assert.deepEqual(d.run(d.knock.networkUp(d.now)), [], "the log is read");
  d.run(d.knock.stop());
  assert.deepEqual(d.run(d.knock.networkUp(d.now)), [], "stopped");
});

test("`Yes` leaves no dial of the knock unanswered: the log's connection speaks from then", () => {
  const d = driven(entry(true));
  d.start();
  d.proven();
  d.answer("added");
  d.drop();
  d.wait();
  d.drop();
  assert.equal(d.knock.view().unanswered, true);
  d.run(d.knock.yes());
  assert.equal(d.knock.view().unanswered, false);
});

test("after a restart of its own it shows the same code and knocks with the same box", () => {
  const before = driven(entry(true));
  before.start();
  before.proven();
  before.answer("waiting");
  before.answer("added");
  const d = driven(structuredClone(before.knock.record));
  assert.deepEqual(d.knock.view(), {
    code: before.record.code,
    asking: true,
    reading: false,
    closed: false,
    unanswered: false,
  });
  assert.deepEqual(d.start(), ["dial", "wake"]);
  d.proven();
  const sent = d.seen.find((e) => e.do === "send");
  assert.deepEqual(
    sent?.do === "send" && sent.frame.type === "knock" && sent.frame.box,
    before.record.box,
  );
});

test("a frame that is no answer to a knock ends the connection", () => {
  const d = driven();
  d.start();
  d.proven();
  assert.deepEqual(d.run(d.knock.frame(d.conn, { type: "refused" }, 0)), ["close", "wake"]);
});

test("stopped, it closes and does nothing more", () => {
  const d = driven();
  d.start();
  d.proven();
  const { conn } = d;
  assert.deepEqual(d.run(d.knock.stop()), ["close"]);
  assert.deepEqual(d.run(d.knock.stop()), []);
  assert.deepEqual(d.run(d.knock.frame(conn, { type: "knock-is", state: "added" }, 0)), []);
  assert.deepEqual(d.run(d.knock.tick(1e9)), []);
  assert.deepEqual(d.run(d.knock.closed(conn, 0)), []);
});

/** A relay's key and a knock driven over a host of the test: what it sent, its timers and what it was told. */
function hosted() {
  const relayKeys = createNodePlatform();
  const made = relayKeys.makeKeyPair("relay", "sign");
  assert.ok(made.ok);
  const relayKey = made.value;
  const record = { ...entry(), relay: relayKeyId(platform, relayKey) };
  const dials: Parameters<KnockHost["dial"]>[0][] = [];
  const sent: Frame[] = [];
  const timers: { ms: number; fire: () => void; on: boolean }[] = [];
  const seen = { closes: 0, stores: 0, enters: 0, changes: 0 };
  let now = 0;
  const host = {
    starts: true,
    dial(events: Parameters<KnockHost["dial"]>[0]) {
      dials.push(events);
      if (!host.starts) return undefined;
      return {
        send(bytes: Uint8Array) {
          const read = decodeFrame(bytes as never, false, "relay");
          assert.ok(read.ok);
          sent.push(read.value);
        },
        close: () => void seen.closes++,
      };
    },
    monotonic: () => now,
    timer(ms: number, fire: () => void) {
      const armed = { ms, fire, on: true };
      timers.push(armed);
      return () => {
        armed.on = false;
      };
    },
    store: () => void seen.stores++,
    enter: () => void seen.enters++,
    changed: () => void seen.changes++,
  };
  /** A `hello` signed by `signer` over `binding`. */
  const hello = (binding: Uint8Array, key = relayKey, signer = relayKeys) => {
    const sig = signer.sign("relay", encodeRelayProof(fill(9), binding as never));
    assert.ok(sig.ok);
    return encodeFrame(
      { type: "hello", relayNonce: fill(9), relayKey: key, sig: sig.value },
      false,
    );
  };
  const answer = (state: "waiting" | "added" | "closed") =>
    encodeFrame({ type: "knock-is", state }, false);
  const knocking = driveKnock(platform, record, host);
  /** Fires the soonest armed timer, its time reached. */
  const wake = () => {
    const [next] = timers.filter((t) => t.on).sort((a, b) => a.ms - b.ms);
    assert.ok(next);
    next.on = false;
    now += next.ms;
    next.fire();
  };
  return { host, record, knocking, dials, sent, timers, seen, hello, answer, wake };
}

test("the driver sends nothing to a relay that did not prove the text's key on its connection", () => {
  const stranger = createNodePlatform();
  const other = stranger.makeKeyPair("relay", "sign");
  assert.ok(other.ok);
  for (const [name, frame] of [
    ["another key", (d: ReturnType<typeof hosted>) => d.hello(fill(7), other.value, stranger)],
    ["another connection's binding", (d: ReturnType<typeof hosted>) => d.hello(fill(8))],
    ["an answer before the proof", (d: ReturnType<typeof hosted>) => d.answer("waiting")],
    ["bytes that are no frame", () => fill(255, 40)],
  ] as const) {
    const d = hosted();
    d.knocking.start();
    d.dials[0]?.opened(fill(7));
    d.dials[0]?.received(frame(d));
    assert.deepEqual(d.sent, [], name);
    assert.equal(d.seen.closes, 1, name);
    assert.equal(d.knocking.view().unanswered, true, name);
    assert.equal(d.knocking.view().code, undefined, name);
  }
});

test("the driver knocks once the relay proved itself, over frames cut from the stream, and stores what it hears", () => {
  const d = hosted();
  d.knocking.start();
  const events = d.dials[0];
  events?.opened(fill(7));
  const hello = d.hello(fill(7));
  events?.received(hello.subarray(0, 100));
  assert.deepEqual(d.sent, []);
  events?.received(hello.subarray(100));
  const { token, device, box } = d.record;
  assert.deepEqual(d.sent, [{ type: "knock", token, device, box }]);
  events?.received(d.answer("waiting"));
  assert.equal(d.seen.stores, 1);
  assert.deepEqual(d.knocking.view().code, d.record.code);
  assert.ok(d.seen.changes > 0);
});

test("the driver dials again when its timer fires, takes nothing from the old connection, and a dial that cannot start is a drop", () => {
  const d = hosted();
  d.host.starts = false;
  d.knocking.start();
  assert.equal(d.knocking.view().unanswered, false);
  d.wake(); // the dial's own failure, delivered later
  assert.equal(d.knocking.view().unanswered, true);
  d.host.starts = true;
  d.wake();
  assert.equal(d.dials.length, 2);
  d.dials[0]?.opened(fill(7));
  d.dials[0]?.received(d.hello(fill(7)));
  d.dials[0]?.closed();
  assert.deepEqual(d.sent, []);
  d.dials[1]?.closed();
  d.wake();
  assert.equal(d.dials.length, 3);
});

test("`added` closes the socket and reads the log; not in it, the knock goes on; stopped, nothing more happens", () => {
  const d = hosted();
  d.knocking.start();
  d.dials[0]?.opened(fill(7));
  d.dials[0]?.received(d.hello(fill(7)));
  d.dials[0]?.received(d.answer("added"));
  assert.deepEqual([d.seen.closes, d.seen.enters], [1, 1]);
  d.knocking.notIn();
  d.wake();
  assert.equal(d.dials.length, 2);
  d.knocking.stop();
  assert.equal(d.seen.closes, 2);
  assert.equal(d.timers.filter((t) => t.on).length, 0, "no timer left");
  const { changes } = d.seen;
  d.dials[1]?.closed();
  d.knocking.yes();
  assert.equal(d.seen.changes, changes, "no word after the stop");
  assert.equal(d.timers.filter((t) => t.on).length, 0);
});

test("a device's name is the computer's without what a name may not hold, cut to 64 bytes", () => {
  const fit = (name: string) => fitPairingName(platform, name);
  assert.equal(fit("Carol’s Mac"), "Carol’s Mac");
  assert.equal(fit(" Mac\u200B \u0007mini "), "Mac mini");
  assert.equal(fit("\u200B\u0001 "), "");
  assert.equal(fit(""), "");
  assert.equal(fit("a".repeat(70)), "a".repeat(64));
  assert.equal(fit(`${"a".repeat(61)}é€`), `${"a".repeat(61)}é`, "no character is cut in two");
  assert.equal(fit(`${"a".repeat(63)} b`), "a".repeat(63), "no space left at the end");
});

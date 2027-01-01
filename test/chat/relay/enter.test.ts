/**
 * A bot's entry by a pasted text (entry design 8) against the relay over TLS: alice's first app, the scripted device, opens
 * the text and adds the bot, and what the bot keeps on disk is read at each step.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { type AddressInfo, connect, createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { parseEnv } from "node:util";
import { type BotEntry, enterByText } from "../../../src/chat/relay/enter.ts";
import { followEntry, relaySetup } from "../../../src/chat/relay/module.ts";
import { loadPairing } from "../../../src/chat/relay/pairing.ts";
import { answerWizard } from "../../../src/core/wizard.ts";
import { nodePrimitives } from "../../../src/platform-node/primitives.ts";
import { checkDeviceEntry, type LoggedEntry } from "../../../src/protocol/device-log.ts";
import { openEntryBox } from "../../../src/protocol/entry-box.ts";
import {
  encodeEntryText,
  entrySealingKey,
  entryTextHash,
  entryToken,
  entryTokenHash,
} from "../../../src/protocol/entry-text.ts";
import { decodeFrame, encodeFrame, type Frame } from "../../../src/protocol/frames.ts";
import { deviceId } from "../../../src/protocol/ids.ts";
import { labelBytes } from "../../../src/protocol/labels.ts";
import { entryCodeText } from "../../../src/protocol/symbols.ts";
import { run } from "../../../src/relay/main.ts";
import { installedVersion } from "../../../src/version.ts";
import { enrolAndProve, init, listeningOn } from "../../relay/process-support.ts";
import { DARWIN, platform } from "../../relay/support.ts";
import { genesisLog, person } from "../../relay/world.ts";
import { fakeRelay } from "../../support/scripted-device/fake-relay.ts";
import { dial } from "../../support/scripted-device/link.ts";
import { tempDirSync } from "../../support/temp.ts";
import { pair } from "./pair.ts";

const secret = new Uint8Array(32).fill(3);
// A broken rule must fail, not hang: a passing test takes under a second.
const LIVE = { ...DARWIN, timeout: 20_000 };
const PAIRING_FILES = ["keys.json", "pairing.json", "store.json"];

/**
 * A relay, alice's first app connected to it, a bot's folder and the text that alice's app shows. With `minBot` the relay's
 * release asks bots for that version at least.
 */
async function relay(t: TestContext, minBot: string | null = null) {
  const dir = join(tempDirSync("pardner-test-relay-"), "relay");
  const { key, secret: enrolment } = await init(dir);
  const lines: string[] = [];
  /** Serves `folder` until the test ends, or `stop`. */
  const serve = async (folder: string, least: string | null) => {
    const said: string[] = [];
    let signal = () => {};
    const serving = run(["serve", "--dir", folder, "--listen", "127.0.0.1:0"], {
      exec: () => {},
      err: (line) => {
        said.push(line);
        lines.push(line);
      },
      signals: (handler) => {
        signal = handler;
        return () => {};
      },
      release: () => ({ version: installedVersion(), minApp: null, minBot: least }),
    });
    const stop = async () => {
      signal();
      await serving;
    };
    t.after(stop);
    return { port: await listeningOn(() => said.join("\n"), serving), stop };
  };
  const first = await serve(dir, minBot);
  const { port } = first;
  const alice = person();
  assert.equal((await enrolAndProve(port, key, alice, enrolment)).type, "served");
  const app = await dial(platform, port, key);
  t.after(() => app.close());
  await app.proveActive(alice.id, alice.first.id, alice.first.sign);
  const log: LoggedEntry[] = genesisLog(alice);
  const text = { address: `127.0.0.1:${port}`, relay: key, person: alice.id, secret };
  const hashed = entryTokenHash(platform, entryToken(platform, secret));
  /** alice's app signs `body` at the log's end. */
  const write = async (body: Record<string, unknown>) => {
    const e = alice.entry(log, body);
    const answer = await app.submit(1, e);
    assert.equal(answer.type === "result" && answer.code, 0);
    const v = checkDeviceEntry(platform, log, e.signed, e.sig);
    assert.ok(v.ok);
    log.push(v.value);
  };
  return {
    port,
    alice,
    app,
    text,
    write,
    /**
     * The text for the relay served again with no minimum: the bot's `pardner update`, seen from the relay. A copy of its
     * folder is served, since this process holds the first one's lock.
     */
    async updated() {
      await first.stop();
      const copy = join(tempDirSync("pardner-test-relay-"), "relay");
      cpSync(dir, copy, { recursive: true });
      const again = await serve(copy, null);
      return encodeEntryText(platform, { ...text, address: `127.0.0.1:${again.port}` });
    },
    folder: tempDirSync("pardner-test-bot-"),
    pasted: encodeEntryText(platform, text),
    /** The app opens the text. */
    invite: () => app.send({ type: "invite", hashed }),
    /** The box the relay gives the app, opened as the app opens it. */
    async asked() {
      let frame = await app.next();
      // An earlier text's end is told with no box.
      while (frame.type === "invite-is" && !frame.box) frame = await app.next();
      assert.ok(frame.type === "invite-is" && frame.box, frame.type);
      const sealing = entrySealingKey(platform, secret);
      const read = openEntryBox(platform, sealing, entryTextHash(platform, text), frame.box);
      assert.ok(read.ok);
      return read.value;
    },
  };
}

/** A bot that reads `pasted` in `folder`, and a wait for its view; stopped after the test. */
function bot(
  t: TestContext,
  folder: string,
  pasted: string,
  patience = 5_000,
  warn?: (line: string) => void,
) {
  let changed = () => {};
  const entry = enterByText({
    directory: folder,
    text: pasted,
    name: "mac-mini",
    changed: () => changed(),
    constants: { first: 50, patience },
    ...(warn && { warn }),
  });
  assert.ok(!("refused" in entry), JSON.stringify(entry));
  t.after(() => entry.stop());
  const until = (matches: (view: ReturnType<BotEntry["view"]>) => boolean) =>
    new Promise<void>((resolve) => {
      changed = () => {
        if (matches(entry.view())) resolve();
      };
      changed();
    });
  return { entry, until };
}

const onDisk = (folder: string) =>
  PAIRING_FILES.map((name) =>
    existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8") : undefined,
  );

test(
  "a bot is added by its code, writes nothing before `Yes`, and set up again is still in",
  LIVE,
  async (t) => {
    const r = await relay(t);
    r.invite();
    const first = bot(t, r.folder, r.pasted);
    assert.equal(first.entry.name, "mac-mini");
    assert.equal(first.entry.address, r.text.address);
    await first.until((view) => view.code !== undefined);
    const { request, code } = await r.asked();
    assert.equal(request.name, "mac-mini");
    assert.equal(request.device.kind, "bot");
    assert.equal(
      entryCodeText(first.entry.view().code as Uint8Array<ArrayBuffer>),
      entryCodeText(code),
    );
    await r.write({ kind: "add", device: request.device, proof: request.proof });
    await first.until((view) => view.asking);
    assert.deepEqual(onDisk(r.folder), [undefined, undefined, undefined], "nothing before `Yes`");
    first.entry.yes();
    assert.equal(await first.entry.done, "added");
    const pairing = loadPairing(r.folder);
    assert.equal(Buffer.compare(pairing.person, r.alice.id), 0);
    assert.equal(Buffer.compare(pairing.relay, r.text.relay), 0);
    assert.equal(
      deviceId(platform, pairing.device).join(),
      deviceId(platform, request.device).join(),
    );
    assert.ok(onDisk(r.folder)[2], "the store is made");
    assert.deepEqual(await r.app.next(), {
      type: "invite-is",
      hashed: entryTokenHash(platform, entryToken(platform, secret)),
      box: undefined,
    });

    // With no text open on the relay: the held keys are served, and nothing is added or written.
    const written = onDisk(r.folder);
    const again = bot(t, r.folder, r.pasted);
    assert.equal(await again.entry.done, "still-in");
    assert.deepEqual(onDisk(r.folder), written);

    // A text of another person, or of another relay key, is another bot's: the held keys are not asked about.
    const person = bot(t, r.folder, encodeEntryText(platform, { ...r.text, person: secret }));
    await person.until((view) => view.closed);
    person.entry.stop();
    const relayKey = bot(t, r.folder, encodeEntryText(platform, { ...r.text, relay: secret }), 500);
    await relayKey.until((view) => view.unanswered);
    relayKey.entry.stop();
    assert.deepEqual(onDisk(r.folder), written);

    // Removed, or its store broken: it enters as a new bot, and the folder is as it was until then.
    await r.write({ kind: "remove", device: deviceId(platform, request.device) });
    const removed = bot(t, r.folder, r.pasted);
    await removed.until((view) => view.closed);
    assert.deepEqual(onDisk(r.folder), written);
    removed.entry.stop();
  },
);

/** A bot the app has added, its files written. */
async function added(t: TestContext) {
  const r = await relay(t);
  r.invite();
  const first = bot(t, r.folder, r.pasted);
  const { request } = await r.asked();
  await r.write({ kind: "add", device: request.device, proof: request.proof });
  await first.until((view) => view.asking);
  first.entry.yes();
  await first.entry.done;
  return r;
}

/** Runs `change` on the parsed content of `file` in `folder`, and writes it back. */
function damage(
  folder: string,
  file: string,
  change: (content: {
    kept: { putBack: boolean };
    fault: boolean;
    signing: string;
    message: string;
    relay: string;
  }) => void,
) {
  const path = join(folder, file);
  const content = JSON.parse(readFileSync(path, "utf8"));
  change(content);
  writeFileSync(path, JSON.stringify(content));
}

test(
  "held keys whose store dials no more, or does not parse, enter as new ones",
  LIVE,
  async (t) => {
    const r = await added(t);
    const store = readFileSync(join(r.folder, "store.json"), "utf8");
    for (const broken of [
      () => writeFileSync(join(r.folder, "store.json"), "{"),
      () => damage(r.folder, "store.json", (s) => (s.kept.putBack = true)),
      () => damage(r.folder, "store.json", (s) => (s.fault = true)),
    ]) {
      writeFileSync(join(r.folder, "store.json"), store);
      broken();
      const again = bot(t, r.folder, r.pasted);
      await again.until((view) => view.closed);
      again.entry.stop();
    }
  },
);

test("keys or a pairing that cannot be read stop setup before any knock", LIVE, async (t) => {
  const r = await added(t);
  const written = onDisk(r.folder);
  const refuses = (why: RegExp) =>
    assert.throws(() => bot(t, r.folder, r.pasted), { name: "ConfigError", message: why });
  chmodSync(join(r.folder, "keys.json"), 0o644);
  refuses(/readable by other users/);
  chmodSync(join(r.folder, "keys.json"), 0o600);
  chmodSync(join(r.folder, "pairing.json"), 0o000);
  refuses(/pairing\.json does not read/);
  chmodSync(join(r.folder, "pairing.json"), 0o600);
  assert.deepEqual(onDisk(r.folder), written);
  chmodSync(join(r.folder, "store.json"), 0o000);
  refuses(/store\.json does not read/);
  rmSync(join(r.folder, "pairing.json"));
  refuses(/store\.json does not read/);
});

test("no pairing, and one that is not of the held keys, enter as new ones", LIVE, async (t) => {
  const r = await added(t);
  const [keys, pairing] = onDisk(r.folder) as string[];
  for (const gone of [
    () => rmSync(join(r.folder, "pairing.json")),
    () => rmSync(join(r.folder, "keys.json")),
    // An earlier version's pairing: its signing key is of another size.
    () => damage(r.folder, "pairing.json", (p) => (p.signing = p.message)),
    () => writeFileSync(join(r.folder, "pairing.json"), "{"),
  ]) {
    writeFileSync(join(r.folder, "keys.json"), keys as string, { mode: 0o600 });
    writeFileSync(join(r.folder, "pairing.json"), pairing as string);
    gone();
    const again = bot(t, r.folder, r.pasted);
    await again.until((view) => view.closed);
    again.entry.stop();
  }
});

/** A relay of the test's own: it answers a knock `added`, and `prove active` with the frames `proved` sends. */
async function lying(t: TestContext, proved: (reply: (...frames: Frame[]) => void) => void) {
  const seen = { knocks: 0, reads: 0, versions: [] as string[] };
  const fake = await fakeRelay(platform, (reply, count, data) => {
    // A chunk may hold the version and the proof: each frame starts with its 4 bytes of length.
    let proof = false;
    let knock = false;
    for (let at = 0; at < data.length; ) {
      const end = at + 4 + Buffer.from(data.subarray(at, at + 4)).readUInt32BE(0);
      const frame = decodeFrame(data.slice(at, end), false, "relay");
      if (frame.ok && frame.value.type === "my-version") seen.versions.push(frame.value.version);
      proof ||= frame.ok && frame.value.type === "prove-active";
      knock ||= frame.ok && frame.value.type === "knock";
      at = end;
    }
    if (proof) {
      seen.reads++;
      proved(reply);
    } else if (count === 1 && knock) {
      seen.knocks++;
      reply(encodeFrame({ type: "knock-is", state: "added" }, false));
    }
  });
  t.after(() => fake.close());
  const text = (person: Uint8Array<ArrayBuffer>) =>
    encodeEntryText(platform, {
      address: `127.0.0.1:${fake.port}`,
      relay: fake.key,
      person,
      secret,
    });
  return { seen, fake, text };
}

const incarnation = new Uint8Array(16).fill(1);
const served: Frame = { type: "served", incarnation };

/** A log whose entry 0 is another person's: the reading's fault. */
function faulted(reply: (...frames: Frame[]) => void) {
  const { genesis } = person();
  reply(
    served,
    { type: "position", from: 0, incarnation },
    { type: "item", position: 0, kind: 1, signed: genesis.signed, sig: genesis.sig },
  );
}

test(
  "after `Yes` a log at fault or a refusal is `not in`, read again on `Yes` alone",
  LIVE,
  async (t) => {
    for (const proved of [
      faulted,
      (reply: (...frames: Frame[]) => void) => reply({ type: "refused", reason: 5 }),
    ]) {
      const lie = await lying(t, proved);
      const b = bot(t, tempDirSync("pardner-test-bot-"), lie.text(new Uint8Array(32).fill(7)));
      await b.until((view) => view.asking);
      b.entry.yes();
      await b.until(() => lie.seen.knocks === 2);
      assert.equal(lie.seen.reads, 1);
      b.entry.yes();
      await b.until(() => lie.seen.knocks === 3);
      assert.equal(lie.seen.reads, 2);
      b.entry.stop();
    }
  },
);

/** `who`'s log with, after its entry 0, an entry of a kind this version does not know. */
const newer =
  (who: ReturnType<typeof person>) =>
  (reply: (...frames: Frame[]) => void): void => {
    const { genesis } = who;
    const next = who.remove(genesisLog(who), who.first);
    const signed = next.signed.slice();
    // Past the label: the person (1 + 32), the sequence number (8), the entry before (1 + 32), then the kind.
    signed[labelBytes("device-entry").length + 74] = 9;
    const entry = { type: "item", kind: 1 } as const;
    reply(
      served,
      { type: "position", from: 0, incarnation },
      { ...entry, position: 0, signed: genesis.signed, sig: genesis.sig },
      { ...entry, position: 1, signed, sig: next.sig },
    );
  };

test(
  "messages rules 5 and 6: a relay that asks a newer Pardner ends setup's reading, saying which",
  LIVE,
  async (t) => {
    for (const update of ["required", "to-go-on"] as const) {
      const r = await added(t);
      const proved =
        update === "required"
          ? (reply: (...frames: Frame[]) => void) => reply({ type: "refused", reason: 7 })
          : newer(r.alice);
      const who = r.alice.id as Uint8Array<ArrayBuffer>;
      // The held keys, then new ones after `Yes`.
      const lie = await lying(t, proved);
      pairedWith(r.folder, lie.fake.key);
      const held = bot(t, r.folder, lie.text(who));
      await held.until((view) => view.update !== undefined);
      assert.equal(held.entry.view().update, update);
      assert.deepEqual([lie.seen.reads, lie.seen.knocks], [1, 0], update);
      assert.deepEqual(lie.seen.versions, [installedVersion()], update);
      const folder = tempDirSync("pardner-test-bot-");
      const fresh = bot(t, folder, lie.text(who));
      await fresh.until((view) => view.asking);
      assert.deepEqual(onDisk(folder), [undefined, undefined, undefined], "nothing before `Yes`");
      fresh.entry.yes();
      await fresh.until((view) => view.update !== undefined);
      assert.equal(fresh.entry.view().update, update);
      assert.deepEqual([lie.seen.reads, lie.seen.knocks], [2, 1], update);
      // The relay served the new keys' proof, or refused them for their version alone: they are kept for the update.
      assert.ok(onDisk(folder).every(Boolean), update);
    }
  },
);

test(
  "messages rule 6: a bot too old that the app added keeps its keys, and is still in once updated",
  LIVE,
  async (t) => {
    const r = await relay(t, "999.0.0");
    r.invite();
    const first = bot(t, r.folder, r.pasted);
    const { request } = await r.asked();
    await r.write({ kind: "add", device: request.device, proof: request.proof });
    await first.until((view) => view.asking);
    assert.deepEqual(onDisk(r.folder), [undefined, undefined, undefined], "nothing before `Yes`");
    first.entry.yes();
    await first.until((view) => view.update !== undefined);
    assert.equal(first.entry.view().update, "required");
    assert.equal(
      deviceId(platform, loadPairing(r.folder).device).join(),
      deviceId(platform, request.device).join(),
      "the bot the app added",
    );
    const written = onDisk(r.folder);
    assert.equal(await bot(t, r.folder, await r.updated()).entry.done, "still-in");
    assert.deepEqual(onDisk(r.folder), written);
  },
);

test(
  "messages rules 5 and 6: setup fails saying to update, where it would wait",
  LIVE,
  async () => {
    for (const [update, why] of [
      ["required", "update Pardner: the relay no longer takes this version"],
      ["to-go-on", "update Pardner to go on: the relay holds an entry this version cannot read"],
    ] as const) {
      let stopped = 0;
      const entry: BotEntry = {
        name: "studio",
        address: "127.0.0.1:1",
        view: () => ({
          code: undefined,
          asking: false,
          reading: true,
          closed: false,
          unanswered: false,
          update,
        }),
        yes: () => {},
        stop: () => void stopped++,
        done: new Promise(() => {}),
      };
      const ended = followEntry(
        (changed) => {
          setImmediate(changed);
          return entry;
        },
        { say: () => assert.fail("nothing else"), confirm: () => assert.fail("no question") },
      );
      await assert.rejects(ended, {
        message: `${why}; run pardner update on this machine, then run setup again.`,
      });
      assert.equal(stopped, 1);
    }
  },
);

/** The pairing of `r`'s bot, made for the relay of `key`. */
function pairedWith(folder: string, key: Uint8Array) {
  damage(folder, "pairing.json", (p) => (p.relay = Buffer.from(key).toString("hex")));
}

test(
  "held keys a relay answers with a fault are asked about again, the wait doubling",
  LIVE,
  async (t) => {
    const r = await added(t);
    const lie = await lying(t, faulted);
    pairedWith(r.folder, lie.fake.key);
    const again = bot(t, r.folder, lie.text(r.alice.id as Uint8Array<ArrayBuffer>));
    await sleep(2_000);
    // Six readings by doubling from 50 ms; at a fixed 50 ms, over twenty.
    assert.ok(lie.seen.reads >= 2 && lie.seen.reads < 12, `${lie.seen.reads} readings`);
    assert.equal(again.entry.view().unanswered, true);
    assert.equal(lie.seen.knocks, 0, "nothing is decided");
  },
);

test("a relay lost after it served the held keys is one that does not answer", LIVE, async (t) => {
  const r = await added(t);
  const lie = await lying(t, (reply) => {
    reply(served);
    setImmediate(() => lie.fake.close());
  });
  pairedWith(r.folder, lie.fake.key);
  const again = bot(t, r.folder, lie.text(r.alice.id as Uint8Array<ArrayBuffer>), 500);
  await again.until((view) => view.unanswered);
  assert.equal(lie.seen.reads, 1);
});

test("an entry that ended holds no private key", LIVE, async (t) => {
  const drawn: { bytes: Uint8Array; made: string }[] = [];
  const random = nodePrimitives.random;
  t.after(() => {
    nodePrimitives.random = random;
  });
  nodePrimitives.random = (length) => {
    const bytes = random(length);
    if (length === 32) drawn.push({ bytes, made: Buffer.from(bytes).toString("hex") });
    return bytes;
  };
  /** The draws that made a key of `keys.json`'s shape, by the hex the key file held. */
  const zeroed = (of: string[]) => {
    const keys = drawn.filter((d) => of.includes(d.made));
    assert.ok(keys.length >= 2, "the signing seed and the receiving secret");
    assert.deepEqual(
      keys.filter((d) => d.bytes.some((x) => x !== 0)),
      [],
    );
  };

  const r = await relay(t);
  r.invite();
  const first = bot(t, r.folder, r.pasted);
  const { request } = await r.asked();
  await r.write({ kind: "add", device: request.device, proof: request.proof });
  await first.until((view) => view.asking);
  first.entry.yes();
  await first.entry.done;
  const written = JSON.parse(readFileSync(join(r.folder, "keys.json"), "utf8"));
  zeroed(Object.values(written).map((key) => (key as { sk: string }).sk));

  drawn.length = 0;
  const gone = bot(t, tempDirSync("pardner-test-bot-"), r.pasted);
  await gone.until((view) => view.closed);
  const made = drawn.map((d) => d.made);
  gone.entry.stop();
  zeroed(made.slice(0, 2));
});

test(
  "a store that cannot be reset once the bot is added is warned of, and the bot is added",
  LIVE,
  async (t) => {
    const r = await relay(t);
    r.invite();
    const warned: string[] = [];
    const first = bot(t, r.folder, r.pasted, 5_000, (line) => warned.push(line));
    const { request } = await r.asked();
    await r.write({ kind: "add", device: request.device, proof: request.proof });
    await first.until((view) => view.asking);
    mkdirSync(join(r.folder, "store.json.tmp")); // the store's write fails
    first.entry.yes();
    assert.equal(await first.entry.done, "added");
    assert.equal(warned.length, 1);
    assert.match(warned[0] as string, /store\.json could not be reset/);
    loadPairing(r.folder);
  },
);

test(
  "a store whose reset failed, still the old bot's, finds the same bot (case 21)",
  LIVE,
  async (t) => {
    const r = await added(t);
    damage(r.folder, "store.json", (s) => (s.fault = true));
    const old = readFileSync(join(r.folder, "store.json"), "utf8");
    r.invite();
    const two = bot(t, r.folder, r.pasted);
    const { request } = await r.asked();
    await r.write({ kind: "add", device: request.device, proof: request.proof });
    await two.until((view) => view.asking);
    two.entry.yes();
    await two.entry.done;
    writeFileSync(join(r.folder, "store.json"), old); // the old bot's store, as a failed reset leaves it
    assert.equal(await bot(t, r.folder, r.pasted).entry.done, "still-in");
  },
);

test("a bot the log does not hold after `Yes` keeps nothing and knocks on", LIVE, async (t) => {
  const r = await relay(t);
  r.invite();
  const one = bot(t, r.folder, r.pasted);
  const { request } = await r.asked();
  await r.write({ kind: "add", device: request.device, proof: request.proof });
  await one.until((view) => view.asking);
  await r.write({ kind: "remove", device: deviceId(platform, request.device) });
  one.entry.yes();
  // The relay tells the app of the knock again: the same box, so the same code.
  assert.equal((await r.asked()).request.name, "mac-mini");
  await one.until((view) => view.unlisted === true);
  assert.deepEqual(onDisk(r.folder), [undefined, undefined, undefined]);
});

test("a relay that does not answer decides nothing about the held keys", LIVE, async (t) => {
  const r = await relay(t);
  r.invite();
  const first = bot(t, r.folder, r.pasted);
  const { request } = await r.asked();
  await r.write({ kind: "add", device: request.device, proof: request.proof });
  await first.until((view) => view.asking);
  first.entry.yes();
  await first.entry.done;
  const written = onDisk(r.folder);
  // A way to the relay that hangs up at once until it is opened.
  let open = false;
  const way = createServer((from) => {
    if (!open) return void from.destroy();
    const to = connect(r.port, "127.0.0.1");
    from.pipe(to).pipe(from);
    from.on("error", () => to.destroy());
    to.on("error", () => from.destroy());
  });
  await new Promise<void>((resolve) => way.listen(0, "127.0.0.1", resolve));
  t.after(() => way.close());
  const address = `127.0.0.1:${(way.address() as AddressInfo).port}`;
  const again = bot(t, r.folder, encodeEntryText(platform, { ...r.text, address }), 1_000);
  await again.until((view) => view.unanswered);
  assert.deepEqual(onDisk(r.folder), written);
  open = true;
  assert.equal(await again.entry.done, "still-in", "asked until the relay answers");
  assert.deepEqual(onDisk(r.folder), written);
});

test("the first device's text, a damaged one and no text are refused before anything is made", () => {
  const folder = tempDirSync("pardner-test-bot-");
  const at = { directory: folder, name: "mac-mini", changed: () => {} };
  const first = { address: "relay:4433", relay: secret, secret };
  const whole = encodeEntryText(platform, { ...first, person: secret });
  assert.deepEqual(enterByText({ ...at, text: encodeEntryText(platform, first) }), {
    refused: "first-device",
  });
  assert.deepEqual(enterByText({ ...at, text: whole.slice(0, -5) }), { refused: "damaged" });
  assert.deepEqual(enterByText({ ...at, text: "hello there" }), { refused: "not-a-text" });
  assert.deepEqual(
    enterByText({
      ...at,
      text: encodeEntryText(platform, { ...first, address: "no-port", person: secret }),
    }),
    { refused: "not-a-text" },
  );
  assert.deepEqual(onDisk(folder), [undefined, undefined, undefined]);
});

test("a name with nothing left is `bot`, and a stopped entry knocks no more", LIVE, async () => {
  const folder = tempDirSync("pardner-test-bot-");
  const text = { address: "127.0.0.1:1", relay: secret, person: secret, secret };
  const entry = enterByText({
    directory: folder,
    text: encodeEntryText(platform, text),
    name: "  ",
    changed: () => assert.fail("a stopped entry did something"),
  });
  assert.ok(!("refused" in entry));
  entry.stop();
  assert.equal(entry.name, "bot");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(entry.view().code, undefined);
  assert.deepEqual(onDisk(folder), [undefined, undefined, undefined]);
});

test(
  "the store is reset before the pairing file is written, so a stop in between leaves no pairing (case 21)",
  LIVE,
  async (t) => {
    const r = await added(t);
    damage(r.folder, "store.json", (s) => (s.fault = true));
    r.invite();
    const two = bot(t, r.folder, r.pasted);
    const { request } = await r.asked();
    await r.write({ kind: "add", device: request.device, proof: request.proof });
    await two.until((view) => view.asking);
    mkdirSync(join(r.folder, "pairing.json.tmp")); // the pairing file's write fails
    two.entry.yes();
    await assert.rejects(two.entry.done);
    assert.equal(JSON.parse(readFileSync(join(r.folder, "store.json"), "utf8")).fault, false);
    assert.throws(() => loadPairing(r.folder), { name: "ConfigError" });
  },
);

/** `pardner setup` of the relay chat in `home`, its prompter typing `answers` and picking `Yes`; `said` is what it printed. */
function setup(t: TestContext, home: string, answers: (string | null)[]) {
  const out = { said: "" };
  let heard = () => {};
  const code = answerWizard(
    { name: "dev" },
    {
      chat: { name: "relay", setup: (i, brand) => relaySetup(i, brand, "studio.local") },
      agents: { claude: {} },
      defaults: { agent: "claude" },
    },
    {
      out: (line) => {
        out.said += line;
        heard();
      },
      err: (line) => assert.fail(line),
    },
    {
      home,
      interactive: true,
      installService: null,
      prompter: {
        ask: async () => (answers.length ? (answers.shift() as string | null) : assert.fail()),
        choose: async () => "Yes",
      },
    },
  );
  t.after(() => code.catch(() => {}));
  const until = (text: RegExp) =>
    new Promise<string>((resolve) => {
      heard = () => {
        const found = text.exec(out.said);
        if (found) resolve(found[0]);
      };
      heard();
    });
  return { code, out, until };
}

test(
  "setup adds a bot by one paste, the folder and Yes, after a closed text; set up again, it costs one paste",
  LIVE,
  async (t) => {
    const r = await relay(t);
    r.invite();
    const home = tempDirSync("pardner-test-home-");
    const projects = tempDirSync("pardner-test-projects-");
    // A text nothing opened: closed before any code.
    const closed = encodeEntryText(platform, { ...r.text, secret: new Uint8Array(32).fill(4) });
    const first = setup(t, home, [closed, projects, r.pasted]);
    const { request, code } = await r.asked();
    assert.equal(request.name, "studio-dev");
    const shown = await first.until(/Type this code in the app: {3}\S+/);
    assert.equal(shown, `Type this code in the app:   ${entryCodeText(code)}`);
    await r.write({ kind: "add", device: request.device, proof: request.proof });
    assert.equal(await first.code, 0);
    const lines = first.out.said.split("\n").filter((line) => line !== "");
    assert.deepEqual(lines, [
      "In the app, open Settings, Bots, Add a bot, and copy the text.",
      "? Paste the text: ********   ✔",
      `? Folder your projects live under: ${projects}   ✔`,
      "This text is closed or was already used: make a new one in the app, and paste it here.",
      "? Paste the text: ********   ✔",
      shown,
      '? Does the app say that "studio-dev" is added? Yes   ✔',
      "Start it with `pardner --instance dev`.",
    ]);
    const folder = join(home, ".config", "pardner-dev");
    const env = () => ({ ...parseEnv(readFileSync(join(folder, ".env"), "utf8")) });
    const written = {
      PARDNER_AGENT: "claude",
      RELAY_ADDRESS: r.text.address,
      ALLOWED_ROOT: projects,
    };
    assert.deepEqual(env(), written);
    assert.equal(Buffer.compare(loadPairing(folder).person, r.alice.id), 0);

    // The .env moved away: the held keys are served, and nothing is asked of the app.
    rmSync(join(folder, ".env"));
    const again = setup(t, home, [r.pasted, projects]);
    assert.equal(await again.code, 0);
    assert.match(again.out.said, /This is still studio-dev: nothing to add in the app\.\n/);
    // No service manager here: nothing of `pardner service` is named.
    assert.match(
      again.out.said,
      /\nCopy any other setting of your earlier \.env into the new one\.\n/,
    );
    assert.doesNotMatch(again.out.said, /Type this code/);
    assert.deepEqual(env(), written);
  },
);

test("setup says that the bot's store could not be reset", LIVE, async (t) => {
  const r = await relay(t);
  r.invite();
  const home = tempDirSync("pardner-test-home-");
  const store = join(home, ".config", "pardner-dev", "store.json");
  const run = setup(t, home, [r.pasted, tempDirSync("pardner-test-projects-")]);
  const { request } = await r.asked();
  mkdirSync(store); // after setup read the folder, before its `Yes`
  await r.write({ kind: "add", device: request.device, proof: request.proof });
  assert.equal(await run.code, 0);
  assert.ok(
    run.out.said.includes(
      `The store at ${store} could not be reset. Remove it, then start the bot.`,
    ),
    run.out.said,
  );
});

test("a relay that serves and never ends the log is said not to answer", LIVE, async (t) => {
  const fake = await fakeRelay(platform, (reply, count) => {
    if (count !== 1) return;
    reply({ type: "served", incarnation: new Uint8Array(16) });
    fake.drop();
  });
  t.after(() => fake.close());
  const folder = tempDirSync("pardner-test-bot-");
  const who = platform.random(32);
  await pair(folder, who, fake.key);
  const address = `127.0.0.1:${fake.port}`;
  const pasted = encodeEntryText(platform, { relay: fake.key, address, person: who, secret });
  const one = bot(t, folder, pasted, 1_500);
  await one.until((view) => view.unanswered);
});

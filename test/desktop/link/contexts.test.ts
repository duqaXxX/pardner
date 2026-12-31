/**
 * The two scripts of the phone's contexts (iPhone app design, U4), built as the iOS build builds
 * them and run in `vm` contexts with no Node global, against a stand-in shell
 * (`test/support/phone-contexts.ts`) and a real relay, a Mac's link being the other device.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { promisify } from "node:util";
import { decode, encode } from "../../../app/codec.ts";
import type { DevicesState, Phase } from "../../../app/host-interface.ts";
import type { ToLink, ToMain } from "../../../app/link-wire.ts";
import type { PushEntry } from "../../../app/push/entry.ts";
import { buildContexts } from "../../../ios/build-contexts.ts";
import { enterByText } from "../../../src/chat/relay/enter.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { encodeEntryText } from "../../../src/protocol/entry-text.ts";
import { entryCodeText } from "../../../src/protocol/symbols.ts";
import { macLink } from "../../support/mac-link.ts";
import {
  ABSENT,
  bareContext,
  LinkContext,
  Phone,
  type Scripts,
} from "../../support/phone-contexts.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { tempDirSync } from "../../support/temp.ts";
import { until } from "./driver-rig.ts";

let scripts: Scripts;
before(async () => {
  const out = tempDirSync("pardner-test-contexts-");
  await buildContexts(out);
  scripts = {
    link: readFileSync(join(out, "link.js"), "utf8"),
    main: readFileSync(join(out, "main.js"), "utf8"),
  };
});

/** A value of a context as one of this realm, so that it can be compared. */
const plain = <T>(value: T): T => decode(encode(value)) as T;

/** Each file under `folder` and a digest of what it holds. */
const tree = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => [path, createHash("sha256").update(readFileSync(path)).digest("hex")]);

const wait = (matches: () => boolean, what: string) => until(matches, 60, () => what);

/** The blob of the file `name`, wherever `value` names it. */
function blobOf(value: unknown, name: string): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as { name?: unknown; blob?: unknown };
  if (one.name === name && one.blob !== undefined)
    return typeof one.blob === "string"
      ? one.blob
      : Buffer.from(one.blob as Uint8Array).toString("hex");
  const inner =
    Object.prototype.toString.call(value) === "[object Map]"
      ? [...(value as Map<unknown, unknown>).values()]
      : Object.values(value);
  for (const each of inner) {
    const found = blobOf(each, name);
    if (found) return found;
  }
  return undefined;
}

test("the contexts of the test have no global a phone's lack", () => {
  const { run } = bareContext();
  for (const name of ABSENT) assert.equal(run(`typeof ${name}`), "undefined", name);
});

test("the build takes a relative folder from where it is run", { timeout: 120_000 }, async () => {
  const cwd = tempDirSync("pardner-test-contexts-cwd-");
  const build = join(import.meta.dirname, "..", "..", "..", "ios", "build-contexts.ts");
  await promisify(execFile)(process.execPath, [build, "relative-scripts"], {
    cwd,
    timeout: 90_000,
    killSignal: "SIGKILL",
  });
  assert.deepEqual(readdirSync(join(cwd, "relative-scripts")).sort(), [
    "link.js",
    "main.js",
    "push",
  ]);
});

test("the link's script drops a text that is not the codec's", () => {
  const phone = new Phone(join(tempDirSync("pardner-test-phone-"), "data"), scripts);
  const link = new LinkContext(phone, () => {});
  for (const text of ["", "not json", "{"]) assert.doesNotThrow(() => link.deliver(text), text);
  link.end();
});

test("the phone's link knows it runs on an iPhone, which is never the first device", async (t) => {
  const phone = new Phone(join(tempDirSync("pardner-test-phone-"), "data"), scripts);
  const said: ToMain[] = [];
  const link = new LinkContext(phone, (text, beside) =>
    said.push(decode(text, [...beside]) as ToMain),
  );
  t.after(() => link.end());
  const text = encodeEntryText(createNodePlatform(), {
    address: "relay.example:8443",
    relay: new Uint8Array(32).fill(4),
    person: undefined,
    secret: new Uint8Array(32).fill(8),
  });
  const messages: ToLink[] = [
    { is: "init", data: phone.data, set: "dev", pushFolder: phone.pushFolder },
    {
      is: "call",
      id: 1,
      channel: "pairing:enter",
      window: 1,
      argument: { text, pasted: false, name: "Sam" },
    },
  ];
  for (const message of messages) link.deliver(encode(message));
  const answered = () => said.find((message) => message.is === "result");
  await wait(() => answered() !== undefined, "the call was not answered");
  assert.deepEqual(answered()?.value, { refused: "first-device" });
});

test("the two scripts pair, read, reconnect, sleep, restart and erase on a phone's host", {
  timeout: 300_000,
}, async (t) => {
  const relay = new RelayProcess();
  t.mock.method(console, "error", () => {});
  const mac = macLink("Mac");
  const phone = new Phone(join(tempDirSync("pardner-test-phone-"), "data"), scripts);
  const realm = phone.startMain();
  // biome-ignore lint/suspicious/noExplicitAny: the script's own object, typed by no import here
  const main = realm.run<any>("PardnerMain.main");
  const { own } = realm;
  const sender = own({ id: 1, kind: "main", binding: null });
  const phase = () => phone.told("link:phase").at(-1) as Phase | undefined;
  const shows = (is: Phase["is"]) => wait(() => phase()?.is === is, `the phone is not ${is}`);
  const devices = () => (phone.told("link:devices").at(-1) as DevicesState | undefined)?.rows ?? [];
  const keys = () => readdirSync(join(phone.data, "keys"));
  /** How many times a link context told that it read all the relay held. */
  const rested = () =>
    phone.told("link:reading").filter((reading) => encode(reading).includes('"do":"rest"')).length;
  let channel = "";
  let bot = "";
  const fromMac = async (text: string) => {
    const message = { is: "text" as const, channel, text, files: [] };
    assert.equal((await mac.table["channels:send"]({ message }, 1)).is, "queued", text);
  };

  try {
    await t.test("it pairs with a Mac as its second device", async () => {
      const target = await relay.open();
      await mac.setUp(`localhost:${target.port}`, target);

      await wait(() => phone.fromLink.some((m) => m.is === "ready"), "the link is not ready");
      const scanned = own({ text: await mac.openEntry(), pasted: false });
      assert.deepEqual(plain(await main.link.enterText(sender, scanned)), {});
      const code = () => {
        const now = phase();
        return now?.is === "entering" ? now.code : undefined;
      };
      await wait(() => code() !== undefined, "the phone shows no code");
      assert.equal(await mac.add(code() as string), "Phone");
      await shows("paired");
      await wait(() => devices().length === 2, "the phone does not list both devices");
    });

    await t.test("it reads what the Mac writes, and again after the network drops", async () => {
      const made = await mac.table["channels:create"]({ name: "general" }, 1);
      assert.ok(made.is === "created", JSON.stringify(made));
      channel = made.channel;
      await fromMac("hello phone");
      await wait(() => phone.read("hello phone"), "the message did not come");
      const dials = phone.link?.dials ?? 0;
      phone.drop();
      await fromMac("after the drop");
      await wait(() => phone.read("after the drop"), "nothing came after the drop");
      assert.ok((phone.link?.dials ?? 0) > dials, "it did not dial again");
    });

    await t.test(
      "a connection that died while it slept is replaced, the reading kept",
      async () => {
        const resets = () =>
          phone.told("link:reading").filter((r) => (r as { is: string }).is === "reset").length;
        const before = resets();
        const dials = phone.link?.dials ?? 0;
        phone.freeze();
        await fromMac("while asleep");
        const woke = phone.clock.now();
        // A short sleep: no deadline of the link came due, so only the return tells it to ask.
        phone.thaw(5000);
        await wait(() => {
          if ((phone.link?.dials ?? 0) > dials) return true;
          phone.clock.thaw(1000);
          return false;
        }, "it did not dial again");
        // Without the return it would ask about the connection ten minutes after its last word.
        assert.ok(phone.clock.now() - woke < 120_000, "the return did not make it ask");
        await wait(
          () => phone.read("while asleep"),
          "what was written while it slept did not come",
        );
        assert.equal(resets(), before, "the reading was dropped");
        assert.ok(phone.logged.includes("connection-dropped"), "the drop did not reach the log");
      },
    );

    await t.test("it sets and removes a bot's picture", async () => {
      const entry = enterByText({
        directory: tempDirSync("pardner-test-phone-bot-"),
        text: await mac.openEntry(),
        name: "Helper",
        changed: () => {},
      });
      assert.ok("done" in entry, JSON.stringify(entry));
      t.after(() => entry.stop());
      await wait(() => entry.view().code !== undefined, "the bot has no code");
      await mac.add(entryCodeText(entry.view().code as Uint8Array<ArrayBuffer>));
      await wait(() => entry.view().asking, "the bot was not told added");
      entry.yes();
      await entry.done;
      const row = () => devices().find((one) => one.kind === "bot");
      await wait(() => row()?.active === true, "the phone does not list the bot");
      bot = row()?.id as string;
      const note = { bot, name: "Helper", avatar: new Uint8Array([1, 2, 3]) };
      assert.equal(await main.link.setBotNote(sender, own(note)), "saved");
      assert.deepEqual(readdirSync(join(phone.data, "pairing", "avatars")), [bot]);
      assert.equal(await main.link.setBotNote(sender, own({ bot, avatar: "remove" })), "saved");
      assert.deepEqual(readdirSync(join(phone.data, "pairing", "avatars")), []);
    });

    await t.test(
      "it registers for notifications, names what it knows, and takes it back",
      async () => {
        const registration = {
          token: new Uint8Array(32).fill(5),
          environment: "sandbox",
          topic: "io.example.app",
        };
        await main.link.pushRegister(sender, own({ registration }));
        const marked = () => JSON.parse(readFileSync(join(phone.data, "push.json"), "utf8")).device;
        const folder = join(phone.pushFolder, marked());
        assert.deepEqual(readdirSync(folder).sort(), [
          "entry.json",
          "note-keys",
          "push.p256-receive",
        ]);
        // A rest brings the names up to date: here the name the owner gave the bot on this phone.
        assert.equal(await main.link.setBotNote(sender, own({ bot, name: "Helper" })), "saved");
        const atRest = rested();
        await fromMac("for the names");
        // The names are written at the rest after this message.
        await wait(
          () => phone.read("for the names") && rested() > atRest,
          "the phone is not at rest again",
        );
        const names = () => {
          const entry = decode(readFileSync(join(folder, "entry.json"), "utf8")) as PushEntry;
          return [...entry.bots.map((one) => one.name), ...entry.channels.map((one) => one.name)];
        };
        await until(
          () => names().includes("Helper") && names().includes("#general"),
          60,
          () => `the names are not written: ${JSON.stringify(names())}`,
        );
        // Behind a registration on its way, the removal waits its turn.
        const token = new Uint8Array(32).fill(6);
        await main.link.pushRegister(sender, own({ registration: { ...registration, token } }));
        assert.equal(await main.link.pushLeave(sender, own({ leaving: true })), "taken");
        await main.link.pushLeave(sender, own({ leaving: false }));
      },
    );

    await t.test("it holds a first mention with the thread's settings and sends it", async () => {
      const place = own({ channel });
      const { generation } = main.drafts.draft(sender, own({ place: { channel } }));
      const draft = { place, generation, text: "go ☃ 😀", label: bot };
      assert.equal(main.drafts.set(sender, own(draft)).kept, true);
      assert.equal(main.drafts.hold(place, bot), true);
      const start = { model: "model-a", effort: "high", mode: "normal" };
      assert.equal(main.drafts.sendHeld(sender, place, own({ start })), true);
      const sent = () =>
        phone.toLink.find((m) => m.is === "call" && m.channel === "channels:send") as
          | { id: number; argument: { message: { text: string; start: unknown } } }
          | undefined;
      await wait(() => sent() !== undefined, "the message did not reach the link");
      assert.deepEqual(sent()?.argument.message.start, start);
      assert.equal(sent()?.argument.message.text, "go ☃ 😀");
      await wait(
        () => main.drafts.draft(sender, own({ place: { channel } })).entries[0]?.phase === "queued",
        "the message was not queued",
      );
    });

    await t.test(
      "a large file it sends and reads back crosses beside the text, whole",
      async () => {
        const bytes = new Uint8Array(1_500_000).map((_, i) => (i * 31) % 251);
        const sha256 = (of: Uint8Array) => createHash("sha256").update(of).digest("hex");
        const file = { name: "big.bin", type: "application/octet-stream", bytes };
        const message = own({ is: "text", channel, text: "a large file", files: [file] });
        assert.equal((await main.link.send(sender, own({ message }))).is, "queued");
        await wait(() => phone.read("big.bin"), "the message with the file did not come back");
        const blob = blobOf(phone.told("link:reading"), "big.bin");
        assert.ok(blob, "the reading names no blob for the file");
        const got = await main.link.fetchFile(sender, own({ channel, blob }));
        assert.equal(got.is, "file");
        assert.equal(sha256(got.bytes), sha256(bytes));
        // Each way once, as memory: no text of the wire held the file.
        const large = (to: string) => phone.beside.filter((one) => one.to === to);
        assert.deepEqual(large("link"), [{ to: "link", length: bytes.length }]);
        assert.deepEqual(large("main"), [{ to: "main", length: bytes.length }]);
      },
    );

    await t.test("it keeps the settings through a new main context", async () => {
      await main.main.setPrefs(sender, own({ appearance: "Dark" }));
      assert.match(readFileSync(join(phone.data, "prefs.json"), "utf8"), /"Dark"/);
      const other = phone.startMain(() => ({ post: () => {}, kill: () => {} }));
      // biome-ignore lint/suspicious/noExplicitAny: as above
      const again = other.run<any>("PardnerMain.main");
      assert.equal((await again.main.prefs(sender)).appearance, "Dark");
    });

    await t.test(
      "an ended link context writes nothing more, and a new one takes over",
      async () => {
        const old = phone.link;
        assert.ok(old);
        await wait(() => old.sockets.size > 0 && phone.clock.timers.size > 0, "nothing is held");
        // What the context holds, to be called as a late event of the shell would.
        const late = [...old.sockets].map((socket) => socket.events);
        const timers = [...phone.clock.timers];
        old.end();
        const stored = tree(phone.data);
        for (const timer of timers) phone.call(timer.fire);
        for (const events of late) {
          phone.call(() => events.received(old.own(new Uint8Array([1]))));
          phone.call(() => events.closed());
        }
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(tree(phone.data), stored);
        const links = phone.realms.length;
        const atRest = rested();
        phone.crash();
        await wait(() => phone.link !== old && phone.realms.length > links, "no new context");
        await wait(() => phone.fromLink.filter((m) => m.is === "ready").length === 2, "not ready");
        await shows("paired");
        // What the relay held before the new context came is history, read on demand: what shows
        // that it reads again is a message written after it came to rest.
        await wait(() => rested() > atRest, "the new context is not at rest");
        await fromMac("after the restart");
        await wait(() => phone.read("after the restart"), "the new context reads nothing");
      },
    );

    await t.test("removed by the Mac, it erases its keys and its stores", async () => {
      const row = () => mac.list().rows.find((one) => one.label === "Phone");
      await wait(() => row() !== undefined, "the Mac does not list the phone");
      const id = row()?.id as string;
      assert.deepEqual(
        await mac.table["devices:confirm-removal"]({ chosen: [id], clicked: id }, 1),
        {},
      );
      await shows("removed");
      assert.equal(await main.link.pairAgain(sender), true);
      await shows("unpaired");
      assert.deepEqual(keys(), []);
      assert.equal(existsSync(join(phone.data, "pairing", "pairing.json")), false);
      assert.equal(existsSync(join(phone.data, "pairing", "avatars")), false);
      assert.equal(existsSync(join(phone.data, "link", "link.json")), false);
      assert.equal(existsSync(join(phone.data, "push.json")), false);
      assert.deepEqual(readdirSync(phone.pushFolder), []);
    });

    assert.deepEqual(
      [...phone.disk].sort(),
      "createExclusive exists list lstat read release remove removeTree sync takeFolder writeAt writeAtomic".split(
        " ",
      ),
    );
    assert.deepEqual(phone.faults, []);
  } finally {
    await main.persons.stop();
    phone.close();
    await mac.pairing.stop();
    await relay.close();
  }
});

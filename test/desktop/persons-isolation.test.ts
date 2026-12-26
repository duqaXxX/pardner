/**
 * Two persons of one app kept apart (persons design, section 6): a request from one's page never reaches the other's link, what
 * one's link says is told to no window or page of the other, and no phase of one touches the other's files. On the two
 * wirings the apps use: a main half for each person behind one registration (the Mac), and the phone's main half over the
 * stand-in shell.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToMain } from "../../app/link-wire.ts";
import { createMainHalf } from "../../app/main/main-half.ts";
import { createPhoneScreens, type PhoneScreens } from "../../app/main/phone-screens.ts";
import { DEFAULT_PREFS } from "../../app/main/prefs-store.ts";
import { type Ipc, installRouters } from "../../app/main/router.ts";
import { FakeProcess } from "../support/link-process.ts";
import { MemoryDisk, phoneShell, typeDraft } from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";
import { ID, OTHER } from "./good-arguments.ts";

const PLACE = { channel: ID };

/** A person's main half as an app wires it, with a link process that records and speaks, and one main window. */
function person(window: number) {
  const half: ReturnType<typeof createMainHalf<PhoneScreens>> = createMainHalf<PhoneScreens>(() =>
    createPhoneScreens({ flows: () => half, unpaired: () => {} }),
  );
  const process = new FakeProcess();
  const heard: { event: string; payload: unknown }[] = [];
  half.router.add(
    {
      id: window,
      send: (event, payload) => void heard.push({ event, payload }),
      once: () => {},
      on: () => {},
    },
    "main",
  );
  half.forkLink({
    fork: () => process,
    monotonic: () => performance.now(),
    timer: () => () => {},
    init: { data: `/data/${window}`, set: "dev" },
    prefs: { get: async () => DEFAULT_PREFS },
  });
  const phase = (payload: unknown) =>
    process.say({ is: "event", event: "link:phase", payload } satisfies ToMain);
  return {
    ...half,
    posted: process.posted,
    heard,
    phase,
    say: (message: ToMain) => process.say(message),
  };
}

test("behind one registration, a request from one person's page reaches their link alone", async () => {
  const [one, two] = [person(1), person(2)];
  const handlers = new Map<string, Parameters<Ipc["handle"]>[1]>();
  installRouters({ handle: (channel, listener) => void handlers.set(channel, listener) }, () => [
    one.router,
    two.router,
  ]);
  const send = (id: number) =>
    handlers.get("link:sync")?.({ sender: { id }, senderFrame: { origin: "app://main" } });
  void send(2);
  await tick();
  assert.deepEqual(
    [one.posted, two.posted].map((posted) => posted.filter((m) => m.is === "call").length),
    [0, 1],
  );
});

test("what one person's link says is told to no window of the other, and a window opened later hears its own alone", async () => {
  const [one, two] = [person(1), person(2)];
  two.phase({ is: "paired" });
  two.say({ is: "event", event: "link:light", payload: "connected" });
  two.say({ is: "event", event: "link:reading", payload: { is: "reset" } });
  assert.deepEqual(one.heard, []);
  assert.equal(one.router.latest("link:phase"), undefined);
  assert.equal(two.heard.length, 3);
});

test("a main half says when its link has told its first phase that says something", async () => {
  const one = person(1);
  let phased = false;
  void one.phased.then(() => {
    phased = true;
  });
  one.phase({ is: "starting" });
  await tick();
  assert.equal(phased, false, "`starting` says nothing yet");
  one.phase({ is: "unpaired" });
  await tick();
  assert.equal(phased, true);
});

/** A phone whose data folder holds two persons, both links running, with a page open. */
async function twoOnPhone(current = "1") {
  const disk = new MemoryDisk();
  for (const file of ["keys/a", "persons/2/keys/a"])
    disk.files.set(`/data/${file}`, new Uint8Array());
  if (current !== "1")
    disk.files.set(
      "/data/person.json",
      new TextEncoder().encode(JSON.stringify({ version: 1, current, removing: [] })),
    );
  const phone = phoneShell(disk);
  const view = phone.open();
  const [inUse] = phone.links;
  assert.ok(inUse);
  assert.equal(phone.links.length, 1, "the other waits for the first phase");
  inUse.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  await tick();
  const other = phone.links[1];
  assert.ok(other, "the other person's link was not forked");
  return { phone, disk, view, inUse, other };
}

test("on the phone each link runs over its person's folder, the person in use first", async () => {
  const first = await twoOnPhone();
  assert.deepEqual(
    first.phone.links.map((link) => link.data),
    ["/data", "/data/persons/2"],
  );
  const second = await twoOnPhone("2");
  assert.deepEqual(
    second.phone.links.map((link) => link.data),
    ["/data/persons/2", "/data"],
  );
});

test("on the phone the page's requests reach the link of the person in use alone, and it hears nothing of the other", async () => {
  const { phone, view, inUse, other } = await twoOnPhone("2");
  assert.deepEqual(await phone.request("link:sync"), { is: "ok", value: undefined });
  assert.deepEqual(
    inUse.posted.map((message) => message.is),
    ["init", "call"],
  );
  assert.deepEqual(
    other.posted.map((message) => message.is),
    ["init"],
  );
  const heard = phone.sent.length;
  other.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
  other.say({ is: "event", event: "link:light", payload: "connected" });
  other.say({ is: "event", event: "link:reading", payload: { is: "reset" } });
  assert.equal(phone.sent.length, heard);
  // A page that loads again is told the state of the person in use, never the other's.
  phone.page().loaded(view);
  assert.deepEqual(phone.heard("link:phase").at(-1), { is: "paired" });
});

test("on the phone the end of one person's pairing deletes nothing of the other's", async () => {
  for (const current of ["1", "2"]) {
    const { phone, disk, inUse, other } = await twoOnPhone(current);
    const own = current === "1" ? "/data" : "/data/persons/2";
    const theirs = current === "1" ? "/data/persons/2" : "/data";
    await typeDraft(phone, PLACE, "do it", OTHER);
    assert.ok(disk.files.has(`${own}/drafts.json`), "the draft is in the person's folder");
    assert.equal(disk.files.has(`${theirs}/drafts.json`), false);
    // What the other person's folder holds, a draft of theirs included.
    disk.files.set(`${theirs}/prefs.json`, new Uint8Array());
    const before = [...disk.files.keys()].sort();
    other.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
    other.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
    other.say({ is: "event", event: "link:phase", payload: { is: "removed" } });
    assert.deepEqual(
      [...disk.files.keys()].sort(),
      before,
      `the other's pairing ended (${current})`,
    );
    // And the one in use ends theirs: their own draft goes, nothing of the other's.
    inUse.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
    assert.deepEqual(
      [...disk.files.keys()].sort(),
      before.filter((path) => path !== `${own}/drafts.json`),
    );
  }
});

test("on the phone the settings of a numbered person are in their own file, the common ones in the first's", async () => {
  const { phone, disk } = await twoOnPhone("2");
  await phone.request("prefs:set", { appearance: "Dark" });
  await phone.request("prefs:set", { notifications: false });
  const stored = (path: string) =>
    JSON.parse(new TextDecoder().decode(disk.files.get(path))) as Record<string, unknown>;
  assert.equal(stored("/data/prefs.json").appearance, "Dark");
  assert.equal(stored("/data/prefs.json").notifications, true);
  assert.equal(stored("/data/persons/2/prefs.json").notifications, false);
  assert.deepEqual(phone.heard("prefs:changed").at(-1), {
    ...DEFAULT_PREFS,
    appearance: "Dark",
    notifications: false,
  });
});

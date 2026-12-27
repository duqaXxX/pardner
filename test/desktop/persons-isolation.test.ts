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
import {
  MemoryDisk,
  phoneShell,
  switched,
  switching,
  twoOnPhone,
  typeDraft,
} from "../support/phone-shell.ts";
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
  // But for the menu's rows, which mark the other person (P7).
  const told = () => phone.sent.filter((one) => one.event !== "persons:changed").length;
  const heard = told();
  other.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
  other.say({ is: "event", event: "link:light", payload: "connected" });
  other.say({ is: "event", event: "link:reading", payload: { is: "reset" } });
  assert.equal(told(), heard);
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
  const stored = (path: string) => disk.json(path) as Record<string, unknown>;
  assert.equal(stored("/data/prefs.json").appearance, "Dark");
  assert.equal(stored("/data/prefs.json").notifications, true);
  assert.equal(stored("/data/persons/2/prefs.json").notifications, false);
  assert.deepEqual(phone.heard("prefs:changed").at(-1), {
    ...DEFAULT_PREFS,
    appearance: "Dark",
    notifications: false,
  });
});

/** The calls a link was posted, by their channel. */
const asked = (link: { posted: ReturnType<typeof phoneShell>["posted"] }) =>
  link.posted.flatMap((message) => (message.is === "call" ? [message.channel] : []));

test("on the phone a switch makes a new view for the new person, who is written once it has loaded", async () => {
  const { phone, disk, inUse, other } = await twoOnPhone();
  inUse.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  other.say({ is: "event", event: "link:phase", payload: { is: "removed" } });
  const { made, view } = await switching(phone, "2");
  await tick();
  assert.equal(view, 2);
  assert.equal(
    (disk.json("/data/person.json") as { current: string }).current,
    "1",
    "not on screen yet",
  );
  phone.page().loaded(view);
  await made;
  assert.equal((disk.json("/data/person.json") as { current: string }).current, "2");
  assert.deepEqual(phone.heard("link:phase", view), [{ is: "removed" }]);
  assert.deepEqual(await phone.request("link:sync"), { is: "ok", value: undefined });
  assert.deepEqual([asked(inUse), asked(other)], [[], ["link:sync"]]);
});

test("on the phone a request the old view sends during a switch reaches its own person, never the next", async () => {
  const { phone, view, inUse, other } = await twoOnPhone();
  // Asked and not yet made: the old view is still on screen, and still its person's.
  const made = phone.main.persons.switchTo("2");
  await tick();
  await phone.request("link:sync", undefined, { view });
  assert.deepEqual([asked(inUse), asked(other)], [["link:sync"], []]);
  // Made: the old view is gone, and nothing takes what it says.
  const next = phone.renewed();
  phone.page().loaded(next);
  await made;
  assert.deepEqual(await phone.request("link:sync", undefined, { view }), {
    is: "refused",
    message: "refused: link:sync (wrong sender)",
  });
  assert.deepEqual([asked(inUse), asked(other)], [["link:sync"], []]);
});

test("on the phone what the person left is still owed to the old view reaches nothing of the new one", async () => {
  const { phone, view, inUse, other } = await twoOnPhone();
  phone.unanswered.add("link:sync");
  const pending = phone.request("link:sync");
  const call = inUse.posted.find((message) => message.is === "call");
  assert.ok(call?.is === "call");
  const next = await switched(phone, "2");
  const told = () => phone.sent.filter((one) => one.event !== "persons:changed").length;
  const heard = told();
  // The replay the old view asked for, what its person's link says next, and the answer it waits for.
  inUse.say({ is: "event", event: "link:reading", payload: { is: "reset" }, to: view });
  inUse.say({ is: "event", event: "link:phase", payload: { is: "removed" } });
  inUse.say({ is: "event", event: "link:light", payload: "connected" });
  inUse.say({ is: "result", id: call.id, value: undefined });
  assert.equal(told(), heard);
  assert.deepEqual(await pending, { is: "ok", value: undefined });
  // A load of the new view tells it its own person's state alone.
  other.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  phone.page().loaded(next);
  assert.deepEqual(phone.heard("link:phase", next).at(-1), { is: "paired" });
  assert.deepEqual(phone.heard("link:light", next), []);
});

test("on the phone a set-up's screen ends with the view a switch takes away, and its message waits in its person's draft", async () => {
  const { phone, disk, inUse, other } = await twoOnPhone();
  await typeDraft(phone, PLACE, "do it", OTHER);
  await phone.request("composer:setup", { place: PLACE, bot: OTHER });
  await phone.request("setup:step", { step: "started" });
  const draft = async () => {
    const answer = await phone.request("composer:draft", { place: PLACE });
    assert.ok(answer.is === "ok");
    const { text, held } = answer.value as { text: string; held?: true };
    return { text, held };
  };
  assert.equal((await draft()).held, true);
  await switched(phone, "2");
  // The new person's page is given no screen and no draft of the other's, and a step it tells is no one's.
  assert.deepEqual(await phone.request("window:content"), { is: "ok", value: null });
  assert.deepEqual(await draft(), { text: "", held: undefined });
  await phone.request("setup:step", { step: "done" });
  await tick();
  assert.deepEqual([asked(inUse), asked(other)], [[], []]);
  assert.equal(disk.files.has("/data/persons/2/drafts.json"), false);
  await switched(phone, "1");
  assert.deepEqual(await draft(), { text: "do it", held: undefined });
});

test("on the phone a new view that ends before it loads leaves the switch waiting for the next one", async () => {
  const { phone, disk, view } = await twoOnPhone();
  const { made, view: next } = await switching(phone, "2");
  // A load of the view being left, told late, is not the new one's.
  phone.page().loaded(view);
  await tick();
  assert.equal((disk.json("/data/person.json") as { current: string }).current, "1");
  phone.page().gone(next);
  const after = phone.open();
  await made;
  assert.equal((disk.json("/data/person.json") as { current: string }).current, "2");
  assert.deepEqual(await phone.request("link:sync", undefined, { view: after }), {
    is: "ok",
    value: undefined,
  });
});

test("on the phone a switch asked before the page is there is made by the first view that loads", async () => {
  const disk = new MemoryDisk();
  for (const file of ["keys/a", "persons/2/keys/a"])
    disk.files.set(`/data/${file}`, new Uint8Array());
  const phone = phoneShell(disk);
  const made = phone.main.persons.switchTo("2");
  await tick();
  // The shell has no view to renew yet: the one it opens next is the new person's.
  phone.open();
  await made;
  assert.equal((disk.json("/data/person.json") as { current: string }).current, "2");
  await phone.request("link:sync");
  assert.deepEqual(
    phone.links.map((link) => [link.data, asked(link)]),
    [
      ["/data", []],
      ["/data/persons/2", ["link:sync"]],
    ],
  );
});

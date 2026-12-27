/**
 * The fake host (`test/desktop/fake-host.ts`): it has every method of its window's kind and no other,
 * it answers with fixtures, and it is the router on those fixtures, so that a page test cannot pass on
 * a call the real host would turn down: every request a kind holds is tried beside the router itself,
 * and the answers and the refusals (their text included) are the same.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Channel,
  type Content,
  EVENT_METHODS,
  type Events,
  REQUESTS,
  WINDOWS,
  type WindowKind,
} from "../../app/host-interface.ts";
import { createRouter, type LinkInterface, type MainHandlers } from "../../app/main/router.ts";
import { fakeHost, hostNames, KINDS } from "./fake-host.ts";
import { FORM, GOOD, ID, OTHER, wrongShapes } from "./good-arguments.ts";

const CONTENT: Partial<Record<WindowKind, Content>> = {
  file: { kind: "file", channel: ID, thread: "t", bot: ID, source: { is: "path", path: "/a" } },
  issue: { kind: "issue", channel: ID, bot: ID, about: { channel: OTHER } },
};

test("the fake host has its kind's methods and no other", () => {
  for (const kind of KINDS) {
    const { host } = fakeHost({}, { kind, content: CONTENT[kind] });
    assert.deepEqual(Object.keys(host).sort(), hostNames(kind).sort(), kind);
    for (const method of hostNames(kind)) assert.equal(typeof (host as never)[method], "function");
    assert.equal(Object.getPrototypeOf(host), Object.prototype);
  }
});

test("a request answers with its fixture, a copy of it, and records the call", async () => {
  const fake = fakeHost({
    appInfo: { version: "1", computerName: "Mac", userName: "Ana" },
    setPrefs: undefined,
  });
  const first = await fake.host.appInfo();
  assert.deepEqual(first, { version: "1", computerName: "Mac", userName: "Ana" });
  first.version = "changed";
  assert.deepEqual(
    await fake.host.appInfo(),
    { version: "1", computerName: "Mac", userName: "Ana" },
    "no page changes a fixture",
  );
  assert.equal(await fake.host.setPrefs({ notifyDone: true }), undefined);
  assert.deepEqual(fake.calls, [
    { method: "appInfo", argument: undefined },
    { method: "appInfo", argument: undefined },
    { method: "setPrefs", argument: { notifyDone: true } },
  ]);
  fake.set({ appInfo: { version: "2", computerName: "Mac", userName: "Ana" } });
  assert.deepEqual(await fake.host.appInfo(), {
    version: "2",
    computerName: "Mac",
    userName: "Ana",
  });
  assert.equal(await fake.host.setPrefs({}), undefined, "a fixture not named keeps its answer");
});

test("a method with no fixture, and a call the router would refuse, reject with the router's text", async () => {
  const fake = fakeHost({ aloneIn: true });
  await assert.rejects(fake.host.appInfo(), /no fixture for appInfo/);
  assert.equal(await fake.host.aloneIn({ channel: ID }), true);
  // The type takes any string: the shape (lowercase hex of 32 bytes) is what refuses it.
  await assert.rejects(
    fake.host.aloneIn({ channel: "x" }),
    /^Refusal: refused: channels:alone \(wrong shape\)$/,
  );
  assert.equal(fake.calls.length, 3, "a refused call is recorded too");
});

/** What a window of `kind` gets from each of its calls, by the router itself and by the fake host. */
async function outcomes(kind: WindowKind) {
  const answer = () => null;
  const table = (to: "main" | "link") =>
    Object.fromEntries(
      Object.values(REQUESTS)
        .filter((request) => request.to === to)
        .map(({ as }) => [as, answer]),
    );
  const router = createRouter({
    main: table("main") as unknown as MainHandlers,
    link: table("link") as unknown as LinkInterface,
  });
  const content = CONTENT[kind];
  router.add({ id: 1, send: () => {}, once: () => {}, on: () => {} }, kind, content);
  const from = { id: 1, origin: WINDOWS[kind].origin as string };
  const fake = fakeHost(
    Object.fromEntries(Object.values(REQUESTS).map((request) => [request.as, null])) as never,
    { kind, content },
  );
  const settle = (call: () => Promise<unknown>) =>
    call().then(
      (value) => ({ value }),
      (error: Error) => ({ error: String(error) }),
    );
  const same: { real: unknown; fake: unknown; what: string }[] = [];
  for (const channel of WINDOWS[kind].may as readonly Channel[]) {
    const request = REQUESTS[channel];
    const method = (fake.host as never as Record<string, (...args: unknown[]) => Promise<unknown>>)[
      request.as
    ] as (...args: unknown[]) => Promise<unknown>;
    const goods = request.arg === null ? [undefined] : (GOOD[channel] ?? []);
    const tries: unknown[][] = goods.map((good) => (good === undefined ? [] : [good]));
    tries.push([{}, 1], [], [{ channel: OTHER, bot: OTHER }]);
    for (const good of goods.slice(0, 1))
      for (const { bad } of [...wrongShapes(good)].slice(0, 2)) tries.push([bad]);
    // What a bound window's page sends, to its own channel and to another's.
    if (kind in FORM) {
      const form = FORM[kind as keyof typeof FORM];
      tries.push([{ message: form }], [{ message: { ...form, channel: OTHER } }]);
    }
    for (const args of tries)
      same.push({
        // What `window.host` sends of a call: the first argument alone, or none for a request that takes none.
        real: await settle(() =>
          router.route(from, channel, request.arg === null ? [] : [args[0]]),
        ),
        fake: await settle(() => method(...args)),
        what: `${kind} ${channel} ${JSON.stringify(args).slice(0, 60)}`,
      });
  }
  return same;
}

test("the fake host refuses and answers exactly as the router does, for every kind and every request it holds", async () => {
  let tried = 0;
  let refusals = 0;
  for (const kind of KINDS)
    for (const { real, fake, what } of await outcomes(kind)) {
      assert.deepEqual(fake, real, what);
      tried++;
      if ("error" in (real as object)) refusals++;
    }
  assert.ok(tried > 1500 && refusals > 800, `${tried} calls, ${refusals} refused`);
});

test("every request of the contract is answered, with a good argument, by some kind of window that holds it", async () => {
  const answered = new Set<string>();
  // A set-up's step is sent by a form window bound as one, beside the window of each kind.
  const setUp: Content = {
    kind: "form",
    form: { is: "setup", channel: ID, bot: ID, mode: "first" },
  };
  // The message window sends its Send as a form bound to its channel.
  const starting: Content = { kind: "form", form: { is: "start", channel: ID, bot: ID } };
  const windows = [
    ...KINDS.map((kind) => ({ kind, content: CONTENT[kind] })),
    { kind: "form" as const, content: setUp },
    { kind: "form" as const, content: starting },
  ];
  for (const window of windows) {
    const fake = fakeHost(
      Object.fromEntries(Object.values(REQUESTS).map((request) => [request.as, null])) as never,
      window,
    );
    for (const channel of WINDOWS[window.kind].may as readonly Channel[]) {
      const request = REQUESTS[channel];
      const method = (fake.host as never as Record<string, (a?: unknown) => Promise<unknown>>)[
        request.as
      ] as (a?: unknown) => Promise<unknown>;
      for (const good of request.arg === null ? [undefined] : (GOOD[channel] ?? []))
        if (
          (await (good === undefined ? method() : method(good)).then(
            () => true,
            () => false,
          )) === true
        )
          answered.add(channel);
    }
  }
  // The push requests are the main process's own: no window holds them.
  const sent = Object.keys(REQUESTS).filter((channel) => !channel.startsWith("push:"));
  assert.deepEqual([...answered].sort(), sent.sort());
});

test("a page holds nothing its kind may not send, and is refused what the router's arguments rules refuse", async () => {
  const fixtures = {
    fitWindow: undefined,
    appInfo: { version: "1", computerName: "Mac", userName: "Ana" },
  } as never;
  assert.equal(fakeHost(fixtures).host.fitWindow, undefined);
  const table = fakeHost(fixtures, { kind: "table" });
  assert.equal(await table.host.fitWindow({ height: 300 }), undefined);
  assert.equal(table.host.appInfo, undefined);
  // A bound window asks about its own channel only.
  const issue = fakeHost({ closeWindow: undefined } as never, {
    kind: "issue",
    content: CONTENT.issue,
  });
  await assert.rejects(
    issue.host.send({ message: { ...FORM.issue, channel: OTHER } } as never),
    /\(not allowed\)/,
  );
  assert.throws(
    () => fakeHost({}, { kind: "main", content: CONTENT.file }),
    /cannot hold the content/,
  );
  // A bound window with no content is refused what its kind holds.
  await assert.rejects(fakeHost({}, { kind: "issue" }).host.closeWindow(), /\(not allowed\)/);
});

test("an event reaches the listeners of its method until they unsubscribe", () => {
  const fake = fakeHost();
  const heard: unknown[] = [];
  const stop = fake.host.onPrefs((payload) => heard.push(["a", payload.appearance]));
  fake.host.onPrefs((payload) => heard.push(["b", payload.appearance]));
  fake.host.onLight(() => heard.push("light"));
  const prefs = {
    appearance: "Dark",
    menuBarItem: true,
    notifications: true,
    notifyWaiting: true,
    notifyDone: false,
    notifyChecks: true,
    notifyUpdates: true,
    columns: {},
  } as const;
  fake.emit("prefs:changed", { ...prefs });
  assert.equal(stop(), undefined);
  fake.emit("prefs:changed", { ...prefs });
  assert.deepEqual(heard, [
    ["a", "Dark"],
    ["b", "Dark"],
    ["b", "Dark"],
  ]);
  fake.emit("link:phase", { is: "paired" });
  assert.equal(heard.length, 3, "no listener of that event");
});

test("an event reaches a page only if its kind hears it, and the gate follows the phase", () => {
  const heardBy = (kind: WindowKind) => {
    const fake = fakeHost({}, { kind, content: CONTENT[kind] });
    const heard: string[] = [];
    const listen = fake.host as never as Record<string, (l: () => void) => void>;
    for (const event of WINDOWS[kind].hears as readonly (keyof Events)[])
      listen[EVENT_METHODS[event]]?.(() => heard.push(event));
    for (const event of Object.keys(EVENT_METHODS) as (keyof Events)[])
      if (event !== "link:gate")
        fake.emit(event, {
          is: event === "link:reading" ? "loaded" : "paired",
          outboxes: {},
          undelivered: {},
          faulted: [],
          unreadable: [],
        } as never);
    return heard.sort();
  };
  for (const kind of KINDS) {
    const hears = [...WINDOWS[kind].hears] as string[];
    // `link:phase` publishes the gate with it: the panel hears the gate and not the phase.
    assert.deepEqual(heardBy(kind), hears.sort(), kind);
  }
});

test("the recovery key is answered null unless a sheet is showing, as in the real host", async () => {
  const fake = fakeHost({ recoveryKey: new Uint8Array([1]) });
  assert.equal(await fake.host.recoveryKey(), null);
  fake.emit("link:phase", { is: "sheet", context: "c" });
  assert.deepEqual(await fake.host.recoveryKey(), new Uint8Array([1]));
  fake.emit("link:phase", { is: "paired" });
  assert.equal(await fake.host.recoveryKey(), null);
});

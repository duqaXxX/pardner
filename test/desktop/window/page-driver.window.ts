/**
 * The page driver itself (`page-driver.ts`): what a page test relies on. The page sees the fake
 * host and nothing of Electron, timers run in the hidden window, a command that cannot be done
 * fails with its cause, each run has a data folder of its own, and a run ends with its process.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { electronBinary } from "../../../desktop/build/electron-binary.ts";
import { tempDirSync } from "../../support/temp.ts";
import { hostNames } from "../fake-host.ts";
import { openPage } from "./page-driver.ts";
import { testPages } from "./pages.ts";
import { finish, launch } from "./run.ts";

test("a page sees the fake host's methods and nothing of Electron or Node", async () => {
  const page = await openPage({ pages: testPages() });
  await page.load("sample.html", {
    appInfo: { version: "x", computerName: "Mac", userName: "Ana" },
  });
  const seen = await page.eval<Record<string, string>>(
    `({ names: Object.keys(host).sort().join(), require: typeof require, process: typeof process,
        Buffer: typeof Buffer, ipcRenderer: typeof ipcRenderer, fake: typeof __fake })`,
  );
  assert.equal(seen.names, hostNames("main").sort().join());
  assert.deepEqual(
    [seen.require, seen.process, seen.Buffer, seen.ipcRenderer, seen.fake],
    ["undefined", "undefined", "undefined", "undefined", "undefined"],
  );
  await page.close();
});

test("the window is hidden and not throttled in the background, and it is the only one", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  assert.deepEqual(await page.settings(), { throttling: false, windows: 1 });
  // A count of timer turns cannot stand in for the flag: with `backgroundThrottling` set to true
  // this window still ran its timers at full pace (64 turns in 2 s, measured on 2026-12-15), and a
  // loaded CI runner gave 3 turns in 300 ms with the flag off (2026-12-14).
});

test("a command that cannot be done fails with what went wrong, and the run goes on", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  await page.load("sample.html", {
    appInfo: { version: "x", computerName: "Mac", userName: "Ana" },
  });
  await assert.rejects(page.click("#nothing"), /nothing to click: #nothing/);
  await assert.rejects(page.until("document.title === 'never'", 50), /not true after 50 ms.*never/);
  await assert.rejects(page.eval("(() => { throw new Error('inside'); })()"), /inside/);
  await assert.rejects(page.eval("(() => 1)"), /clone|could not be/i);
  await assert.rejects(page.load("missing.html"), /no page missing.html: the scheme answered 404/);
  assert.equal(await page.text("#nothing"), null);
  await page.load("sample.html", {
    appInfo: { version: "again", computerName: "Mac", userName: "Ana" },
  });
  await page.until("document.getElementById('title').textContent === 'again'");
});

test("two runs at once have their own data folders and do not disturb each other", async () => {
  const [a, b] = await Promise.all([
    openPage({ pages: testPages() }),
    openPage({ pages: testPages() }),
  ]);
  await Promise.all([
    a.load("sample.html", {
      appInfo: { version: "A", computerName: "Mac", userName: "Ana" },
    }),
    b.load("sample.html", {
      appInfo: { version: "B", computerName: "Mac", userName: "Ana" },
    }),
  ]);
  await Promise.all([
    a.until("document.getElementById('title').textContent === 'A'"),
    b.until("document.getElementById('title').textContent === 'B'"),
  ]);
  const [outA, outB] = await Promise.all([a.close(), b.close()]);
  assert.notEqual(outA.userData, outB.userData);
  assert.ok(existsSync(outA.userData) && existsSync(outB.userData), "each run made its folder");
});

test("a run whose process has ended fails every later command at once", async () => {
  const page = await openPage({ pages: testPages() });
  await page.close();
  await assert.rejects(page.eval("1"), /the driver ended/);
});

test("a page is held to its window kind: its host has that kind's methods alone", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  const fixtures = { appInfo: { version: "x", computerName: "Mac", userName: "Ana" } };
  // The main window may ask for the app's name; a table window's host has no method for it.
  await page.load("sample.html", fixtures);
  await page.until("document.getElementById('title').textContent === 'x'");
  await page.load("sample.html", fixtures, { kind: "table" });
  await page.until("document.getElementById('title').textContent.startsWith('error')");
  assert.match(await page.text("#title"), /host\.appInfo is not a function/);
  // The page of a kind other than main runs on that kind's own origin, with the build's shared scripts.
  assert.equal(await page.eval("location.origin"), "app://table");
  // An event the kind does not hear never reaches it; the main window's does.
  await page.emit("link:phase", { is: "paired" });
  await page.emit("prefs:changed", {
    appearance: "Dark",
    githubPanel: false,
    menuBarItem: true,
    notifications: true,
    notifyWaiting: true,
    notifyDone: false,
    notifyUpdates: true,
    askBeside: true,
    columns: {},
  });
  await page.until("document.body.dataset.appearance === 'Dark'");
});

test("a command fails with its name when no page is loaded or the page does not answer", async (t) => {
  const page = await openPage({ pages: testPages(), answerMs: 300 });
  t.after(() => page.close());
  await assert.rejects(page.calls(), /calls: no page is loaded/);
  await page.load("sample.html", {
    appInfo: { version: "x", computerName: "Mac", userName: "Ana" },
  });
  // A page busy for longer than the limit, started as the command that follows is on its way.
  await page.eval(
    "(setTimeout(() => { const end = Date.now() + 1500; while (Date.now() < end); }, 0), 1)",
  );
  await assert.rejects(page.calls(), /calls: the page did not answer in 300 ms/);
  await page.until("true", 5000); // the page is free again
  // The page's late answer to the timed-out command held one call; one more is made, so that an
  // answer taken for this command's would say one, and this command's own says two.
  await page.eval("host.appInfo()");
  assert.equal(
    (await page.calls()).length,
    2,
    "a late answer to the earlier command is no answer to this",
  );
  // A load that fails leaves the page that was there, and the next one is answered.
  await assert.rejects(page.load("missing.html"), /no page missing.html/);
  assert.equal((await page.calls()).length, 2);
});

test("a text of characters of several bytes arrives whole, however the output is cut into chunks", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  await page.load("sample.html", {
    appInfo: { version: "x", computerName: "Mac", userName: "Ana" },
  });
  // Far past one chunk of the pipe (64 KiB), and not a multiple of 3 bytes at its edge.
  const length = 200_000;
  const echoed = await page.eval<string>(`"\u20ac\u00e8\u{1f600}".repeat(${length})`);
  assert.equal(echoed, "\u20ac\u00e8\u{1f600}".repeat(length));
});

test("a run ends itself with code 124 when its own limit passes and its caller has not ended it", async () => {
  const folder = tempDirSync("pardner-test-self-end-");
  const run = {
    options: { userData: join(folder, "data"), hidden: true },
    scenario: join(import.meta.dirname, "scenarios", "hold.ts"),
    limitMs: 1500,
    result: join(folder, "result.json"),
  };
  const child = launch(electronBinary(), [join(import.meta.dirname, "entry.ts")], {
    PARDNER_TEST_RUN: JSON.stringify(run),
  });
  // The test's own limit is far off: only the run's can end it.
  const exit = await finish(child, 30_000);
  assert.equal(exit.timedOut, false);
  assert.equal(exit.code, 124);
});

test("an input command resolves once the page has had its event, so what follows it reads the effect", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  await page.load("composer-field.html", {});
  await page.eval(
    `(globalThis.__had = { keyup: 0, pointermove: 0, pointerup: 0, wheel: 0 },
        Object.keys(__had).forEach((type) => addEventListener(type, () => __had[type]++, true)), 1)`,
  );
  const had = (type: string) => page.eval<number>(`__had.${type}`);
  // Sixty of each: the page takes a move or a wheel with its next frame, and a key as soon as it can.
  for (let n = 1; n <= 60; n++) {
    await page.press("a");
    assert.equal(await had("keyup"), n, "press");
    await page.mouse("move", 10 + (n % 2) * 20, 10, { button: "none" });
    assert.ok((await had("pointermove")) >= n, `move ${n}`);
    await page.wheel(50, 50, 10);
    assert.equal(await had("wheel"), n, "wheel");
  }
  for (let n = 1; n <= 20; n++) {
    await page.mouse("down", 10, 10);
    await page.mouse("up", 10, 10);
    assert.equal(await had("pointerup"), n, "release");
  }
});

test("an input command resolves once the page has run what its listeners deferred", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  await page.load("sample.html", {
    appInfo: { version: "x", computerName: "Mac", userName: "Ana" },
  });
  // After a press or a key Chromium holds these until a frame, and runs an `eval` before them. The page's own timer is replaced, as a
  // test that holds one does: the driver must not wait on that.
  await page.eval(
    `void (globalThis.__ran = [], ((timer) => {
        for (const type of ["click", "keydown", "pointerup", "wheel"]) addEventListener(type, () => {
          timer(() => __ran.push("timer"));
          requestAnimationFrame(() => __ran.push("frame"));
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => __ran.push("message");
          port2.postMessage(0);
        }, { capture: true, passive: true });
        window.setTimeout = () => 0;
      })(window.setTimeout.bind(window)))`,
  );
  const inputs: [string, () => Promise<void>][] = [
    ["click", () => page.click("#more")],
    ["press", () => page.press("a")],
    [
      "keys",
      () =>
        page.keys([
          { type: "keyDown", keyCode: "a" },
          { type: "keyUp", keyCode: "a" },
        ]),
    ],
    ["type", () => page.type("a")],
    [
      "mouse",
      async () => {
        await page.mouse("down", 5, 5);
        await page.mouse("up", 5, 5);
      },
    ],
    ["wheel", () => page.wheel(50, 50, 10)],
  ];
  for (const [name, input] of inputs)
    for (let n = 1; n <= 20; n++) {
      await page.eval("void (globalThis.__ran = [])");
      await input();
      const ran = await page.eval<string[]>("[...new Set(__ran)].sort()");
      assert.deepEqual(ran, ["frame", "message", "timer"], `${name} ${n}`);
    }
});

test("a resize resolves once the page has the new size and has heard of it", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  await page.load("sample.html", {
    appInfo: { version: "x", computerName: "Mac", userName: "Ana" },
  });
  await page.eval(`void addEventListener("resize", () => { globalThis.__heard = innerWidth; })`);
  // Sixty: without the wait about two reads in three still see the old size.
  for (let n = 1; n <= 60; n++) {
    const set = await page.resize(n % 2 ? 1000 : 797, 700);
    assert.deepEqual(
      await page.eval("[innerWidth, innerHeight, globalThis.__heard]"),
      [set.width, set.height, set.width],
      `resize ${n}`,
    );
  }
  // The size the window already has makes no event, so none is waited for.
  const began = Date.now();
  await page.resize(797, 700);
  assert.ok(Date.now() - began < 15_000, "a resize to the same size waited for an event");
});

// The fallback of a capture (`capture.ts`): neither Electron's types nor its pages give the answer's shape.
test("the DevTools protocol's screenshot of a hidden window answers a PNG in `data`, as base64", async (t) => {
  const page = await openPage({ pages: testPages() });
  t.after(() => page.close());
  await page.load("sample.html", {
    appInfo: { version: "x", computerName: "Mac", userName: "Ana" },
  });
  const { data } = await page.cdp<{ data: string }>("Page.captureScreenshot");
  assert.equal(Buffer.from(data, "base64").subarray(1, 4).toString(), "PNG");
});

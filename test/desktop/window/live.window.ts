/**
 * The settings of the main process, read off the live app where Electron lets a test ask
 * (design 4.1, layers 4, 5 and 7; D7; 3.5): the window's page, the scheme's headers, the WebRTC
 * policy, the proxy, the resolver rule, the data folder, the single instance lock and the sender
 * check. What no getter shows is proved by behaviour in the other suites of this folder.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WindowKind } from "../../../app/host-interface.ts";
import { electronBinary } from "../../../desktop/build/electron-binary.ts";
import { tempDirSync } from "../../support/temp.ts";
import { hostNames } from "../fake-host.ts";
import { testPages } from "./pages.ts";
import { quietData } from "./quiet.ts";
import { finish, launch, runScenario, startScenario } from "./run.ts";

const DESKTOP = join(import.meta.dirname, "..", "..", "..", "desktop");

test("the app's own window: the built page, a locked-down engine, the main window's methods", async () => {
  const outcome = await runScenario({ name: "live-state" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const live = outcome.result as {
    url: string;
    renderers: { pid: number; sandboxed: boolean | undefined }[];
    webrtc: string;
    proxy: { loopback: string; outside: string };
    resolverRule: string;
    hasLock: boolean;
    schemeHandled: boolean;
    userData: string;
    header: Record<string, string>;
    info: { name: unknown; version: unknown; userName: unknown };
    page: { drawn: number; require: string; process: string; Buffer: string; host: string[] };
  };
  assert.equal(live.url, "app://main/");
  // The OS's own sandbox on the page's process, read from the live app and not from the source.
  assert.ok(live.renderers.length >= 1, "the window has a renderer process");
  assert.deepEqual(
    live.renderers.filter((renderer) => renderer.sandboxed !== true),
    [],
    "every renderer process is sandboxed",
  );
  assert.equal(live.webrtc, "disable_non_proxied_udp");
  // The proxy leads nowhere, for the loopback too: `<-loopback>` removes its implicit bypass.
  assert.equal(live.proxy.loopback, "PROXY 127.0.0.1:9");
  assert.equal(live.proxy.outside, "PROXY 127.0.0.1:9");
  assert.equal(live.resolverRule, "MAP * ^NOTFOUND");
  assert.equal(live.hasLock, true);
  assert.equal(live.schemeHandled, true);
  assert.equal(live.userData, outcome.userData);
  // The page the build made: React drew it, and the page has no Node.
  assert.equal(live.page.drawn, 1, "the page ran: a Mac that is not paired shows the gate");
  assert.deepEqual(
    [live.page.require, live.page.process, live.page.Buffer],
    ["undefined", "undefined", "undefined"],
  );
  // `window.host` is the main window's messages and nothing else: no generic call, no Electron.
  assert.deepEqual(live.page.host.sort(), hostNames("main").sort());
  assert.equal(typeof live.info.version, "string");
  // The real main process answers the user's name through the real router and preload.
  assert.equal(typeof live.info.userName, "string");
  assert.equal(live.header["cache-control"], "no-store");
  assert.equal(live.header["x-content-type-options"], "nosniff");
  assert.match(
    live.header["content-security-policy"] ?? "",
    /require-trusted-types-for 'script'; trusted-types 'none'$/,
  );
  assert.match(
    live.header["content-security-policy"] ?? "",
    /^default-src 'none'; script-src 'self'/,
  );
});

// How many names `window.host` holds in each window, its methods and its events (#696). Every window of the Mac held the whole
// contract before, 121 names; a number that grows is a right a window gained.
const NAMES: Record<WindowKind, number> = {
  main: 82,
  // `composer:tick`: its composer unticks the items the main window ticked into the thread's draft.
  thread: 46,
  // `window:showing-thread`, `notify:delivered`, `notify:remove` and `notify:open`: its notifications (iPhone push design 10).
  phone: 54,
  // `channels:acknowledge` and `link:channels`: a name or a setting the relay refused is said on its pane (messages design 10).
  settings: 34,
  composer: 26,
  // `channels:acknowledge`: the same for a channel's or a bot's form.
  form: 23,
  "menu-panel": 20,
  issue: 14,
  file: 11,
  table: 7,
  "thread-frame": 7,
  reply: 6,
};

test("each window's page holds its own kind's messages and no other", async () => {
  const outcome = await runScenario({ name: "window-hosts" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const live = outcome.result as Record<WindowKind, string[]>;
  assert.deepEqual(Object.keys(live).sort(), Object.keys(NAMES).sort());
  for (const [kind, names] of Object.entries(live) as [WindowKind, string[]][]) {
    assert.deepEqual(names.sort(), hostNames(kind).sort(), kind);
    assert.equal(names.length, NAMES[kind], kind);
  }
});

test("a message from a page that is not the app's is refused by the main process", async () => {
  const outcome = await runScenario({ name: "ipc-refusal" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const { answer, hasHost } = outcome.result as { answer: Record<string, string>; hasHost: string };
  assert.equal(hasHost, "undefined", "the preload exposes nothing to an origin of no kind");
  assert.match(answer.refused ?? JSON.stringify(answer), /refused: app:info/);
  assert.equal(answer.ok, undefined);
});

test("a webview tag in a window that allows it attaches nothing", async () => {
  const outcome = await runScenario({
    name: "webview-refusal",
    options: { pages: testPages(), policy: "none" },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const { attached, tag } = outcome.result as { attached: number; tag: string };
  assert.equal(tag, "function", "the tag is live in this window, so the refusal is what stops it");
  assert.equal(attached, 0);
});

test("a run killed at its limit says so, before whatever its standard error ended with", async () => {
  // Nothing comes to end the scenario: `hold` waits for a second instance.
  const outcome = await runScenario({ name: "hold", limitMs: 5_000 });
  assert.equal(outcome.exit.timedOut, true);
  assert.match(
    (outcome.result as { error: string }).error,
    /^no result: killed at its limit of 5000 ms\n/,
  );
});

test("a second instance of the same data folder quits, and the first is told", async () => {
  const first = startScenario({ name: "hold", limitMs: 180_000 });
  const ready = join(first.userData, "hold-ready");
  const deadline = Date.now() + 120_000;
  while (!existsSync(ready) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(existsSync(ready), "the first instance is up and listening");
  // The engine's lock is a link in the data folder.
  assert.ok(isLink(join(first.userData, "SingletonLock")), "and holds the lock");
  const second = await runScenario({ name: "nothing", userData: first.userData, limitMs: 180_000 });
  assert.equal(second.exit.timedOut, false);
  assert.match(JSON.stringify(second.result), /another instance holds it/);
  const held = await first.done;
  assert.deepEqual(held.result, { secondInstance: true });
});

test("a second launch before the window exists is heard and ends the second instance", async () => {
  // The first instance waits after `ready` until the second has started: its window is still to be
  // made when the event comes, which a listener attached after the window would have missed.
  const first = startScenario({ name: "early-second", holdReady: true, limitMs: 180_000 });
  const ready = join(first.userData, "hold-ready");
  const deadline = Date.now() + 120_000;
  while (!existsSync(ready) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(existsSync(ready), "the first instance is past ready and waiting");
  const second = await runScenario({ name: "nothing", userData: first.userData, limitMs: 180_000 });
  assert.match(JSON.stringify(second.result), /another instance holds it/);
  const outcome = await first.done;
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const { held, windows, url } = outcome.result as {
    held: { listeners: number; windows: number; programs: string[] };
    windows: number;
    url: string;
  };
  assert.equal(held.windows, 0, "no window yet when the second instance started");
  assert.ok(held.listeners >= 1, "the app already listened for it");
  // The link's `init` waits for the Mac's name, so the lookup runs beside `ready`, not after it.
  assert.deepEqual(
    held.programs,
    ["/usr/sbin/scutil"],
    "the name was asked for before ready ended",
  );
  assert.equal(windows, 1, "and the first instance went on to open its window");
  assert.equal(url, "app://main/");
});

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

test("the product's entry, unpackaged, names its data folder by the identifier", async () => {
  // `CFFIXED_USER_HOME` moves the home Foundation reports, and with it `appData` (measured
  // 2026-12-07, Electron 45.6.1: `HOME` does not). The real folder must not be made.
  const home = realpathSync(tempDirSync("pardner-test-home-"));
  const identifier = "io.github.duqaxxx.pardner.desktop.dev";
  const realFolder = join(homedir(), "Library", "Application Support", identifier);
  const existedBefore = existsSync(realFolder);
  const folder = join(home, "Library", "Application Support", identifier);
  quietData(folder);
  const child = launch(electronBinary(), [DESKTOP], { CFFIXED_USER_HOME: home });
  const done = finish(child, 120_000);
  const deadline = Date.now() + 90_000;
  while (!isLink(join(folder, "SingletonLock")) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(isLink(join(folder, "SingletonLock")), "the app made the folder the identifier names");
  child.kill("SIGTERM");
  const exit = await done;
  assert.equal(exit.timedOut, false, "SIGTERM ended it");
  assert.equal(existsSync(realFolder), existedBefore, "the real folder is not touched");
});

/**
 * What the main process's sources may and must say (design 4.1, layers 4, 5 and 7), read as text
 * with the comments blanked. The settings themselves are read off the live app in
 * `window/live.window.ts`; these rules are for what a running app cannot show: an option left out,
 * a variable read, an order of calls.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { EVENT_METHODS, REQUESTS } from "../../app/host-interface.ts";
import { blank } from "../support/source-scan.ts";
import { tempDirSync } from "../support/temp.ts";

const DESKTOP = join(import.meta.dirname, "..", "..", "desktop");
/** What the desktop app shares with the iPhone app: its `main/` and `link/` are the main process's too. */
const APP = join(import.meta.dirname, "..", "..", "app");

/** The folders of `desktop/` and `app/` that are not the main process's: build scripts, the pages, build output. */
const NOT_MAIN = new Set(["build", "pages", "out", "node_modules"]);

/** Each `.ts` file under `folder`, at any depth, as its path from `root`. */
function tsFiles(root: string, folder: string): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : tsFiles(root, path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

/**
 * Every `.ts` file of the main process under `root` (`main/`, `preload/` and any folder added
 * beside them, at any depth), comments blanked, by its path from `root`.
 */
function sources(root: string): Map<string, string> {
  const folders = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NOT_MAIN.has(entry.name))
    .map((entry) => entry.name);
  return new Map(
    folders
      .flatMap((folder) => tsFiles(root, folder))
      .map((path) => [path, blank(readFileSync(join(root, path), "utf8"), { keepText: true })]),
  );
}

// Each file by its path from `desktop/` or `app/` (`main/app.ts`, `main/router.ts`).
const MAIN = new Map([...sources(DESKTOP), ...sources(APP)]);

/** What no file of the main process may contain: each a way to weaken a layer or to reach a test hook. */
const FORBIDDEN: Record<string, RegExp> = {
  "the process's environment": /process\s*\.\s*env\b/,
  "the process's arguments": /process\s*\.\s*(?:argv|execArgv)\b/,
  "a command line switch read": /commandLine\s*\.\s*(?:hasSwitch|getSwitchValue)\b/,
  "web security off": /webSecurity/,
  "insecure content allowed": /allowRunningInsecureContent/,
  "Node in a page": /nodeIntegration(?:InSubFrames|InWorker)?\s*:\s*true/,
  "no context isolation": /contextIsolation\s*:\s*false/,
  "no sandbox": /sandbox\s*:\s*false|no-sandbox|enableSandbox\s*\(\s*false/,
  "the webview tag": /webviewTag\s*:\s*true/,
  "experimental features": /experimentalFeatures|enableBlinkFeatures|disable-web-security/,
  "the file scheme": /loadFile\s*\(|file:\/\//,
  "a page loaded from elsewhere": /loadURL\s*\(\s*["'`](?!app:\/\/main\/)/,
  // Allowed in one file, `SYSTEM_FILE`, and only for an address the handlers have checked (see its test).
  "the system's browser": /openExternal/,
};
const SYSTEM_FILE = join("main", "system.ts");
// The phone's shell, declared in types alone: its `openExternal` is the phone's to implement. The one
// call of it is the phone's handlers', in `PHONE_SYSTEM`.
const PHONE_HOST = join("main", "host.ts");
const PHONE_SYSTEM = join("main", "phone.ts");

test("the main process reads no variable and no argument, and weakens no layer", () => {
  assert.ok(MAIN.size >= 5, [...MAIN.keys()].join());
  assert.ok(MAIN.has(join("preload", "index.ts")), "the preload is scanned too");
  assert.ok(MAIN.has(join("main", "router.ts")), "the shared main files are scanned too");
  assert.ok(MAIN.has(join("link", "main.ts")), "the link is scanned too");
  // A file of one name in both folders would hide the other from every rule below.
  assert.equal(MAIN.size, sources(DESKTOP).size + sources(APP).size);
  for (const [file, text] of MAIN) {
    for (const [what, pattern] of Object.entries(FORBIDDEN)) {
      if ([SYSTEM_FILE, PHONE_HOST, PHONE_SYSTEM].includes(file) && what === "the system's browser")
        continue;
      assert.equal(pattern.test(text), false, `${file}: ${what}`);
    }
  }
});

test("the scan reads every folder of the main process, nested ones too", () => {
  const root = tempDirSync("pardner-test-main-scan-");
  for (const [path, text] of [
    ["main/app.ts", "export {};"],
    ["main/os/deep/keys.ts", "export const home = process.env.HOME;"],
    ["preload/index.ts", "export {};"],
    ["link/net/socket.ts", "export const mode = process.argv;"],
    ["build/pack.ts", "export const a = process.argv;"],
    ["pages/page.ts", "export const b = process.env.X;"],
    ["out/preload/index.ts", "export {};"],
    ["node_modules/x/index.ts", "export {};"],
    ["main/node_modules/x.ts", "export {};"],
  ] as const) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const scanned = sources(root);
  assert.deepEqual(
    [...scanned.keys()].sort(),
    ["link/net/socket.ts", "main/app.ts", "main/os/deep/keys.ts", "preload/index.ts"].map((p) =>
      p.split("/").join(sep),
    ),
  );
  const caught = [...scanned]
    .filter(([, text]) => Object.values(FORBIDDEN).some((pattern) => pattern.test(text)))
    .map(([path]) => path);
  assert.deepEqual(
    caught.sort(),
    ["link/net/socket.ts", "main/os/deep/keys.ts"].map((p) => p.split("/").join(sep)),
  );
});

test("the rules catch what they name", () => {
  const sample = (text: string) => Object.entries(FORBIDDEN).filter(([, p]) => p.test(text)).length;
  assert.equal(sample("const dir = process.env.PARDNER_DATA;"), 1);
  assert.equal(sample("new BrowserWindow({ webPreferences: { webSecurity: false } });"), 1);
  assert.equal(sample("{ nodeIntegration: true }"), 1);
  assert.equal(sample("{ sandbox: false }"), 1);
  assert.equal(sample('win.loadURL("https://example.com/")'), 1);
  assert.equal(sample('win.loadURL("app://main/")'), 0);
  assert.equal(sample("{ sandbox: true, contextIsolation: true, nodeIntegration: false }"), 0);
});

test("the product's entry starts the app with no option and exits when the start fails", () => {
  const entry = MAIN.get("main/index.ts") ?? "";
  assert.match(entry, /\bstart\(\)\s*\.catch\(/);
  assert.equal(/start\([^)]/.test(entry), false);
  // The rejection ends the process: a held lock with no window would make every relaunch quit.
  assert.match(entry.slice(entry.indexOf(".catch(")), /app\.exit\(1\)/);
  assert.equal(/\bvoid\s+start\b/.test(entry), false, "no start whose failure is dropped");
});

test("the window is sandboxed and isolated, with Node out of the page", () => {
  const window = MAIN.get("main/window.ts") ?? "";
  assert.match(window, /sandbox:\s*true/);
  assert.match(window, /contextIsolation:\s*true/);
  assert.match(window, /nodeIntegration:\s*false/);
  assert.match(
    window,
    /preload:\s*join\(import\.meta\.dirname, "\.\.", "out", "preload", "index\.cjs"\)/,
  );
});

test("the system's browser is reached in one place, with the address the link check returned", () => {
  const using = [...MAIN].filter(([, text]) => /openExternal/.test(text)).map(([file]) => file);
  assert.deepEqual(using.filter((file) => file !== PHONE_HOST).sort(), [PHONE_SYSTEM, SYSTEM_FILE]);
  assert.doesNotMatch(
    MAIN.get(PHONE_HOST) ?? "",
    /^(?!import type ).*\bfrom\s+["']|\bshell\b\s*\./m,
  );
  const system = MAIN.get(SYSTEM_FILE) ?? "";
  assert.equal([...system.matchAll(/openExternal/g)].length, 1);
  assert.match(system, /openInBrowser:\s*\(url\)\s*=>\s*shell\.openExternal\(url\)/);
  // The phone's shell is called once, by the seam the shared handler calls.
  const phone = MAIN.get(PHONE_SYSTEM) ?? "";
  assert.equal([...phone.matchAll(/openExternal/g)].length, 1);
  assert.match(phone, /const openInBrowser = [\s\S]{0,100}host\.system\.openExternal\(url,/);
  assert.match(phone, /systemHandlers\(\{[\s\S]{0,200}openInBrowser,\s*\}\)/);
  // The handler calls it with the parser's address, after the check that refuses the rest.
  const handlers = MAIN.get(join("main", "page-handlers.ts")) ?? "";
  assert.equal(
    [...handlers.matchAll(/openInBrowser/g)].length,
    2,
    "the seam's name and its one call",
  );
  assert.match(
    handlers,
    /const href = system\.checkedLink\(url\);\s*if \(href === undefined\) throw[^;]*;\s*await system\.openInBrowser\(href\);/,
  );
  // And the Mac gives it its parser.
  assert.match(
    MAIN.get(join("main", "handlers.ts")) ?? "",
    /systemHandlers\(\{[^}]*\bcheckedLink,\s*openInBrowser: \(url\) => system\.openInBrowser\(url\),\s*\}\)/,
  );
});

test("a window is made in one place, on the origin of its kind", () => {
  const made = [...MAIN].filter(([, text]) => /new\s+(?:BrowserWindow|BaseWindow)\s*\(/.test(text));
  assert.deepEqual(
    made.map(([file]) => file),
    [join("main", "window.ts")],
    "no second copy of the set-up",
  );
  const window = MAIN.get(join("main", "window.ts")) ?? "";
  assert.match(
    window,
    /const url = `\$\{WINDOWS\[kind\]\.origin\}\/`;\s*return \{ window, loaded: window\.loadURL\(url\) \}/,
  );
  assert.match(window, /backgroundThrottling: !hidden/);
  assert.match(window, /router\.add\(window\.webContents, kind, content\);/);
  assert.ok(
    window.indexOf("router.add(") < window.indexOf("loadURL(url)"),
    "registered before the page loads",
  );
});

test("the menu bar's panel is a frameless panel, never shown by its load and never throttled", () => {
  const window = MAIN.get("main/window.ts") ?? "";
  // No call of Electron's tells a window's type, so the option is read here.
  assert.match(window, /type: "panel" as const,\s*frame: false,/);
  assert.match(window, /backgroundThrottling: !hidden && kind !== "menu-panel"/);
  assert.match(window, /if \(!hidden && kind !== "menu-panel"\)/);
});

test("the settings that must come before ready come before it", () => {
  const app = MAIN.get("main/app.ts") ?? "";
  const ready = app.indexOf("app.whenReady()");
  assert.ok(ready > 0);
  for (const early of [
    'app.setPath("userData"',
    "requestSingleInstanceLock()",
    '"second-instance"',
    '"host-resolver-rules", "MAP * ^NOTFOUND"',
    "registerSchemesAsPrivileged",
  ]) {
    const at = app.indexOf(early);
    assert.ok(at > 0 && at < ready, `${early} is before ready`);
  }
  assert.ok(
    app.indexOf("web-contents-created") < ready,
    "every window's contents are locked from the first",
  );
});

test("a test run carries no update keys, so no run asks GitHub for an update", () => {
  const app = MAIN.get("main/app.ts") ?? "";
  assert.match(app, /const updateKeys = options\.updateKeys \?\? UPDATE_KEYS;/);
  assert.match(app, /keys: updateKeys,/);
  assert.equal(
    app.split("UPDATE_KEYS").length - 1,
    2,
    "the carried list is named at its import and at the fallback only",
  );
  assert.match(app, /if \(updateKeys\.length > 0\) void appUpdate\?\.check\(\);/);
  const entry = readFileSync(join(import.meta.dirname, "window", "entry.ts"), "utf8");
  assert.match(entry, /updateKeys: \[\],\n\s*\.\.\.run\.options/);
});

test("the data folder is named by the identifier, which the manifest holds", () => {
  const app = MAIN.get("main/app.ts") ?? "";
  assert.match(app, /join\(app\.getPath\("appData"\), manifest\.identifier\)/);
  const manifest = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8"));
  assert.equal(manifest.identifier, "io.github.duqaxxx.pardner.desktop.dev");
  assert.equal(manifest.main, "main/index.ts");
});

/** What each method of the preload's `host` calls on `ipcRenderer`: the verb, the literal channel and what follows it. */
type Calls = [verb: string, channel: string, rest: string][];

/**
 * The methods of the preload's object (two spaces in, `name: ...`), each with its `ipcRenderer`
 * calls, and every use of `ipcRenderer` that is not a call with a literal channel.
 */
function preloadMethods(source: string): { methods: Map<string, Calls>; stray: string[] } {
  const methods = new Map<string, Calls>();
  const stray: string[] = [];
  const [head = "", ...blocks] = source.split(/\n {2}(?=\w+: )/);
  for (const block of blocks) {
    const name = /^(\w+): /.exec(block)?.[1] ?? "";
    const calls = [...block.matchAll(/ipcRenderer\.(\w+)\("([\w:-]+)"(.{0,20})/g)].map(
      (m) => [m[1], m[2], m[3]] as Calls[number],
    );
    methods.set(name, calls);
    const uses = [...block.matchAll(/ipcRenderer\b/g)].length;
    if (uses !== calls.length) stray.push(name);
  }
  if (/ipcRenderer\.(?!\w+\()/.test(head)) stray.push("head");
  return { methods, stray };
}

/** Where `source` departs from the contract: a method missing or extra, a channel or a verb that is not the message's. */
function preloadAgainst(source: string): string[] {
  const { methods, stray } = preloadMethods(source);
  // For each method, the calls it makes in order: the verb, the channel, and how the call ends
  // (an `invoke` passes the argument only where the request takes one; an event is added and removed as `heard`).
  const wanted = new Map<string, [string, string, RegExp][]>();
  for (const [channel, request] of Object.entries(REQUESTS))
    wanted.set(request.as, [["invoke", channel, request.arg === null ? /^\)/ : /^, argument\)/]]);
  for (const [channel, method] of Object.entries(EVENT_METHODS))
    wanted.set(method, [
      ["on", channel, /^, heard\)/],
      ["off", channel, /^, heard\)/],
    ]);
  const found = stray.map(
    (name) => `${name}: ipcRenderer used outside a call with a literal channel`,
  );
  for (const name of methods.keys())
    if (!wanted.has(name)) found.push(`${name}: not a message of the contract`);
  for (const [name, calls] of wanted) {
    const has = methods.get(name);
    if (has === undefined) found.push(`${name}: missing`);
    else if (
      has.length !== calls.length ||
      !calls.every(
        ([verb, channel, end], i) =>
          has[i]?.[0] === verb && has[i]?.[1] === channel && end.test(has[i]?.[2] ?? ""),
      )
    )
      found.push(`${name}: calls ${JSON.stringify(has)}`);
  }
  return found;
}

test("the preload has one method for each message of the contract, each with its own channel", () => {
  const source = blank(readFileSync(join(DESKTOP, "preload", "index.ts"), "utf8"), {
    keepText: true,
  });
  assert.deepEqual(preloadAgainst(source), []);
  const { methods } = preloadMethods(source);
  assert.equal(methods.size, Object.keys(REQUESTS).length + Object.keys(EVENT_METHODS).length);
  assert.equal(/webUtils|require\(/.test(source), false);
  // Nothing of Electron reaches the page: one object under one name, and no unsubscribe returns the ipc.
  assert.equal([...source.matchAll(/exposeInMainWorld\(/g)].length, 1);
  assert.match(source, /exposeInMainWorld\("host", host\)/);
  assert.equal(
    [...source.matchAll(/return \(\) => void ipcRenderer\.off\(/g)].length,
    Object.keys(EVENT_METHODS).length,
  );
});

test("the preload check catches each way the preload can depart from the contract", () => {
  const good = readFileSync(join(DESKTOP, "preload", "index.ts"), "utf8");
  const found = (from: string | RegExp, to: string) => {
    const changed = good.replace(from, to);
    assert.notEqual(changed, good, String(from));
    return preloadAgainst(blank(changed, { keepText: true })).join("\n");
  };
  const info = 'appInfo: () => ipcRenderer.invoke("app:info"),';
  assert.match(found('invoke("app:info")', 'invoke("app:infos")'), /^appInfo: calls/);
  assert.match(found('invoke("app:info")', 'invoke("app:info", 1)'), /^appInfo: calls/);
  assert.match(found(info, ""), /^appInfo: missing/);
  assert.match(
    found(info, `${info}\n  extra: (name) => ipcRenderer.invoke(name),`),
    /extra: .*literal/,
  );
  assert.match(
    found(info, `${info}\n  other: () => ipcRenderer.invoke("app:info"),`),
    /other: not a message/,
  );
  assert.match(
    found('ipcRenderer.on("link:phase"', 'ipcRenderer.on("link:light"'),
    /^onPhase: calls/,
  );
  assert.match(
    found('ipcRenderer.off("link:phase"', 'ipcRenderer.removeAllListeners("link:phase"'),
    /^onPhase: calls/,
  );
  assert.match(found('"pairing:set-up", argument', '"pairing:set-up"'), /^setUp: calls/);
  assert.match(
    found("const host: HostApi = {", "const host: HostApi = {\n  raw: ipcRenderer,"),
    /raw: /,
  );
});

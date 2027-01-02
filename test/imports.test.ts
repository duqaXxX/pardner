/**
 * The dependency rule of the layers, read off the imports, written by layer so that it holds for a
 * module that does not exist yet. A module is a directory under `src/agent/`, `src/chat/` or
 * `src/code-host/`. The core imports no module; a module imports no other module; only `daemon.ts`
 * imports `registry.ts`, which is the one file outside a module that imports one; only `main.ts`
 * imports `daemon.ts`, and nothing imports `main.ts`; a package is imported only by the module
 * (or the host layer) that lists it in `LIBRARIES`. The host layer (`src/host/`: the machine the daemon is installed
 * on) imports none of the layers, and none of them imports it: the entry files above the layers
 * do. The code host layer (`src/code-host/`) imports none of the others either: the core and the
 * chat seam ask its contract. The notification composer (`src/notification/`) imports its own files, `text.ts` and
 * `values.ts` alone, and the types of the protocol's push note, so that it runs on any JavaScript host. The apps'
 * folders have a rule of their own (`appRefusal`), and so do the app's link (`app/link/`,
 * P1 design 2.1: `linkRefusal`) and the Mac's process under it (`desktop/link-node/`: `linkNodeRefusal`).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import { test } from "node:test";
import { blank } from "./support/source-scan.ts";

const ROOT = join(import.meta.dirname, "..");
const SRC = join(ROOT, "src");

/**
 * The packages each module imports, as the start of a specifier. This is the one table that is
 * per module by nature: a new module adds its line, and an import of a package no line lists is
 * refused.
 */
export const LIBRARIES: Readonly<Record<string, readonly string[]>> = {
  // `zod` is what the SDK's `tool()` takes an input shape in (`daemon-tools.ts`).
  "agent/claude": ["@anthropic-ai/claude-agent-sdk", "zod"],
};

const AGENT_SDK = "@anthropic-ai/claude-agent-sdk";

// A static import or re-export, or a call of `import(` or `require(` whose specifier is a plain
// string or a template with nothing in it.
const IMPORT =
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s+)?["']([^"']+)["']|(?<![.\w$])(?:import|require)\s*\(\s*(?:["']([^"']+)["']|`([^`$]+)`)\s*\)/g;

/** The module specifiers a source text imports, re-exports or loads. */
export function imported(source: string): string[] {
  return [...source.matchAll(IMPORT)].map((match) => (match[1] ?? match[2] ?? match[3]) as string);
}

const LOADER_CALL = /(?<![.\w$])(?:import|require)\s*\(/g;
const LITERAL_ARGUMENT = /^\s*(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`$\\]*`)\s*\)/;

/**
 * What a source text does that the scan cannot read: a call of `import(` or `require(` whose
 * specifier is not a literal, and `createRequire` anywhere. Comments are exempt.
 */
export function unreadable(source: string): string[] {
  const code = blank(source, { keepText: true });
  const found: string[] = [];
  for (const call of code.matchAll(LOADER_CALL)) {
    const rest = code.slice((call.index ?? 0) + call[0].length);
    if (!LITERAL_ARGUMENT.test(rest))
      found.push(`${call[0].trim()}...: the specifier is not a literal`);
  }
  if (/\bcreateRequire\b/.test(code)) found.push("createRequire loads what the scan cannot read");
  return found;
}

function sources(directory: string, named: RegExp = /\.ts$/): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    // A build's output and the installed packages are no sources.
    if (entry.isDirectory())
      return entry.name === "out" || entry.name === "node_modules" ? [] : sources(path, named);
    return named.test(entry.name) ? [path] : [];
  });
}

/** The module a path under `src/` belongs to (`agent/claude`), or null for any other file. */
function moduleOf(path: string): string | null {
  return /^((?:agent|chat|code-host)\/[^/]+)\//.exec(path)?.[1] ?? null;
}

/** `file`, a path under `src/` with forward slashes, may import `specifier`: null, or why not. */
export function refusal(file: string, specifier: string): string | null {
  const own = moduleOf(file);
  if (!specifier.startsWith(".")) {
    if (file.startsWith("protocol/")) return "the protocol package imports its own files alone";
    if (file.startsWith("notification/")) {
      return "the notification composer imports its own files, src/text.ts and src/values.ts alone";
    }
    if (file.startsWith("platform-js/")) {
      return "the platform's composition imports its own files and the protocol package alone";
    }
    if (file.startsWith("platform-node/")) {
      return ["node:crypto", "node:fs", "node:path"].includes(specifier)
        ? null
        : "platform-node imports node:crypto, node:fs and node:path alone";
    }
    if (file.startsWith("relay-link/")) {
      return specifier === "node:tls" ? null : "relay-link imports node:tls alone";
    }
    if (specifier.startsWith("node:")) return null;
    const owner = own ?? (file.startsWith("host/") ? "host" : null);
    const listed =
      owner !== null && (LIBRARIES[owner] ?? []).some((name) => specifier.startsWith(name));
    return listed ? null : "a package is imported only by the module that lists it in LIBRARIES";
  }
  const target = posix.normalize(posix.join(posix.dirname(file), specifier));
  if (file.startsWith("protocol/") && !target.startsWith("protocol/")) {
    return "the protocol package imports its own files alone";
  }
  if (file.startsWith("platform-js/") && !/^(protocol|platform-js)\//.test(target)) {
    return "the platform's composition imports its own files and the protocol package alone";
  }
  if (
    file.startsWith("platform-node/") &&
    !/^(protocol|platform-js|platform-node)\//.test(target)
  ) {
    return "platform-node imports its own files, the composition and the protocol package alone";
  }
  if (file.startsWith("relay-link/") && !/^(relay-link|protocol)\//.test(target)) {
    return "relay-link imports its own files and the protocol package alone";
  }
  if (
    file.startsWith("relay/") &&
    !/^((relay|protocol|platform-node)\/|(requires|semver)\.ts$)/.test(target)
  ) {
    return "the relay imports its own files, the protocol package, its platform and what a release declares alone";
  }
  // It runs in the bot, in the page and in an iPhone extension's JavaScriptCore (push design 4).
  if (file.startsWith("notification/") && !/^(notification\/|(text|values)\.ts$)/.test(target)) {
    return "the notification composer imports its own files, src/text.ts and src/values.ts alone";
  }
  if (target.startsWith("relay/") && !file.startsWith("relay/")) {
    return "nothing outside the relay imports it";
  }
  if (
    /^(agent|chat|code-host|core|host)\//.test(file) &&
    !file.startsWith("chat/relay/") &&
    /^(protocol|platform-js|platform-node|relay-link)\//.test(target)
  ) {
    return "the layers and the seams import neither the protocol package, its platform nor the dial";
  }
  const there = moduleOf(target);
  if (there !== null && there !== own && file !== "registry.ts") {
    return "a module is imported by itself and by the registry alone";
  }
  if (target === "registry.ts" && file !== "daemon.ts") {
    return "only daemon.ts imports the registry";
  }
  if (target === "daemon.ts" && file !== "main.ts") return "only main.ts imports daemon.ts";
  if (target === "main.ts") return "nothing imports main.ts";
  if (file.startsWith("agent/") && /^(chat|code-host|core)\//.test(target)) {
    return "the agent module imports neither the chat module, a code host nor the core";
  }
  if (file.startsWith("code-host/") && /^(agent|chat|core|host)\//.test(target)) {
    return "a code host imports neither the other layers nor the core";
  }
  if (file.startsWith("host/") && /^(agent|chat|code-host|core)\//.test(target)) {
    return "the host layer imports no module, no seam and nothing of the core";
  }
  if (/^(agent|chat|core)\//.test(file) && target.startsWith("host/")) {
    return "the host layer is imported by the entry files alone";
  }
  if (/^(agent|chat)\/seam\.ts$/.test(file) && target.startsWith("core/")) {
    return "a seam imports nothing of the core";
  }
  if (file.startsWith("chat/") && target.startsWith("core/") && target !== "core/port.ts") {
    return "a chat provider imports the core's port, and nothing else of the core";
  }
  return null;
}

// What the link may import of the repository, beside its own files (P1 design 2.1): the contract with
// the pages and the main process, the pure helpers of `app/`, what a search reads and matches a message with, the folders of `src/` the app shares with
// the bot and runs on any JavaScript host, and `src/values.ts`, `src/serial.ts` and
// `src/relay-address.ts`, which import nothing and which any layer may use.
const LINK_MAY =
  /^(app\/link\/|app\/(codec|host-interface|link-wire|message-content|pages\/shared\/(match|reading\/message)|push\/(entry|open)|recovery-text|same-value|shown-names|utf8)\.ts$|src\/(notification|protocol|platform-js)\/|src\/(relay-address|serial|values)\.ts$)/;

/** `file`, a path under `app/link/` from the repository's root, may import `specifier`: null, or why not. */
export function linkRefusal(file: string, specifier: string): string | null {
  // The phone runs it in JavaScriptCore: what a machine gives comes through its `LinkHost`.
  if (!specifier.startsWith(".")) return "the link imports no node: built-in and no package";
  const target = posix.normalize(posix.join(posix.dirname(file), specifier));
  return LINK_MAY.test(target)
    ? null
    : "the link imports its own files, the contract, the pure helpers, the shared folders of src, src/relay-address.ts, src/serial.ts and src/values.ts alone";
}

// The link's process on the Mac (`desktop/link-node/`) is Node under the link and nothing of
// Electron: its entry reads `process.parentPort` alone.
const LINK_NODE_MAY =
  /^(desktop\/link-node\/|app\/link\/|src\/(protocol|platform-js|platform-node|relay-link)\/)/;

/** `file`, a path under `desktop/link-node/` from the repository's root, may import `specifier`: null, or why not. */
export function linkNodeRefusal(file: string, specifier: string): string | null {
  if (specifier.startsWith("node:")) return null;
  if (!specifier.startsWith(".")) return "the link's process imports no package";
  const target = posix.normalize(posix.join(posix.dirname(file), specifier));
  return LINK_NODE_MAY.test(target)
    ? null
    : "the link's process imports its own files, the link and the shared folders of src alone";
}

// `app/` is what the desktop app and the iPhone app (`ios/`) share (iPhone app design, M1): it knows
// neither of them nor Node, and they do not know each other.
/** `file`, a path under `app/`, `desktop/` or `ios/` from the repository's root, may import `specifier`: null, or why not. */
export function appRefusal(file: string, specifier: string): string | null {
  const own = file.split("/")[0];
  if (!specifier.startsWith(".")) {
    return own === "app" && /^(electron(\/|$)|node:)/.test(specifier)
      ? "app/ imports no electron and no node: built-in"
      : null;
  }
  const target = posix.normalize(posix.join(posix.dirname(file), specifier));
  if (own === "app" && /^src\/(platform-node|relay-link)\//.test(target)) {
    return "app/ imports nothing of src that needs Node";
  }
  const there = target.split("/")[0];
  if (own === "app" && (there === "desktop" || there === "ios")) {
    return "app/ imports neither desktop/ nor ios/";
  }
  if ((own === "desktop" && there === "ios") || (own === "ios" && there === "desktop")) {
    return "desktop/ and ios/ do not import each other";
  }
  return null;
}

test("the scan reads every form of import", () => {
  const source = [
    'import a from "one";',
    'import type { B } from "two";',
    'import { c,\n  d } from "three";',
    'import "four";',
    'export { e } from "five";',
    'export * from "six";',
    'const f = await import("seven");',
    'const g = require("eight");',
    "const h = await import(`nine`);",
    'const text = "import nothing";',
  ].join("\n");
  assert.deepEqual(imported(source), [
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
  ]);
});

test("the scan fails on a load whose specifier it cannot read", () => {
  assert.deepEqual(unreadable('const a = await import("./one.ts"); const b = require(`two`);'), []);
  assert.equal(unreadable("const a = await import(name);").length, 1);
  // A template with an expression in it is no literal.
  assert.equal(unreadable(["const a = await import(`../$", "{name}.ts`);"].join("")).length, 1);
  assert.equal(unreadable('const a = await import("./" + name);').length, 1);
  assert.equal(unreadable("const a = require(path);").length, 1);
  assert.equal(unreadable('import { createRequire } from "node:module";').length, 1);
  assert.equal(unreadable("const load = createRequire(import.meta.url);").length, 1);
  // A comment may name them; a method of another name or a type is no load.
  assert.deepEqual(unreadable("// import(name) and createRequire\nconst a = x.import(name);"), []);
  assert.deepEqual(unreadable("const a = reimport(name) + importance(1);"), []);
});

test("the rule refuses a library outside the module that lists it", () => {
  assert.ok(refusal("core/sessions.ts", AGENT_SDK));
  assert.ok(refusal("core/sessions.ts", "discord.js"));
  assert.ok(refusal("chat/relay/app.ts", AGENT_SDK));
  assert.ok(refusal("agent/claude/session.ts", "discord.js"));
  assert.ok(refusal("daemon.ts", `${AGENT_SDK}/sdk-tools`));
  assert.ok(refusal("agent/seam.ts", AGENT_SDK));
});

test("the rule refuses a package of a module that has no line in the table", () => {
  assert.ok(refusal("agent/codex/session.ts", "@openai/codex-sdk"));
  assert.ok(refusal("chat/discord/thread.ts", "discord.js"));
  assert.ok(refusal("chat/relay/app.ts", "discord.js"));
  assert.ok(refusal("core/state.ts", "left-pad"));
});

test("the rule lets a module import its own library, and any file a built-in", () => {
  assert.equal(refusal("agent/claude/session.ts", AGENT_SDK), null);
  assert.equal(refusal("agent/claude/session.ts", `${AGENT_SDK}/sdk-tools`), null);
  assert.ok(refusal("host/prompter.ts", "left-pad"));
  assert.ok(refusal("core/wizard.ts", "left-pad"));
  assert.equal(refusal("core/state.ts", "node:fs"), null);
  assert.equal(refusal("daemon.ts", "node:path"), null);
});

test("the core imports no module, whichever it is", () => {
  assert.ok(refusal("core/sessions/session.ts", "../../agent/claude/session.ts"));
  assert.ok(refusal("core/sessions/session.ts", "../../agent/codex/session.ts"));
  assert.ok(refusal("core/reply/renderer.ts", "../../chat/relay/reply/sinks.ts"));
  assert.ok(refusal("core/sessions/session.ts", "../../chat/discord/thread.ts"));
});

test("a module imports no other module, of its layer or of the other", () => {
  assert.ok(refusal("agent/codex/session.ts", "../claude/trust.ts"));
  assert.ok(refusal("chat/discord/thread.ts", "../pardner/reply/sinks.ts"));
  assert.ok(refusal("chat/discord/thread.ts", "../../agent/codex/session.ts"));
  assert.ok(refusal("chat/relay/app.ts", "../../agent/claude/session.ts"));
  assert.ok(refusal("agent/claude/session.ts", "../../chat/relay/thread.ts"));
  assert.ok(refusal("agent/seam.ts", "./claude/session.ts"));
  assert.ok(refusal("daemon.ts", "./agent/claude/backend.ts"));
});

test("the host layer and the other layers do not import each other", () => {
  assert.ok(refusal("host/program.ts", "../core/config.ts"));
  assert.ok(refusal("host/service/launchd.ts", "../../agent/seam.ts"));
  assert.ok(refusal("host/program.ts", "../chat/relay/module.ts"));
  assert.ok(refusal("core/flows/words.ts", "../../host/program.ts"));
  assert.ok(refusal("chat/relay/home.ts", "../../host/program.ts"));
  assert.ok(refusal("agent/claude/session.ts", "../../host/program.ts"));
  assert.ok(refusal("host/program.ts", "left-pad"));
  assert.equal(refusal("cli.ts", "./host/program.ts"), null);
  assert.equal(refusal("daemon.ts", "./host/program.ts"), null);
  assert.equal(refusal("host/service/launchd.ts", "../program.ts"), null);
  assert.equal(refusal("host/program.ts", "node:fs"), null);
  // The version file is above the layers: any of them may read it.
  assert.equal(refusal("host/service/launchd.ts", "../../version.ts"), null);
});

test("only daemon.ts imports the registry, only main.ts imports daemon.ts, nothing imports main.ts", () => {
  assert.ok(refusal("core/sessions/session.ts", "../../registry.ts"));
  assert.ok(refusal("chat/relay/thread.ts", "../../registry.ts"));
  assert.ok(refusal("agent/claude/session.ts", "../../registry.ts"));
  assert.ok(refusal("core/sessions/session.ts", "../../main.ts"));
  assert.ok(refusal("registry.ts", "./main.ts"));
  assert.ok(refusal("main.ts", "./registry.ts"));
  assert.ok(refusal("cli.ts", "./daemon.ts"));
  assert.ok(refusal("registry.ts", "./daemon.ts"));
  assert.equal(refusal("main.ts", "./daemon.ts"), null);
  assert.equal(refusal("main.ts", "./node-version.ts"), null);
  assert.ok(refusal("chat/relay/module.ts", "../../main.ts"));
  assert.equal(refusal("daemon.ts", "./registry.ts"), null);
});

test("the registry imports the modules, and a module its own files and the seams", () => {
  assert.equal(refusal("registry.ts", "./agent/claude/module.ts"), null);
  assert.equal(refusal("registry.ts", "./chat/relay/module.ts"), null);
  assert.equal(refusal("registry.ts", "./agent/codex/module.ts"), null);
  assert.equal(refusal("agent/claude/session.ts", "./translate.ts"), null);
  assert.equal(refusal("chat/relay/app/requests.ts", "../reply/errors.ts"), null);
  assert.equal(refusal("core/sessions.ts", "../agent/seam.ts"), null);
  assert.equal(refusal("core/sessions.ts", "../chat/seam.ts"), null);
  assert.equal(refusal("chat/relay/requests.ts", "../../agent/seam.ts"), null);
  assert.equal(refusal("chat/discord/thread.ts", "../../agent/seam.ts"), null);
  assert.equal(refusal("chat/relay/app.ts", "../../core/port.ts"), null);
});

test("the agent module, the seams and a chat provider keep to what they may import of the core", () => {
  assert.ok(refusal("agent/claude/session.ts", "../../core/state.ts"));
  assert.ok(refusal("agent/codex/session.ts", "../../chat/seam.ts"));
  assert.ok(refusal("chat/relay/app.ts", "../../core/state.ts"));
  assert.ok(refusal("chat/discord/thread.ts", "../../core/state.ts"));
  assert.ok(refusal("chat/relay/home.ts", "../../core/port/updates.ts"));
  assert.ok(refusal("chat/seam.ts", "../core/port.ts"));
});

test("the protocol package imports its own files, and no built-in", () => {
  assert.equal(refusal("protocol/vectors.ts", "./platform.ts"), null);
  assert.ok(refusal("protocol/vectors.ts", "node:crypto"));
  assert.ok(refusal("protocol/vectors.ts", "left-pad"));
  assert.ok(refusal("protocol/vectors.ts", "../core/state.ts"));
  assert.ok(refusal("protocol/vectors.ts", "../platform-node/platform.ts"));
});

test("the notification composer imports its own files, src/text.ts and src/values.ts alone", () => {
  const note = (specifier: string) => refusal("notification/notes.ts", specifier);
  for (const allowed of ["./request-detail.ts", "../text.ts", "../values.ts"])
    assert.equal(note(allowed), null, allowed);
  for (const refused of [
    "node:crypto",
    "left-pad",
    "../log.ts",
    "../protocol/bytes.ts",
    "../protocol/push.ts",
    "../core/texts.ts",
    "../agent/seam.ts",
    "../../app/composer-rules.ts",
    "../../app/pages/shared/reading/ids.ts",
  ])
    assert.ok(note(refused), refused);
});

test("the platform on Node imports node:crypto and the package, nothing else", () => {
  assert.equal(refusal("platform-node/primitives.ts", "node:crypto"), null);
  assert.equal(refusal("platform-node/platform.ts", "./primitives.ts"), null);
  assert.equal(refusal("platform-node/platform.ts", "../protocol/platform.ts"), null);
  assert.equal(refusal("platform-node/key-file.ts", "node:fs"), null);
  assert.ok(refusal("platform-node/platform.ts", "node:net"));
  assert.ok(refusal("platform-node/platform.ts", "left-pad"));
  assert.ok(refusal("platform-node/platform.ts", "../core/state.ts"));
});

test("the platform's composition imports its own files and the protocol package alone", () => {
  assert.equal(refusal("platform-js/platform.ts", "./hpke.ts"), null);
  assert.equal(refusal("platform-js/platform.ts", "../protocol/bytes.ts"), null);
  for (const refused of [
    "node:crypto",
    "node:fs",
    "left-pad",
    "../platform-node/primitives.ts",
    "../relay-link/tls.ts",
    "../values.ts",
  ])
    assert.ok(refusal("platform-js/platform.ts", refused), refused);
  assert.equal(refusal("platform-node/platform.ts", "../platform-js/platform.ts"), null);
  assert.equal(refusal("chat/relay/store.ts", "../../platform-js/key-files.ts"), null);
  assert.ok(refusal("protocol/vectors.ts", "../platform-js/platform.ts"));
  assert.ok(refusal("relay/directory.ts", "../platform-js/platform.ts"));
  assert.ok(refusal("relay-link/tls.ts", "../platform-js/platform.ts"));
  assert.ok(refusal("core/state.ts", "../platform-js/platform.ts"));
});

test("the relay chat module imports the protocol and its platform, and no other module does", () => {
  assert.equal(refusal("chat/relay/pairing.ts", "../../protocol/bytes.ts"), null);
  assert.equal(refusal("chat/relay/pairing.ts", "../../platform-node/platform.ts"), null);
  assert.ok(refusal("chat/discord/module.ts", "../../protocol/bytes.ts"));
  assert.ok(refusal("core/state.ts", "../platform-node/platform.ts"));
});

test("the relay imports its own files, the protocol package, its platform, the two files that read what a release declares and node: built-ins", () => {
  assert.equal(refusal("relay/version.ts", "../requires.ts"), null);
  assert.equal(refusal("relay/version.ts", "../semver.ts"), null);
  assert.ok(refusal("relay/version.ts", "../values.ts"));
  assert.ok(refusal("relay/version.ts", "../version.ts"));
  assert.ok(refusal("relay/version.ts", "../requires/other.ts"));
  assert.equal(refusal("relay/journal.ts", "./round.ts"), null);
  assert.equal(refusal("relay/journal.ts", "../protocol/proofs.ts"), null);
  assert.equal(refusal("relay/directory.ts", "../platform-node/platform.ts"), null);
  assert.equal(refusal("relay/directory.ts", "node:fs"), null);
  assert.ok(refusal("relay/journal.ts", "left-pad"));
  assert.ok(refusal("relay/journal.ts", "../core/lock.ts"));
  assert.ok(refusal("relay/journal.ts", "../log.ts"));
  assert.ok(refusal("relay/journal.ts", "../chat/seam.ts"));
});

test("nothing outside the relay imports it", () => {
  for (const file of ["core/state.ts", "agent/seam.ts", "chat/seam.ts", "host/program.ts"]) {
    assert.ok(refusal(file, "../relay/journal.ts"), file);
  }
  assert.ok(refusal("daemon.ts", "./relay/journal.ts"));
  assert.ok(refusal("protocol/ids.ts", "../relay/journal.ts"));
  assert.ok(refusal("platform-node/platform.ts", "../relay/journal.ts"));
});

test("the layers and the seams import neither the protocol package nor its platform", () => {
  assert.ok(refusal("core/sessions.ts", "../protocol/platform.ts"));
  assert.ok(refusal("core/sessions.ts", "../platform-node/platform.ts"));
  assert.ok(refusal("agent/seam.ts", "../protocol/platform.ts"));
  assert.ok(refusal("chat/seam.ts", "../protocol/platform.ts"));
  assert.ok(refusal("chat/discord/app.ts", "../../protocol/platform.ts"));
  assert.ok(refusal("host/program.ts", "../protocol/platform.ts"));
});

test("the shared dial imports node:tls and the protocol; the relay chat imports it, and the other layers, the seams, the relay server and the protocol package do not", () => {
  assert.equal(refusal("relay-link/tls.ts", "node:tls"), null);
  assert.equal(refusal("relay-link/tls.ts", "../protocol/labels.ts"), null);
  assert.equal(refusal("chat/relay/connection.ts", "../../relay-link/tls.ts"), null);
  assert.ok(refusal("relay-link/tls.ts", "node:crypto"));
  assert.ok(refusal("relay-link/tls.ts", "node:fs"));
  assert.ok(refusal("relay-link/tls.ts", "left-pad"));
  assert.ok(refusal("relay-link/tls.ts", "../chat/relay/pairing.ts"));
  assert.ok(refusal("relay-link/tls.ts", "../platform-node/platform.ts"));
  for (const file of ["core/state.ts", "agent/seam.ts", "chat/seam.ts", "host/program.ts"]) {
    assert.ok(refusal(file, "../relay-link/tls.ts"), file);
  }
  assert.ok(refusal("chat/discord/app.ts", "../../relay-link/tls.ts"));
  assert.ok(refusal("relay/journal.ts", "../relay-link/tls.ts"));
  assert.ok(refusal("protocol/ids.ts", "../relay-link/tls.ts"));
});

test("the app's link imports its own files, the contract, the pure helpers, the protocol, its platform, the notification composer and the shared values alone", () => {
  const link = (specifier: string) => linkRefusal("app/link/connection.ts", specifier);
  for (const allowed of [
    "./log.ts",
    "../host-interface.ts",
    "../link-wire.ts",
    "../recovery-text.ts",
    "../codec.ts",
    "../utf8.ts",
    "../message-content.ts",
    "../shown-names.ts",
    "../push/entry.ts",
    "../push/open.ts",
    "../pages/shared/match.ts",
    "../pages/shared/reading/message.ts",
    "../../src/notification/note-id.ts",
    "../../src/protocol/shape.ts",
    "../../src/protocol/index.ts",
    "../../src/platform-js/key-store.ts",
    "../../src/values.ts",
    "../../src/serial.ts",
    "../../src/relay-address.ts",
  ])
    assert.equal(link(allowed), null, allowed);
  for (const refused of [
    "electron",
    "react",
    "left-pad",
    "node:tls",
    "node:fs",
    "../../src/platform-node/platform.ts",
    "../../src/relay-link/tls.ts",
    "../../desktop/link-node/host.ts",
    "../main/router.ts",
    "../../desktop/main/app.ts",
    "../../desktop/preload/index.ts",
    "../pages/shared/reading/index.ts",
    "../pages/shell/search/model.ts",
    "../../src/chat/relay/connection.ts",
    "../../src/relay/journal.ts",
    "../../src/core/state.ts",
    "../../src/values.ts.bak",
    "../../test/support/temp.ts",
  ])
    assert.ok(link(refused), refused);
});

test("every file of the app's link keeps its rule and loads nothing the scan cannot read", () => {
  const files = sources(join(ROOT, "app", "link"));
  assert.ok(files.length > 5);
  const broken: string[] = [];
  const loading: string[] = [];
  for (const path of files) {
    const file = relative(ROOT, path).split(sep).join("/");
    const source = readFileSync(path, "utf8");
    for (const specifier of imported(source)) {
      const why = linkRefusal(file, specifier);
      if (why !== null) broken.push(`${file} imports ${specifier}: ${why}`);
    }
    if (unreadable(source).length > 0) loading.push(file);
  }
  assert.deepEqual(broken, []);
  assert.deepEqual(loading, []);
});

test("the link's process on the Mac imports node: built-ins, its own files, the link and the shared folders of src alone", () => {
  const link = (specifier: string) => linkNodeRefusal("desktop/link-node/host.ts", specifier);
  for (const allowed of [
    "node:fs",
    "node:module",
    "./disk.ts",
    "../../app/link/main.ts",
    "../../src/protocol/index.ts",
    "../../src/platform-js/key-files.ts",
    "../../src/platform-node/primitives.ts",
    "../../src/relay-link/tls.ts",
  ])
    assert.equal(link(allowed), null, allowed);
  for (const refused of [
    "electron",
    "electron/main",
    "left-pad",
    "fs",
    "../main/app.ts",
    "../package.json",
    "../../app/main/router.ts",
    "../../app/codec.ts",
    "../../src/values.ts",
    "../../src/core/state.ts",
    "../../src/chat/relay/connection.ts",
    "../../src/relay/journal.ts",
    "../../test/support/temp.ts",
  ])
    assert.ok(link(refused), refused);
});

test("every file of the link's process keeps its rule, and the enclave alone loads what the scan cannot read", () => {
  const files = sources(join(ROOT, "desktop", "link-node"));
  assert.ok(files.length > 5);
  const broken: string[] = [];
  const loading: string[] = [];
  for (const path of files) {
    const file = relative(ROOT, path).split(sep).join("/");
    const source = readFileSync(path, "utf8");
    for (const specifier of imported(source)) {
      const why = linkNodeRefusal(file, specifier);
      if (why !== null) broken.push(`${file} imports ${specifier}: ${why}`);
    }
    if (unreadable(source).length > 0) loading.push(file);
  }
  assert.deepEqual(broken, []);
  // The addon: `createRequire` of a path no import names.
  assert.deepEqual(loading, ["desktop/link-node/enclave.ts"]);
});

test("app/ imports neither app's own folder, electron nor Node, and desktop/ and ios/ not each other", () => {
  const router = (specifier: string) => appRefusal("app/main/router.ts", specifier);
  for (const refused of [
    "electron",
    "electron/main",
    "../../desktop/main/handlers.ts",
    "../../desktop",
    "../../ios/shell.ts",
    "node:path",
    "../../src/platform-node/primitives.ts",
    "../../src/relay-link/tls.ts",
  ])
    assert.ok(router(refused), refused);
  assert.ok(appRefusal("app/host-interface.ts", "../desktop/main/files.ts"));
  for (const allowed of [
    "react",
    "electronics",
    "./link-client.ts",
    "../host-interface.ts",
    "../../src/values.ts",
  ])
    assert.equal(router(allowed), null, allowed);
  assert.ok(appRefusal("desktop/main/app.ts", "../../ios/shell.ts"));
  assert.ok(appRefusal("ios/build.ts", "../desktop/build/pack.ts"));
  assert.equal(appRefusal("desktop/main/app.ts", "electron"), null);
  assert.equal(appRefusal("desktop/main/app.ts", "../../app/main/router.ts"), null);
  assert.equal(appRefusal("ios/build.ts", "../app/utf8.ts"), null);
});

test("every file of app/, desktop/ and ios/ keeps the rule between them", () => {
  const folders = ["app", "desktop", "ios"];
  const broken: string[] = [];
  const loading: string[] = [];
  const scanned = new Map<string, number>();
  for (const folder of folders) {
    const files = sources(join(ROOT, folder), /\.tsx?$/);
    scanned.set(folder, files.length);
    for (const path of files) {
      const file = relative(ROOT, path).split(sep).join("/");
      const source = readFileSync(path, "utf8");
      for (const specifier of imported(source)) {
        const why = appRefusal(file, specifier);
        if (why !== null) broken.push(`${file} imports ${specifier}: ${why}`);
      }
      if (folder === "app" && unreadable(source).length > 0) loading.push(file);
    }
  }
  assert.ok((scanned.get("app") ?? 0) > 100, `app/: ${scanned.get("app")} files`);
  assert.ok((scanned.get("desktop") ?? 0) > 20, `desktop/: ${scanned.get("desktop")} files`);
  assert.deepEqual(broken, []);
  // Anything here could load what the scan cannot read.
  assert.deepEqual(loading, []);
});

test("every source file keeps the dependency rule", () => {
  const files = sources(SRC);
  assert.ok(files.length > 0);
  const broken: string[] = [];
  for (const path of files) {
    const file = relative(SRC, path).split(sep).join("/");
    const source = readFileSync(path, "utf8");
    for (const specifier of imported(source)) {
      const why = refusal(file, specifier);
      if (why !== null) broken.push(`${file} imports ${specifier}: ${why}`);
    }
    for (const why of unreadable(source)) broken.push(`${file}: ${why}`);
  }
  assert.deepEqual(broken, []);
});

test("a relative import names its file with the .ts extension", () => {
  // Node runs the sources as they are, and resolves no extension by itself.
  const bare: string[] = [];
  for (const path of [...sources(SRC), ...sources(dirname(import.meta.filename))]) {
    for (const specifier of imported(readFileSync(path, "utf8"))) {
      if (specifier.startsWith(".") && !/\.(ts|json)$/.test(specifier)) {
        bare.push(`${relative(SRC, path)}: ${specifier}`);
      }
    }
  }
  assert.deepEqual(bare, []);
});

test("a code host is imported by the registry alone, and its layer imports none of the others", () => {
  assert.equal(refusal("registry.ts", "./code-host/github/module.ts"), null);
  assert.equal(refusal("code-host/github/module.ts", "../seam.ts"), null);
  assert.equal(refusal("core/flows/host-panel.ts", "../../code-host/seam.ts"), null);
  assert.equal(refusal("chat/seam.ts", "../code-host/seam.ts"), null);
  assert.ok(refusal("core/flows/host-panel.ts", "../../code-host/github/module.ts"));
  assert.ok(refusal("daemon.ts", "./code-host/github/module.ts"));
  assert.ok(refusal("chat/relay/outbox.ts", "../../code-host/github/texts.ts"));
  assert.ok(refusal("code-host/gitlab/module.ts", "../github/gh.ts"));
  for (const target of [
    "../../core/flows/host-panel.ts",
    "../../chat/seam.ts",
    "../../agent/seam.ts",
    "../../host/program.ts",
    "../../protocol/platform.ts",
  ]) {
    assert.ok(refusal("code-host/github/item.ts", target), target);
  }
  assert.ok(refusal("code-host/seam.ts", "../core/port.ts"));
  assert.ok(refusal("agent/claude/session.ts", "../../code-host/seam.ts"));
  assert.ok(refusal("host/program.ts", "../code-host/seam.ts"));
});

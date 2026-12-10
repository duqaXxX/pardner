/**
 * The Files panel's rules (`FilesList`, `FileTree` and `FilesWords` of the Swift app; P8 plan 4): the bot's list, the tree built from its
 * paths, the filter and the words, with the cases of `FilesTreeTests` and `FilesPanelTests`; and what the panel keeps while it is not drawn
 * (`FilesPanelModel`), over the exchange, with the cases of `FilesPanelModelTests` that are not the exchange's own (`exchange.test.ts`).
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  absolutePath,
  fileTree,
  readFiles,
  type TreeRow,
} from "../../../desktop/pages/panels/files/list.ts";
import { createFilesModel, keptAt } from "../../../desktop/pages/panels/files/model.ts";
import {
  changedWords,
  headerName,
  machineWords,
  partialWords,
  updatedWords,
} from "../../../desktop/pages/panels/files/words.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PLACE, SERVED, SHOWN, until } from "./rig.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const entry = (path: string, size = 1, changed = false) => ({ path, size, changed });
const tree = (...paths: string[]) => fileTree(paths.map((path) => entry(path)));
const shape = (rows: readonly TreeRow[]) =>
  rows.map((row) => {
    const mark = row.is === "folder" ? (row.open ? "v" : ">") : "-";
    return `${" ".repeat(row.depth)}${mark}${row.name}`;
  });
const drawn = (paths: string[], open: string[] = [], filter = "") =>
  shape(tree(...paths).rows(new Set(open), filter));

const LIST = {
  folder: "/work/demo",
  repository: "o/demo",
  branch: "main",
  partial: false,
  scope: "thread",
  entries: [{ path: "a/b.txt", size: 412, changed: true }],
};

// MARK: the blob

test("the blob of the design decodes into the list and its tree", () => {
  const read = readFiles(bytes(JSON.stringify(LIST)));
  assert.deepEqual(read?.list, LIST);
  assert.equal(read?.tree.count, 1);
});

test("a list outside a repository has no repository and no branch, whether null or absent", () => {
  for (const more of [{ repository: null, branch: null }, {}]) {
    const read = readFiles(
      bytes(
        JSON.stringify({ folder: "/w", partial: true, scope: "channel", entries: [], ...more }),
      ),
    );
    assert.equal(read?.list.repository, undefined);
    assert.equal(read?.list.branch, undefined);
    assert.equal(read?.list.partial, true);
  }
});

test("bytes that are no list read as none", () => {
  const bad: (object | string)[] = [
    "",
    "[]",
    "{}",
    "null",
    "\u0000\u0001",
    { ...LIST, folder: undefined },
    { ...LIST, partial: "no" },
    { ...LIST, scope: undefined },
    { ...LIST, entries: {} },
    { ...LIST, entries: [null] },
    { ...LIST, entries: [{ path: "a" }] },
    { ...LIST, entries: [{ path: "a", size: 1.5, changed: false }] },
    { ...LIST, entries: [{ path: "a", size: "1", changed: false }] },
    { ...LIST, entries: [{ path: 1, size: 1, changed: false }] },
    { ...LIST, repository: 4 },
    { ...LIST, branch: false },
  ];
  for (const value of bad) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    assert.equal(readFiles(bytes(text)), undefined, JSON.stringify(text));
  }
  // Not UTF-8.
  assert.equal(readFiles(new Uint8Array([0x7b, 0xff, 0x7d])), undefined);
});

test("a file's absolute path is the folder then the path", () => {
  assert.equal(absolutePath("/work/demo", "src/a.ts"), "/work/demo/src/a.ts");
  assert.equal(absolutePath("/work/demo/", "a.ts"), "/work/demo/a.ts");
  assert.equal(absolutePath("/", "etc"), "/etc");
  assert.equal(
    absolutePath("/work/my project.v2", "café/résumé.md"),
    "/work/my project.v2/café/résumé.md",
  );
});

// MARK: the tree

test("folders come first and start closed", () => {
  assert.deepEqual(drawn(["README.md", "src/b.ts", "src/a.ts", "docs/guide.md", "a.txt"]), [
    ">docs",
    ">src",
    "-a.txt",
    "-README.md",
  ]);
});

test("folders and files are each in the system's order: any case, numbers by value", () => {
  const paths = [
    "README.md",
    "big.txt",
    "AI-News.pptx",
    "test/a.txt",
    "Viewer/a.txt",
    "file10.txt",
    "file2.txt",
    "Zeta/a.txt",
    "alpha/a.txt",
  ];
  assert.deepEqual(drawn(paths), [
    ">alpha",
    ">test",
    ">Viewer",
    ">Zeta",
    "-AI-News.pptx",
    "-big.txt",
    "-file2.txt",
    "-file10.txt",
    "-README.md",
  ]);
  assert.deepEqual(drawn(["b", "B", "a", "A"]), ["-a", "-A", "-b", "-B"]);
});

test("an open folder shows its children in place; one inside a closed folder stays hidden", () => {
  const paths = ["src/core/x.ts", "src/b.ts", "src/a.ts", "top.md"];
  assert.deepEqual(drawn(paths, ["src"]), ["vsrc", " >core", " -a.ts", " -b.ts", "-top.md"]);
  assert.deepEqual(drawn(paths, ["src", "src/core"]), [
    "vsrc",
    " vcore",
    "  -x.ts",
    " -a.ts",
    " -b.ts",
    "-top.md",
  ]);
  assert.deepEqual(drawn(paths, ["src/core"]), [">src", "-top.md"]);
});

test("a row carries its path, size and label; a folder and a file of one name are two rows", () => {
  const rows = fileTree([entry("src/a.ts", 412, true)]).rows(new Set(["src"]), "");
  assert.deepEqual(
    rows.map((row) => [row.path, row.depth]),
    [
      ["src", 0],
      ["src/a.ts", 1],
    ],
  );
  const file = rows[1];
  assert.ok(file?.is === "file");
  assert.deepEqual([file.size, file.changed], [412, true]);
  const same = tree("a", "a/b").rows(new Set(), "");
  assert.equal(new Set(same.map((row) => row.id)).size, 2);
});

test("a path twice is one file, an empty path and a path of slashes alone are skipped", () => {
  const held = tree("a.txt", "a.txt", "", "d/e.txt", "d//e.txt", "/", "//");
  assert.equal(held.count, 2);
  assert.deepEqual(shape(held.rows(new Set(["d"]), "")), ["vd", " -e.txt", "-a.txt"]);
  assert.deepEqual(fileTree([]).rows(new Set(), ""), []);
});

test("names with spaces, dots and non-ASCII are kept", () => {
  assert.deepEqual(
    drawn(["my docs/café menu.v2.md", ".claude/settings.json"], ["my docs", ".claude"]),
    ["v.claude", " -settings.json", "vmy docs", " -café menu.v2.md"],
  );
});

test("a very deep path is built and drawn", () => {
  const path = `${"d/".repeat(600)}f`;
  const rows = tree(path).rows(new Set(), "f");
  assert.equal(rows.length, 601);
});

// MARK: the filter

test("the filter narrows by the whole path, any case, and opens the folders over a match", () => {
  const paths = [
    "README.md",
    "src/core/session.ts",
    "src/core/other.ts",
    "src/chat/relay.ts",
    "docs/guide.md",
  ];
  assert.deepEqual(drawn(paths, [], "session"), ["vsrc", " vcore", "  -session.ts"]);
  assert.deepEqual(drawn(paths, [], "CORE"), ["vsrc", " vcore", "  -other.ts", "  -session.ts"]);
  assert.deepEqual(drawn(paths, [], "readme"), ["-README.md"]);
});

test("the filter ignores the blanks around it, and blanks alone filter nothing", () => {
  const paths = ["src/a.ts", "b.ts"];
  assert.deepEqual(drawn(paths, [], "  a.ts \n"), ["vsrc", " -a.ts"]);
  assert.deepEqual(drawn(paths, [], "   "), drawn(paths));
});

test("a filter with no match leaves no row, and a folder shows only over a matching file", () => {
  assert.deepEqual(drawn(["src/a.ts"], [], "zzz"), []);
  assert.deepEqual(drawn(["src/a.ts"], [], "src/b"), []);
  assert.deepEqual(drawn(["src/a.ts"], [], "src/a"), ["vsrc", " -a.ts"]);
  assert.deepEqual(drawn(["src/a.ts", "srcs.md", "lib/c.ts"], [], "src"), [
    "vsrc",
    " -a.ts",
    "-srcs.md",
  ]);
});

test("a name written decomposed on the bot's disk matches what the owner types composed", () => {
  assert.deepEqual(drawn(["café.md"], [], "CAFÉ"), ["-café.md"]);
  assert.deepEqual(drawn(["café.md"], [], "café"), ["-café.md"]);
});

test("a tree of 20,000 entries builds and filters", () => {
  const entries = Array.from({ length: 20_000 }, (_, n) =>
    entry(`d${n % 200}/sub${n % 7}/file${n}.txt`),
  );
  const held = fileTree(entries);
  assert.equal(held.count, 20_000);
  assert.equal(held.rows(new Set(), "").length, 200);
  assert.equal(held.rows(new Set(), "file19999").filter((row) => row.is === "file").length, 1);
});

// MARK: the words

test("the header names the repository, else the folder's own name", () => {
  assert.equal(headerName("o/demo", "/work/other"), "o/demo");
  assert.equal(headerName(undefined, "/work/pardner/demo"), "demo");
  assert.equal(headerName("", "/work/demo/"), "demo");
  assert.equal(headerName(undefined, "/work/my project.v2"), "my project.v2");
  assert.equal(headerName(undefined, "/work/café"), "café");
  assert.equal(headerName(undefined, "/"), "/");
  assert.equal(headerName(undefined, ""), undefined);
  assert.equal(headerName(undefined, undefined), undefined);
});

test("the header names the bot's machine, the label and the cut list", () => {
  assert.equal(machineWords("mini-dev"), "On mini-dev's machine");
  assert.equal(machineWords(undefined), "No bot is set up here");
  assert.equal(changedWords("thread"), "Changed in this thread");
  assert.equal(changedWords("channel"), "Changed");
  assert.equal(changedWords("something later"), "Changed");
  assert.equal(
    partialWords(20_000, "en-US"),
    "Showing the first 20,000 files. The list or its labels are not complete.",
  );
  assert.equal(
    partialWords(0, "en-US"),
    "Showing the first 0 files. The list or its labels are not complete.",
  );
});

test("the age of the list follows the clock", () => {
  const now = 1_700_000_000_000;
  const words = (seconds: number) =>
    updatedWords(now - seconds * 1000, now, { locale: "en-US", timeZone: "UTC" });
  assert.equal(words(0), "Updated just now");
  assert.equal(words(59), "Updated just now");
  assert.equal(words(60), "Updated 1 min ago");
  assert.equal(words(59 * 60), "Updated 59 min ago");
  assert.equal(words(3600), "Updated 1 h ago");
  assert.equal(words(23 * 3600), "Updated 23 h ago");
  assert.match(words(24 * 3600), /^Updated Nov 13, 2023, /);
  // Read at a time a little ahead of this clock.
  assert.equal(words(-30), "Updated just now");
});

// MARK: what the panel keeps

const BLOB = JSON.stringify(LIST);

function modelRig(t: TestContext) {
  const r = exchangeRig(t);
  const model = createFilesModel(r.exchange);
  /** The bot answers request `n` with the list, and the model's panel has read it. */
  const answer = async (n: number) => {
    r.answers.fetch = [fileBytes(BLOB)];
    await r.echo(n);
    r.reply(n, { files: [answerFile()] });
    await until(() => model.list.snapshot().step === "done", `the list of request ${n}`);
  };
  return { r, model, answer };
}

const AT = { ...PLACE, thread: "ab12" };

test("the same place is asked once; another one forgets the filter, the folders and the pick", async (t) => {
  const { r, model, answer } = modelRig(t);
  model.follow(AT);
  await r.requests(1);
  assert.deepEqual(JSON.parse(r.requestOf(0).content), {
    about: { channel: SHOWN, thread: "ab12" },
    open: true,
    panel: "files",
    text: "/files",
  });
  // The pick starts on the open thread.
  assert.equal(model.get().target, "ab12");
  await answer(0);
  model.setFilter("b");
  model.toggle("a");
  model.pick("cd34");
  model.follow(AT);
  assert.equal(r.sent.length, 1);
  assert.deepEqual(
    [model.get().filter, [...model.get().expanded], model.get().target],
    ["b", ["a"], "cd34"],
  );
  // A refresh keeps them too.
  model.list.refresh();
  await r.requests(2);
  assert.equal(model.get().filter, "b");
  assert.equal(model.list.snapshot().value?.tree.count, 1, "the list held while a request waits");
  model.follow(PLACE);
  await r.requests(3);
  assert.deepEqual(
    [model.get().filter, [...model.get().expanded], model.get().target],
    ["", [], undefined],
  );
  assert.equal(model.list.snapshot().value, undefined);
});

test("a folder toggles open and closed, and the pick of a new thread is none", (t) => {
  const { model } = modelRig(t);
  model.follow(AT);
  model.toggle("src");
  assert.deepEqual([...model.get().expanded], ["src"]);
  model.toggle("src");
  assert.deepEqual([...model.get().expanded], []);
  model.pick(undefined);
  assert.equal(model.get().target, undefined);
});

test("what is kept of another place reads as nothing kept", (t) => {
  const { model } = modelRig(t);
  model.follow(AT);
  model.setFilter("x");
  model.toggle("a");
  assert.equal(keptAt(model.get(), AT), model.get());
  const other = keptAt(model.get(), { ...PLACE, thread: "cd34" });
  assert.deepEqual([other.filter, other.expanded.size, other.target], ["", 0, "cd34"]);
});

test("a bot that does not serve the panel is not asked; its profile coming later asks it", async (t) => {
  const { r, model } = modelRig(t);
  r.profile(["github"]);
  model.follow(AT);
  assert.equal(model.list.snapshot().served, false);
  r.profile(SERVED);
  model.follow(AT);
  await r.requests(1);
});

test("no bot: nothing is asked and nothing is kept", (t) => {
  const { r, model } = modelRig(t);
  model.follow(undefined);
  assert.equal(model.list.snapshot().step, "idle");
  assert.equal(r.sent.length, 0);
});

test("the panel shown again asks after a failure of the request, never after the bot's refusal", async (t) => {
  const { r, model } = modelRig(t);
  r.answers.send = "refused";
  model.follow(AT);
  await until(() => model.list.snapshot().step === "failed", "not sent");
  model.follow(AT);
  assert.equal(r.sent.length, 1, "a change that is not the panel appearing asks nothing");
  r.answers.send = "queued";
  model.follow(AT, { retrying: true });
  await r.requests(2);
  await r.echo(1);
  r.reply(1, { content: { markdown: "This channel has no folder." } });
  await until(() => model.list.snapshot().refused, "the bot's refusal");
  model.follow(AT, { retrying: true });
  assert.equal(r.sent.length, 2);
});

test("an answer from another bot fills nothing", async (t) => {
  const { r, model } = modelRig(t);
  model.follow(AT);
  await r.requests(1);
  await r.echo(0);
  r.reply(0, { files: [answerFile()], sender: BOT.replaceAll("03", "07") });
  assert.equal(model.list.snapshot().step, "waiting");
});

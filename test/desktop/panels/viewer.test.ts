/**
 * The file viewer's pure parts (P8 plan 4, "The viewer card"): how a file's bytes are drawn, the opener model over
 * the exchange, the thread's sequence of files and the words of the header and of each state. Synthetic
 * content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "../../../app/host-interface.ts";
import { contentOf, textChunks, typeWords } from "../../../app/pages/panels/viewer/content.ts";
import {
  createViewer,
  homeOf,
  neighbourOf,
  sentFile,
  type ViewerTarget,
  viewOf,
} from "../../../app/pages/panels/viewer/model.ts";
import { parse } from "../../../app/pages/shared/markdown/parse.ts";
import { bodyText, FILE_BOUNDS } from "../../../app/pages/shared/markdown/tree.ts";
import { fromHex, refKey } from "../../../app/pages/shared/reading/ids.ts";
import type { FileInfo } from "../../../app/pages/shared/reading/message.ts";
import { linear } from "../../support/linear-time.ts";
import { Talk } from "../conversation/data.ts";
import { fileView, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT as BOT_BYTE, keyOf } from "../rows/session.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PANELS, PLACE, SHOWN, until } from "./rig.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const raw = (...values: number[]) => Uint8Array.from(values);
const PNG = raw(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2);
const REGION = { locale: "en-US", timeZone: "UTC" };

// MARK: what the bytes are drawn as

test("PNG, JPEG, GIF and WebP are images by their first bytes, whatever their name", () => {
  const webp = raw(0x52, 0x49, 0x46, 0x46, 9, 0, 0, 0, 0x57, 0x45, 0x42, 0x50);
  for (const [type, data] of [
    ["image/png", PNG],
    ["image/jpeg", raw(0xff, 0xd8, 0xff, 0)],
    ["image/gif", bytes("GIF89a..")],
    ["image/gif", bytes("GIF87a..")],
    ["image/webp", webp],
  ] as const)
    assert.deepEqual(contentOf(data, "page.html"), { is: "image", type });
  // Bytes that do not decode as an image are judged again without that reading.
  assert.deepEqual(contentOf(bytes("GIF89a is how this note starts"), "note.txt", false), {
    is: "text",
    text: "GIF89a is how this note starts",
  });
  assert.deepEqual(contentOf(PNG, "a.png", false), { is: "other", quickLook: true });
});

test("UTF-8 with no NUL is Markdown by its name up to 256,000 bytes, else text, HTML and SVG too", () => {
  for (const name of ["a.md", "A.MD", "notes.Markdown", "dir.v2/a b.md"]) {
    const content = contentOf(bytes("# hi"), name);
    assert.ok(content.is === "markdown", name);
    assert.equal(content.text, "# hi");
    assert.equal(content.read.pieces.length, 1);
  }
  // Far past a message's bound, which stays what it is.
  assert.equal(contentOf(bytes("x".repeat(100_000)), "a.md").is, "markdown");
  assert.equal(contentOf(bytes("x".repeat(256_000)), "a.md").is, "markdown");
  assert.equal(contentOf(bytes("x".repeat(256_001)), "a.md").is, "text");
  // The bound is in bytes, not in characters.
  assert.equal(contentOf(bytes("é".repeat(128_000)), "a.md").is, "markdown");
  assert.equal(contentOf(bytes("é".repeat(128_001)), "a.md").is, "text");
  for (const name of ["a.mdx", "md", "a.md.txt", "page.html", "x.svg", "no-extension"])
    assert.deepEqual(contentOf(bytes("<svg></svg>"), name), { is: "text", text: "<svg></svg>" });
  assert.deepEqual(contentOf(bytes(""), "empty.txt"), { is: "text", text: "" });
  // A byte order mark is no part of the text.
  assert.deepEqual(contentOf(raw(0xef, 0xbb, 0xbf, 0x61), "a.txt"), { is: "text", text: "a" });
});

/** The pieces a Markdown file of `markdown` is drawn as. */
function preview(markdown: string) {
  const content = contentOf(bytes(markdown), "a.md");
  assert.ok(content.is === "markdown", markdown);
  return content.read.pieces;
}
const previewed = (markdown: string) => preview(markdown).map((piece) => bodyText(piece.body));

test("a Markdown file reads as on GitHub: a single line break is a space, and a hard break stays", () => {
  for (const [markdown, drawn] of [
    ["one\ntwo", ["one two"]],
    ["one\r\ntwo", ["one two"]],
    ["- item\n  more\n\n> quote\n> more", ["item more", "quote more"]],
    ["Title\nmore\n===", ["Title more"]],
    ["one  \ntwo\\\nthree", ["one\ntwo\nthree"]],
    // In a link's text and an image's words too.
    [
      "[a\nlink](http://a.com) ![two\nwords](http://a.com/i.png)",
      ["a link two words (http://a.com/i.png)"],
    ],
    ["[a\\\nb](http://a.com)", ["a\nb"]],
    // With a space the parser drops at the line's end.
    ["*a* \nb", ["a b"]],
    ["`c` \nd", ["c d"]],
    ["[x](http://a.com) \ny", ["x y"]],
    ["e &amp; \nf", ["e & f"]],
  ] as const)
    assert.deepEqual(previewed(markdown), drawn, JSON.stringify(markdown));
});

test("a Markdown file's HTML comments are not shown, and one in code is", () => {
  for (const [markdown, drawn] of [
    // Inside a paragraph, a heading and a cell, with one blank left where there were two.
    ["a <!-- c --> b", ["a b"]],
    ["a<!-- c -->b", ["ab"]],
    ["a <!-- one\ntwo -->\nb", ["a b"]],
    ["a\n    <!-- c -->\nb", ["a b"]],
    ["a <!-- c -->  \nb", ["a \nb"]],
    ["# <!-- c --> Title", ["Title"]],
    ["| a <!-- c --> b | <!-- d --> |\n|---|---|", ["a b "]],
    // On lines of its own, over one line or several, with what it holds.
    ["one\n<!-- c -->\ntwo", ["one", "two"]],
    ["<!--\n# hidden\n\n```\nalso\n```\n-->\n\nshown", ["shown"]],
    ["<!-->\n\ntext", ["text"]],
    // What else its line or its HTML holds stays text, as written.
    ["<!-- a --> **after** it", ["**after** it"]],
    ["<div>\n<!-- c -->\n</div>", ["<div>\n</div>"]],
    ["<div>a<!-- c -->b</div>", ["<div>ab</div>"]],
    ["a <b>x</b>", ["a <b>x</b>"]],
    // In a code span and a code block it is code.
    ["`<!-- c -->` and", ["<!-- c --> and"]],
    ["```\n<!-- d -->\n```\n\n    <!-- e -->", ["<!-- d -->", "<!-- e -->"]],
    // One blank stays where an emptied marker or an image stands beside a comment or a line's end.
    ["see [<!-- icon --> docs](http://a.com)", ["see docs"]],
    ["word **<!-- c --> bold**", ["word bold"]],
    ["![Build status ](http://a.com/i.png)\nnext", ["Build status  (http://a.com/i.png) next"]],
    ["![a ](http://a.com/i.png)<!-- c --> next", ["a  (http://a.com/i.png) next"]],
    // An image that draws no address, in a link or with none to draw, ends in its alt text.
    ["[![Build status ](http://a.com/i.png)](http://a.com)\nnext", ["Build status next"]],
    ["[![a ](http://a.com/i.png)](http://a.com)<!-- c --> next", ["a next"]],
    ["![a ](<>)\nnext", ["a next"]],
    ["see [![](http://a.com/i.png)](http://a.com)\nnow", ["see now"]],
    // An image whose alt text is trimmed to nothing keeps its address.
    ["a ![\n](http://a.com/i.png) b", ["a  (http://a.com/i.png) b"]],
    // With no end and later in a line it is no comment.
    ["a <!-- b", ["a <!-- b"]],
    ["a\nb <!-- c", ["a b <!-- c"]],
    ["<!-- a --> <!-- b", ["<!-- b"]],
    ["<!--\nx --> <!-- y", ["<!-- y"]],
    // Nothing but comments draws nothing.
    ["<!-- a -->", []],
    ["<!-- a -->\n\n<!--\nb\n-->\n", []],
  ] as const)
    assert.deepEqual(previewed(markdown), drawn, JSON.stringify(markdown));
  // A list item whose first line is a comment keeps its marker on what follows.
  assert.deepEqual(
    preview("- <!-- c -->\n  text").map((piece) => piece.marker),
    ["•"],
  );
});

test("in a Markdown file a comment with no end that starts a line hides the rest of the file or of its container", () => {
  for (const [markdown, drawn] of [
    ["<!-- open\n\nmore", []],
    ["<!--", []],
    ["   <!-- open", []],
    ["<!---\nmore", []],
    ["one\r\n<!-- open\r\n# two\r\n\r\n```\r\nthree\r\n```", ["one"]],
    ["> <!-- open\n> hidden\n\nafter", ["after"]],
    ["> <!-- open\nafter", ["after"]],
    // The HTML above it, and a closed comment, keep what they draw.
    ["<div>a</div>\n\n<!-- open\n\nmore", ["<div>a</div>"]],
    ["<!-- c -->\n<!-- open\nmore", []],
    // In a code block or span it is code.
    ["```\n<!-- open\n```\n\n    <!-- too\n\nafter", ["<!-- open", "<!-- too", "after"]],
    ["`<!-- open` after", ["<!-- open after"]],
    // Inside another HTML block it starts no block of its own.
    ["<div>\n<!-- open", ["<div>\n<!-- open"]],
  ] as const)
    assert.deepEqual(previewed(markdown), drawn, JSON.stringify(markdown));
  // A list item's ends with the item.
  assert.deepEqual(
    preview("- <!-- open\n\n  hidden\n- b").map((piece) => [piece.marker, bodyText(piece.body)]),
    [
      ["•", ""],
      ["•", "b"],
    ],
  );
});

test("a list item of a Markdown file that holds only a comment stays, empty, with its marker", () => {
  const items = (markdown: string) =>
    preview(markdown).map((piece) => [piece.marker, piece.depth, bodyText(piece.body)]);
  for (const [markdown, drawn] of [
    ["- <!-- c -->", [["•", 1, ""]]],
    [
      "1. a\n2. <!-- c -->\n3. b",
      [
        ["1.", 1, "a"],
        ["2.", 1, ""],
        ["3.", 1, "b"],
      ],
    ],
    [
      "- a\n  - <!-- c -->\n- b",
      [
        ["•", 1, "a"],
        ["•", 2, ""],
        ["•", 1, "b"],
      ],
    ],
    // One item whatever the number of comments in it, a heading's too.
    ["- <!-- c -->\n\n  <!-- d -->", [["•", 1, ""]]],
    ["- <!-- c -->\n\n  # <!-- d -->", [["•", 1, ""]]],
    ["- # <!-- c -->", [["•", 1, ""]]],
    [
      "> - <!-- c -->\n\nafter",
      [
        ["•", 2, ""],
        [null, 0, "after"],
      ],
    ],
    // The marker goes to what the item draws after its comment, and no empty item is added.
    ["- <!-- c -->\n  text", [["•", 1, "text"]]],
    ["- text\n\n  <!-- c -->", [["•", 1, "text"]]],
    // Outside a list a comment leaves nothing.
    ["<!-- c -->\n\n> <!-- d -->", []],
  ] as const)
    assert.deepEqual(items(markdown), drawn, JSON.stringify(markdown));
  // An empty item is a piece of the file's bound.
  assert.equal(contentOf(bytes("- <!--x-->\n".repeat(5_000)), "a.md").is, "markdown");
  assert.equal(contentOf(bytes("- <!--x-->\n".repeat(5_001)), "a.md").is, "text");
});

test("a message keeps its line breaks and shows a comment as written", () => {
  for (const [markdown, drawn] of [
    ["one\ntwo <!-- c -->", ["one\ntwo <!-- c -->"]],
    ["<!-- c -->", ["<!-- c -->"]],
    ["<!-- open\n\nmore", ["<!-- open\n\nmore"]],
    ["- <!-- c -->", ["<!-- c -->"]],
  ] as const) {
    const read = parse(markdown);
    assert.ok(read.type === "read");
    assert.deepEqual(
      read.pieces.map((piece) => bodyText(piece.body)),
      drawn,
    );
  }
});

test("a file of comments, closed or not, is read in linear time", () => {
  const file = (text: string) => parse(text, FILE_BOUNDS, true);
  linear((size) => `a ${"<!--x--> ".repeat(size / 9)}`, file, 64_000);
  linear((size) => `<div>\n${"<!--x-->\n".repeat(size / 9)}`, file, 64_000);
  linear((size) => `<div>\n${"<!--".repeat(size / 4)}`, file, 64_000);
  linear((size) => `<!--x-->${" ".repeat(size)}y`, file, 64_000);
  linear((size) => `<!--\n${"x\n".repeat(size / 2)}`, file, 64_000);
  linear((size) => "- <!--x-->\n".repeat(size / 11), file, 44_000);
});

test("a parser that throws leaves the file readable as text", (t) => {
  // The reading segments a paragraph's text by Character.
  t.mock.method(Intl.Segmenter.prototype, "segment", () => {
    throw new RangeError("boom");
  });
  assert.deepEqual(contentOf(bytes("hi"), "a.md"), { is: "text", text: "hi" });
});

test("a Markdown file of too many pieces, or with a table too wide, is drawn as text", () => {
  const paragraphs = (n: number) => bytes("a\n\n".repeat(n));
  assert.equal(contentOf(paragraphs(5_000), "a.md").is, "markdown");
  assert.deepEqual(contentOf(paragraphs(5_001), "a.md"), {
    is: "text",
    text: "a\n\n".repeat(5_001),
  });
  const row = (columns: number, cell: string) => `|${`${cell}|`.repeat(columns)}\n`;
  const table = (columns: number) => bytes(`${row(columns, "h")}${row(columns, "-")}`);
  assert.equal(contentOf(table(20), "a.md").is, "markdown");
  assert.equal(contentOf(table(21), "a.md").is, "text");
  // A file that reads as no piece is still the Markdown view's, as before.
  assert.equal(contentOf(bytes("[a]: http://a.com"), "a.md").is, "markdown");
});

test("other bytes are the name card, with Quick Look only for a listed extension", () => {
  const nul = raw(1, 0, 2);
  const broken = raw(0x61, 0xc3, 0x28);
  // A UTF-16 text is no UTF-8: it is judged by its name alone, as any other bytes.
  const utf16 = raw(0xff, 0xfe, 0x3c, 0, 0x70, 0);
  for (const data of [nul, broken, utf16]) {
    for (const name of ["a.pdf", "A.DOCX", "a.zip", "a.Heic", "a.html.pdf", "dir/a.pdf/."])
      assert.deepEqual(contentOf(data, name), { is: "other", quickLook: true }, name);
    for (const name of [
      "a.webloc",
      "a.inetloc",
      "a.fileloc",
      "page.html",
      "a.SVG",
      "a.webarchive",
      "a.eml",
      "noext",
      ".pdf",
      "a.pdf.webloc",
      // The name the file would be written under is the one judged.
      "a.pdf/page.html",
      "dir/page.html/.",
    ])
      assert.deepEqual(contentOf(data, name), { is: "other", quickLook: false }, name);
  }
});

test("a long text is drawn in pieces cut at line ends, which join back into it", () => {
  assert.deepEqual(textChunks(""), [""]);
  assert.deepEqual(textChunks("a\nb\n"), ["a\nb\n"]);
  const lines = Array.from({ length: 5_000 }, (_, n) => `line ${n}`).join("\n");
  const chunks = textChunks(lines);
  assert.ok(chunks.length > 1);
  // Each piece is a block of its own: the line feed between two is the block's end.
  assert.equal(chunks.join("\n"), lines);
  assert.ok(chunks.every((chunk) => chunk.length < 40_000));
  // A line longer than a piece is not cut.
  const long = "x".repeat(100_000);
  assert.deepEqual(textChunks(`${long}\n${long}`), [long, long]);
  // Empty lines at a cut survive.
  const gaps = `${"y".repeat(30_000)}\n\n\n${"z".repeat(30_000)}`;
  assert.equal(textChunks(gaps).join("\n"), gaps);
});

test("a type's words come from the extension, else the type as sent", () => {
  const octet = "application/octet-stream";
  assert.equal(typeWords("a.PNG", octet), "PNG image");
  assert.equal(typeWords("a.pdf", "application/pdf"), "PDF document");
  assert.equal(typeWords("a.docx", octet), "Word document");
  assert.equal(typeWords("a.unknown", "video/mp4"), "video/mp4");
  assert.equal(typeWords("constructor", octet), octet);
  assert.equal(typeWords("a.constructor", octet), octet);
  assert.equal(typeWords("pdf", octet), octet);
});

// MARK: the thread's files

const CHANNEL_ID = hexOf(1, 32);
const botId = hexOf(BOT_BYTE, 32);

/** A thread holding a person's two files, a bot's file, a call's image and an answer. */
function talkWithFiles() {
  const talk = new Talk();
  talk.publishProfile();
  const person = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    {
      inThread: true,
      files: [fileView(0x21, "one.png"), fileView(0x22, "two.pdf", "application/pdf")],
    },
  );
  const row = talk.put(
    "text",
    BOT_BYTE,
    { markdown: "", say: "tell", title: "report" },
    { inThread: true, files: [fileView(0x23, "report.txt"), fileView(0x24, "never.txt")] },
  );
  const line = talk.line("Read: shots/screen.png", { path: "/work/shots/screen.png" });
  talk.image(line);
  talk.answer("done");
  return { talk, person, row, line };
}

test("the sequence of a thread is its files in order: a person's, a bot's first one and a call's images", () => {
  const { talk, person, line } = talkWithFiles();
  const thread = keyOf(talk.prompt);
  const files = talk.message(person).files;
  const first = sentFile(files[0] as FileInfo, {
    channel: CHANNEL_ID,
    thread,
    sender: hexOf(ALICE, 32),
    at: talk.message(person).time,
  });
  const names: string[] = [];
  const targets: ViewerTarget[] = [];
  for (
    let at: ViewerTarget | undefined = first;
    at !== undefined;
    at = neighbourOf(talk.state, at, 1)
  ) {
    targets.push(at);
    names.push(at.from === "sent" ? at.name : at.path);
  }
  // The call's one image takes the name of the path it was read from.
  assert.deepEqual(names, ["one.png", "two.pdf", "report.txt", "screen.png"]);
  const call = targets.at(-1);
  assert.equal(call?.from, "sent");
  assert.equal(call?.from === "sent" && call.sender, botId);
  assert.equal(call?.from === "sent" && call.at, talk.firstLine.ended ?? talk.firstLine.time);
  assert.ok(line);
  // Backwards from the end, and nothing before the first.
  assert.deepEqual(neighbourOf(talk.state, targets[1] as ViewerTarget, -1), targets[0]);
  assert.equal(neighbourOf(talk.state, targets[0] as ViewerTarget, -1), undefined);
});

test("a path, a file outside every thread and a file the thread does not hold have no neighbour", () => {
  const { talk } = talkWithFiles();
  const thread = keyOf(talk.prompt);
  const file: FileInfo = { blob: hexOf(0x99, 32), size: 1, type: "image/png", name: "x.png" };
  const where = { channel: CHANNEL_ID, thread, sender: botId, at: 1 };
  for (const target of [
    sentFile(file, where),
    sentFile(file, { channel: CHANNEL_ID, sender: botId, at: 1 }),
    sentFile(file, { ...where, thread: "nothing" }),
    { from: "tree", place: PLACE, path: "/a" },
    {
      from: "call",
      channel: CHANNEL_ID,
      root: { device: hexOf(ALICE, 32), name: hexOf(1, 16) },
      bot: botId,
      path: "/a",
    },
  ] as ViewerTarget[]) {
    assert.equal(neighbourOf(talk.state, target, 1), undefined);
    assert.equal(neighbourOf(talk.state, target, -1), undefined);
  }
});

test("the same file twice in a message is passed over, never gone round in", () => {
  const talk = new Talk();
  const twice = fileView(0x25, "twice.png");
  const person = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    {
      inThread: true,
      files: [fileView(0x24, "first.png"), twice, twice, fileView(0x26, "last.png")],
    },
  );
  const message = talk.message(person);
  const at = (index: number) =>
    sentFile(message.files[index] as FileInfo, {
      channel: CHANNEL_ID,
      thread: keyOf(talk.prompt),
      sender: message.sender,
      at: message.time,
    });
  assert.deepEqual(neighbourOf(talk.state, at(0), 1), at(1));
  assert.deepEqual(neighbourOf(talk.state, at(1), 1), at(3));
  assert.deepEqual(neighbourOf(talk.state, at(1), -1), at(0));
});

test("a file's home is the thread the owner sees it in, not the channel its bytes travel in", () => {
  const root = { device: hexOf(ALICE, 32), name: hexOf(1, 16) };
  assert.deepEqual(
    homeOf({ from: "tree", place: { channel: SHOWN, thread: "t", bot: BOT }, path: "/a" }),
    { channel: SHOWN, thread: "t" },
  );
  assert.deepEqual(homeOf({ from: "call", channel: SHOWN, root, bot: BOT, path: "/a" }), {
    channel: SHOWN,
    thread: refKey(root),
  });
  assert.deepEqual(
    homeOf({
      from: "sent",
      channel: SHOWN,
      blob: BOT,
      name: "a",
      type: "t",
      at: 0,
      sender: BOT,
    }),
    { channel: SHOWN },
  );
});

// MARK: the opener over the exchange

const sentTarget = (name = "a.txt", blob = 0xb1, at = 1_700_000_000_000): ViewerTarget => ({
  from: "sent",
  channel: SHOWN,
  blob: hexOf(blob, 32),
  name,
  type: "text/plain",
  at,
  sender: BOT,
});

test("a sent file is fetched with no request and its header says when, where, its name and its type", async (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  rig.answers.fetch = [fileBytes("hello")];
  let changes = 0;
  viewer.subscribe(() => changes++);
  assert.equal(viewer.get(), undefined);
  const target = sentTarget("a‮.txt");
  viewer.open(target);
  const of = () => {
    const shot = viewer.get();
    assert.ok(shot);
    return viewOf(shot.target, shot.state, rig.reading.snapshot().reading, REGION);
  };
  assert.equal(of().status?.words, "Opening a[U+202E].txt…");
  await until(() => of().file !== undefined, "the bytes");
  assert.ok(changes > 0);
  const view = of();
  assert.equal(view.status, undefined);
  assert.equal(new TextDecoder().decode(view.file?.bytes), "hello");
  assert.equal(view.file?.name, "a‮.txt");
  assert.match(view.header.line, /^10:13 PM in #01010101 · a\[U\+202E\]\.txt · Plain text$/);
  assert.equal(view.header.when, "Nov 14, 2023, 10:13 PM");
  assert.equal(view.header.sender, "Mini");
  assert.equal(view.header.isBot, true);
  assert.equal(view.header.read, undefined);
  assert.equal(view.header.mono, false);
  assert.equal(rig.sent.length, 0);
});

test("a blob held stays for another file of the same bytes, which keeps its own name", async (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  rig.answers.fetch = [fileBytes("hello")];
  viewer.open(sentTarget("first.txt"));
  await until(() => viewer.get()?.state.step === "done", "the bytes");
  viewer.open(sentTarget("second.md"));
  const shot = viewer.get();
  assert.ok(shot);
  assert.equal(
    viewOf(shot.target, shot.state, rig.reading.snapshot().reading).file?.name,
    "second.md",
  );
  assert.equal(rig.calls("fetchFile").length, 1);
});

test("a blob the relay lacks says the file can no longer be read", async (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  viewer.open(sentTarget());
  await until(() => viewer.get()?.state.step === "failed", "the answer");
  const shot = viewer.get();
  assert.ok(shot);
  assert.deepEqual(viewOf(shot.target, shot.state, rig.reading.snapshot().reading).status, {
    words: "This file can no longer be read.",
    refused: false,
  });
});

test("a tree file waits for its bot, then is read with its size, time and no note; closing deletes its request", async (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  const target: ViewerTarget = { from: "tree", place: PLACE, path: "/work/a.txt" };
  viewer.open(target);
  const of = () => {
    const shot = viewer.get();
    assert.ok(shot);
    return viewOf(shot.target, shot.state, rig.reading.snapshot().reading, REGION);
  };
  assert.equal(of().status?.words, "Waiting for Mini…");
  assert.equal(of().header.line, "/work/a.txt");
  assert.equal(of().header.mono, true);
  await rig.requests(1);
  assert.deepEqual([rig.sent[0]?.do, rig.sent[0]?.path], ["open", "/work/a.txt"]);
  assert.equal(rig.sent[0]?.channel, PANELS);
  await rig.echo(0);
  rig.answers.fetch = [fileBytes("body")];
  rig.reply(0, {
    content: { markdown: "", panel: "open", modified: 1_800_000_000_000 },
    files: [answerFile(0xb2, "a.txt")],
  });
  await until(() => of().file !== undefined, "the file");
  assert.match(of().header.read ?? "", /^4 bytes · Read at 10:13 PM$/);
  // A tree file has no call to have changed after.
  assert.equal(of().header.note, undefined);
  const before = rig.deleted().size;
  assert.ok(before > 0, "the request read is deleted");
  viewer.close();
  assert.equal(viewer.get(), undefined);
});

test("a call's path asks in its thread and says when it changed after the call", async (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  const root = { device: hexOf(ALICE, 32), name: hexOf(1, 16) };
  const target: ViewerTarget = {
    from: "call",
    channel: SHOWN,
    root,
    bot: BOT,
    path: "src/a.ts",
    lineEnd: 1_700_000_000_000,
  };
  viewer.open(target);
  await rig.requests(1);
  assert.equal(rig.sent[0]?.channel, SHOWN);
  await rig.echo(0);
  rig.answers.fetch = [fileBytes("x")];
  rig.reply(0, {
    content: { markdown: "", modified: 1_700_000_060_000 },
    files: [answerFile(0xb3, "a.ts")],
  });
  await until(() => viewer.get()?.state.step === "done", "the file");
  const shot = viewer.get();
  assert.ok(shot);
  const { header } = viewOf(shot.target, shot.state, rig.reading.snapshot().reading, REGION);
  assert.equal(header.note, "Changed after this call (modified 10:14 PM)");
  // A file not changed since says nothing.
  const same = viewOf(
    { ...target, lineEnd: 1_700_000_060_000 },
    shot.state,
    rig.reading.snapshot().reading,
    REGION,
  );
  assert.equal(same.header.note, undefined);
});

test("a bot's refusal is its sentence, marked as the bot's own", async (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  viewer.open({ from: "tree", place: PLACE, path: "/big" });
  await rig.requests(1);
  await rig.echo(0);
  rig.reply(0, { content: { markdown: "`/big` is empty: there is nothing to share." } });
  await until(() => viewer.get()?.state.step === "failed", "the refusal");
  const shot = viewer.get();
  assert.ok(shot);
  assert.deepEqual(viewOf(shot.target, shot.state, rig.reading.snapshot().reading).status, {
    words: "`/big` is empty: there is nothing to share.",
    refused: true,
  });
});

test("the thread's toggle holds while the viewer moves and resets when it closes", (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  // With nothing open there is nothing to toggle or close.
  viewer.toggleThread();
  viewer.close();
  assert.equal(viewer.get(), undefined);
  viewer.open(sentTarget("a", 1));
  assert.equal(viewer.get()?.threadHidden, false);
  viewer.toggleThread();
  viewer.open(sentTarget("b", 2));
  assert.equal(viewer.get()?.threadHidden, true);
  const same = viewer.get();
  assert.equal(viewer.get(), same, "one snapshot until something changes");
  viewer.close();
  viewer.open(sentTarget("c", 3));
  assert.equal(viewer.get()?.threadHidden, false);
});

test("after the pairing's end the viewer holds nothing and opens nothing", (t) => {
  const rig = exchangeRig(t);
  const viewer = createViewer(rig.exchange);
  viewer.open(sentTarget());
  viewer.stop();
  rig.exchange.stop();
  assert.equal(viewer.get(), undefined);
  viewer.open(sentTarget());
  assert.equal(viewer.get(), undefined);
});

test("the sender of a person's file is the person, and its channel the one named", (t) => {
  const rig = exchangeRig(t);
  const view = viewOf(
    { ...sentTarget(), sender: hexOf(6, 32) } as ViewerTarget,
    { step: "idle", refused: false },
    rig.reading.snapshot().reading,
  );
  assert.equal(view.header.isBot, false);
  assert.equal(view.header.sender, "06060606");
  assert.equal(view.status?.words, "Opening a.txt…");
});

test("the viewer's waiting line shows a bot's hidden code points marked", async (t) => {
  const r = exchangeRig(t);
  r.fake.emit("link:reading", {
    is: "profile",
    value: {
      bot: fromHex(BOT),
      profile: { name: "Mini\u202eevil", panels: ["files"] },
    } as unknown as Json,
  });
  const viewer = createViewer(r.exchange);
  viewer.open({ from: "tree", place: PLACE, path: "a.txt" });
  await r.requests(1);
  await r.echo(0);
  const shot = viewer.get();
  assert.ok(shot);
  const words = viewOf(shot.target, shot.state, r.reading.snapshot().reading, REGION).status?.words;
  assert.ok(words);
  assert.ok(words.includes("[U+202E]"), words);
  assert.ok(!words.includes("\u202e"), "the code point is drawn raw");
});

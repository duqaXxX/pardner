/**
 * The file viewer's pure parts (P8 plan 4, "The viewer card"): how a file's bytes are drawn, the opener model over
 * the exchange, the thread's sequence of files and the words of the header and of each state. Synthetic
 * content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "../../../desktop/host-interface.ts";
import { contentOf, textChunks, typeWords } from "../../../desktop/pages/panels/viewer/content.ts";
import {
  createViewer,
  homeOf,
  neighbourOf,
  sentFile,
  type ViewerTarget,
  viewOf,
} from "../../../desktop/pages/panels/viewer/model.ts";
import { fromHex, refKey } from "../../../desktop/pages/shared/reading/ids.ts";
import type { FileInfo } from "../../../desktop/pages/shared/reading/message.ts";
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
    1,
    ALICE,
    { markdown: "look" },
    {
      inThread: true,
      files: [fileView(0x21, "one.png"), fileView(0x22, "two.pdf", "application/pdf")],
    },
  );
  const row = talk.put(
    1,
    BOT_BYTE,
    { say: "file", title: "report" },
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
    1,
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
  assert.equal(rig.sent[0]?.text, "/open /work/a.txt");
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

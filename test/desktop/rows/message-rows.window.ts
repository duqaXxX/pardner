/**
 * The message rows in a real window: the drawn cases as page
 * tests, and the head, the body, the slot of a message's files, the unreadable row, an answer's segment and hostile
 * text. The messages are the reading model's, made from the link's views.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Message, readMessage } from "../../../app/pages/shared/reading/message.ts";
import { isBot, mention } from "../../../app/pages/shared/reading/naming.ts";
import { emptyReading, setOwn } from "../../../app/pages/shared/reading/reading.ts";
import { fileView, hexOf, messageView, type ViewOptions } from "../reading/fixtures.ts";
import { computed, problems } from "../window/components.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { all, count, draw, handlers, openRows, rect, redraw, strangers, texts } from "./page.ts";
import { ALICE, BOT, Session } from "./session.ts";

let page: Page;
before(async () => {
  page = await openRows();
});
after(() => page.close());

function message(options: Partial<ViewOptions> & { text?: unknown }): Message {
  // Only a prompt is addressed: a text with `to` would be one.
  const { row = "prompt" } = options;
  const addressed = row === "prompt" ? { to: BOT } : {};
  const read = readMessage(messageView({ row, sender: ALICE, ...addressed, ...options }));
  assert.ok(read, "a message");
  return read;
}
const prompt = (text: string, more: Partial<ViewOptions> = {}) =>
  message({ text: { text }, ...more });
const botText = (markdown: string, more: Partial<ViewOptions> = {}) =>
  message({ row: "text", sender: BOT, text: { markdown }, ...more });

/** A row's data, with a person's defaults. */
const person = (text: string, row: object = {}) => ({
  is: "message",
  row: {
    message: prompt(text),
    name: "alice",
    markName: "alice",
    bot: false,
    mention: "@mini",
    ...row,
  },
});
const bot = (read: Message, row: object = {}) => ({
  is: "message",
  row: { message: read, name: "mini", markName: "mini", bot: true, ...row },
});

/** The left of each line of text in the first element of `selector`, top to bottom. */
const lineStarts = (selector: string) =>
  page.eval<number[]>(`(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(${literal(selector)}));
    const starts = new Map();
    for (const r of range.getClientRects()) {
      if (r.width === 0) continue;
      const line = Math.round((r.top + r.height / 2) / 22);
      starts.set(line, Math.min(starts.get(line) ?? Infinity, r.left));
    }
    return [...starts.entries()].sort((a, b) => a[0] - b[0]).map(([, left]) => left);
  })()`);

const near = (actual: number, expected: number, within: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected}`);

// MARK: the head and the mark

test("a message draws its sender's mark, name and time, with the date in the time's tooltip", async () => {
  await draw(page, [person("hello")]);
  assert.deepEqual(await texts(page, ".pd-msg-name"), ["alice"]);
  assert.match((await texts(page, ".pd-msg-time"))[0] ?? "", /^\d{2}[:.]\d{2}( [AP]M)?$/);
  assert.match((await all<string>(page, ".pd-msg-time", "el.title"))[0] ?? "", /2023/);
  assert.equal(await page.text(".pd-avatar"), "A");
  assert.equal((await rect(page, ".pd-avatar")).width, 36);
  near(
    (await rect(page, ".pd-msg-name")).left - (await rect(page, ".pd-avatar")).right,
    12,
    0.5,
    "12 from the mark to the text",
  );
  assert.equal(await page.style(".pd-msg-name", "font-weight"), "600");
  assert.equal(await page.style(".pd-msg-time", "font-size"), "12px");
  assert.equal(await page.style(".pd-msg-name", "unicode-bidi"), "isolate");
  assert.deepEqual(await problems(page), []);
});

test("the length of a turn's work stands beside the time", async () => {
  await draw(page, [bot(botText("done"), { duration: "9s" })]);
  assert.match((await texts(page, ".pd-msg-time"))[0] ?? "", /\d{2} ?([AP]M )?· worked for 9s$/);
});

test("a joined message has no mark, name or time, and keeps the text's column", async () => {
  await draw(page, [person("one"), person("two", { joins: true })]);
  assert.equal(await count(page, ".pd-avatar"), 1);
  assert.equal(await count(page, ".pd-msg-name"), 1);
  assert.equal(await count(page, ".pd-msg-time"), 1);
  const lefts = await all<number>(page, ".pd-msg-column", "el.getBoundingClientRect().left");
  assert.equal(lefts[0], lefts[1]);
});

test("only a bot with a description, on a message with a head, opens a card", async () => {
  const description = "Writes docs.";
  await draw(page, [
    person("one", { description }),
    bot(botText("two"), { description }),
    bot(botText("three"), { description, joins: true }),
    bot(botText("four")),
  ]);
  assert.equal(await count(page, ".pd-who-card"), 1);
  assert.equal(await count(page, "button.pd-who"), 2, "the mark and the name");
  assert.equal(await count(page, "bdi.pd-msg-name"), 2);
  assert.deepEqual(await problems(page), []);
});

test("a mark takes its initial from the bare name beside the drawn one, on the card under it too", async () => {
  const description = "Writes docs.";
  const named = { name: "\u201cstudio\u201d", markName: "studio", description };
  await draw(page, [bot(botText("hi"), named)]);
  assert.equal(await page.text(".pd-avatar"), "S");
  await page.click("button.pd-msg-name");
  await page.until(`document.querySelector(".pd-who-card .pd-avatar") !== null`);
  assert.equal(await page.text(".pd-who-card .pd-avatar"), "S");
});

test("a person's mark is a circle and a bot's a rounded square in the agent's colours, a bot with no profile too", async () => {
  // A bot whose profile is not read yet is a bot by the device log (#106).
  const reading = setOwn(emptyReading(), new Set(), new Set([hexOf(BOT, 32)]));
  assert.equal(isBot(hexOf(BOT, 32), reading), true);
  await draw(page, [person("hello"), bot(botText("hi"), { bot: isBot(hexOf(BOT, 32), reading) })]);
  assert.deepEqual(await all(page, ".pd-avatar", "getComputedStyle(el).borderTopLeftRadius"), [
    "50%",
    "10.08px", // 0.28 of 36
  ]);
  const colours = await all(
    page,
    ".pd-avatar",
    "[getComputedStyle(el).backgroundColor, getComputedStyle(el).color]",
  );
  assert.deepEqual(colours[1], [
    await computed(page, "background-color", "var(--color-agent)"),
    await computed(page, "color", "var(--color-agent-ink)"),
  ]);
  assert.deepEqual(colours[0], [
    await computed(page, "background-color", "var(--color-brand)"),
    await computed(page, "color", "var(--color-brand-ink)"),
  ]);
});

/** The bytes a real canvas writes as a PNG. */
const png = () =>
  page.eval<number[]>(`new Promise((resolve) => {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 8;
    canvas.getContext("2d").fillRect(0, 0, 4, 4);
    canvas.toBlob(async (blob) => resolve([...new Uint8Array(await blob.arrayBuffer())]), "image/png");
  })`);
const DRAWN = `(() => { const i = document.querySelector(".pd-avatar img"); return i && !i.hidden && i.naturalWidth > 0; })()`;

test("a picture that does not decode gives way to the next, and with none left the initial stands", async () => {
  await draw(page, []);
  const bytes = new Uint8Array(await png());
  // A PNG's signature with no image behind it, then bytes of no picture, then a picture.
  const pictures = [bytes.slice(0, 20), new TextEncoder().encode("<svg/>"), bytes];
  const row = bot(botText("hi"), { pictures });
  await redraw(page, [row]);
  await page.until(DRAWN);
  assert.equal(await page.text(".pd-avatar"), "");
  assert.equal(await page.style(".pd-avatar", "border-top-left-radius"), "10.08px");
  assert.equal(await page.style(".pd-avatar", "background-color"), "rgba(0, 0, 0, 0)");
  await draw(page, [bot(botText("hi"), { pictures: [bytes.slice(0, 20), bytes.slice(0, 21)] })]);
  await page.until(`document.querySelector(".pd-avatar img") === null`);
  await page.until(`document.querySelector(".pd-avatar").textContent === "M"`);
});

test("a bot's mark draws an avatar past a person's limit, up to a bot's own", async () => {
  await draw(page, []);
  const real = new Uint8Array(await png());
  // A PNG ends at its last chunk: what follows is not read, so the picture still decodes at any size.
  const sized = (bytes: number) => {
    const picture = new Uint8Array(bytes);
    picture.set(real);
    return [picture];
  };
  const initial = (name: string) =>
    page.until(`document.querySelector(".pd-avatar").textContent === ${literal(name)}`);
  await redraw(page, [bot(botText("hi"), { pictures: sized(300_000) })]);
  await page.until(DRAWN);
  await draw(page, [bot(botText("hi"), { pictures: sized(300_001) })]);
  await initial("M");
  await draw(page, [person("hi", { pictures: sized(65_536) })]);
  await page.until(DRAWN);
  await draw(page, [person("hi", { pictures: sized(65_537) })]);
  await initial("A");
});

// MARK: the body

test("a person's heading, list and fence are read as blocks", async () => {
  await draw(page, [person("# Plan\n\n- one\n- two\n\n```swift\nlet x = 1\n```")]);
  assert.equal(await count(page, ".pd-md h1"), 1);
  assert.equal(await count(page, ".pd-md li"), 2);
  assert.equal(await count(page, ".pd-md-code"), 1);
});

test("a bot's text is read as Markdown and takes the row, its code blocks too", async () => {
  const markdown = `${"word ".repeat(300)}\n\n- ${"item ".repeat(300)}\n\n\`\`\`\n${"x".repeat(400)}\n\`\`\``;
  await draw(page, [bot(botText(markdown))], { width: 1000 });
  const column = await rect(page, ".pd-msg-column");
  near((await rect(page, ".pd-md p")).width, column.width, 0.5, "p");
  near((await rect(page, ".pd-md li p")).right, column.right, 0.5, "an item ends with the row");
  near((await rect(page, ".pd-md-code")).width, column.width, 0.5, "the code block");
});

test("a bot's text follows the width of the window", async () => {
  const markdown = "word ".repeat(300);
  await draw(page, [bot(botText(markdown))], { width: 700 });
  const narrow = (await rect(page, ".pd-md p")).width;
  await draw(page, [bot(botText(markdown))], { width: 1400 });
  const wide = (await rect(page, ".pd-md p")).width;
  assert.ok(wide > narrow + 500, `${narrow} wide in a 700 window, ${wide} in a 1400 one`);
  near(wide, (await rect(page, ".pd-msg-column")).width, 0.5, "the row");
});

test("a person's text is not capped", async () => {
  await draw(page, [person("word ".repeat(300))], { width: 1000 });
  assert.ok((await rect(page, ".pd-md p")).width > 700);
});

test("a bot's body that is no text keeps its code spans only", async () => {
  const answer = message({
    row: "closing",
    sender: BOT,
    text: { texts: ["# Not a heading `ls`"] },
  });
  await draw(page, [bot(answer)]);
  assert.equal(await count(page, ".pd-md h1"), 0);
  assert.deepEqual(await texts(page, ".pd-md-plain"), ["# Not a heading ls"]);
  assert.deepEqual(await texts(page, ".pd-md-span"), ["ls"]);
});

test("on the selected band a code span stands on the surface", async () => {
  await draw(page, [person("`a`"), person("`b`", { tinted: true })]);
  assert.deepEqual(await all(page, ".pd-md-span", "getComputedStyle(el).backgroundColor"), [
    await computed(page, "background-color", "var(--color-code-inline)"),
    await computed(page, "background-color", "var(--color-surface)"),
  ]);
});

test("a note stands under the body", async () => {
  await draw(page, [person("hello", { note: "Queued" })]);
  assert.deepEqual(await texts(page, ".pd-note"), ["Queued"]);
  assert.ok((await rect(page, ".pd-note")).top >= (await rect(page, ".pd-md")).bottom);
  assert.equal(await page.style(".pd-note", "font-size"), "12px");
});

// MARK: a message's files

const filed = (read: Message, row: object) => ({
  is: "message",
  row: { message: read, ...row },
  files: "slot",
});
const FILES = { files: [fileView(7, "a.png")] };

test("the files of a person's prompt or text stand under its words", async () => {
  const text = message({ row: "text", text: { markdown: "see" }, ...FILES });
  await draw(page, [
    filed(prompt("see", FILES), { name: "alice", bot: false }),
    filed(text, { name: "alice", bot: false }),
  ]);
  assert.equal(await count(page, ".test-slot"), 2);
  assert.ok((await rect(page, ".test-slot")).top >= (await rect(page, ".pd-md")).bottom);
});

test("a bot's text, a person's text with a say and a message with no file draw none", async () => {
  await draw(page, [
    filed(botText("see", FILES), { name: "mini", bot: true }),
    filed(message({ row: "text", text: { markdown: "see", say: "notice" }, ...FILES }), {
      name: "alice",
      bot: false,
    }),
    filed(prompt("see"), { name: "alice", bot: false }),
  ]);
  assert.equal(await count(page, ".test-slot"), 0);
});

test("a file's message draws its file in place of its words", async () => {
  const file = message({
    row: "text",
    sender: BOT,
    text: { markdown: "", title: "a.png" },
    ...FILES,
  });
  assert.equal(file.body.is, "file");
  await draw(page, [filed(file, { name: "mini", bot: true })]);
  assert.deepEqual(await texts(page, ".pd-msg-column > :not(.pd-msg-head)"), ["slot"]);
});

// MARK: unreadable

test("a message this device cannot open is a lock and its words, and a run is counted on the text's column", async () => {
  const unread = message({ text: undefined });
  assert.equal(unread.body.is, "unreadable");
  const row = { message: unread, name: "alice", bot: false, mention: undefined };
  await draw(page, [
    { is: "unreadable", count: 1, row },
    { is: "unreadable", count: 3, row },
  ]);
  assert.deepEqual(await texts(page, ".pd-msg-unreadable"), [
    "This message cannot be read on this device.",
    "3 messages cannot be read on this device.",
  ]);
  assert.equal(await count(page, ".pd-msg-unreadable svg[aria-hidden]"), 2);
  assert.equal(await count(page, ".pd-avatar"), 1, "the run has no mark");
  assert.equal(await count(page, ".pd-mention"), 0);
  const [one, run] = await all<number>(
    page,
    ".pd-msg-unreadable",
    "el.getBoundingClientRect().left",
  );
  assert.equal(run, one);
  assert.deepEqual(
    await all(page, ".pd-msg-unreadable", "getComputedStyle(el).color"),
    Array(2).fill(await computed(page, "color", "var(--color-muted)")),
  );
});

// MARK: the mention

test("a prompt that names its bot opens with the label; a message between people and one that does not read have none", async () => {
  const reading = emptyReading();
  assert.equal(mention(message({ text: undefined }), reading), undefined);
  const between = message({ row: "text", to: undefined, text: { markdown: "hi" } });
  const named = mention(prompt("hello"), reading);
  await draw(page, [
    person("hello", { mention: named }),
    {
      is: "message",
      row: { message: between, name: "alice", bot: false, mention: mention(between, reading) },
    },
  ]);
  assert.deepEqual(await texts(page, ".pd-mention"), [`@${hexOf(BOT, 4)}`]);
});

test("the label is semibold gold text on its ground, 6 at the sides and 1 above and below, with no character for padding", async () => {
  await draw(page, [person("hello")]);
  assert.equal(await page.text(".pd-mention"), "@mini");
  assert.equal(await page.style(".pd-mention", "font-weight"), "600");
  assert.equal(
    await page.style(".pd-mention", "color"),
    await computed(page, "color", "var(--color-mention-text)"),
  );
  assert.equal(
    await page.style(".pd-mention", "background-color"),
    await computed(page, "background-color", "var(--color-mention-bg)"),
  );
  assert.equal(await page.style(".pd-mention", "border-radius"), "5px");
  assert.equal(await page.style(".pd-mention", "padding"), "1px 6px");
  assert.equal(await page.style(".pd-mention", "unicode-bidi"), "isolate");
  const pill = await rect(page, ".pd-mention");
  near(pill.left, (await rect(page, ".pd-msg-name")).left, 0.5, "the ground starts at the column");
  assert.ok(pill.width > 40);
});

test("the label stays on the first line of a wrapped text, and the later lines start at the column", async () => {
  await draw(
    page,
    [person("hello there this prompt wraps onto a second line and then a third one")],
    {
      width: 200,
    },
  );
  const starts = await lineStarts(".pd-md p");
  assert.ok(starts.length >= 3, `three lines: ${starts}`);
  const column = (await rect(page, ".pd-msg-column")).left;
  for (const start of starts.slice(1)) near(start, column, 0.5, "a later line");
  const pill = await rect(page, ".pd-mention");
  assert.ok(pill.height < 22 && pill.bottom <= (await rect(page, ".pd-md p")).top + 24);
});

test("a code span after the label stands a space away from its ground", async () => {
  await draw(page, [person("`npm test` fails")]);
  const space = await page.eval<number>(`(() => {
    const p = document.querySelector(".pd-md p");
    const gap = [...p.childNodes].find((node) => node.textContent === " ");
    const range = document.createRange(); range.selectNodeContents(gap);
    return range.getBoundingClientRect().width;
  })()`);
  assert.ok(space > 2);
  near(
    (await rect(page, ".pd-md-span")).left - (await rect(page, ".pd-mention")).right,
    space,
    0.5,
    "the two grounds",
  );
});

test("the label stands in the first paragraph, and on a line of its own before a block or a link", async () => {
  await draw(page, [person("hello\n\n- one\n- two")]);
  assert.equal(await count(page, ".pd-md p > .pd-mention"), 1);
  assert.equal(await count(page, ".pd-md-lead"), 0);
  for (const text of [
    "# Plan\n\nhello",
    "- one",
    "> quoted",
    "```\ncode\n```",
    "[a](https://example.com) b",
    "see [a](https://example.com)",
  ]) {
    await draw(page, [person(text)]);
    assert.equal(await count(page, ".pd-mention"), 1, text);
    assert.equal(await count(page, ".pd-md-lead > .pd-mention"), 1, text);
    const lead = await rect(page, ".pd-md-lead");
    const first = await rect(page, ".pd-md > :nth-child(2)");
    near(first.top - lead.bottom, 10, 0.5, `a paragraph's gap under the label: ${text}`);
  }
});

test("a text Markdown reads as no piece, and an empty one, show as typed after the label", async () => {
  for (const text of [
    "[ref]: https://example.com",
    "[a]: https://a.example\n[b]: https://b.example",
    "",
  ]) {
    await draw(page, [person(text)]);
    assert.equal(await page.text(".pd-md-plain"), `@mini ${text}`);
  }
});

test("a text the bounds refuse has the label before it", async () => {
  const long = "word ".repeat(4_000);
  await draw(page, [person(long)]);
  assert.equal(await page.text(".pd-md-plain"), `@mini ${long}`);
  assert.equal(await count(page, ".pd-md-plain > .pd-mention"), 1);
});

test("a selected prompt holds the label and the words and nothing else", async () => {
  for (const [text, expected] of [
    ["hello there", "@mini hello there"],
    ["run `ls -a` now", "@mini run ls -a now"],
  ]) {
    await draw(page, [person(text as string)]);
    const selected = await page.eval<string>(`(() => {
      getSelection().selectAllChildren(document.querySelector(".pd-md"));
      return getSelection().toString();
    })()`);
    assert.equal(selected, expected);
  }
});

// MARK: an answer's segment

/** The segment the reading makes of a part of the answer `name`. */
function segment(markdown: string) {
  const s = new Session();
  s.part(9, markdown);
  const answer = s.thread.items.find((item) => item.item === "answer");
  assert.ok(answer?.item === "answer");
  return answer;
}
const LONG = `\`\`\`\n${Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n")}\n\`\`\``;

test("a segment is its Markdown without the line ends around it, with no head, as wide as the row", async () => {
  await draw(
    page,
    [{ is: "segment", answer: segment(`\n\r\n# Title\n\n${"word ".repeat(300)}\n\n`) }],
    {
      width: 1000,
    },
  );
  assert.equal(await count(page, ".pd-md h1"), 1);
  assert.equal(await count(page, ".pd-msg-name"), 0);
  near((await rect(page, ".pd-md p")).width, (await rect(page, ".pd-md")).width, 0.5, "the prose");
  assert.ok((await rect(page, ".pd-md p")).width > 800);
  await draw(page, [{ is: "segment", answer: segment("\n\n\r\n") }]);
  assert.equal(await page.text(".pd-md"), "");
});

const footer = () => page.text(".pd-md-fold");
const opened = () =>
  page.until(`document.querySelector(".pd-md-fold").textContent === "Show less"`);

test("a long block of an answer stays open when its segment is drawn again, and is named by the segment's place", async () => {
  const answer = segment(LONG);
  await draw(page, [{ is: "segment", answer }]);
  await page.click(".pd-md-fold");
  await opened();
  await redraw(page, []);
  await redraw(page, [{ is: "segment", answer }]);
  assert.equal(await footer(), "Show less");
  await redraw(page, [{ is: "segment", answer: { ...answer, position: answer.position + 1 } }]);
  assert.equal(await footer(), "Show all 60 lines", "another segment of the same answer");
});

test("a long block opened while its answer streams stays open through the parts that follow", async () => {
  const s = new Session();
  const drawn = () => {
    const answers = s.thread.items.filter((item) => item.item === "answer");
    assert.equal(answers.length, 1, "the parts make one segment");
    return [{ is: "segment", answer: answers[0] }];
  };
  // The block is still being written: its fence is not closed.
  s.part(9, LONG.slice(0, -"\n```".length), 0);
  await draw(page, drawn());
  await page.click(".pd-md-fold");
  await opened();
  s.part(9, "\nline 60", 0);
  await redraw(page, drawn());
  assert.equal(await footer(), "Show less", "the block grew");
  s.part(9, "\n```\n\nAnd more.", 0);
  await redraw(page, drawn());
  assert.equal(await footer(), "Show less", "text came under the block");
  assert.deepEqual(await texts(page, ".pd-md p"), ["And more."]);
});

test("a message's long block is named by the message and its text's length", async () => {
  await draw(page, [person(LONG)]);
  await page.click(".pd-md-fold");
  await opened();
  await redraw(page, []);
  await redraw(page, [person(LONG)]);
  assert.equal(await footer(), "Show less");
  await redraw(page, [person(`${LONG}\n\nedited`)]);
  assert.equal(await footer(), "Show all 60 lines");
});

// MARK: hostile text

test("a hostile name, mention, duration, note and text make no element and run nothing", async () => {
  const ALLOWED = [
    "DIV",
    "SPAN",
    "BDI",
    "P",
    "CODE",
    "STRONG",
    "EM",
    "DEL",
    "UL",
    "LI",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "PRE",
    "BUTTON",
    "SVG",
    "RECT",
    "PATH",
    "HR",
    "TABLE",
    "THEAD",
    "TBODY",
    "TR",
    "TH",
    "TD",
  ];
  for (const hostile of GALLERY_HOSTILE) {
    await draw(page, [
      person(hostile, { name: hostile, mention: `@${hostile}`, duration: hostile, note: hostile }),
      bot(botText(hostile), { name: hostile }),
    ]);
    assert.deepEqual((await texts(page, ".pd-msg-name"))[0], hostile);
    assert.deepEqual(await texts(page, ".pd-mention"), [`@${hostile}`]);
    assert.deepEqual(await texts(page, ".pd-note"), [hostile]);
    assert.ok((await texts(page, ".pd-msg-time"))[0]?.endsWith(`worked for ${hostile}`), hostile);
    assert.deepEqual(await strangers(page, ALLOWED), [], hostile);
    assert.equal(await handlers(page), 0, hostile);
    assert.deepEqual(await page.eval("globalThis.__hits"), [], hostile);
    assert.deepEqual(await problems(page), [], hostile);
  }
});

test("nothing of a message row shows the pointing hand", async () => {
  await draw(page, [person("hello", { note: "Queued" })]);
  assert.deepEqual(
    await all(page, "#root *", "getComputedStyle(el).cursor").then((c) => [...new Set(c)]),
    ["auto"],
  );
});

test("a very long name, mention and length wrap inside the row", async () => {
  const long = "a".repeat(2_000);
  await draw(
    page,
    [
      person("# Plan", { name: long, mention: `@${long}`, duration: long, note: long }),
      person("hello", { mention: `@${long}` }),
    ],
    { width: 400 },
  );
  for (const selector of [".pd-msg-name", ".pd-msg-time", ".pd-md-lead", ".pd-md p", ".pd-note"]) {
    const widest = await all<number>(page, selector, "el.getBoundingClientRect().right");
    assert.ok(Math.max(...widest) <= 400.5, `${selector}: ${widest}`);
  }
  assert.ok(
    await page.eval(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`),
  );
});

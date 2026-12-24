/**
 * The files of a message, of a bot's file body and of a call's result in a real window (P4 U4): what is drawn,
 * and what only the engine can say (which bytes decode,
 * which object URLs are made, what the content policy lets through). The test page answers the fetches blob by blob, so
 * that every case waits for what it checks. The PNG is the 64x32 one of `test/fixtures/sdk/read-image.jsonl`.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { attribute, becomes, computed, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { waitFor } from "../window/wait.ts";
import type { Spec } from "./spec.ts";

const flag =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOElEQVR4nO3PsQkAAAzDsPz/dHpFliLwbFCaTBvvu94DAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAQcOkv4asq/aw0AAAAASUVORK5CYII=";
const FLAG = { base64: flag };

const picture = "01".repeat(32);
const report = "02".repeat(32);
const second = "03".repeat(32);
const third = "04".repeat(32);

const info = (blob: string, name: string, type = "application/octet-stream", size = 113) => ({
  blob,
  size,
  type,
  name,
});
const shot = info(picture, "shot.png", "image/png");
const pdf = info(report, "report.pdf", "application/pdf");

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

async function load(fixtures: Parameters<Page["load"]>[1] = {}): Promise<void> {
  await page.load("files.html", fixtures);
  await page.until("document.documentElement.dataset.ready === 'true'");
}
beforeEach(() => load());

const show = (spec: Spec | null) => page.eval(`void drawFiles(${literal(spec)})`);
const give = (blob: string, what: unknown) => page.eval(`giveFile("${blob}", ${literal(what)})`);
const asked = () => page.eval<string[]>("__asked");
const opened = () => page.eval<[string, string][]>("__opened");
const urls = () => page.eval<{ made: string[]; revoked: string[] }>("__urls");
const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);
const there = (selector: string, n = 1) =>
  page.until(`document.querySelectorAll(${literal(selector)}).length === ${n}`);
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((el) => el.textContent)`,
  );
/** The width and the height of the first element of `selector`, to the pixel. */
const size = (selector: string) =>
  page.eval<[number, number]>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return [Math.round(r.width), Math.round(r.height)]; })()`,
  );
const askedFor = (n: number) => waitFor(`${n} fetches`, async () => (await asked()).length >= n);
/** Every `img` has loaded, `n` of them. */
const pictures = (n = 1) =>
  page.until(
    `document.images.length === ${n} && [...document.images].every((i) => i.complete && i.naturalWidth > 0)`,
  );
/** The parts of a message's files in the order drawn: `images` for a row of thumbnails, `card` for a card of its own. */
const parts = () =>
  page.eval<string[]>(
    `[...document.querySelector(".pd-files").children].map((el) =>
      el.classList.contains("pd-thumbs") ? "images" : "card")`,
  );

// MARK: a person's files

test("an image and a PDF are a picture and a card in body order, and the image alone is fetched", async () => {
  await show({ kind: "message", files: [shot, pdf] });
  assert.deepEqual(await parts(), ["images", "card"]);
  await askedFor(1);
  await give(picture, FLAG);
  await pictures();
  assert.deepEqual(await asked(), [picture], "the PDF waits for a click");
  assert.deepEqual(await texts(".pd-file-name"), ["report.pdf"], "a thumbnail has no name line");
  assert.deepEqual(await texts(".pd-file-size"), ["113 bytes"]);
  assert.equal(await count(".pd-files > .pd-file-card svg"), 1, "an icon and no picture of a page");

  await show({ kind: "message", files: [pdf, shot] });
  assert.deepEqual(await parts(), ["card", "images"]);
});

test("images around a card keep the body's order, and the type alone makes an image", async () => {
  await show({
    kind: "message",
    files: [
      info(picture, "a.bin", "image/png"),
      info(second, "b.jpg", "image/jpeg"),
      info(report, "r.png", "application/pdf"),
      info(third, "c.gif", "image/gif"),
      info("05".repeat(32), "d.heic", "image/heic"),
    ],
  });
  assert.deepEqual(await parts(), ["images", "card", "images", "card"]);
  assert.equal(await count(".pd-thumbs:first-child .pd-thumb"), 2, "a run of images is one row");
  // The boxes are taller than the window may be: each is fetched once it is looked at.
  for (let row = 0; row < 3; row++) {
    await page.eval(`document.querySelectorAll(".pd-thumb")[${row}].scrollIntoView()`);
    await askedFor(row + 1);
  }
  assert.deepEqual((await asked()).sort(), [picture, second, third]);
});

test("each file opens on its own blob", async () => {
  await show({ kind: "message", files: [shot, pdf], opener: true });
  await give(picture, FLAG);
  await pictures();
  await page.click(".pd-file-picture");
  await page.until("__opened.length === 1");
  await page.click("button.pd-file-card");
  await page.until("__opened.length === 2");
  assert.deepEqual(await opened(), [
    [picture, "shot.png"],
    [report, "report.pdf"],
  ]);
});

test("with nowhere to open it, a card and a picture are no button and keep the arrow", async () => {
  await show({ kind: "message", files: [shot, pdf] });
  await give(picture, FLAG);
  await pictures();
  assert.equal(await count("button"), 0, "no name line to fold: the image is a thumbnail");
  assert.equal(await page.style(".pd-files > .pd-file-card", "cursor"), "auto");
  assert.equal(await page.style(".pd-file-picture", "cursor"), "auto");
});

test("an image the relay no longer holds is the file's card with its name and size", async () => {
  await show({ kind: "message", files: [shot] });
  await there(".pd-thumb-box");
  await give(picture, "gone");
  await there(".pd-thumb-box", 0);
  assert.deepEqual(await texts(".pd-file-card .pd-file-name"), ["shot.png"]);
  assert.deepEqual(await texts(".pd-file-card .pd-file-size"), ["113 bytes"]);
  assert.equal(await count("img"), 0);
});

test("a message with no files draws nothing", async () => {
  await show({ kind: "message", files: [] });
  assert.equal(await page.eval("document.getElementById('root').children.length"), 1, "the spacer");
});

// MARK: a bot's file

test("a bot's PNG named .png is the picture under its name line, fetched once", async () => {
  await show({ kind: "bot", files: [info(picture, "shot.png")], opener: true });
  await give(picture, FLAG);
  await pictures();
  assert.deepEqual(await size(".pd-file-picture"), [64, 32]);
  const below = await page.eval<boolean>(
    `document.querySelector(".pd-file-picture").getBoundingClientRect().top >=
      document.querySelector(".pd-image-name").getBoundingClientRect().bottom`,
  );
  assert.ok(below);
  assert.deepEqual(await asked(), [picture]);
  assert.equal(await attribute(page, "img", "alt"), "");
  assert.equal(await attribute(page, ".pd-file-open", "aria-label"), "shot.png");
  await page.click(".pd-file-picture");
  await page.until("__opened.length === 1");
  assert.deepEqual(await opened(), [[picture, "shot.png"]]);
});

test("with no opener the picture says its name to who cannot see it", async () => {
  await show({ kind: "bot", files: [info(picture, "shot.png")] });
  await give(picture, FLAG);
  await pictures();
  assert.equal(await attribute(page, "img", "alt"), "shot.png");
  assert.equal(await attribute(page, "img", "title"), "shot.png");
});

test("a file named .bin is the card at once, with no fetch", async () => {
  await show({ kind: "bot", files: [info(picture, "shot.bin")] });
  assert.equal(await count(".pd-thumb-box"), 0);
  assert.deepEqual(await texts(".pd-file-card .pd-file-name"), ["shot.bin"]);
  await page.eval("new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50)))");
  assert.deepEqual(await asked(), []);
});

test("a bot's file with no blob is a card of its title, with no size and nothing to open", async () => {
  await show({ kind: "bot", title: "notes.png", opener: true });
  assert.deepEqual(await texts(".pd-file-card .pd-file-name"), ["notes.png"]);
  assert.equal(await count(".pd-file-size"), 0);
  assert.equal(await count("button"), 0);
});

test("bytes that are no image leave the card", async () => {
  await show({ kind: "bot", files: [info(picture, "shot.png")] });
  await there(".pd-thumb-box");
  await give(picture, { text: "plain text" });
  await there(".pd-thumb-box", 0);
  assert.equal(await count(".pd-file-card"), 1);
  assert.equal(await count("img"), 0);
});

test("SVG and HTML named .png make no blob: URL", async () => {
  const sources = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" onload="__pwn(1)"/>',
    "<!doctype html><script>__pwn(2)</script>",
  ];
  await show({
    kind: "call",
    files: [info(picture, "a.png", "image/png"), info(second, "b.png", "image/png")],
  });
  await give(picture, { text: sources[0] });
  await give(second, { text: sources[1] });
  await there(".pd-file-card", 2);
  assert.deepEqual((await urls()).made, []);
  assert.equal(await count("img"), 0);
  assert.deepEqual(await page.eval("__hits"), []);
  assert.deepEqual(await problems(page), []);
});

test("a truncated PNG falls back to the card, with no blob: URL", async () => {
  // Cut in the header, in the pixels (which the engine's `img` still draws in part) and in the pixels' last bytes.
  const whole = Buffer.from(flag, "base64");
  const cuts = [40, 60, 100].map((length) => whole.subarray(0, length).toString("base64"));
  const blobs = [picture, second, third];
  await show({ kind: "call", files: blobs.map((blob) => info(blob, "cut.png", "image/png")) });
  for (const [i, blob] of blobs.entries()) await give(blob, { base64: cuts[i] });
  await there(".pd-file-card", 3);
  assert.deepEqual((await urls()).made, []);
  assert.equal(await count("img"), 0);
});

test("the grey box is a thumbnail's while the bytes load", async () => {
  await show({ kind: "bot", files: [info(picture, "shot.png")] });
  assert.deepEqual(await size(".pd-thumb-box"), [160, 160]);
  assert.equal(await count("button"), 0, "nothing to fold yet");
});

test("the image keeps its ratio within the width and the most height", async () => {
  for (const [blob, png, drawn] of [
    [picture, [3000, 600], [600, 120]],
    ["05".repeat(32), [2880, 1800], [256, 160]],
    [second, [500, 1600], [50, 160]],
    [third, [64, 32], [64, 32]],
  ] as const) {
    await show({ kind: "bot", files: [info(blob, "big.png")] });
    await give(blob, { png });
    await pictures();
    assert.deepEqual(await size(".pd-file-picture"), drawn, `${png}`);
    // A button around it (an opener) changes nothing of the size.
    await show({ kind: "bot", files: [info(blob, "big.png")], opener: true });
    await pictures();
    assert.deepEqual(await size(".pd-file-picture"), drawn, `${png} in its button`);
  }
});

// MARK: the fold

const label = () => attribute(page, "button.pd-image-name", "aria-label");

test("the name line folds the image away, and the fold is kept for that file", async () => {
  const shown: Spec = { kind: "bot", files: [info(picture, "shot.png")], opener: true };
  await show(shown);
  await give(picture, FLAG);
  await pictures();
  assert.equal(await label(), "Hide image");
  await page.click("button.pd-image-name");
  await there("img", 0);
  assert.equal(await label(), "Show image");
  assert.deepEqual(await texts(".pd-file-name"), ["shot.png"], "the name line stays");
  assert.deepEqual(await opened(), [], "the fold is no click on the image");
  // The row goes and comes back: this file's is folded, another's is not.
  await show(null);
  await show(shown);
  await there("button.pd-image-name");
  assert.equal(await count("img"), 0);
  await show(null);
  await show({ kind: "bot", files: [info(second, "other.png")] });
  await give(second, FLAG);
  await pictures();
  await show(shown);
  await page.click("button.pd-image-name");
  await pictures();
  assert.equal(await label(), "Hide image", "a second click opens it again");
  // A restart draws every image open.
  await page.click("button.pd-image-name");
  await there("img", 0);
  await load();
  await show(shown);
  await give(picture, FLAG);
  await pictures();
});

test("a folded row that is loading again is its name line alone", async () => {
  await show({ kind: "bot", files: [info(picture, "shot.png")] });
  await give(picture, FLAG);
  await pictures();
  await page.click("button.pd-image-name");
  await there("img", 0);
  // Another store, as after the cache dropped the image: the same page, so the fold is held.
  await show({ kind: "bot", files: [info(picture, "shot.png")], host: "window" });
  await page.until("!document.querySelector('button.pd-image-name')");
  assert.equal(await count(".pd-thumb-box"), 0);
  assert.ok((await size(".pd-image-row"))[1] < 30);
});

test("a person's image has no name line and nothing to fold", async () => {
  await show({ kind: "message", files: [shot] });
  await give(picture, FLAG);
  await pictures();
  assert.equal(await count(".pd-image-name"), 0);
  assert.equal(await count(".pd-image-row"), 0);
});

// MARK: a person's images as thumbnails

/** The box of every `img`: its top and its size, to the pixel. */
const boxes = () =>
  page.eval<{ top: number; width: number; height: number }[]>(
    `[...document.images].map((i) => { const r = i.getBoundingClientRect();
      return { top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })`,
  );

test("a message's images are thumbnails at most 160 high that keep their ratio, a single one too", async () => {
  await show({ kind: "message", files: [shot] });
  assert.deepEqual(await size(".pd-thumb-box"), [160, 160], "the grey box while it loads");
  await give(picture, { png: [640, 640] });
  await pictures();
  assert.deepEqual(await size(".pd-file-picture"), [160, 160]);
  await show({ kind: "message", files: [info(second, "tall.png", "image/png")] });
  await give(second, { png: [400, 1500] });
  await pictures();
  assert.deepEqual(await size(".pd-file-picture"), [43, 160]);
  await show({ kind: "message", files: [info(third, "small.png", "image/png")] });
  await give(third, FLAG);
  await pictures();
  assert.deepEqual(await size(".pd-file-picture"), [64, 32], "a small one is not stretched");
});

test("three images are one row, the fourth and fifth wrap under it", async () => {
  const blobs = [picture, second, third, "05".repeat(32), "06".repeat(32)];
  await show({ kind: "message", files: blobs.map((blob) => info(blob, "s.png", "image/png")) });
  for (const blob of blobs) await give(blob, { png: [640, 640] });
  await pictures(5);
  const all = await boxes();
  assert.ok(all.every((box) => box.height <= 160));
  assert.deepEqual(
    all.map((box) => box.top === all[0]?.top),
    [true, true, true, false, false],
    "three fit in 600 points (160 wide, 8 between), a fourth would need 664",
  );
  const [, row] = await size(".pd-thumbs");
  assert.equal(row, 160 * 2 + 8, "two rows and the gap between");
});

test("a very wide image stays inside the row's width, with its ratio and under 160 high", async () => {
  await show({ kind: "message", files: [shot, info(second, "b.png", "image/png")] });
  await give(picture, { png: [3000, 100] });
  await give(second, FLAG);
  await pictures(2);
  const edge = await page.eval<number>(
    "document.querySelector('.pd-thumbs').getBoundingClientRect().right",
  );
  const [wide] = await boxes();
  assert.ok(wide && wide.width <= 600 && wide.height <= 160);
  assert.ok(Math.abs((wide?.width ?? 0) / (wide?.height ?? 1) - 30) < 0.6);
  const right = await page.eval<number>(
    "Math.max(...[...document.images].map((i) => i.getBoundingClientRect().right))",
  );
  assert.ok(right <= edge + 0.5, `${right} past ${edge}`);
});

test("a thumbnail says its name and size on hover and opens its own blob with a click", async () => {
  await show({
    kind: "message",
    files: [shot, info(second, "b.png", "image/png", 2048)],
    opener: true,
  });
  await give(picture, FLAG);
  await give(second, FLAG);
  await pictures(2);
  assert.deepEqual(await page.eval("[...document.images].map((i) => i.title)"), [
    "shot.png (113 bytes)",
    "b.png (2 KB)",
  ]);
  await page.click(".pd-thumb:nth-child(2) .pd-file-picture");
  await page.until("__opened.length === 1");
  assert.deepEqual(await opened(), [[second, "b.png"]]);
  assert.equal(await page.style(".pd-file-picture", "cursor"), "pointer");
});

// MARK: a row reused for another file

test("a row reused for another file draws its grey box while the new fetch runs", async () => {
  await show({ kind: "bot", files: [info(picture, "first.png")] });
  await give(picture, FLAG);
  await pictures();
  await show({ kind: "bot", files: [info(second, "second.png")] });
  assert.equal(await count("img"), 0, "not the first file's image under the second's name");
  assert.equal(await count(".pd-thumb-box"), 1);
});

test("a late image of the old file is not drawn under the new name", async () => {
  await show({ kind: "bot", files: [info(picture, "first.png")] });
  await askedFor(1);
  await show({ kind: "bot", files: [info(second, "second.png")] });
  await give(second, FLAG);
  await pictures();
  await give(picture, { png: [400, 300] });
  await page.until("__urls.made.length === 2");
  assert.deepEqual(await size("img"), [64, 32]);
  assert.deepEqual(await texts(".pd-file-name"), ["second.png"]);
  assert.equal(await count("img"), 1);
});

// MARK: fetched when seen

test("an image out of view is fetched when it comes into view, not before", async () => {
  await show({ kind: "bot", files: [info(picture, "shot.png")], above: 4000 });
  await page.eval("new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50)))");
  assert.deepEqual(await asked(), []);
  await page.eval("document.querySelector('.pd-image-row').scrollIntoView()");
  await askedFor(1);
});

test("a row that comes back for an image already held is drawn at once, in view or not, with no second fetch", async () => {
  const shown: Spec = { kind: "bot", files: [info(picture, "shot.png")] };
  await show(shown);
  await give(picture, FLAG);
  await pictures();
  await show(null);
  await page.eval("window.scrollTo(0, 0)");
  await show({ ...shown, above: 4000 });
  assert.equal(await count("img"), 1, "no grey box first: nothing above or below it moves");
  assert.equal(await count(".pd-thumb-box"), 0);
  assert.deepEqual(await asked(), [picture]);
});

// MARK: a call's images

test("a call's images are a row of thumbnails, whatever their names, at most 160 high", async () => {
  const files = [info(picture, "a.bin"), info(second, "b.txt", "text/plain")];
  await show({ kind: "call", files });
  assert.equal(await count(".pd-thumb-box"), 2);
  assert.deepEqual(await size(".pd-thumb-box"), [160, 160]);
  await askedFor(2);
  await give(picture, { png: [640, 640] });
  await give(second, FLAG);
  await pictures(2);
  assert.deepEqual(await size(".pd-thumb:nth-child(1) img"), [160, 160]);
  assert.deepEqual(
    await size(".pd-thumb:nth-child(2) img"),
    [64, 32],
    "a small one is not stretched",
  );
  assert.equal(await page.style(".pd-thumbs", "column-gap"), "8px");
});

test("wide thumbnails of a call wrap and none leaves the row's width", async () => {
  const blobs = [picture, second, third];
  await show({ kind: "call", files: blobs.map((blob) => info(blob, "w.png")), opener: true });
  for (const blob of blobs) await give(blob, { png: [640, 160] });
  await pictures(3);
  const right = await page.eval<number>(
    "Math.max(...[...document.images].map((i) => i.getBoundingClientRect().right))",
  );
  const edge = await page.eval<number>(
    "document.querySelector('.pd-thumbs').getBoundingClientRect().right",
  );
  assert.ok(right <= edge + 0.5, `${right} past ${edge}`);
  const [width, height] = await size("img");
  assert.ok(Math.abs(width / height - 4) < 0.1, `${width} x ${height} keeps its ratio`);
  const tops = new Set((await boxes()).map((box) => Math.round(box.top)));
  assert.equal(tops.size, 3, "each is wider than half the row, so each has a row of its own");
});

test("a call's thumbnail opens with the name the call's path gives it", async () => {
  await show({
    kind: "call",
    files: [info(picture, "image-1.png", "image/png")],
    path: "/work/assets/Logo.PNG",
    opener: true,
  });
  await give(picture, FLAG);
  await pictures();
  assert.equal(await attribute(page, ".pd-file-open", "aria-label"), "Logo.PNG");
  assert.equal(await attribute(page, "img", "title"), "Logo.PNG");
  await page.click(".pd-file-picture");
  await page.until("__opened.length === 1");
  assert.deepEqual(await opened(), [[picture, "Logo.PNG"]]);
});

test("a call with no images draws nothing", async () => {
  await show({ kind: "call", files: [] });
  assert.equal(await page.eval("document.getElementById('root').children.length"), 1, "the spacer");
});

// MARK: the contract, the policy and hostile names

test("the bytes come from the host's `files:fetch`, and the policy lets the blob: image load", async () => {
  await load({ fetchFile: { is: "file", bytes: new Uint8Array(Buffer.from(flag, "base64")) } });
  await show({ kind: "bot", files: [info(picture, "shot.png")], host: "window" });
  await pictures();
  assert.ok((await attribute(page, "img", "src"))?.startsWith("blob:"));
  assert.deepEqual(
    (await page.calls()).filter((call) => call.method === "fetchFile").map((c) => c.argument),
    [{ channel: "3f".repeat(32), blob: picture }],
  );
  assert.deepEqual(await problems(page), []);
});

test("a hostile name is text: no element made, direction controls written out, drawn isolated", async () => {
  const name = '"><img src=x onerror="__pwn(3)">‮gnp.exe';
  const marked = '"><img src=x onerror="__pwn(3)">[U+202E]gnp.exe';
  await show({
    kind: "message",
    files: [info(report, name, "application/pdf"), info(picture, name, "image/png")],
  });
  await give(picture, FLAG);
  await pictures();
  assert.deepEqual(
    await texts(".pd-file-name"),
    [marked],
    "the card's: a thumbnail has no name line",
  );
  assert.equal(await count("img"), 1, "the fetched picture alone");
  assert.equal(await attribute(page, "img", "alt"), marked);
  assert.equal(await attribute(page, "img", "title"), `${marked} (113 bytes)`);
  assert.equal(await page.style(".pd-file-name", "unicode-bidi"), "isolate");
  assert.deepEqual(await page.eval("__hits"), []);
  assert.deepEqual(await problems(page), []);
});

test("a name of thousands of characters wraps inside the column", async () => {
  await show({
    kind: "message",
    files: [info(report, `${"n".repeat(3000)}.pdf`, "application/pdf")],
  });
  const [width] = await size(".pd-file-card");
  assert.ok(width <= 600, `${width}`);
});

test("the card and the picture take the tokens' colours in the dark theme too", async () => {
  await page.eval("document.documentElement.dataset.theme = 'dark'");
  await show({ kind: "message", files: [shot, pdf] });
  assert.equal(
    await page.style(".pd-thumb-box", "background-color"),
    await computed(page, "background-color", "var(--color-surface)"),
  );
  assert.equal(
    await page.style(".pd-file-size", "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
});

test("the name line answers the keyboard", async () => {
  await show({ kind: "bot", files: [shot] });
  await give(picture, FLAG);
  await pictures();
  await page.eval("document.querySelector('button.pd-image-name').focus()");
  await becomes(page, "button.pd-image-name", ":focus");
  await page.type("\r");
  await there("img", 0);
});

test("in a slot that gives its children no width, the files still take the column's", async () => {
  await page.eval(
    `void Object.assign(document.getElementById("root").style,
      { display: "flex", flexDirection: "column", alignItems: "flex-start" })`,
  );
  await show({ kind: "bot", files: [shot] });
  assert.deepEqual(await size(".pd-thumb-box"), [160, 160]);
  await show({ kind: "message", files: [shot] });
  assert.deepEqual(await size(".pd-thumb-box"), [160, 160]);
  await show({ kind: "call", files: [info(second, "a.png"), info(third, "b.png")] });
  assert.deepEqual(await size(".pd-thumb-box"), [160, 160]);
});

// MARK: a text file's first lines

const text = (blob: string, name = "notes.txt", length = 113) =>
  info(blob, name, "text/plain", length);
const PREVIEW = ".pd-file-preview";
const lines = () => texts(`${PREVIEW} text`);
const turns = () =>
  page.eval("new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50)))");

test("a text file's card shows its first lines over its name, and the icon stands until then", async () => {
  await show({ kind: "message", files: [text(picture)], opener: true, preview: true });
  await askedFor(1);
  assert.equal(await count(PREVIEW), 0, "no loading state: the card is the icon's");
  assert.equal(await count(".pd-file-card svg"), 1);
  await give(picture, { text: "one\n  two  spaced\n<img src=x onerror=__pwn(1)>\n\n" });
  await there(PREVIEW);
  assert.deepEqual(await lines(), ["one", "  two  spaced", "<img src=x onerror=__pwn(1)>"]);
  assert.equal(await count("img"), 0, "markup is drawn as written");
  assert.deepEqual(await page.eval("__hits"), []);
  assert.equal(await attribute(page, PREVIEW, "aria-hidden"), "true");
  const above = await page.eval<boolean>(
    `document.querySelector("${PREVIEW}").getBoundingClientRect().bottom <=
      document.querySelector(".pd-file-name").getBoundingClientRect().top`,
  );
  assert.ok(above);
  assert.equal((await size(PREVIEW))[0], 480);
  // The leading spaces are drawn, not collapsed.
  const widths = await page.eval<number[]>(
    `[...document.querySelectorAll("${PREVIEW} text")].map((t) => t.getComputedTextLength())`,
  );
  assert.ok((widths[1] as number) > 4 * (widths[0] as number), `${widths}`);
  assert.equal(await page.style(PREVIEW, "cursor"), "pointer");
  await page.click(PREVIEW);
  await page.until("__opened.length === 1");
  assert.deepEqual(await opened(), [[picture, "notes.txt"]], "the preview is the card's click");
  assert.deepEqual(await asked(), [picture]);
});

test("a bot's .md and .csv file show theirs too, with nowhere to open and the arrow", async () => {
  for (const [blob, name] of [
    [picture, "a.md"],
    [second, "b.CSV"],
  ] as const) {
    await show({ kind: "bot", files: [text(blob, name)], preview: true });
    await give(blob, { text: "# title" });
    await there(PREVIEW);
    assert.deepEqual(await lines(), ["# title"]);
    assert.equal(await count("button"), 0);
    assert.equal(await page.style(".pd-file-card", "cursor"), "auto");
  }
});

test("no preview and no fetch for another sender, another type or a file over 20 MiB; 20 MiB is fetched", async () => {
  await show({ kind: "message", files: [text(picture)] });
  await turns();
  assert.deepEqual(await asked(), [], "a sender whose files show none");
  const none = ["page.html", "sheet.xlsx", "paper.pdf", "letter.docx", "noext", ".txt"];
  await show({
    kind: "message",
    files: [...none.map((name) => text(second, name)), text(report, "big.txt", (20 << 20) + 1)],
    preview: true,
  });
  await turns();
  assert.deepEqual(await asked(), []);
  await show({ kind: "message", files: [text(third, "limit.txt", 20 << 20)], preview: true });
  await askedFor(1);
  assert.deepEqual(await asked(), [third]);
});

test("a card gets its preview when the device list makes its sender one of one's own, and loses it with that", async () => {
  const shown: Spec = { kind: "message", files: [text(picture)] };
  await show(shown);
  await turns();
  assert.deepEqual(await asked(), []);
  await show({ ...shown, preview: true });
  await askedFor(1);
  await give(picture, { text: "now" });
  await there(PREVIEW);
  await show(shown);
  await there(PREVIEW, 0);
  assert.equal(await count(".pd-file-card"), 1);
  assert.deepEqual(await asked(), [picture]);
});

test("a file the relay no longer holds, bytes that are no text and an empty one keep the icon card", async () => {
  for (const [blob, what] of [
    [picture, "gone"],
    [second, { base64: Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1]).toString("base64") }],
    [report, { text: " \n\n" }],
  ] as const) {
    await show({ kind: "message", files: [text(blob)], preview: true });
    await askedFor(1);
    await give(blob, what);
    await turns();
    assert.equal(await count(PREVIEW), 0);
    assert.equal(await count(".pd-file-card svg"), 1);
  }
});

test("a card out of view is fetched when it comes into view, and a reused one never shows the old lines", async () => {
  await show({ kind: "message", files: [text(picture)], preview: true, above: 4000 });
  await turns();
  assert.deepEqual(await asked(), []);
  await page.eval("document.querySelector('.pd-file-card').scrollIntoView()");
  await askedFor(1);
  await give(picture, { text: "first" });
  await there(PREVIEW);
  await show({ kind: "message", files: [text(second, "other.txt")], preview: true });
  assert.equal(await count(PREVIEW), 0);
  // The same card under a name with no preview drops what it drew.
  await give(second, { text: "second" });
  await there(PREVIEW);
  await show({ kind: "message", files: [text(second, "other.bin")], preview: true });
  await there(PREVIEW, 0);
});

test("a line fits the page at its columns and one more would not; twelve lines stay under 200 high", async () => {
  await show({ kind: "message", files: [text(picture)], preview: true });
  await give(picture, { text: `${"M".repeat(300)}\n${"row\n".repeat(40)}` });
  await there(PREVIEW);
  const drawn = await lines();
  assert.equal(drawn.length, 12);
  const long = await page.eval<number>(
    `document.querySelector("${PREVIEW} text").getComputedTextLength()`,
  );
  const one = long / (drawn[0] as string).length;
  assert.ok(long <= 480 - 16, `${long} fits inside the insets`);
  assert.ok(long + one > 480 - 16, `${long} + ${one} would not`);
  const [, height] = await size(PREVIEW);
  assert.ok(height <= 200, `${height}`);
});

test("a narrow column scales the page down whole", async () => {
  await show({ kind: "message", files: [text(picture)], preview: true });
  await give(picture, { text: "a\nb\nc\nd" });
  await there(PREVIEW);
  const [width, height] = await size(PREVIEW);
  await page.eval(`void (document.getElementById("root").style.width = "240px")`);
  const [small, low] = await size(PREVIEW);
  assert.equal(small, 240);
  assert.ok(
    Math.abs(low / height - small / width) < 0.05,
    `${small} x ${low} of ${width} x ${height}`,
  );
  await page.eval(`void (document.getElementById("root").style.width = "600px")`);
});

test("image bytes behind a text file's name are drawn on its card, at most 200 high", async () => {
  await show({ kind: "message", files: [text(picture)], preview: true });
  await give(picture, { png: [400, 600] });
  await pictures();
  const [width, height] = await size(".pd-file-card img");
  assert.ok(height <= 200 && Math.abs(width / height - 2 / 3) < 0.05, `${width} x ${height}`);
});

/**
 * The reply window's page in a real window: the output drawn whole as a bot's text is, its title on the window,
 * `Copy`, Escape, this Mac's appearance, and hostile text. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content } from "../../../app/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { count, rect } from "../rows/page.ts";
import { WIDE } from "../table/wide.ts";
import { problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { hostileTexts } from "../window/pages/hostile-texts.ts";
import { testPages } from "../window/pages.ts";
import { calls, frames, PREFS } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const TEXT = ".pd-reply-text";
const COPY = ".pd-reply-foot button";

/** The window of `content`, with its page run up to its drawing. */
async function load(content: Content | null, fixtures: Fixtures = {}) {
  await page.load(
    "reply.html",
    {
      windowContent: content,
      closeWindow: undefined,
      writeClipboard: undefined,
      openLink: undefined,
      prefs: PREFS,
      ...fixtures,
    },
    { kind: "reply", ...(content && { content }) },
  );
}

async function reply(output: string, title = "Agent replied") {
  await load({ kind: "reply", title, output });
  await page.until(`document.querySelector(${literal(TEXT)}) !== null`);
  await page.eval("document.fonts.ready.then(() => true)");
}

const closes = async () => (await calls(page, "closeWindow")).length;

test("the window takes the reply's title and draws its output as Markdown, whole", async () => {
  const code = Array.from({ length: 60 }, (_, n) => `line ${n}`).join("\n");
  await reply(`# Result\n\nThe **tests** pass.\n\n\`\`\`\n${code}\n\`\`\``);
  assert.equal(await page.eval("document.title"), "Agent replied");
  assert.equal(await page.text(`${TEXT} h1, ${TEXT} h2`), "Result");
  assert.equal(await page.text(`${TEXT} strong`), "tests");
  assert.equal(await page.text(`${TEXT} pre`), code, "no block is folded");
  assert.equal(await count(page, ".pd-md-fold"), 0);
  assert.deepEqual(await problems(page), []);
});

test("the text scrolls over a Copy that stays in view, and is selected without it", async () => {
  const output = Array.from({ length: 200 }, (_, n) => `paragraph ${n}`).join("\n\n");
  await reply(output);
  const [text, button, height] = [
    await rect(page, TEXT),
    await rect(page, COPY),
    await page.eval<number>("innerHeight"),
  ];
  assert.ok(button.bottom <= height && button.top >= text.bottom);
  assert.ok(button.right > (await page.eval<number>("innerWidth")) - 24, "at the right");
  assert.equal(
    await page.eval(`((t) => t.scrollHeight > t.clientHeight)(document.querySelector("${TEXT}"))`),
    true,
  );
  assert.equal(await page.eval("document.documentElement.scrollHeight <= innerHeight"), true);
  await page.selectAll();
  await page.until("getSelection().toString().includes('paragraph 199')");
  assert.equal(await page.eval("getSelection().toString().includes('Copy')"), false);
});

test("a word longer than the window does not scroll it sideways", async () => {
  await reply("x".repeat(3000));
  assert.equal(
    await page.eval(`((t) => t.scrollWidth <= t.clientWidth)(document.querySelector("${TEXT}"))`),
    true,
  );
});

test("Copy puts the output as written on the clipboard, all of it", async () => {
  const output = `# Result\n${"line\n".repeat(400)}`;
  await reply(output);
  await page.click(COPY);
  await waitFor("the copy", async () => (await calls(page, "writeClipboard")).length === 1);
  assert.equal(await page.text(COPY), "Copy");
  assert.deepEqual(await calls(page, "writeClipboard"), [{ text: output }]);
});

test("Escape closes the window", async () => {
  await reply("Done.");
  await page.press("Escape");
  await waitFor("the close", async () => (await closes()) === 1);
});

test("Escape with a link's question open closes the question alone", async () => {
  await reply("[the docs](https://example.com/a)");
  // Also after a press on the question's words, which puts the focus on the question itself.
  for (const spot of [undefined, "dialog[open] .pd-dialog-body"]) {
    await page.click(`${TEXT} [role=link]`);
    await page.until("document.querySelector('dialog[open]') !== null");
    if (spot) await page.click(spot);
    await page.press("Escape");
    await page.until("document.querySelector('dialog[open]') === null");
    await frames(page);
    assert.equal(await closes(), 0, spot);
  }
  await page.press("Escape");
  await waitFor("the close", async () => (await closes()) === 1);
});

test("an empty output draws the window with its Copy", async () => {
  await reply("");
  assert.equal(await page.text(TEXT), "");
  assert.equal(await count(page, COPY), 1);
  assert.deepEqual(await problems(page), []);
});

test("a window with no reply to show closes", async () => {
  await load(null);
  await waitFor("the close", async () => (await closes()) === 1);
  assert.equal(await count(page, TEXT), 0);
});

test("the window follows this Mac's appearance", async () => {
  await load(
    { kind: "reply", title: "t", output: "x" },
    { prefs: { ...PREFS, appearance: "Dark" } },
  );
  await page.until("document.documentElement.dataset.theme === 'dark'");
  await page.emit("prefs:changed", { ...PREFS, appearance: "Light" });
  await page.until("document.documentElement.dataset.theme === 'light'");
});

test("hostile text in the title and the output makes no element that runs or loads", async () => {
  const output = hostileTexts("http://127.0.0.1:1").join("\n\n");
  await reply(output, '<img src=x onerror="__pwn(1)">');
  await frames(page);
  assert.equal(
    await page.eval(
      `document.querySelectorAll("img, script:not([src^='./assets'], [src^='../assets']), iframe, object, embed, form, input, [onerror], [onload], a[href]").length`,
    ),
    0,
  );
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
});

test("a wide table scrolls in its card: the reply window opens no table's window", async () => {
  await reply(WIDE);
  await frames(page);
  assert.equal(await count(page, ".pd-md-table-open"), 0);
  assert.equal(
    await page.eval(
      "((c) => c.scrollWidth > c.clientWidth)(document.querySelector('.pd-md-table'))",
    ),
    true,
  );
  assert.deepEqual(await problems(page), []);
});

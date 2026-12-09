/**
 * The thread column's list as it scrolls, in a real window: it opens at its end and stays there (the thread cases of
 * `ThreadScrollTests`), holds what the reader looks at when an older page lands between the opening message and the replies, asks that
 * page while its top row shows, goes to a row when asked, and draws a long thread in time. Scrolls are the list's own; wheels are the
 * system's. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json } from "../../../desktop/host-interface.ts";
import { refKey } from "../../../desktop/pages/shared/reading/ids.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { ALICE, BOT, keyOf, RAN, READ, type Ref, START, task } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { PAINT_LIMIT_MS } from "../window/paint-limit.ts";
import { calls, frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import {
  AT_END,
  answerPage,
  arrives,
  GAP,
  given,
  has,
  LIST,
  lineRow,
  list,
  load,
  messageRow,
  paged,
  png,
  show,
  tell,
  threadOf,
} from "./list-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

const gap = () => page.eval<number>(GAP);
const scrollTop = () => page.eval<number>(`${LIST}.scrollTop`);
/** How far under the list's top the element `selector` names starts. */
const offset = (selector: string) =>
  page.eval<number>(
    `document.querySelector(${literal(selector)}).getBoundingClientRect().top - ${LIST}.getBoundingClientRect().top`,
  );

/** The reader's own scroll, heard by the page before the test goes on. */
async function scrollTo(top: number) {
  await page.eval(`void (${LIST}.scrollTop = ${top})`);
  await frames(page);
}

/** Scrolls so that what `selector` names starts 4 above the list's top: it is the first thing in view. */
async function readerAt(selector: string) {
  await page.eval(
    `void (${LIST}.scrollTop += document.querySelector(${literal(selector)}).getBoundingClientRect().top -
      ${LIST}.getBoundingClientRect().top + 4)`,
  );
  await frames(page);
}

/** `n` texts of the bot, each a few lines high. */
const fill = (talk: Talk, n: number): Ref[] =>
  Array.from({ length: n }, () =>
    talk.put(
      1,
      BOT,
      { markdown: `m${talk.position} ${"word ".repeat(40)}` },
      { re: talk.prompt, inThread: true },
    ),
  );

// MARK: the end

test("a thread opens at its end, and one shorter than the view stands under the top", async () => {
  const talk = new Talk();
  fill(talk, 30);
  await list(page, talk);
  assert.ok((await scrollTop()) > 0, "precondition: longer than the view");
  assert.ok((await gap()) <= 1);

  const short = new Talk();
  fill(short, 1);
  await list(page, short);
  assert.equal(await scrollTop(), 0);
  assert.equal(await offset(".pd-day"), 16);
});

test("the end is followed while an answer streams, a request arrives and images take their height", async () => {
  const talk = new Talk();
  fill(talk, 20);
  await list(page, talk, {}, { fetchFile: { is: "file", bytes: png(400, 300) } });
  let from = talk.views.length;
  talk.part(200, "first ");
  await arrives(page, talk, from);
  for (let n = 0; n < 5; n++) {
    from = talk.views.length;
    talk.part(200, `\n\nparagraph ${n}`);
    await arrives(page, talk, from);
    assert.ok((await gap()) <= 1, `part ${n}: ${await gap()}`);
  }
  from = talk.views.length;
  talk.put(9, BOT, { title: "Allow?", request: {} }, { re: talk.prompt, inThread: true });
  await arrives(page, talk, from, ".pd-request");
  assert.ok((await gap()) <= 1);

  // What keeps the end is the list's follower.
  await unanchored();
  from = talk.views.length;
  const shot = talk.line("Read(shot.png)");
  const line = shot[1].toString(16).padStart(2, "0").repeat(16);
  talk.put(1, BOT, { say: "image", line }, { inThread: true, files: [fileView(7, "a.png")] });
  await arrives(page, talk, from);
  await page.until(`document.querySelector(".pd-thumb img")?.getBoundingClientRect().height > 50`);
  await frames(page);
  assert.ok((await gap()) <= 1, `${await gap()} under the view`);
});

test("a reader who scrolled up is not moved by a reply, and another thread opens at its end", async () => {
  const talk = new Talk();
  const first = fill(talk, 30);
  const other = talk.put(2, ALICE, { text: "another" }, { to: BOT });
  talk.put(3, BOT, {}, { re: other });
  for (let n = 0; n < 30; n++)
    talk.put(1, BOT, { markdown: `other ${n} ${"word ".repeat(40)}` }, { thread: other });
  await list(page, talk);
  await readerAt(`${messageRow(first[5] as Ref)} .pd-msg-body`);
  const was = await scrollTop();
  const from = talk.views.length;
  const added = talk.put(1, BOT, { markdown: "one more" }, { inThread: true });
  await arrives(page, talk, from, messageRow(added));
  assert.equal(await scrollTop(), was);

  await show(page, { ...given(talk), thread: keyOf(other) });
  await page.until(`document.querySelector(".pd-thread-root").textContent.includes("another")`);
  await page.until(AT_END);
  assert.ok((await scrollTop()) > 0);
  await scrollTo(100);
  await show(page, given(talk));
  await page.until(has(messageRow(added)));
  await page.until(AT_END);
});

// MARK: an older page

/** Turns the engine's own anchoring off: what holds the view is then the list's, which an engine without it (design 3.4) has alone. */
const unanchored = () => page.eval(`void (${LIST}.style.overflowAnchor = "none")`);

/**
 * Brings `past`'s replies in with the reader at `target`, the first thing in view, and says how far `held` moved: `target` itself unless
 * the page takes it away.
 */
async function older(past: Talk, target: string, held = target) {
  await unanchored();
  await readerAt(target);
  const before = await offset(held);
  const rows = await page.eval<number>(`document.querySelector(".pd-thread-rows").scrollHeight`);
  await tell(page, delivered(past));
  await page.until(`document.querySelector(".pd-thread-rows").scrollHeight > ${rows}`);
  await frames(page);
  return (await offset(held)) - before;
}

const still = (moved: number) => assert.ok(Math.abs(moved) < 1, `${moved} px`);
const body = (ref: Ref) => `${messageRow(ref)} .pd-msg-body`;

test("an older page leaves the message in view where it was", async () => {
  const { talk, past } = paged();
  const held = fill(talk, 20);
  fill(past, 10);
  await list(page, talk);
  still(await older(past, body(held[3] as Ref)));
});

test("a call's line stays where it was when it loses its head to the older page", async () => {
  const { talk, past } = paged();
  const first = talk.line("Bash: held");
  fill(talk, 20);
  fill(past, 10);
  await list(page, talk);
  assert.ok(await page.eval(has(`${lineRow(first)} .pd-msg-head`)), "precondition");
  still(await older(past, `${lineRow(first)} .pd-call`));
  assert.equal(await page.eval(has(`${lineRow(first)} .pd-msg-head`)), false);
});

test("a call between others stays where it was", async () => {
  const { talk, past } = paged();
  const held = Array.from({ length: 40 }, (_, n) => talk.line(`Bash: ${n}`));
  fill(past, 10);
  await list(page, talk);
  still(await older(past, `${lineRow(held[6] as Ref)} .pd-call`));
});

test("when the older calls join the fold in view, the row under it stays where it was", async () => {
  const { talk, past } = paged();
  const fold = talk.call("Bash(a)");
  talk.call("Bash(b)");
  const held = fill(talk, 20);
  fill(past, 8);
  past.call("Bash(older)");
  await list(page, talk);
  still(await older(past, `${lineRow(fold)} .pd-fold`, body(held[0] as Ref)));
  assert.equal(await page.eval(has(lineRow(fold))), false, "the fold's key went with the join");
});

test("a call of an open fold stays where it was when older calls join the fold", async () => {
  const { talk, past } = paged();
  const first = talk.call("Read(a)", {}, READ);
  const second = talk.call("Bash(b)", {}, RAN);
  talk.call("Bash(c)", {}, RAN);
  fill(talk, 20);
  fill(past, 8);
  past.call("Bash(older)");
  past.call("Bash(older too)");
  await list(page, talk);
  await page.click(".pd-fold-row");
  await page.until(has(`${lineRow(second)} .pd-call`));
  await frames(page);
  assert.ok(await page.eval(has(`.pd-fold-calls ${lineRow(first)}`)), "precondition");
  still(await older(past, `${lineRow(second)} .pd-call`));
});

test("a row of a preview's body stays where it was", async () => {
  const { talk, past } = paged();
  talk.line("Edit(a)", {
    preview: {
      title: "Update(a)",
      summary: "Added 12 lines",
      body: Array.from({ length: 12 }, (_, n) => `+${n}`).join("\n"),
      language: "diff",
    },
  });
  fill(talk, 20);
  fill(past, 8);
  await list(page, talk);
  still(await older(past, ".pd-body"));
});

for (const [what, put, content] of [
  ["a scheduled run's line", (talk: Talk) => talk.run(), ".pd-thread-indent > .pd-note"],
  ["a bot's notice", (talk: Talk) => talk.say("notice", "Stopped."), "[data-notice] .pd-msg-body"],
  [
    "a request",
    (talk: Talk) => talk.put(9, BOT, { title: "Allow?", request: {} }, { inThread: true }),
    ".pd-request",
  ],
] as const)
  test(`${what} stays where it was`, async () => {
    const { talk, past } = paged();
    put(talk);
    fill(talk, 20);
    fill(past, 8);
    await list(page, talk);
    still(await older(past, content));
  });

test("at the very top the first reply stays, and the opening message leaves the view upward", async () => {
  const { talk, past } = paged();
  const held = fill(talk, 20);
  fill(past, 8);
  await list(page, talk);
  await unanchored();
  await scrollTo(0);
  const reply = body(held[0] as Ref);
  const before = await offset(reply);
  await tell(page, delivered(past));
  await page.until(`${LIST}.scrollTop > 0`);
  await frames(page);
  still((await offset(reply)) - before);
  assert.ok((await offset(".pd-thread-root .pd-msg-body")) < 0);
});

// MARK: the top row

const SPINNER = `.pd-older [aria-label="Loading older messages"]`;

test("the top row asks the thread's older replies, says that they load, and goes at the first", async () => {
  const { talk } = paged();
  fill(talk, 3);
  await list(page, talk, { paged: true });
  await waitFor("the page asked", async () => (await calls(page, "page")).length === 1);
  await page.until(has(SPINNER));
  assert.equal(
    await page.eval(`document.querySelector(".pd-thread-rows").firstElementChild.className`),
    "pd-older",
  );
  assert.deepEqual(await page.eval("__tops[0]"), ["shown", CHANNEL_ID, threadOf(talk)]);
  await answerPage(page, talk.prompt, true);
  await page.until(`document.querySelector(".pd-older") === null`);
});

// MARK: going to a row

test("asked to go to a call, the list puts its row at the top and no longer follows the end", async () => {
  const talk = new Talk();
  fill(talk, 10);
  const run = talk.line("Agent(explore)", { task: true, status: "in_progress" });
  fill(talk, 10);
  await list(page, talk);
  await page.eval(`void __revealRow({ channel: ${literal(CHANNEL_ID)}, root: "l${run[1]}" })`);
  await frames(page);
  assert.ok(Math.abs(await offset(lineRow(run))) < 1);
  const from = talk.views.length;
  const added = talk.put(1, BOT, { markdown: "one more" }, { inThread: true });
  await arrives(page, talk, from, messageRow(added));
  assert.ok(Math.abs(await offset(lineRow(run))) < 1);
  assert.ok((await gap()) > 1);
});

test("a row the list does not draw is let be", async () => {
  const talk = new Talk();
  fill(talk, 20);
  await list(page, talk);
  await page.eval(`void __revealRow({ channel: ${literal(CHANNEL_ID)}, root: "l999" })`);
  await frames(page);
  assert.ok((await gap()) <= 1);
});

// MARK: a long thread

const named = (n: number) => {
  const bytes = new Uint8Array(16);
  new DataView(bytes.buffer).setUint32(0, n);
  return bytes;
};
const refTo = (sender: number, n: number) => ({ device: filled(sender, 32), name: named(n) });
const ROOT = refKey({ device: hexOf(ALICE, 32), name: Buffer.from(named(1)).toString("hex") });

/** One message of the long thread: its position names it, so no two share a name. */
function view(
  position: number,
  sender: number,
  kind: number,
  text: object,
  more: Record<string, unknown> = {},
) {
  const made = messageView({ kind, sender, position, text, time: START + position * 1000 });
  return {
    ...made,
    name: named(position),
    ...(position > 1 && { thread: refTo(ALICE, 1) }),
    ...more,
  };
}

/** Five rows from the position `at`: a prompt, a fold of two calls, code or a table, a call with an image, a request. */
function turn(at: number) {
  const prompt = refTo(ALICE, at);
  const to = { to: filled(BOT, 32) };
  const re = { re: prompt };
  const line = (n: number, title: string, fields: Record<string, unknown>) =>
    view(n, BOT, 1, { say: "task", task: task(title, fields) }, re);
  const text =
    at % 2 === 0
      ? `Step ${at}\n\n\`\`\`ts\nconst a = ${at};\nconst b = a + 1;\n\`\`\``
      : `Step ${at}\n\n| a | b |\n|---|---|\n| ${at} | ${"cell ".repeat(8)} |`;
  return [
    view(at, ALICE, 2, { text: `Please check item ${at} in \`src/a.ts\`` }, to),
    view(at + 1, BOT, 3, {}, re),
    line(at + 2, `Read(a${at})`, { fold: READ }),
    line(at + 3, `Bash(ls ${at})`, { fold: RAN }),
    view(at + 4, BOT, 1, { markdown: text }, re),
    line(at + 5, `Read(shot-${at}.png)`, {}),
    view(
      at + 6,
      BOT,
      1,
      { say: "image", line: Buffer.from(named(at + 5)).toString("hex") },
      {
        files: [fileView(7, "image-1.png")],
      },
    ),
    view(at + 7, BOT, 9, { title: `Allow ${at}?`, request: {} }, re),
  ];
}

const turns = (from: number, n: number) =>
  Array.from({ length: n }, (_, at) => turn(from + at * 8)).flat() as unknown as Json[];

test("a thread of 1,000 rows is painted within the limit, stays at its end and holds under an older page", async (t) => {
  const root = view(1, ALICE, 2, { text: "go" }, { to: filled(BOT, 32) }) as unknown as Json;
  await load(page, new Talk(), { fetchFile: { is: "file", bytes: png(400, 300) } });
  await tell(page, { is: "reset" });
  await show(page, { channel: CHANNEL_ID, thread: ROOT });
  const from = await page.eval<number>("performance.now()");
  await tell(page, { is: "delivered", views: [root, ...turns(1000, 200)] });
  const painted = await page.eval<number>(
    `new Promise((resolve) => { const poll = () => document.querySelectorAll(".pd-thread-row").length === 1001
      ? requestAnimationFrame(() => setTimeout(() => resolve(performance.now()))) : setTimeout(poll, 2);
      poll(); })`,
  );
  const took = Math.round(painted - from);
  t.diagnostic(`1,000 rows painted in ${took} ms`);
  assert.ok(took < PAINT_LIMIT_MS, `${took} ms`);

  await page.until(`document.querySelector(".pd-thumb img") !== null`);
  await frames(page);
  assert.ok((await gap()) <= 1, "at the end as the images arrive");
  for (let n = 0; n < 4; n++) {
    await tell(page, {
      is: "delivered",
      views: [
        view(5000 + n, BOT, 4, { markdown: `part ${n}\n\n` }, { re: refTo(BOT, 9999) }),
      ] as unknown as Json[],
    });
    await page.until(`${LIST}.textContent.includes("part ${n}")`);
    await frames(page);
    assert.ok((await gap()) <= 1, `part ${n}`);
  }

  // The reader goes up to the first turn held, and an older page arrives above it.
  await scrollTo(0);
  const first = `[data-row="m1000"] .pd-msg-body`;
  await readerAt(first);
  await unanchored();
  const before = await offset(first);
  await tell(page, { is: "delivered", views: turns(100, 10) });
  await page.until(`document.querySelector('[data-row="m100"]') !== null`);
  await frames(page);
  still((await offset(first)) - before);
});

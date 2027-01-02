/**
 * The thread column's list as it scrolls, in a real window: it opens at its end and stays there,
 * holds what the reader looks at when an older page lands between the opening message and the replies, draws no older row,
 * goes to a row when asked, and draws a long thread in time. Scrolls are the list's own; wheels are the
 * system's. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json } from "../../../app/host-interface.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import type { RowName } from "../../../src/protocol/table.ts";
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
  foldRow,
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

/** A real press where the element stands: `page.click` scrolls it to the middle first, which no owner's click does. */
async function press(selector: string) {
  const [x, y] = await page.eval<[number, number]>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()`,
  );
  await page.mouse("down", x, y);
  await page.mouse("up", x, y);
}

/** `n` texts of the bot, each a few lines high. */
const fill = (talk: Talk, n: number): Ref[] =>
  Array.from({ length: n }, () =>
    talk.put(
      "text",
      BOT,
      { markdown: `m${talk.position} ${"word ".repeat(40)}` },
      { re: talk.turnOf(talk.prompt), inThread: true },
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
  talk.part(200, "first ", 0);
  await arrives(page, talk, from);
  for (let n = 0; n < 5; n++) {
    from = talk.views.length;
    talk.part(200, `\n\nparagraph ${n}`, 0);
    await arrives(page, talk, from);
    assert.ok((await gap()) <= 1, `part ${n}: ${await gap()}`);
  }
  from = talk.views.length;
  talk.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: {} },
    { re: talk.turnOf(talk.prompt), inThread: true },
  );
  await arrives(page, talk, from, ".pd-request");
  assert.ok((await gap()) <= 1);

  // What keeps the end is the list's follower.
  await unanchored();
  from = talk.views.length;
  const shot = talk.line("Read(shot.png)");
  const line = shot[1].toString(16).padStart(2, "0").repeat(16);
  talk.put(
    "line",
    BOT,
    { at: 0, title: "", status: "complete", of: line },
    { inThread: true, files: [fileView(7, "a.png")] },
  );
  await arrives(page, talk, from);
  await page.until(`document.querySelector(".pd-thumb img")?.getBoundingClientRect().height > 50`);
  await frames(page);
  assert.ok((await gap()) <= 1, `${await gap()} under the view`);
});

test("a reader who scrolled up is not moved by a reply, and another thread opens at its end", async () => {
  const talk = new Talk();
  const first = fill(talk, 30);
  const other = talk.put("prompt", ALICE, { text: "another" }, { to: BOT });
  talk.put("started", BOT, {}, { re: other });
  for (let n = 0; n < 30; n++)
    talk.put("text", BOT, { markdown: `other ${n} ${"word ".repeat(40)}` }, { thread: other });
  await list(page, talk);
  await readerAt(`${messageRow(first[5] as Ref)} .pd-msg-body`);
  const was = await scrollTop();
  const from = talk.views.length;
  const added = talk.put("text", BOT, { markdown: "one more" }, { inThread: true });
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
  still(await older(past, `${foldRow(fold)} .pd-fold`, body(held[0] as Ref)));
  assert.equal(await page.eval(has(foldRow(fold))), false, "the fold's key went with the join");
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
  assert.ok(await page.eval(has(`${lineRow(first)} .pd-step`)), "precondition");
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
  // A preview's rows are drawn once its line is opened.
  await scrollTo(0);
  await page.click(".pd-call-toggle");
  await page.until("document.querySelector('.pd-body') !== null");
  still(await older(past, ".pd-body"));
});

for (const [what, put, content] of [
  ["a scheduled run's line", (talk: Talk) => talk.run(), ".pd-thread-indent > .pd-note"],
  ["a bot's notice", (talk: Talk) => talk.say("notice", "Stopped."), "[data-notice] .pd-msg-body"],
  [
    "a request",
    (talk: Talk) =>
      talk.put("request", BOT, { at: 0, title: "Allow?", request: {} }, { inThread: true }),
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

// MARK: no older row

// A thread is held whole or not at all (#593) and its one page brings the whole of it: the list has nothing older to ask.
test("the list draws no older row while the thread's page is on its way, nor after it", async () => {
  const { talk } = paged();
  fill(talk, 3);
  await list(page, talk, { paged: true });
  await waitFor("the page asked", async () => (await calls(page, "page")).length === 1);
  assert.equal(await page.eval(has(".pd-older")), false);
  assert.equal(await page.eval(has(".pd-spinner")), false);
  await answerPage(page, talk.prompt, true);
  await frames(page);
  assert.equal(await page.eval(has(".pd-older")), false);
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
  const added = talk.put("text", BOT, { markdown: "one more" }, { inThread: true });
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
  row: RowName,
  text: object,
  more: Record<string, unknown> = {},
) {
  const made = messageView({ row, sender, position, text, time: START + position * 1000 });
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
  // The bot's start of the turn, which its items name.
  const re = { re: refTo(BOT, at + 1) };
  const line = (n: number, title: string, fields: Record<string, unknown>) =>
    view(n, BOT, "line", { at: 0, ...task(title, fields) }, re);
  const text =
    at % 2 === 0
      ? `Step ${at}\n\n\`\`\`ts\nconst a = ${at};\nconst b = a + 1;\n\`\`\``
      : `Step ${at}\n\n| a | b |\n|---|---|\n| ${at} | ${"cell ".repeat(8)} |`;
  return [
    view(at, ALICE, "prompt", { text: `Please check item ${at} in \`src/a.ts\`` }, to),
    view(at + 1, BOT, "started", {}, { re: prompt }),
    line(at + 2, `Read(a${at})`, { fold: READ }),
    line(at + 3, `Bash(ls ${at})`, { fold: RAN }),
    view(at + 4, BOT, "text", { markdown: text }, re),
    line(at + 5, `Read(shot-${at}.png)`, {}),
    view(
      at + 6,
      BOT,
      "line",
      { at: 0, title: "", status: "complete", of: Buffer.from(named(at + 5)).toString("hex") },
      { ...re, files: [fileView(7, "image-1.png")] },
    ),
    view(at + 7, BOT, "request", { at: 0, title: `Allow ${at}?`, request: {} }, re),
  ];
}

const turns = (from: number, n: number) =>
  Array.from({ length: n }, (_, at) => turn(from + at * 8)).flat() as unknown as Json[];

test("a thread of 1,000 rows is painted within the limit, stays at its end and holds under an older page", async (t) => {
  const root = view(1, ALICE, "prompt", { text: "go" }, { to: filled(BOT, 32) }) as unknown as Json;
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
        view(
          5000 + n,
          BOT,
          "piece",
          { at: n, markdown: `part ${n}\n\n` },
          { re: refTo(BOT, 9999) },
        ),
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

// MARK: a click that opens

test("a click that opens a step, Show more or Show all at the end keeps the clicked row where it is", async () => {
  const output = Array.from({ length: 30 }, (_, n) => `out ${n}`).join("\n");
  const body = Array.from({ length: 60 }, (_, n) => `${n + 1} line`).join("\n");
  for (const [what, fields, more] of [
    ["a step, then Show more", { detail: { input: "ls", output } }, ".pd-detail-more"],
    [
      "a step, then Show all",
      { preview: { title: "Write(a)", summary: "", body, language: "" } },
      ".pd-body-fold",
    ],
  ] as const) {
    const talk = new Talk();
    fill(talk, 10);
    const step = talk.line("Bash: ls", { kind: "shell", ...fields });
    await list(page, talk);
    assert.ok((await gap()) <= 1, "it opens at its end");
    const head = `${lineRow(step)} .pd-call-head`;
    let before = await offset(head);
    await page.click(`${lineRow(step)} .pd-call-toggle`);
    await page.until(has(more));
    await frames(page);
    still((await offset(head)) - before);

    await scrollTo(await page.eval<number>(`${LIST}.scrollHeight`));
    before = await offset(head);
    await page.eval(`void document.querySelector(${literal(more)}).click()`);
    await page.until(`document.querySelector(${literal(more)}).textContent === "Show less"`);
    await frames(page);
    still((await offset(head)) - before);
    assert.ok((await gap()) > 1, `${what}: the end is left behind`);

    const top = await scrollTop();
    const from = talk.views.length;
    fill(talk, 1);
    await arrives(page, talk, from);
    assert.equal(await scrollTop(), top, `${what}: what arrives is not followed`);
  }
});

test("a step opened in a list too short to scroll leaves the end followed", async () => {
  const talk = new Talk();
  talk.line("Bash: ls", { kind: "shell", detail: { input: "ls" } });
  await list(page, talk);
  await page.click(".pd-call-toggle");
  await page.until(has(".pd-detail"));
  await frames(page);
  const from = talk.views.length;
  fill(talk, 20);
  await arrives(page, talk, from);
  assert.ok((await gap()) <= 1, "what arrives is followed");
});

test("a step opened and closed again at the end leaves the end followed", async () => {
  const talk = new Talk();
  fill(talk, 10);
  const step = talk.line("Bash: ls", { kind: "shell", detail: { input: "ls" } });
  await list(page, talk);
  const toggle = `${lineRow(step)} .pd-call-toggle`;
  await press(toggle);
  await page.until(has(".pd-detail"));
  await frames(page);
  await press(toggle);
  await page.until(`!${has(".pd-detail")}`);
  await frames(page);
  assert.ok((await gap()) <= 1, "back where it was");
  const from = talk.views.length;
  fill(talk, 3);
  await arrives(page, talk, from);
  assert.ok((await gap()) <= 1, "what arrives is followed");
});

test("a step opened and closed again, by a real press, with a long preview or output, leaves the end followed", async () => {
  const body = Array.from({ length: 60 }, (_, n) => `${n + 1} line`).join("\n");
  for (const fields of [
    { detail: { input: "ls", output: body } },
    { preview: { title: "Write(a)", summary: "", body, language: "" } },
  ]) {
    const talk = new Talk();
    fill(talk, 10);
    const step = talk.line("Bash: ls", { kind: "shell", ...fields });
    await list(page, talk);
    const toggle = `${lineRow(step)} .pd-call-toggle`;
    await press(toggle);
    await frames(page);
    await press(toggle);
    await frames(page);
    assert.ok((await gap()) <= 1, "back where it was");
    const from = talk.views.length;
    fill(talk, 3);
    await arrives(page, talk, from);
    assert.ok((await gap()) <= 1, "what arrives is followed");
  }
});

test("a fold or a message's code block opened at the end stays where it was clicked", async () => {
  const code = Array.from({ length: 60 }, (_, n) => `line ${n}`).join("\n");
  for (const [button, put] of [
    [
      ".pd-fold-row",
      (talk: Talk) => {
        for (let n = 0; n < 12; n++) talk.line(`Bash: step ${n}`, { kind: "shell", fold: RAN });
      },
    ],
    [
      ".pd-md-fold",
      (talk: Talk) => {
        talk.put(
          "text",
          BOT,
          { markdown: `\`\`\`\n${code}\n\`\`\`` },
          { re: talk.turnOf(talk.prompt), inThread: true },
        );
      },
    ],
  ] as const) {
    const talk = new Talk();
    fill(talk, 10);
    put(talk);
    await list(page, talk);
    assert.ok((await gap()) <= 1, "it opens at its end");
    const top = await scrollTop();
    await press(button);
    await frames(page);
    assert.equal(await scrollTop(), top, `${button}: the reader stays`);
    assert.ok((await gap()) > 1, `${button}: what it opened is below`);
  }
});

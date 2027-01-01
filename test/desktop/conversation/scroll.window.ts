/**
 * The column's scroll and paging in a real window: it opens on the newest and stays there, leaves a reader who scrolled up where they
 * are, holds the row in view when older rows arrive, asks the older history while its top row shows
 * and goes to a thread's message when asked. Scrolls are the list's real ones and wheels, keys and
 * presses are the system's. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import type { Json, Reading } from "../../../app/host-interface.ts";
import { fromHex, type Hex } from "../../../app/pages/shared/reading/ids.ts";
import type { Fixtures } from "../fake-host.ts";
import { CHANNEL, fileView, filled, hexOf } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "./data.ts";
import type { Given } from "./given.ts";
import { at, press } from "./pointing.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

// MARK: the page

const LIST = `document.querySelector(".pd-list")`;
const GAP = `((l) => l.scrollHeight - l.scrollTop - l.clientHeight)(${LIST})`;
const AT_END = `${GAP} <= 1`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gap = () => page.eval<number>(GAP);
const problems = () => page.eval<string[]>("globalThis.__problems");
const scrollTop = () => page.eval<number>(`${LIST}.scrollTop`);
const height = () => page.eval<number>(`${LIST}.scrollHeight`);

/** How far under the list's top the element `selector` names starts. */
const offsetOf = (selector: string) =>
  `(document.querySelector(${literal(selector)}).getBoundingClientRect().top - ${LIST}.getBoundingClientRect().top)`;
const offset = (selector: string) => page.eval<number>(offsetOf(selector));
const body = (ref: Ref) => `${block(ref)} .pd-msg-body`;

/** The reader's own scroll, heard by the page before the test goes on. */
async function scrollTo(top: number) {
  await page.eval(`void (${LIST}.scrollTop = ${top})`);
  await frames(page);
}

const show = (given: Partial<Given> = {}) =>
  page.eval(`void showColumn(${literal({ channel: CHANNEL_ID, bots: [BOT_ID], ...given })})`);

const tell = (event: Reading) => page.emit("link:reading", event);

/** A fresh page that holds `talk`, with no column yet. */
async function load(talk: Talk, fixtures: Fixtures = {}) {
  await page.load("conversation.html", {
    floor: null,
    page: { is: "asked", page: 1 },
    drop: undefined,
    ...fixtures,
  });
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:devices", devices());
  await tell(delivered(talk));
}

/** The column of the talk's channel, drawn. */
async function column(talk: Talk, given: Partial<Given> = {}, fixtures: Fixtures = {}) {
  await load(talk, fixtures);
  await show(given);
  await page.until("document.querySelector('.pd-block') !== null");
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
}

/** Delivers what the talk made since it held `from` views, and waits for `ref`'s block. */
async function arrives(talk: Talk, from: number, ref?: Ref) {
  await tell(delivered(talk, from));
  if (ref) await page.until(has(block(ref)));
  await frames(page);
}

/** One more message at the end of `talk`, delivered and drawn. */
async function oneMore(talk: Talk, text = "one more") {
  const from = talk.views.length;
  const ref = talk.said(text);
  await arrives(talk, from, ref);
  return ref;
}

// MARK: the talks

/** A talk that holds no message yet, whose next one stands at `position`: a name is its position's byte, so no two talks share one. */
function from(position: number): Talk {
  const talk = new Talk();
  talk.views.length = 0;
  talk.position = position;
  return talk;
}

/** `n` messages of one to four lines. */
const fill = (talk: Talk, n: number): Ref[] =>
  Array.from({ length: n }, () =>
    talk.said(`m${talk.position} ${"word ".repeat(1 + ((talk.position * 7) % 60))}`),
  );

/** The same messages in the channel `n`. */
function inChannel(talk: Talk, n: number): Talk {
  for (const view of talk.views) view.channel = filled(n, 32);
  return talk;
}
const channel = (n: number): Hex => hexOf(n, 32);

// MARK: opening

test("a channel opens on its newest, and one shorter than the view stands at the top", async () => {
  const talk = from(100);
  const refs = fill(talk, 30);
  await column(talk);
  assert.ok((await scrollTop()) > 0, "precondition: longer than the view");
  assert.ok((await gap()) <= 1);
  const last = await offset(block(refs.at(-1) as Ref));
  assert.ok(last > 0 && last < (await page.eval<number>(`${LIST}.clientHeight`)), "in view");

  const short = from(100);
  fill(short, 2);
  await column(short);
  assert.equal(await scrollTop(), 0);
  assert.equal(await offset(".pd-day"), 16, "under the header, not at the bottom");
});

test("another channel opens on its own newest, and so does the one left", async () => {
  const talk = from(100);
  fill(talk, 30);
  const other = inChannel(from(100), 9);
  fill(other, 30);
  await column(talk);
  await tell(delivered(inChannel(other, 9)));
  await scrollTo(100);
  await show({ channel: channel(9) });
  await page.until(AT_END);
  assert.ok((await scrollTop()) > 0);
  await scrollTo(50);
  await show();
  await page.until(AT_END);
});

test("a reading that starts over opens the channel on its newest again", async () => {
  const talk = from(100);
  fill(talk, 30);
  await column(talk);
  await scrollTo(100);
  await tell({ is: "reset" });
  await page.until(`document.querySelector(".pd-list") === null`);
  await tell(delivered(talk));
  await page.until(has(".pd-list"));
  await page.until(AT_END);
});

/** Rows are in view right after a message is added, and later. */
test("the visible area of a long conversation holds rows after a message is added", async () => {
  const talk = from(1);
  const asked = (n: number) => {
    const prompt = talk.prompted(
      n % 4 === 0
        ? `## Step ${n}\n\n- one\n- two\n\n\`\`\`\nrun ${n}\n\`\`\``
        : `question ${n}: please explain more about the thing`,
    );
    talk.put("started", BOT, {}, { re: prompt });
    talk.put("closing", BOT, { texts: ["Done."] }, { re: talk.turnOf(prompt), thread: prompt });
    return prompt;
  };
  for (let n = 0; n < 80; n++) asked(n);
  await column(talk);
  const inView = () =>
    page.eval<number>(
      `[...document.querySelectorAll(".pd-block")].filter((b) => { const v = ${LIST}.getBoundingClientRect(),
        r = b.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; }).length`,
    );
  assert.ok((await inView()) >= 3);
  const start = talk.views.length;
  const added = asked(0);
  await arrives(talk, start, added);
  for (const when of ["right after", "a few frames later"]) {
    assert.ok((await inView()) >= 3, when);
    assert.ok((await gap()) <= 1, when);
    await frames(page);
  }
});

// MARK: staying at the end

/** A deletion of the channel's message `ref`, as another device's delivers it. */
const deletion = ([device, name]: Ref): Reading => ({
  is: "delivered",
  views: [
    {
      do: "deletion",
      channel: filled(CHANNEL, 32),
      scope: "messages",
      covered: [{ device: filled(device, 32), name: filled(name, 16) }],
    } as unknown as Json,
  ],
});

/**
 * A column whose newest message is a typed word, which a stream's chunks answer, and the chunks held back from the page; with
 * `deleting`, messages above go meanwhile.
 */
async function streaming(chunks: number, { deleting = false } = {}) {
  const talk = from(1);
  const above = fill(talk, 20);
  const word = talk.word("/loop");
  await column(talk);
  await page.eval("void __stream.hold()");
  for (let n = 0; n < chunks; n++) {
    const start = talk.views.length;
    if (n % 5 === 4) talk.said(`chunk ${n}`);
    else talk.under(word, `Bash: step ${n}`);
    await tell(delivered(talk, start));
    if (deleting && n % 6 === 2) await tell(deletion(above.pop() as Ref));
  }
}

for (const every of [16, 4])
  test(`a stream of a chunk every ${every} ms is followed to its end`, async () => {
    for (let run = 1; run <= 3; run++) {
      await streaming(60);
      const before = await height();
      await page.eval(`__stream.release(${every})`);
      await frames(page);
      assert.ok((await height()) - before > 500, "precondition: the list grew");
      assert.ok((await gap()) <= 1, `run ${run}: ${await gap()} under the view`);
      assert.deepEqual(await problems(), []);
    }
  });

test("a stream with messages deleted above it is followed to its end", async () => {
  for (let run = 1; run <= 3; run++) {
    await streaming(60, { deleting: true });
    await page.eval("__stream.release(16)");
    await frames(page);
    assert.equal(await count(page, ".pd-block"), 10 + 1 + 12, "precondition: ten went");
    assert.ok((await gap()) <= 1, `run ${run}: ${await gap()} under the view`);
  }
});

/** The first message in view and where its text starts. */
const witness = () =>
  page.eval<{ key: string; offset: number }>(
    `(() => { const v = ${LIST}.getBoundingClientRect();
      for (const b of document.querySelectorAll(".pd-block")) {
        const r = b.querySelector(".pd-msg-body").getBoundingClientRect();
        if (r.bottom > v.top + 1) return { key: b.dataset.message, offset: r.top - v.top };
      } })()`,
  );
const offsetOfKey = (key: string) => offset(`.pd-block[data-message="${key}"] .pd-msg-body`);

test("a reader who leaves the end during a stream stays where they read", async () => {
  await streaming(150);
  await page.eval("void __stream.release(16)");
  await page.until("__stream.left() < 140");
  await page.wheel(400, 300, 300);
  await page.until(`${GAP} > 100`);
  await frames(page);
  const seen = await witness();
  await page.until("__stream.left() < 100");
  assert.ok(Math.abs((await offsetOfKey(seen.key)) - seen.offset) < 1, "left where they read");
  assert.ok((await gap()) > 100);
});

// A scroll's event comes a frame after the scroll, and a message can land between the two. Made to happen here: the held event is
// handed to the page in the same task as the scroll, so that it is drawn before the `scroll` event runs.
test("a message that lands between the reader's scroll and its event does not undo the follow", async () => {
  const talk = from(100);
  fill(talk, 30);
  await column(talk);
  await page.eval("void __stream.hold()");
  const start = talk.views.length;
  talk.said(`landing ${"word ".repeat(40)}`);
  await tell(delivered(talk, start));
  await scrollTo(100);
  const before = await height();
  // Back to the end from above: the end reached is the one drawn, which the new message is already under.
  await page.eval(`void (${LIST}.scrollTop = ${LIST}.scrollHeight, __stream.next())`);
  await frames(page);
  assert.ok((await height()) > before, "precondition: it landed");
  assert.ok((await gap()) <= 1, `${await gap()} under the view`);
});

/** A PNG of one colour, `width` by `height`. */
function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const named = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(named.length + 8);
    out.writeUInt32BE(data.length, 0);
    named.copy(out, 4);
    out.writeUInt32BE(crc32(named), named.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.alloc((width * 3 + 1) * height))),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

test("thumbnails that make their row taller after it is drawn keep the newest in view", async () => {
  const talk = from(100);
  fill(talk, 20);
  // Wide pictures: the row draws five 160 by 160 boxes, two rows of them, and each picture then takes a row of its own.
  await column(talk, {}, { fetchFile: { is: "file", bytes: png(640, 160) } });
  const start = talk.views.length;
  const photo = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    { files: [1, 2, 3, 4, 5].map((n) => fileView(n, `a${n}.png`)) },
  );
  await tell(delivered(talk, start));
  const ROW = `document.querySelector(".pd-thumbs")?.getBoundingClientRect().height`;
  await page.until(`document.querySelectorAll(".pd-file-picture").length === 5 && ${ROW} > 500`);
  await frames(page);
  assert.ok((await gap()) <= 1, `${await gap()} under the view`);
  assert.ok(await page.eval(has(block(photo))));
});

test("a bot's image folded away and shown again keeps the newest in view", async () => {
  const talk = from(100);
  fill(talk, 20);
  await column(talk, {}, { fetchFile: { is: "file", bytes: png(400, 300) } });
  const start = talk.views.length;
  talk.put("text", BOT, { markdown: "", title: "a.png" }, { files: [fileView(7, "a.png")] });
  await tell(delivered(talk, start));
  const SHOWN = `document.querySelector(".pd-file-picture")?.getBoundingClientRect().height > 150`;
  await page.until(SHOWN);
  await frames(page);
  assert.ok((await gap()) <= 1, `${await gap()} under the view`);

  // The image's own state, with no commit of the column: folded away, then drawn again 160 high under its name. The engine's
  // anchoring is off for it: it keeps the end here by itself, and what is checked is the column's own follower.
  await page.eval(`void (${LIST}.style.overflowAnchor = "none")`);
  const press = async (label: string) => {
    await page.eval(`void document.querySelector('[aria-label="${label}"]').click()`);
  };
  await press("Hide image");
  await page.until(`document.querySelector(".pd-file-picture") === null`);
  await frames(page);
  await press("Show image");
  await page.until(SHOWN);
  await frames(page);
  assert.ok((await gap()) <= 1, `${await gap()} under the view`);
});

test("a shorter window keeps the newest in view, and a longer one too", async () => {
  const talk = from(100);
  fill(talk, 30);
  await column(talk);
  for (const high of [360, 600]) {
    await page.resize(800, high);
    await page.until(`${LIST}.clientHeight === ${high}`);
    await frames(page);
    assert.ok((await gap()) <= 1, `${high} high: ${await gap()} under the view`);
  }
});

test("a reader who scrolled up is not moved by a message, a longer answer or a shorter window", async () => {
  const talk = from(100);
  fill(talk, 30);
  const word = talk.word("/loop");
  await column(talk);
  await scrollTo(200);
  await oneMore(talk);
  assert.equal(await scrollTop(), 200);
  const start = talk.views.length;
  talk.under(word, "Bash: ls");
  await arrives(talk, start);
  await page.until(has(".pd-answered .pd-call"));
  assert.equal(await scrollTop(), 200);
  await page.resize(800, 400);
  await page.until(`${LIST}.clientHeight === 400`);
  await frames(page);
  assert.equal(await scrollTop(), 200);
  await page.resize(800, 600);
});

test("a click on a message that opens its thread leaves the list at its end when the thread column narrows it", async () => {
  const talk = from(100);
  fill(talk, 30);
  const last = talk.said("alpha the one with a thread", ALICE);
  talk.put("text", ALICE, { markdown: "Yes." }, { thread: last });
  await column(talk);
  await press(page, await at(page, body(last), "alpha"));
  await page.until("globalThis.__chosen.length >= 1");
  // The thread column opening beside the conversation narrows it.
  await page.eval(`void (document.querySelector("main > section").style.width = "420px")`);
  await frames(page);
  await frames(page);
  assert.ok((await gap()) <= 1, `gap ${await gap()}`);
});

// MARK: holding still

test("a column shorter than the view given older messages ends on its newest", async () => {
  const talk = from(100);
  const refs = fill(talk, 3);
  await column(talk);
  assert.equal(await scrollTop(), 0, "precondition: shorter than the view");
  const older = from(10);
  const added = fill(older, 40);
  await arrives(older, 0, added[0]);
  assert.ok((await scrollTop()) > 0);
  assert.ok((await gap()) <= 1, `${await gap()} under the view`);
  assert.ok((await offset(block(refs.at(-1) as Ref))) > 0);
});

for (const at of [0, 1, 40])
  test(`a page of older messages leaves the row in view where it was, from ${at} px`, async () => {
    const talk = from(100);
    const refs = fill(talk, 25);
    await column(talk);
    await scrollTo(at);
    const first = refs[0] as Ref;
    const was = await offset(body(first));
    assert.ok((await gap()) > 100, "precondition: not at the end");

    // Taller than everything loaded, and of the same author: the oldest row loses its day label and its head.
    const older = from(10);
    const page2 = fill(older, 60);
    await arrives(older, 0, page2[0]);
    assert.equal(await count(page, ".pd-day"), 1, "precondition: the label moved up");
    assert.equal(await count(page, `${block(first)}[data-joins]`), 1, "precondition: it joins");
    const moved = (await offset(body(first))) - was;
    assert.ok(Math.abs(moved) < 1, `moved ${moved} px`);
    assert.ok((await gap()) > 100, "not thrown to the newest");

    const top = await scrollTop();
    await oneMore(talk);
    assert.equal(await scrollTop(), top, "still not following");
  });

test("a message deleted above a reader leaves the row in view where it was", async () => {
  const talk = from(100);
  const refs = fill(talk, 30);
  await column(talk);
  await scrollTo(0);
  const kept = refs[1] as Ref;
  const was = await offset(body(kept));
  await scrollTo(was - 2);
  const gone = await page.eval<number>(
    `document.querySelector(${literal(body(refs[0] as Ref))}).getBoundingClientRect().bottom - ${LIST}.getBoundingClientRect().top`,
  );
  assert.ok(gone < 0, "precondition: the one that goes is above the view");
  const before = await offset(body(kept));
  await tell(deletion(refs[0] as Ref));
  await page.until(`!(${has(block(refs[0] as Ref))})`);
  await frames(page);
  const moved = (await offset(body(kept))) - before;
  assert.ok(Math.abs(moved) < 1, `moved ${moved} px`);
});

// MARK: the top row

const OLDER = ".pd-older";
const SPINNER = `.pd-older [aria-label="Loading older messages"]`;
const asks = async () => (await calls(page, "page")).length;
const asked = (n: number) => waitFor(`page ${n}`, async () => (await asks()) >= n);

/** The link's floor, which each answered page moves down. */
let floor = 0;

/** The column asking the older history of the talk's channel, which the link has loaded and holds from `from` on. */
async function paged(talk: Talk, from = talk.views[0]?.position ?? 0) {
  floor = from;
  await column(talk, { paged: true }, { floor });
  await tell({ is: "loaded" });
}

/** Answers the page asked as the link does: the floor moves, `older`'s messages since `start` arrive, then the page. */
async function answer({
  older,
  start = 0,
  done = false,
  moves = true,
}: {
  older?: Talk;
  start?: number;
  done?: boolean;
  moves?: boolean;
} = {}) {
  if (moves) {
    floor = Math.min(floor - 1, older?.views[start]?.position ?? floor);
    await page.set({ floor });
  }
  if (older) await tell(delivered(older, start));
  await tell({ is: "page", value: { do: "page", channel: fromHex(CHANNEL_ID), done } });
}

/** Ends the channel's first go, with a page that moves nothing: the column is drawn, and its top row asks the next. */
async function opened() {
  await asked(1);
  await answer({ moves: false });
  await page.until(has(OLDER));
}

test("the top row says that older messages load, and goes once the first is held", async () => {
  const talk = from(100);
  const refs = fill(talk, 3);
  await paged(talk);
  await opened();
  await asked(2);
  await page.until(has(SPINNER));
  assert.equal(
    await page.eval(`document.querySelector(".pd-list-rows").firstElementChild.className`),
    "pd-older",
  );
  await answer({ done: true });
  await page.until(`document.querySelector("${OLDER}") === null`);
  assert.ok(await page.eval(has(block(refs[0] as Ref))));
});

test("a page that arrives under the reader at the top leaves the row in view where it was", async () => {
  const talk = from(100);
  const refs = fill(talk, 25);
  await paged(talk);
  await opened();
  await scrollTo(0);
  await asked(2);
  await page.until(has(SPINNER));
  const first = refs[0] as Ref;
  const was = await offset(body(first));
  const older = from(10);
  const added = fill(older, 60);
  await answer({ older, done: true });
  await page.until(`${has(block(added[0] as Ref))} && document.querySelector("${OLDER}") === null`);
  await frames(page);
  const moved = (await offset(body(first))) - was;
  assert.ok(Math.abs(moved) < 1, `moved ${moved} px`);
  assert.ok((await gap()) > 100);
});

/** A talk whose running thread stands at 1, then `n` messages from 100 on: what is held below the channel's floor. */
function gapped(n: number) {
  const talk = new Talk();
  talk.position = 100;
  return { talk, root: talk.prompt, recent: fill(talk, n) };
}

/** The list's rows in the order they stand: the older row, then each message's key. */
const order = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(".pd-list .pd-older, .pd-list .pd-block")].map((el) => el.classList.contains("pd-older") ? "older" : el.dataset.message)`,
  );

test("what is held below the floor is drawn above the older row when it runs, and else once the pages reach it", async () => {
  const { talk, root, recent } = gapped(3);
  const old = from(10);
  const idle = old.said("an idle old message");
  await paged(talk, 100);
  await tell(delivered(old));
  await opened();
  assert.deepEqual(await order(), [keyOf(root), "older", ...recent.map(keyOf)]);
  await asked(2);
  const older = from(5);
  fill(older, 1);
  await answer({ older, done: false });
  await page.until(has(block(idle)));
  assert.equal(
    (await order()).indexOf("older"),
    1,
    "the row stands at the floor, under the thread",
  );
  assert.equal((await order())[0], keyOf(root));
});

test("an old message below the floor is also drawn when its thread is open, unread or in its own window", async () => {
  const { talk, root, recent } = gapped(3);
  const old = from(10);
  const [open, unread, detached] = [old.said("one"), old.said("two"), old.said("three")];
  old.said("four");
  await paged(talk, 100);
  await tell(delivered(old));
  await opened();
  assert.deepEqual(await order(), [keyOf(root), "older", ...recent.map(keyOf)]);
  await show({
    paged: true,
    open: keyOf(open),
    unread: [keyOf(unread)],
    detached: [keyOf(detached)],
  });
  await page.until(has(block(detached)));
  assert.deepEqual(await order(), [
    keyOf(root),
    ...[open, unread, detached].map(keyOf),
    "older",
    ...recent.map(keyOf),
  ]);
});

test("a page that arrives under the older row leaves what is below it where it was", async () => {
  const { talk, recent } = gapped(25);
  await paged(talk, 100);
  await opened();
  await scrollTo(0);
  await asked(2);
  await page.until(has(SPINNER));
  const first = recent[0] as Ref;
  const was = await offset(body(first));
  const older = from(10);
  const added = fill(older, 60);
  await answer({ older });
  await page.until(has(block(added[0] as Ref)));
  await frames(page);
  const moved = (await offset(body(first))) - was;
  assert.ok(Math.abs(moved) < 1, `moved ${moved} px`);
});

test("a thread brought to the top above the older row does not have page after page asked", async () => {
  const { talk, root } = gapped(25);
  await paged(talk, 100);
  await opened();
  await reveal(root);
  await page.until(atTop(root));
  await asked(2);
  const older = from(40);
  const added = fill(older, 40);
  await answer({ older });
  await page.until(has(block(added[0] as Ref)));
  await frames(page);
  await frames(page);
  assert.equal(await asks(), 2, "the row stayed on screen and asked no more");
});

/** The older row kept quiet under a running thread brought to the top, over a screenful: the second page asked has landed. */
async function quiet() {
  const { talk, root } = gapped(3);
  await paged(talk, 100);
  await opened();
  await reveal(root);
  await asked(2);
  const older = from(60);
  const added = fill(older, 30);
  await answer({ older });
  await page.until(has(block(added[0] as Ref)));
  await frames(page);
  await frames(page);
  assert.equal(await asks(), 2);
}

const askedMore = () =>
  waitFor("a page asked by the row on screen", async () => (await asks()) > 2);

test("an older row kept quiet asks once the list grew past what is under it, which could not scroll it off", async () => {
  await quiet();
  const under = await page.eval<number>(`${LIST}.scrollHeight`);
  const chrome = await page.eval<number>(`window.innerHeight - ${LIST}.clientHeight`);
  await page.resize(800, under + chrome + 100);
  await askedMore().finally(() => page.resize(800, 600));
});

test("an older row kept quiet asks once what is under it shrank, which could not scroll it off", async () => {
  await quiet();
  // The messages under it take no height, as a block that folds would, and their number stays.
  await page.eval(
    `void document.querySelectorAll(".pd-list .pd-older ~ *").forEach((el) => (el.style.display = "none"))`,
  );
  await askedMore();
});

test("the older row reached from the threads above it, at the list's bottom edge, asks once", async () => {
  const { talk } = gapped(25);
  const old = from(10);
  const kept = fill(old, 30);
  await paged(talk, 100);
  await tell(delivered(old));
  await opened();
  await show({ paged: true, unread: kept.map(keyOf) });
  await page.until(has(block(kept[29] as Ref)));
  await frames(page);
  await scrollTo(0);
  assert.equal(await asks(), 1);
  await scrollTo(
    await page.eval<number>(`${LIST}.scrollTop + ${offsetOf(OLDER)} - ${LIST}.clientHeight + 8`),
  );
  await asked(2);
  const older = from(60);
  const added = fill(older, 30);
  await answer({ older });
  await page.until(has(block(added[0] as Ref)));
  await frames(page);
  await frames(page);
  assert.equal(await asks(), 2, "the row stayed at the edge and asked no more");
});

/** The hosted top row. */
test("pages that add no row go on while the top row is on screen", async () => {
  const talk = from(100);
  fill(talk, 3);
  await paged(talk);
  for (let n = 1; n <= 11; n++) {
    await asked(n);
    await answer();
  }
  await asked(12);
});

test("a list that grew with its top row on screen asks again", async () => {
  const size = await page.resize(800, 1000);
  const talk = from(100);
  talk.said("x");
  await paged(talk);
  const older = from(1);
  // Two rows a page, so that a go asks its five pages: the two goes the first appearance gives are 10.
  for (let n = 1; n <= 14; n++) {
    await asked(n);
    const start = older.views.length;
    older.position = 100 - 2 * n;
    older.said("x");
    older.said("x");
    await answer({ older, start, done: n === 14 });
  }
  await page.until(`document.querySelector("${OLDER}") === null`);
  assert.equal(await count(page, ".pd-block"), 29);
  assert.ok((await height()) <= size.height, "precondition: the top never left the view");
  assert.equal(await asks(), 14);
  await page.resize(800, 600);
});

test("a page that moves no floor is not asked for ever", async () => {
  const talk = from(100);
  fill(talk, 3);
  await paged(talk);
  await asked(1);
  let answered = 0;
  for (let turn = 0; turn < 10; turn++) {
    if ((await asks()) > answered) {
      answered++;
      await answer({ moves: false });
    }
    await frames(page);
  }
  assert.ok((await asks()) <= 3, `${await asks()} pages asked`);
});

/** How many times the history was told the top row of `of` shows, less the times it was told it left. */
const showing = (of: Hex) =>
  page.eval<number>(
    `__tops.reduce((n, [told, c]) => c === ${literal(of)} ? n + (told === "shown" ? 1 : -1) : n, 0)`,
  );
const showingBecomes = (of: Hex, n: number) =>
  waitFor(`${n} of the top row`, async () => (await showing(of)) === n);

test("the history is told of the top row once while it shows, and that it left", async () => {
  const talk = from(100);
  fill(talk, 30);
  await column(talk, { paged: true });
  await frames(page);
  assert.equal(await showing(CHANNEL_ID), 0, "off screen at the end");
  await scrollTo(0);
  await showingBecomes(CHANNEL_ID, 1);
  await page.eval(`void (${LIST}.scrollTop = ${LIST}.scrollHeight)`);
  await showingBecomes(CHANNEL_ID, 0);
  await scrollTo(0);
  await showingBecomes(CHANNEL_ID, 1);
  await tell({ is: "reset" });
  await page.until(`document.querySelector(".pd-list") === null`);
  assert.equal(await showing(CHANNEL_ID), 0, "gone with its list");
});

test("a channel switch with the top row in view leaves the history's count at zero", async () => {
  const talk = from(100);
  fill(talk, 3);
  const other = inChannel(from(100), 9);
  fill(other, 3);
  await column(talk, { paged: true });
  await tell(delivered(inChannel(other, 9)));
  await showingBecomes(CHANNEL_ID, 1);
  await show({ channel: channel(9), paged: true });
  await showingBecomes(channel(9), 1);
  assert.equal(await showing(CHANNEL_ID), 0);
  await show({ paged: true });
  await showingBecomes(CHANNEL_ID, 1);
  assert.equal(await showing(channel(9)), 0);
});

// MARK: a thread's message

const reveal = (ref: Ref, of: Hex = CHANNEL_ID) =>
  page.eval(`void __reveal(${literal({ channel: of, root: keyOf(ref) })})`);
const atTop = (ref: Ref) => `Math.abs(${offsetOf(block(ref))}) < 1`;

/** Does the reader's input and waits until the page has heard it. */
async function input(kind: "wheel" | "pointerdown" | "keydown") {
  await page.eval(
    `void (window.__heard = false, addEventListener("${kind}", () => (window.__heard = true), { once: true }))`,
  );
  if (kind === "wheel") await page.wheel(400, 300, 20);
  else if (kind === "keydown") await page.press("Shift");
  else {
    await page.mouse("down", 5, 300);
    await page.mouse("up", 5, 300);
  }
  await page.until("window.__heard");
  await frames(page);
}

test("the column goes to a thread's message and stops following the end", async () => {
  const talk = from(100);
  const refs = fill(talk, 40);
  await column(talk);
  await reveal(refs[10] as Ref);
  await page.until(atTop(refs[10] as Ref));
  await frames(page);
  await oneMore(talk);
  assert.ok(await page.eval(atTop(refs[10] as Ref)));
});

test("a message in the last screenful is held to the top as the list grows under it", async () => {
  const talk = from(100);
  const refs = fill(talk, 40);
  const target = refs[38] as Ref;
  await column(talk);
  await scrollTo(0);
  await reveal(target);
  await page.until(AT_END);
  await frames(page);
  assert.ok((await offset(block(target))) > 50, "precondition: it cannot reach the top yet");
  for (let n = 0; n < 12; n++) await oneMore(talk, "word ".repeat(60));
  assert.ok(await page.eval(atTop(target)), `${await offset(block(target))} under the top`);
  // A commit that changes no size.
  await show({ open: keyOf(target) });
  await page.until(has(`${block(target)}[data-selected]`));
  await frames(page);
  assert.ok(await page.eval(atTop(target)));

  await input("pointerdown");
  assert.ok((await gap()) > 100);
  const top = await scrollTop();
  await oneMore(talk);
  assert.equal(await scrollTop(), top, "away from the end: not following");
  assert.deepEqual(await problems(), []);
});

for (const kind of ["wheel", "pointerdown", "keydown"] as const)
  test(`the reader's ${kind} ends the hold on a thread's message`, async () => {
    const talk = from(100);
    const refs = fill(talk, 40);
    await column(talk);
    await reveal(refs[10] as Ref);
    await page.until(atTop(refs[10] as Ref));
    await frames(page);
    await input(kind);
    await scrollTo(0);
    await oneMore(talk);
    assert.equal(await scrollTop(), 0);
  });

test("a hold ended with the newest in view follows the end again", async () => {
  const talk = from(100);
  const refs = fill(talk, 40);
  await column(talk);
  await reveal(refs[39] as Ref);
  await frames(page);
  await input("keydown");
  assert.ok((await gap()) <= 1);
  await oneMore(talk);
  assert.ok((await gap()) <= 1);
});

test("a request made before the column is drawn is taken when it is", async () => {
  const talk = from(100);
  const refs = fill(talk, 40);
  await load(talk);
  await reveal(refs[10] as Ref);
  await show();
  await page.until(has(".pd-block"));
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
  assert.ok(await page.eval(atTop(refs[10] as Ref)), `${await offset(block(refs[10] as Ref))}`);
});

test("a request for a message the channel does not hold leaves the column following", async () => {
  const talk = from(100);
  fill(talk, 40);
  await column(talk);
  await reveal([ALICE, 250]);
  await frames(page);
  await oneMore(talk);
  assert.ok((await gap()) <= 1);
});

test("a request waits for its channel's column, and another channel drawn lets it go", async () => {
  const talk = from(100);
  fill(talk, 30);
  const other = inChannel(from(100), 9);
  const there = fill(other, 30);
  const third = inChannel(from(100), 8);
  fill(third, 3);
  await column(talk);
  await tell(delivered(inChannel(other, 9)));
  await tell(delivered(inChannel(third, 8)));

  await reveal(there[5] as Ref, channel(9));
  await frames(page);
  assert.ok((await gap()) <= 1, "this channel is not moved");
  await show({ channel: channel(9) });
  await page.until(atTop(there[5] as Ref));

  await show();
  await page.until(AT_END);
  await reveal(there[5] as Ref, channel(9));
  await show({ channel: channel(8) });
  await page.until(`document.querySelectorAll(".pd-block").length === 3`);
  await show({ channel: channel(9) });
  await page.until(`document.querySelectorAll(".pd-block").length === 30`);
  await frames(page);
  assert.ok((await gap()) <= 1, "the request is gone");
});

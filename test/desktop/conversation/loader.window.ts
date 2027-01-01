/**
 * The spinner a channel's column holds until the channel's first go ends, in the app's own window: what ends it, the cases where no go can
 * end and what is held is drawn, a restart, a reset, a channel left and the panel's `#channel`. The history's own state is
 * `reading/history.test.ts`'s. Synthetic content.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json, Reading } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { head } from "../../../src/protocol/items.ts";
import type { Fixtures } from "../fake-host.ts";
import { channelId } from "../reading/sidebar-changes.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { count } from "../rows/page.ts";
import { keyOf, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import {
  arrived,
  choose,
  columnAnswered,
  frames,
  open,
  openedOn,
  paired,
  tell,
} from "../window/shell.ts";
import { CHANNEL_ID, delivered, Talk } from "./data.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

// Channels that sort before the talk's own and after nothing: the first of the list is the one shown before any is chosen.
const FIRST = channelId(0);
const SECOND = channelId(1);
const LOADING = '#pd-conversation [aria-label="Loading messages"]';
const LIST = `document.querySelector("#pd-conversation .pd-list")`;
const AT_END = `${LIST}.scrollHeight - ${LIST}.clientHeight - ${LIST}.scrollTop <= 1`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;

const incarnation: Reading = {
  is: "delivered",
  views: [{ do: "incarnation", changed: true } as unknown as Json],
};

/** A talk of `n` messages of a few lines, more than a go aims at. */
function long(n = 40): { talk: Talk; refs: Ref[] } {
  const talk = new Talk();
  const refs = Array.from({ length: n }, (_, i) => talk.said(`m${i} ${"word ".repeat(40)}`));
  return { talk, refs };
}

/** The window, paired and on line: `loaded` and the talk, so the channel's first page is asked and not answered. */
async function opening(talk: Talk, fixtures: Fixtures = {}): Promise<void> {
  await open(page, { ...openedOn(CHANNEL_ID), ...fixtures });
  await paired(page);
  await page.emit("link:light", "connected");
  await tell(page, { is: "loaded" }, delivered(talk));
  await page.until(has(LOADING));
}

/** Nothing of the channel's list is drawn: the spinner alone. */
async function waits(what: string): Promise<void> {
  await frames(page);
  assert.equal(await count(page, LOADING), 1, what);
  assert.equal(await count(page, "#pd-conversation .pd-list"), 0, what);
}

/** The channel's list is drawn and no spinner stands for it. */
async function drawn(what: string): Promise<void> {
  await frames(page);
  assert.equal(await count(page, LOADING), 0, what);
  assert.equal(await count(page, "#pd-conversation .pd-list"), 1, what);
}

test("a channel opened first waits under a spinner, then stands at its end with what arrived meanwhile", async () => {
  const { talk } = long();
  await opening(talk);
  await waits("a page asked");
  const from = talk.views.length;
  const late = talk.said("a live message");
  await tell(page, delivered(talk, from));
  await waits("a message delivered during the load");
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(has(block(late)));
  await drawn("the go ended");
  assert.ok(await page.eval(AT_END));
});

test("while no go can end the column draws what is held: not loaded, off line, stopped", async () => {
  const { talk, refs } = long();
  const last = block(refs.at(-1) as Ref);

  await open(page);
  await paired(page);
  await page.emit("link:light", "connected");
  await tell(page, delivered(talk));
  await page.until(has(last));
  await drawn("not loaded");

  await open(page);
  await paired(page);
  await page.emit("link:light", "reconnecting");
  await tell(page, { is: "loaded" }, delivered(talk));
  await page.until(has(last));
  await drawn("off line");
  await page.emit("link:light", "connected");
  await drawn("what was drawn is not taken back when the link returns");

  await opening(talk);
  await page.emit("link:light", "reconnecting");
  await page.until(has(last));
  await drawn("the link dropped during the go");
  await page.emit("link:light", "connected");
  await drawn("the link came back");

  await opening(talk);
  await tell(page, { is: "unreached" });
  await page.until(has(last));
  await drawn("stopped");
});

test("what is on its way is drawn under the spinner, a failure too, and moves into the list", async () => {
  const { talk } = long();
  await opening(talk);
  const item = (name: string, text: string, state: "waiting" | "refused") => ({
    name: name.repeat(16),
    ...head("text"),
    content: JSON.stringify({ markdown: text }),
    state,
    files: [],
  });
  await page.emit("link:channels", {
    outboxes: { [CHANNEL_ID]: [item("a1", "just sent", "waiting")] },
    undelivered: { [CHANNEL_ID]: [item("a2", "nobody took it", "refused")] },
    unreadable: [],
  });
  await page.until(`document.querySelectorAll("#pd-conversation .pd-pending").length === 2`);
  await waits("still reading");
  const statuses = `[...document.querySelectorAll("#pd-conversation .pd-pending-line")].map((line) => line.textContent)`;
  assert.deepEqual((await page.eval<string[]>(statuses)).sort(), ["Not delivered.", "Sending…"]);
  assert.ok(
    await page.eval<boolean>(
      `[...document.querySelectorAll("#pd-conversation .pd-pending")].every((row) => {
        const { top, bottom, height } = row.getBoundingClientRect();
        return height > 0 && top >= 0 && bottom <= innerHeight;
      })`,
    ),
    "both rows are in view",
  );
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(has(".pd-block"));
  await drawn("read");
  assert.equal(await count(page, "#pd-conversation .pd-pending"), 2);
  assert.equal(await count(page, "#pd-conversation .pd-list .pd-pending"), 2);
});

test("a restart in the first go brings the spinner back until the new go ends", async () => {
  const { talk, refs } = long();
  await opening(talk);
  await page.emit("link:light", "reconnecting");
  await page.until(has(block(refs.at(-1) as Ref)));
  await page.emit("link:light", "connected");
  // As the link tells it: the incarnation, then the page the restart cut.
  await tell(page, incarnation, {
    is: "page",
    value: { do: "page", channel: fromHex(CHANNEL_ID), done: false, open: true } as unknown as Json,
  });
  await drawn("not loaded: what is held");
  await tell(page, { is: "loaded" });
  await page.until(has(LOADING));
  await waits("the new go");
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(has(".pd-block"));
  await drawn("the new go ended");
});

test("a reset brings the spinner back until the new go ends", async () => {
  const { talk } = long();
  await opening(talk);
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(has(".pd-block"));
  await tell(page, { is: "reset" });
  await page.until(gone(".pd-block"));
  await tell(page, { is: "loaded" }, delivered(talk));
  await page.until(has(LOADING));
  await waits("the channel is read again");
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(has(".pd-block"));
  await drawn("read again");
});

test("a channel left during its first go waits again, one that was opened does not", async () => {
  const { talk } = long();
  await open(page);
  await paired(page);
  await page.emit("link:light", "connected");
  const link = linkEvents();
  await tell(page, link({ is: "add", channel: FIRST }), link({ is: "add", channel: SECOND }));
  await tell(page, { is: "loaded" }, arrived, delivered(talk));
  await page.until(has(LOADING));
  await tell(page, columnAnswered(FIRST));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);

  // Two switched quickly: the answer of the one left does not end the other's wait.
  await choose(page, CHANNEL_ID);
  await waits("the talk's channel, never opened");
  await choose(page, SECOND);
  await waits("another never opened");
  // The channel left gets a page that leaves older messages: its go ended off screen, and it was not opened.
  await tell(page, {
    is: "page",
    value: { do: "page", channel: fromHex(CHANNEL_ID), done: false, open: true } as unknown as Json,
  });
  await waits("the page of the channel left");
  await tell(page, columnAnswered(SECOND));
  await page.until(gone(LOADING));

  await choose(page, CHANNEL_ID);
  await waits("left during its first go");
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(has(".pd-block"));
  await choose(page, FIRST);
  await drawn("opened before");
  await choose(page, CHANNEL_ID);
  await page.until(has(".pd-block"));
  await drawn("opened before, shown again");
  assert.ok(await page.eval(AT_END));
});

test("the panel's `#channel` reaches its message after the spinner", async () => {
  const { talk, refs } = long();
  const root = refs[10] as Ref;
  await opening(talk, {
    windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(root), inChannel: true },
  });
  // The reader's input during the wait: the request was made when the reading had the message, and the list takes it.
  await waits("a page asked");
  await page.press("Shift");
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(
    `Math.abs(document.querySelector(${literal(block(root))}).getBoundingClientRect().top - ${LIST}.getBoundingClientRect().top) < 1`,
  );
});

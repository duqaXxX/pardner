/**
 * The column's selection and copy in a real window: a selection stays inside one text, with real drags, presses and
 * the Edit menu's Select All, is kept while the answer under it streams, and a copy takes the text of what is selected as plain text.
 * The copy is a `copy` event of the test's own: the system's pasteboard is never touched. Synthetic
 * content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { count } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref, task } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { delivered } from "./data.ts";
import {
  at,
  block,
  body,
  column,
  copy,
  drag,
  emptied,
  ends,
  inside,
  press,
  selected,
  shiftClick,
} from "./pointing.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

const problems = () => page.eval<string[]>("globalThis.__problems");

/** Two people's messages, the first of two paragraphs. */
async function two() {
  const talk = emptied();
  const one = talk.said("alpha one two three.\n\nbravo second paragraph.", ALICE);
  const next = talk.said("charlie next message.", 7);
  await column(page, talk);
  return { talk, one, next };
}

// MARK: one text

test("a drag across two messages selects one, down, up and onto a sender line", async () => {
  const { one, next } = await two();
  await drag(page, await at(page, body(one), "one"), await at(page, body(next), "message", true));
  assert.deepEqual(await ends(page), [keyOf(one), keyOf(one)]);
  assert.equal(await selected(page), "one two three.\n\nbravo second paragraph.");

  await drag(page, await at(page, body(next), "message", true), await at(page, body(one), "one"));
  assert.deepEqual(await ends(page), [keyOf(next), keyOf(next)]);
  assert.equal(await selected(page), "charlie next message");

  await drag(
    page,
    await at(page, body(one), "bravo"),
    await inside(page, `${block(next)} .pd-msg-head`),
  );
  assert.deepEqual(await ends(page), [keyOf(one), keyOf(one)]);
  assert.equal(await selected(page), "bravo second paragraph.");
  assert.deepEqual(await problems(), []);
});

test("a drag that starts on no text selects nothing", async () => {
  const { one, next } = await two();
  await drag(
    page,
    await inside(page, `${block(next)} .pd-msg-head`),
    await at(page, body(one), "one"),
  );
  assert.equal(await selected(page), "");
});

test("a Shift-click extends within the anchor's text and never into another", async () => {
  const { one, next } = await two();
  await drag(page, await at(page, body(one), "one"), await at(page, body(one), "two", true));
  assert.equal(await selected(page), "one two");
  await shiftClick(page, await at(page, body(one), "second", true));
  assert.equal(await selected(page), "one two three.\n\nbravo second");
  await shiftClick(page, await at(page, body(next), "message", true));
  assert.deepEqual(await ends(page), [keyOf(one), keyOf(one)]);
  assert.ok(!(await selected(page)).includes("charlie"));
});

test("Shift with the arrows stays inside the text", async () => {
  const { one } = await two();
  await drag(page, await at(page, body(one), "bravo"), await at(page, body(one), "second", true));
  for (let n = 0; n < 8; n++) await page.press("Down", ["shift"]);
  await frames(page);
  assert.deepEqual(await ends(page), [keyOf(one), keyOf(one)]);
  assert.equal(await selected(page), "bravo second paragraph.");
});

test("Select All takes the one text that was pressed", async () => {
  const { next } = await two();
  await press(page, await at(page, body(next), "next"));
  await page.selectAll();
  await page.until(`getSelection().toString() === "charlie next message."`);
  assert.deepEqual(await ends(page), [keyOf(next), keyOf(next)]);
});

test("Select All with no selection takes nothing of the column, before a press and after one on no text", async () => {
  const talk = emptied();
  const one = talk.said("alpha one two.");
  await column(page, talk, { unreadable: true });
  await page.selectAll();
  await frames(page);
  assert.equal(await selected(page), "");
  await press(page, await at(page, body(one), "one"));
  await press(page, await inside(page, ".pd-day"));
  await page.selectAll();
  await frames(page);
  assert.equal(await selected(page), "", "not the day, the names or the fault line");
});

// MARK: dismissed

test("a press elsewhere drops the selection, which no copy then takes", async () => {
  const { one, next } = await two();
  for (const [where, button] of [
    [`${block(next)} .pd-msg-head`, "left"],
    [body(next), "left"],
    [body(next), "right"],
    [".pd-day", "right"],
  ] as const) {
    await drag(page, await at(page, body(one), "one"), await at(page, body(one), "two", true));
    assert.equal((await copy(page)).text, "one two");
    const point =
      where === body(next) ? await at(page, where, "message") : await inside(page, where);
    await press(page, point, button);
    assert.ok(!(await selected(page)).includes("one two"), `${where} ${button}`);
    assert.ok(!(await copy(page)).text.includes("one two"), `${where} ${button}`);
  }
});

test("a press on the list's scroll bar leaves the selection", async () => {
  const talk = emptied();
  const refs = Array.from({ length: 30 }, (_, n) =>
    talk.said(`line ${n} of the list`, n % 2 ? ALICE : 7),
  );
  await column(page, talk);
  const last = refs.at(-1) as Ref;
  await drag(page, await at(page, body(last), "line"), await at(page, body(last), "list", true));
  const kept = await selected(page);
  assert.notEqual(kept, "");
  const list = await page.eval<{ right: number; top: number; height: number }>(
    `(({ right, top, height }) => ({ right, top, height }))(document.querySelector(".pd-list").getBoundingClientRect())`,
  );
  // A wheel shows the system's bar, whose thumb is then at the list's lower part.
  await page.wheel(300, 200, 100);
  const top = () => page.eval<number>(`document.querySelector(".pd-list").scrollTop`);
  const x = Math.round(list.right - 4);
  const y = Math.round(list.top + list.height - 60);
  await page.eval(
    "void document.addEventListener('pointerdown', (e) => (globalThis.__pressed = e.target.className), true)",
  );
  const before = await top();
  await page.mouse("move", x, y, { button: "none" });
  await page.mouse("down", x, y);
  await page.mouse("move", x, y - 40, { scrollBar: true });
  await page.mouse("up", x, y - 40);
  await waitFor("the bar's drag", async () => (await top()) < before - 20);
  assert.equal(await page.eval("__pressed"), "pd-list scroll", "the press reached the page");
  assert.equal(await selected(page), kept);
});

test("a press beside the content of another box that scrolls drops the selection", async () => {
  const talk = emptied();
  const ref = talk.said("one line to select");
  await column(page, talk);
  await drag(page, await at(page, body(ref), "one"), await at(page, body(ref), "select", true));
  assert.notEqual(await selected(page), "");
  // A box that scrolls, whose content is narrower than it: the sidebar's list, a table's holder.
  await page.eval(
    `void (() => { const box = document.body.appendChild(document.createElement("div"));
      box.className = "scroll";
      box.style.cssText = "position:fixed;left:0;top:0;width:200px;height:50px;user-select:none";
      box.appendChild(document.createElement("div")).style.cssText = "width:50px;height:200px"; })()`,
  );
  await page.mouse("down", 120, 20);
  await page.mouse("up", 120, 20);
  await waitFor("the selection dropped", async () => (await selected(page)) === "");
});

// MARK: while text arrives

/** A typed word whose answer is being written: its first paragraph whole, its second growing. */
async function streaming() {
  const talk = emptied();
  const word = talk.word("!tail");
  const part = (markdown: string) =>
    talk.put("piece", BOT, { at: 0, markdown }, { re: [BOT, 200], thread: word });
  part("First paragraph stays.\n\nThe last paragraph grows");
  await column(page, talk);
  const unit = `${block(word)} [data-answer] .pd-msg-body`;
  const more = async (markdown: string, shows: string) => {
    const from = talk.views.length;
    part(markdown);
    await page.emit("link:reading", delivered(talk, from));
    await page.until(
      `document.querySelector(${literal(unit)}).textContent.includes(${literal(shows)})`,
    );
    await frames(page);
  };
  return { talk, unit, more };
}

test("a selection in the growing paragraph is kept when more of it arrives, backwards too", async () => {
  const { unit, more } = await streaming();
  await drag(page, await at(page, unit, "last"), await at(page, unit, "grows", true));
  assert.equal(await selected(page), "last paragraph grows");
  await more(" and goes on", "goes on");
  assert.equal(await selected(page), "last paragraph grows");
  await drag(page, await at(page, unit, "goes", true), await at(page, unit, "stays"));
  const backwards = await selected(page);
  await more(" and on", "and on");
  assert.equal(await selected(page), backwards);
  assert.equal(
    await page.eval("getSelection().anchorNode.data.includes('grows')"),
    true,
    "the anchor stays where the drag started",
  );
});

test("a selection that a change of the Markdown takes apart is dropped, not moved to other words", async () => {
  const { unit, more } = await streaming();
  await more(" **and a mark", "**and a mark");
  await drag(page, await at(page, unit, "grows"), await at(page, unit, "mark", true));
  assert.equal(await selected(page), "grows **and a mark");
  await more("** closed", "closed");
  const after = await selected(page);
  assert.ok(after === "" || after === "grows **and a mark", after);
});

test("a drag across the top row while an older page arrives keeps the rows and the selection", async () => {
  const talk = emptied(100);
  const first = talk.said("the oldest message held", ALICE);
  for (let n = 0; n < 30; n++) talk.said(`line ${n} of the list`, n % 2 ? ALICE : 7);
  await column(page, talk, { paged: true });
  await page.eval(`void (document.querySelector(".pd-list").scrollTop = 0)`);
  await frames(page);
  await page.until(`document.querySelector(".pd-older") !== null`);
  const from = await at(page, body(first), "held", true);
  const top = await inside(page, ".pd-day", 100);
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y);
  await page.mouse("move", from.x - 60, from.y);
  await page.mouse("move", top.x, 1);
  await frames(page);
  const older = emptied(10);
  const added = Array.from({ length: 20 }, (_, n) => older.said(`older ${n}`, n % 2 ? ALICE : 7));
  // Read within the commit's own task: the drag, held at the list's edge, goes on scrolling with the frames after it.
  await page.eval(
    `void (() => { const text = () => document.querySelector(${literal(body(first))}).getBoundingClientRect().top;
      globalThis.__before = text(); globalThis.__after = undefined;
      new MutationObserver((_, observer) => {
        if (!document.querySelector(${literal(block(added[0] as Ref))})) return;
        globalThis.__after = text(); observer.disconnect();
      }).observe(document.querySelector(".pd-list-rows"), { childList: true }); })()`,
  );
  await page.emit("link:reading", delivered(older));
  await page.until("globalThis.__after !== undefined");
  const moved = await page.eval<number>("__after - __before");
  assert.ok(Math.abs(moved) < 1, `the row moved ${moved}`);
  await page.mouse("move", top.x + 5, 2);
  await page.mouse("up", top.x + 5, 2);
  await frames(page);
  assert.deepEqual(await ends(page), [keyOf(first), keyOf(first)]);
  assert.match(await selected(page), /oldest message/);
});

// MARK: what a copy takes

/** Two paragraphs, a list, a quote of two paragraphs, a named code block and a last paragraph. */
const MIXED = [
  "First paragraph with `code` and a [link](https://example.com/x).",
  "Second paragraph.",
  "- item one\n- item two",
  "> quoted one\n>\n> quoted two",
  "```swift\nlet x = 1\nlet y = 2\n```",
  "Last words.",
].join("\n\n");

/** The column of one message of `markdown`, and the selector of its text. */
async function message(markdown: string, from = ALICE) {
  const talk = emptied();
  const ref = talk.said(markdown, from);
  await column(page, talk);
  return body(ref);
}

/** Selects the whole of what `unit` holds. */
const whole = (unit: string) =>
  page.eval(`void getSelection().selectAllChildren(document.querySelector(${literal(unit)}))`);

/** Selects from `from` characters into the text node that holds `first` to the end of `last`. */
const between = (unit: string, first: string, last: string) =>
  page.eval(
    `(() => { const find = (word) => { const walk = document.createTreeWalker(document.querySelector(${literal(unit)}), NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.data.includes(word)) return [node, node.data.indexOf(word)]; };
      const [a, i] = find(${literal(first)}); const [b, j] = find(${literal(last)});
      getSelection().setBaseAndExtent(a, i, b, j + ${last.length}); })()`,
  );

const copied = async () => (await copy(page)).text;

test("a copy of a whole message is plain text, with blank lines between its pieces and items on their lines", async () => {
  const unit = await message(MIXED);
  await whole(unit);
  assert.deepEqual(await copy(page), {
    taken: true,
    types: ["text/plain"],
    text: "First paragraph with code and a link.\n\nSecond paragraph.\n\n•\titem one\n•\titem two\n\nquoted one\n\nquoted two\n\nlet x = 1\nlet y = 2\n\nLast words.",
  });
});

test("a part of a message from a paragraph into a code block leaves the code's header out", async () => {
  const unit = await message(MIXED);
  await between(unit, "paragraph.", "let x");
  assert.equal(
    await copied(),
    "paragraph.\n\n•\titem one\n•\titem two\n\nquoted one\n\nquoted two\n\nlet x",
  );
});

test("a selection that starts in an item's words takes no marker, and one in a single word takes the word", async () => {
  const unit = await message(MIXED);
  await between(unit, "one", "item two");
  assert.equal(await copied(), "one\n•\titem two");
  await between(unit, "Second", "Second");
  assert.equal(await copied(), "Second");
});

test("the fold's footer is not copied, closed or open", async () => {
  const code = Array.from({ length: 31 }, (_, n) => `line ${n + 1}`).join("\n");
  const unit = await message(`\`\`\`\n${code}\n\`\`\``);
  await whole(unit);
  assert.equal(await copied(), code.split("\n").slice(0, 24).join("\n"));
  await page.click(".pd-md-fold");
  await page.until(`document.querySelector(".pd-md-fold").textContent === "Show less"`);
  await whole(unit);
  assert.equal(await copied(), code);
});

test("the code's header, its button and the footer are not selectable, and a copy of one alone takes nothing", async () => {
  const code = Array.from({ length: 31 }, (_, n) => `line ${n + 1}`).join("\n");
  const unit = await message(`\`\`\`swift\n${code}\n\`\`\``);
  for (const selector of [".pd-md-code-head", ".pd-md-fold"])
    assert.equal(await page.style(selector, "user-select"), "none", selector);
  for (const word of ["swift", "Show all 31 lines"]) {
    await between(unit, word, word);
    assert.deepEqual(await copy(page), { taken: true, types: [], text: "" }, word);
  }
});

test("a rule is one blank line from its neighbours at most", async () => {
  let unit = await message("a\n\n---\n\nb");
  await whole(unit);
  assert.equal(await copied(), "a\n\nb");
  unit = await message("---\n\nb");
  await whole(unit);
  assert.equal(await copied(), "b");
});

test("a triple-click copies its paragraph with the line end and no blank line after it", async () => {
  const unit = await message("one\n\ntwo");
  const point = await at(page, unit, "one");
  await page.mouse("move", point.x, point.y, { button: "none" });
  for (const clicks of [1, 2, 3]) {
    await page.mouse("down", point.x, point.y, { clicks });
    await page.mouse("up", point.x, point.y, { clicks });
  }
  await page.until(`getSelection().toString().startsWith("one")`);
  assert.equal(await copied(), "one\n");
  await whole(unit);
  assert.equal(await copied(), "one\n\ntwo");
});

test("a table copies as its rows, the cells joined by tabs, an empty one kept", async () => {
  const unit = await message(
    "Before\n\n| name | count | note |\n| --- | --- | --- |\n| apple | 3 | red one |\n| pear | 12 | |\n\nAfter",
  );
  await whole(unit);
  assert.equal(
    await copied(),
    "Before\n\nname\tcount\tnote\napple\t3\tred one\npear\t12\t\n\nAfter",
  );
  await between(unit, "apple", "12");
  assert.equal(await copied(), "apple\t3\tred one\npear\t12");
});

test("a preview of a wide table copies as its rows, every column, and nothing of its footer", async () => {
  const columns = Array.from({ length: 20 }, (_, n) => `column-${n}`);
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const table = [row(columns), row(columns.map(() => "---")), row(columns)].join("\n");
  const unit = await message(`Before\n\n${table}\n\nAfter`);
  await page.until(`document.querySelector(".pd-md-table-preview") !== null`);
  await whole(unit);
  const line = columns.join("\t");
  assert.equal(await copied(), `Before\n\n${line}\n${line}\n\nAfter`);
});

test("a prompt's mention is copied with the words, on their line or on its own", async () => {
  const talk = emptied();
  const joined = talk.prompted("run `npm test` now");
  const alone = talk.prompted("# Title");
  await column(page, talk);
  const name = await page.eval<string>(`document.querySelector(".pd-mention").textContent`);
  await whole(body(joined));
  assert.equal(await copied(), `${name} run npm test now`);
  await whole(body(alone));
  assert.equal(await copied(), `${name}\nTitle`);
});

test("a text the bounds refuse copies as written", async () => {
  const long = `${"word ".repeat(3_300)}\nsecond line`;
  const unit = await message(long);
  assert.equal(await count(page, `${unit} .pd-md-plain`), 1);
  await whole(unit);
  assert.equal(await copied(), long);
});

test("a preview's body is a text of its own: it can be selected and copied, and a drag stays in it", async () => {
  const talk = emptied();
  const word = talk.word("!diff");
  const after = talk.said("after the word", 7);
  talk.put(
    "line",
    BOT,
    {
      at: 0,
      ...task("Update(a.txt)", {
        preview: {
          title: "Update(a.txt)",
          summary: "Added 1 line",
          body: " 5 kept line\n+ 6 new line",
          language: "diff",
        },
      }),
    },
    { re: talk.turnOf(word), thread: word },
  );
  await column(page, talk);
  const diff = `${block(word)} .pd-diff`;
  await page.until(`document.querySelector(${literal(`${block(word)} .pd-call-toggle`)}) !== null`);
  await page.click(`${block(word)} .pd-call-toggle`);
  await page.until(`document.querySelector(${literal(diff)}) !== null`);
  await drag(page, await at(page, diff, "kept"), await at(page, body(after), "word", true));
  assert.deepEqual(await ends(page), [keyOf(word), keyOf(word)]);
  assert.equal(await copied(), "kept line\n+ 6 new line");
});

test("a copy with nothing of the column selected is left to the system", async () => {
  await message("some words");
  assert.deepEqual(await copy(page), { taken: false, types: [], text: "" });
});

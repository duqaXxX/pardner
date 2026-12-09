/**
 * The field's renderer and selection map in a real window under the app's content policy (plan 12.6, U5b): a rendered model holds
 * only the allowed elements and attributes and no `style`; a block already drawn keeps its element and is not touched by a later
 * render; lists are grouped; an empty last item draws no marker; a model position maps to a DOM point and back for text, marks,
 * chips, list items and empty lines; the DOM selection is written only when it differs. Nothing here waits for a time.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { literal, openPage, type Page } from "../../window/page-driver.ts";
import { testPages } from "../../window/pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.load("field.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
});
after(() => page.close());

type Spec = readonly [string, readonly (readonly unknown[])[]];
const draw = (blocks: readonly Spec[]) => page.eval(`draw(${literal(blocks)})`);
const change = (edit: unknown) => page.eval(`change(${literal(edit)})`);
const mutated = () => page.eval<{ type: string; line: number; name: string | null }[]>("mutated()");

/** The model of the window's tests: every kind of block, every mark, a link, chips alone and between text. */
const RICH: readonly Spec[] = [
  ["h1", [["Title"]]],
  ["p", [["plain "], ["bold", { strong: true }], [" "], ["both", { strong: true, em: true }]]],
  [
    "p",
    [
      ["x", { strike: true }],
      ["y", { code: true }],
      ["see", { link: "https://example.com/a" }],
    ],
  ],
  ["bullet", [["one"]]],
  ["bullet", [["chip "], ["￼", {}, "pic-1"], [" after"]]],
  ["number", [["first"]]],
  ["number", [["￼", { strong: true }, "pic-2"]]],
  ["quote", [["quoted"]]],
  ["code", [["let x = 1"]]],
  ["code", []],
  ["p", []],
  ["h3", [["Small"]]],
];

const ALLOWED = new Set([
  "div",
  "h1",
  "h2",
  "h3",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "strong",
  "em",
  "del",
  "code",
  "a",
  "br",
  "span",
]);
const ATTRIBUTES = new Set([
  "a[href]",
  "li[class]",
  "span[class]",
  "span[data-atom]",
  "span[contenteditable]",
]);

test("a rendered model holds only the allowed elements and attributes, and no style attribute", async () => {
  await draw(RICH);
  const seen = await page.eval<{
    elements: string[];
    attributes: string[];
    styled: number;
    text: string;
  }>("inventory()");
  assert.deepEqual(
    seen.elements.filter((e) => !ALLOWED.has(e)),
    [],
  );
  assert.deepEqual(
    seen.attributes.filter((a) => !ATTRIBUTES.has(a)),
    [],
  );
  assert.equal(seen.styled, 0);
  // Every element of the plan's list that the model uses is drawn: the check above is not satisfied by an empty field.
  for (const tag of [
    "h1",
    "h3",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "strong",
    "em",
    "del",
    "code",
    "a",
    "br",
    "span",
  ])
    assert.ok(seen.elements.includes(tag), tag);
  assert.ok(seen.text.includes("Title") && seen.text.includes("[pic-1]"));
});

test("a link is drawn with its address only when it is a web address", async () => {
  await draw([
    [
      "p",
      [
        ["web", { link: "https://example.com/" }],
        ["bad", { link: "javascript:alert(1)" }],
      ],
    ],
  ]);
  const hrefs = await page.eval<(string | null)[]>(
    "[...document.querySelectorAll('a')].map((a) => a.getAttribute('href'))",
  );
  assert.deepEqual(hrefs, ["https://example.com/", null]);
});

test("one element per block, with items grouped in a list for each run of a kind", async () => {
  await draw(RICH);
  const shape = await page.eval<{ tag: string; parent: string }[]>("shape()");
  assert.deepEqual(
    shape.map((s) => `${s.tag}<${s.parent}`),
    [
      "h1<root",
      "div<root",
      "div<root",
      "li<ul",
      "li<ul",
      "li<ol",
      "li<ol",
      "blockquote<root",
      "pre<root",
      "pre<root",
      "div<root",
      "h3<root",
    ],
  );
  assert.equal(await page.eval("document.querySelectorAll('ul').length"), 1);
  assert.equal(await page.eval("document.querySelectorAll('ol').length"), 1);
  // Two kinds in a row are two lists, and a plain line between two runs of one kind makes two.
  await draw([
    ["bullet", [["a"]]],
    ["number", [["b"]]],
    ["bullet", [["c"]]],
    ["p", [["d"]]],
    ["bullet", [["e"]]],
  ]);
  assert.equal(await page.eval("document.querySelectorAll('ul').length"), 3);
  assert.equal(await page.eval("document.querySelectorAll('ol').length"), 1);
});

test("a block already drawn keeps its element and is not touched by a later render", async () => {
  await draw(RICH);
  await page.eval("remember()");
  await page.eval("observe()");
  // The same blocks again: no mutation at all, and every element is the one it was.
  await page.eval("redraw()");
  assert.deepEqual(await mutated(), []);
  for (let i = 0; i < RICH.length; i++)
    assert.equal(
      await page.eval(`same(${i}, ${i})`),
      true,
      `block ${i} after a render of the same blocks`,
    );
  // An edit of one block rewrites that block alone.
  await change({ replace: 1, block: ["p", [["plain edited"]]] });
  const records = await mutated();
  assert.ok(records.length > 0);
  assert.deepEqual(
    [...new Set(records.map((r) => r.line))].filter((l) => l > 1),
    [],
    "no line after the edited one is touched",
  );
  for (let i = 0; i < RICH.length; i++) {
    if (i === 1) continue;
    assert.equal(await page.eval(`same(${i}, ${i})`), true, `block ${i} keeps its element`);
  }
  assert.equal(await page.eval("same(1, 1)"), false, "the edited block has a new element");
});

test("an edit inside a list rewrites its item and leaves the list and the other items alone", async () => {
  await draw([
    ["bullet", [["a"]]],
    ["bullet", [["b"]]],
    ["bullet", [["c"]]],
  ]);
  await page.eval("remember()");
  await page.eval("observe()");
  await change({ replace: 1, block: ["bullet", [["bb"]]] });
  const records = await mutated();
  assert.ok(records.every((r) => r.line === 1 || r.line === -1));
  // The list element itself is the one it was: only its child changed.
  assert.ok(records.some((r) => r.line === -1 && r.type === "childList"));
  assert.equal(await page.eval("same(0, 0) && same(2, 2)"), true);
  assert.equal(await page.eval("document.querySelectorAll('ul').length"), 1);
});

test("a block inserted or removed moves the lines after it and touches none of them", async () => {
  await draw([
    ["p", [["a"]]],
    ["p", [["b"]]],
    ["p", [["c"]]],
  ]);
  await page.eval("remember()");
  await page.eval("observe()");
  await change({ insert: 1, block: ["quote", [["new"]]] });
  assert.equal(await page.eval("same(0, 0) && same(1, 2) && same(2, 3)"), true);
  const added = await mutated();
  assert.ok(
    added.every((r) => r.line === -1 || r.line === 1),
    JSON.stringify(added),
  );
  await page.eval("remember()");
  await change({ remove: 1 });
  assert.equal(await page.eval("same(0, 0) && same(2, 1) && same(3, 2)"), true);
  const removed = await mutated();
  assert.ok(
    removed.every((r) => r.line === -1),
    JSON.stringify(removed),
  );
});

test("the empty last item draws no marker, and draws it again when a block follows", async () => {
  await draw([
    ["bullet", [["a"]]],
    ["bullet", []],
  ]);
  const last = await page.eval<{ index: number; style: string }[]>("unmarked()");
  assert.deepEqual(last, [{ index: 1, style: "none" }]);
  await page.eval("remember()");
  await change({ insert: 2, block: ["p", [["after"]]] });
  assert.deepEqual(await page.eval("unmarked()"), []);
  assert.equal(await page.eval("same(1, 1)"), true, "the item kept its element and lost its class");
  // An empty item that is not last, a non-empty last one, and the other kinds of block keep their markers.
  await draw([
    ["bullet", []],
    ["bullet", [["b"]]],
  ]);
  assert.deepEqual(await page.eval("unmarked()"), []);
  await draw([["number", []]]);
  assert.deepEqual(await page.eval("unmarked()"), [{ index: 0, style: "none" }]);
  await draw([["quote", []]]);
  assert.deepEqual(await page.eval("unmarked()"), []);
});

test("a chip is the element the renderer asks the caller for, marked as one", async () => {
  await draw([["p", [["a"], ["￼", {}, "pic-9"], ["b"]]]]);
  const chip = await page.eval<{ text: string; atom: string | null; editable: string | null }>(
    "(() => { const c = document.querySelector('[data-atom]'); return { text: c.textContent, atom: c.getAttribute('data-atom'), editable: c.getAttribute('contenteditable') }; })()",
  );
  assert.deepEqual(chip, { text: "[pic-9]", atom: "pic-9", editable: "false" });
});

// The selection

/** Every position of a spec, as the model has them: the UTF-16 offsets of each block's text, chips counting one. */
function positions(blocks: readonly Spec[]): { b: number; o: number }[] {
  return blocks.flatMap(([, runs], b) => {
    const length = runs.reduce((n, r) => n + String(r[0]).length, 0);
    return Array.from({ length: length + 1 }, (_, o) => ({ b, o }));
  });
}

test("every position of the model maps to a DOM point and back to itself: text, marks, chips, list items, empty lines", async () => {
  await draw(RICH);
  const all = positions(RICH);
  const result = await page.eval<({ b: number; o: number } | null)[]>(
    `${literal(all)}.map((p) => back(p))`,
  );
  assert.deepEqual(result, all);
  // A boundary between two nodes is the end of the earlier text, so that a caret there takes its marks.
  const edge = await page.eval<{ text: string; offset: number }>("domPoint({ b: 1, o: 6 })");
  assert.deepEqual({ text: edge.text, offset: edge.offset }, { text: "plain ", offset: 6 });
});

test("a model selection is written to the DOM and read back, in either direction", async () => {
  await draw(RICH);
  for (const s of [
    { a: { b: 1, o: 2 }, f: { b: 1, o: 2 } },
    { a: { b: 1, o: 2 }, f: { b: 4, o: 5 } },
    { a: { b: 4, o: 5 }, f: { b: 1, o: 2 } },
    { a: { b: 9, o: 0 }, f: { b: 10, o: 0 } },
    { a: { b: 6, o: 0 }, f: { b: 6, o: 1 } },
  ]) {
    await page.eval("clear()");
    assert.equal(await page.eval(`put(${literal(s)})`), true);
    assert.deepEqual(await page.eval("got()"), s);
  }
});

test("the DOM selection is written only when it differs from the model's", async () => {
  await draw(RICH);
  await page.eval("clear()");
  const s = { a: { b: 1, o: 2 }, f: { b: 4, o: 3 } };
  const before = await page.eval<number>("writes()");
  assert.equal(await page.eval(`put(${literal(s)})`), true);
  assert.equal(await page.eval<number>("writes()"), before + 1);
  assert.equal(await page.eval(`put(${literal(s)})`), false);
  assert.equal(await page.eval<number>("writes()"), before + 1, "no second call to the platform");
  // The same selection after a re-render of another line is still equal; another one is written.
  await change({ replace: 11, block: ["h3", [["Smaller"]]] });
  assert.equal(await page.eval(`put(${literal(s)})`), false);
  assert.equal(await page.eval(`put(${literal({ a: s.f, f: s.a })})`), true);
  // A selection outside the field is replaced, and none at all is written.
  await page.eval("(getSelection().setBaseAndExtent(document.body, 0, document.body, 0), 0)");
  assert.equal(await page.eval("got()"), null);
  assert.equal(await page.eval(`put(${literal(s)})`), true);
  await page.eval("clear()");
  assert.equal(await page.eval("got()"), null);
  assert.equal(await page.eval(`put(${literal(s)})`), true);
});

test("a DOM point the model has no place for reads as the nearest position", async () => {
  await draw(RICH);
  // The tree is: 0 h1, 1 div, 2 div, 3 ul (li, li), 4 ol (li, li), 5 blockquote, 6 pre, 7 pre, 8 div, 9 h3.
  const read = (path: number[], offset: number) =>
    page.eval(`rawSelect(${literal(path)}, ${offset})`);
  const at = (b: number, o: number) => ({ a: { b, o }, f: { b, o } });
  assert.deepEqual(await read([], 0), at(0, 0), "on the field before the first line");
  assert.deepEqual(
    await read([], 10),
    at(11, 5),
    "on the field after the last line, the end of its text",
  );
  assert.deepEqual(await read([3], 1), at(4, 0), "on a list before an item");
  assert.deepEqual(await read([3], 2), at(4, 12), "on a list after its last item");
  assert.deepEqual(await read([4, 1, 0, 0], 0), at(6, 0), "on a chip at its first offset");
  assert.deepEqual(await read([4, 1, 0], 0), at(6, 0), "before a chip, in its mark");
  assert.deepEqual(await read([4, 1, 0], 1), at(6, 1), "after a chip, in its mark");
  assert.deepEqual(await read([4, 1, 0, 0, 0], 0), at(6, 1), "inside a chip reads as after it");
  assert.deepEqual(await read([7], 0), at(9, 0), "on an empty code line");
  assert.deepEqual(await read([7, 0], 0), at(9, 0), "on the br of an empty code line");
  assert.deepEqual(await read([8], 1), at(10, 0), "after the br of the empty plain line");
  const cross = await page.eval("rawRange([[1, 1, 0], 2], [[3, 0, 0], 1])");
  assert.deepEqual(cross, { a: { b: 1, o: 8 }, f: { b: 3, o: 1 } });
});

test("a position past the lines last drawn maps to the end of the last line, or the field before the first render", async () => {
  await draw(RICH);
  assert.deepEqual(await page.eval("selectPast(99, 0)"), {
    text: "Small",
    offset: 5,
    node: "#text",
  });
  assert.deepEqual(await page.eval("selectPast(12, 3)"), {
    text: "Small",
    offset: 5,
    node: "#text",
  });
  // The last line is a chip: the point after it.
  await draw([["p", [["a"], ["￼", {}, "pic-1"]]]]);
  assert.deepEqual(await page.eval("selectPast(5, 0)"), await page.eval("selectPast(0, 2)"));
  // Before the first render there are no lines at all.
  assert.deepEqual(await page.eval("selectPast(0, 0, true)"), {
    text: "",
    offset: 0,
    node: "root",
  });
  assert.deepEqual(await page.eval("selectPast(3, 7, true)"), {
    text: "",
    offset: 0,
    node: "root",
  });
});

// The type of the field follows the message view's rules (`shared/markdown/view.css`): both are drawn in this window and their
// computed styles compared, so that the two stay equal when one of them changes.

const FIELD_TYPE: readonly Spec[] = [
  ["h1", [["Title"]]],
  ["h2", [["Two"]]],
  ["h3", [["Three"]]],
  ["p", [["plain "], ["strong", { strong: true }], [" and "], ["code", { code: true }]]],
  ["h2", [["head "], ["s", { strong: true }]]],
  ["code", [["block"]]],
];
const VIEW_TYPE = [
  "# Title",
  "## Two",
  "### Three",
  "plain **strong** and `code`",
  "## head **s**",
  "```\nblock\n```",
].join("\n\n");

const styles = (selector: string, properties: readonly string[]) =>
  page.eval<Record<string, string>>(`computed(${literal(selector)}, ${literal(properties)})`);

async function same(field: string, view: string, properties: readonly string[]) {
  assert.deepEqual(
    await styles(field, properties),
    await styles(view, properties),
    `${field} against ${view}`,
  );
}

test("headings, strong and code are drawn as the message view draws them", async () => {
  await draw(FIELD_TYPE);
  await page.eval(`view(${literal(VIEW_TYPE)})`);
  const heading = ["font-size", "font-weight", "line-height", "font-family"];
  await same(".pd-field h1", "#view h1", heading);
  await same(".pd-field h2", "#view h2", heading);
  await same(".pd-field h3", "#view h3", heading);
  await same(".pd-field div strong", "#view p strong", ["font-weight", "font-family"]);
  await same(".pd-field h2 strong", "#view h2 strong", ["font-weight", "font-family"]);
  await same(".pd-field div code", "#view p code", [
    "font-family",
    "font-size",
    "font-weight",
    "background-color",
    "border-top-left-radius",
  ]);
  await same(".pd-field pre", "#view .pd-md-code pre", [
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
  ]);
  const ground = (selector: string) =>
    styles(selector, ["background-color", "border-top-left-radius"]);
  assert.equal(
    (await ground(".pd-field pre"))["background-color"],
    (await ground("#view .pd-md-code"))["background-color"],
    "the code block's ground",
  );
  // The values themselves, so that two wrong ones do not pass: Swift's heading sizes, semibold, strong one step heavier.
  assert.deepEqual(await styles(".pd-field h1", ["font-size", "line-height", "font-weight"]), {
    "font-size": "16px",
    "line-height": "24px",
    "font-weight": "600",
  });
  assert.deepEqual(await styles(".pd-field h2", ["font-size", "line-height", "font-weight"]), {
    "font-size": "14px",
    "line-height": "22px",
    "font-weight": "600",
  });
  assert.equal((await styles(".pd-field div strong", ["font-weight"]))["font-weight"], "600");
  assert.equal((await styles(".pd-field h2 strong", ["font-weight"]))["font-weight"], "700");
  assert.match(
    (await styles(".pd-field div code", ["font-family"]))["font-family"] ?? "",
    /JetBrains Mono/,
  );
});

/**
 * The sidebar's drag in a real window (plan 3.4), with the driver's real mouse events: every place a channel or a section can be dropped
 * on, with the mark it shows and the act it sends, the places that refuse, Esc, the list's scroll at its edges, and a drag while the list
 * changes under it. Which act a place makes is `model/drag-rules.ts`'s, which has its own tests.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { computed, problems } from "./components.ts";
import { literal, type Page } from "./page-driver.ts";
import {
  acts,
  calls,
  change,
  channel,
  count,
  give,
  headerOf,
  log,
  openSidebar,
  rowOf,
  sectionId,
  show,
} from "./sidebar.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openSidebar();
  await page.resize(800, 900); // the whole list is in view, but where a test says otherwise
});
after(() => page.close());

const ONE = channel(0x01);
const TWO = channel(0x02);
const THREE = channel(0x03);
const FOUR = channel(0x04);
const FIVE = channel(0x05);
const SIX = channel(0x06);
const WORK = sectionId(0xa1);
const CLIENTS = sectionId(0xa2);
const HOME = sectionId(0xa3);
const OTHER = sectionId(0xa4);

/** "Work" (1, 2, 3) with the empty "Clients" in it, "Home" (5), the empty "Other", then 4 and 6 under "Channels". */
const SECTIONS = [
  { id: WORK, name: "Work", channels: [ONE, TWO, THREE] },
  { id: CLIENTS, name: "Clients", channels: [], parent: WORK },
  { id: HOME, name: "Home", channels: [FIVE] },
  { id: OTHER, name: "Other", channels: [] },
];
const HELD = [ONE, TWO, THREE, FOUR, FIVE, SIX].map((id): [string, number] => [id, 0]);
const FILLED = {
  channels: HELD,
  names: [
    [ONE, "alpha"],
    [TWO, "beta"],
    [FOUR, "delta"],
  ] as [string, string][],
  sections: SECTIONS,
};

const emptyOf = (id: string) => `[data-empty="${id}"]`;
const CHANNELS_HEAD = ".pd-side-channels > .pd-side-head";

interface Point {
  x: number;
  y: number;
}

/** The point `down` of the way down the first element of `selector`, in the middle of its width unless `x` says how far from its left. */
const point = (selector: string, down = 0.5, x?: number): Promise<Point> =>
  page.eval(`(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
    return { x: Math.round(r.left + (${x === undefined ? "r.width / 2" : x})), y: Math.round(r.top + r.height * ${down}) }; })()`);

/** What a press on a channel's row or a section's header lands on. */
const grip = (selector: string) => `${selector} :is(.pd-row-main, .pd-side-fold)`;

async function press(selector: string): Promise<Point> {
  const at = await point(grip(selector));
  await page.mouse("move", at.x, at.y, { button: "none" });
  await page.mouse("down", at.x, at.y);
  return at;
}

/** Moves the held pointer to `at` and waits until the drag's ghost is there: the page then heard the move. */
async function moveTo(at: Point): Promise<void> {
  await page.mouse("move", at.x, at.y);
  await page.until(`(() => { const g = document.querySelector(".pd-side-ghost");
    return g?.style.left === "${at.x + 12}px" && g.style.top === "${at.y + 8}px"; })()`);
}

async function release(at: Point): Promise<void> {
  await page.mouse("up", at.x, at.y);
  await page.until(`!document.querySelector(".pd-side-ghost")`);
}

/** Drags `source` to `down` of the way down `target`, and answers where the pointer is. */
async function drag(source: string, target: string, down = 0.5, x?: number): Promise<Point> {
  await press(source);
  const at = await point(target, down, x);
  await moveTo(at);
  return at;
}

/** Each mark shown, as its edge and what it stands on. */
const marks = (): Promise<string[]> =>
  page.eval(`[...document.querySelectorAll("[data-drop]")].map((e) => {
    const on = e.closest("[data-channel], [data-section], [data-empty]");
    return e.dataset.drop + " " + (on ? on.dataset.channel ?? on.dataset.section ?? "empty:" + on.dataset.empty : e.matches(".pd-side-channels") ? "channels" : "?");
  })`);

const sent = async () => {
  await page.eval("new Promise((resolve) => setTimeout(resolve))");
  return acts(page);
};

type Case = [
  name: string,
  source: string,
  target: string,
  down: number,
  mark: string,
  act: Record<string, string>,
];

const channelTo = (id: string, section?: string, before?: string) => ({
  is: "move-channel",
  channel: id,
  ...(section !== undefined && { section }),
  ...(before !== undefined && { before }),
});
const sectionTo = (id: string, parent?: string, before?: string) => ({
  is: "move",
  section: id,
  ...(parent !== undefined && { parent }),
  ...(before !== undefined && { before }),
});

const row = rowOf;
const head = headerOf;

/** The places of 3.4 for a dragged channel. `folded` sections are given beside. */
const CHANNEL_PLACES: Case[] = [
  [
    "a row's upper half: before it",
    row(THREE),
    row(TWO),
    0.2,
    `top ${TWO}`,
    channelTo(THREE, WORK, TWO),
  ],
  [
    "a row's lower half: before the row below",
    row(ONE),
    row(TWO),
    0.8,
    `bottom ${TWO}`,
    channelTo(ONE, WORK, THREE),
  ],
  [
    "the last row's lower half: last",
    row(ONE),
    row(THREE),
    0.8,
    `bottom ${THREE}`,
    channelTo(ONE, WORK),
  ],
  [
    "a row of another section",
    row(FOUR),
    row(FIVE),
    0.2,
    `top ${FIVE}`,
    channelTo(FOUR, HOME, FIVE),
  ],
  [
    "an open header, at its top: inside",
    row(FOUR),
    head(WORK),
    0.1,
    `inside ${WORK}`,
    channelTo(FOUR, WORK),
  ],
  [
    "an empty section's row: inside",
    row(ONE),
    emptyOf(CLIENTS),
    0.5,
    `inside empty:${CLIENTS}`,
    channelTo(ONE, CLIENTS),
  ],
  [
    "the Channels header: out of its section",
    row(ONE),
    CHANNELS_HEAD,
    0.5,
    "inside channels",
    channelTo(ONE),
  ],
  [
    "a row under Channels: out of its section",
    row(ONE),
    row(SIX),
    0.5,
    "inside channels",
    channelTo(ONE),
  ],
];

for (const [name, source, target, down, mark, act] of CHANNEL_PLACES)
  test(`a channel dropped on ${name}`, async () => {
    await show(page, FILLED);
    const at = await drag(source, target, down);
    assert.deepEqual(await marks(), [mark]);
    await release(at);
    assert.deepEqual(await sent(), [act]);
    assert.deepEqual(await marks(), [], "the mark goes with the drag");
  });

const SECTION_PLACES: (Case | [...Case, folded: string[]])[] = [
  [
    "an open header's upper half: before it",
    head(HOME),
    head(WORK),
    0.3,
    `top ${WORK}`,
    sectionTo(HOME, undefined, WORK),
  ],
  [
    "an open header's lower half: inside it",
    head(HOME),
    head(WORK),
    0.7,
    `inside ${WORK}`,
    sectionTo(HOME, WORK),
  ],
  [
    "a folded header's upper third: before it",
    head(OTHER),
    head(WORK),
    0.2,
    `top ${WORK}`,
    sectionTo(OTHER, undefined, WORK),
    [WORK],
  ],
  [
    "a folded header's middle: inside it",
    head(OTHER),
    head(WORK),
    0.5,
    `inside ${WORK}`,
    sectionTo(OTHER, WORK),
    [WORK],
  ],
  [
    "a folded header's lower third: after it",
    head(OTHER),
    head(WORK),
    0.8,
    `bottom ${WORK}`,
    sectionTo(OTHER, undefined, HOME),
    [WORK],
  ],
  [
    "an empty section's row: inside it",
    head(HOME),
    emptyOf(CLIENTS),
    0.5,
    `inside empty:${CLIENTS}`,
    sectionTo(HOME, CLIENTS),
  ],
  [
    "Channels: the top level, last",
    head(CLIENTS),
    CHANNELS_HEAD,
    0.5,
    "inside channels",
    sectionTo(CLIENTS),
  ],
];

for (const [name, source, target, down, mark, act, folded = []] of SECTION_PLACES)
  test(`a section dropped on ${name}`, async () => {
    await show(page, FILLED, { folded });
    const at = await drag(source, target, down);
    assert.deepEqual(await marks(), [mark]);
    await release(at);
    assert.deepEqual(await sent(), [act]);
  });

test("a channel on a folded header goes inside it wherever on the header it is", async () => {
  await show(page, FILLED, { folded: [HOME] });
  await press(row(FOUR));
  for (const down of [0.1, 0.5, 0.9]) {
    await moveTo(await point(head(HOME), down));
    assert.deepEqual(await marks(), [`inside ${HOME}`], `at ${down}`);
  }
  await release(await point(head(HOME), 0.9));
  assert.deepEqual(await sent(), [channelTo(FOUR, HOME)]);
});

test("a channel dropped on a closed header opens that section once the move is drawn", async () => {
  await show(page, FILLED, { folded: [HOME] });
  await press(row(FOUR));
  const at = await point(head(HOME));
  await moveTo(at);
  await release(at);
  assert.deepEqual(await sent(), [channelTo(FOUR, HOME)]);
  await give(page, {
    sections: SECTIONS.map((section) => ({
      ...section,
      channels:
        section.id === HOME
          ? [...section.channels, FOUR]
          : section.channels.filter((id) => id !== FOUR),
    })),
  });
  await page.until(`document.querySelector('${row(FOUR)}') !== null`);
  assert.equal(
    await page.eval(`document.querySelector('${head(HOME)} svg').dataset.folded`),
    "false",
  );
});

test("the gutter left of an indented line takes its drop too, and the mark stays on the line", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.2, 3);
  assert.deepEqual(await marks(), [`top ${TWO}`]);
  const left = (selector: string) =>
    page.eval<number>(`document.querySelector(${literal(selector)}).getBoundingClientRect().left`);
  assert.equal((await left("[data-drop]")) - (await left(row(TWO))), 12, "past the indent");
  await release(at);
  assert.deepEqual(await sent(), [channelTo(FOUR, WORK, TWO)]);
});

const REFUSED: [name: string, source: string, target: string, down: number][] = [
  ["a channel on Channels, where it is", row(FOUR), CHANNELS_HEAD, 0.5],
  ["a channel on itself", row(TWO), row(TWO), 0.8],
  ["a channel where it already is", row(ONE), row(TWO), 0.2],
  ["a section on itself", head(WORK), head(WORK), 0.7],
  ["a section on its own subsection", head(WORK), head(CLIENTS), 0.7],
  ["a section on its own empty subsection's row", head(WORK), emptyOf(CLIENTS), 0.5],
  ["a section on a channel's row", head(HOME), row(TWO), 0.2],
  ["the sidebar's foot", row(ONE), ".pd-side-profile", 0.5],
  ["what is beside the sidebar", row(ONE), "#elsewhere", 0.5],
];

for (const [name, source, target, down] of REFUSED)
  test(`a refused place shows no mark and sends nothing: ${name}`, async () => {
    await show(page, FILLED);
    const at = await drag(source, target, down);
    assert.deepEqual(await marks(), []);
    await release(at);
    assert.deepEqual(await sent(), []);
    assert.deepEqual(await log(page), [], "and the release chooses and folds nothing");
  });

test("while the sections are not read a drag marks nothing and sends nothing", async () => {
  await show(page, { ...FILLED, current: false });
  const at = await drag(row(FOUR), row(TWO), 0.2);
  assert.deepEqual(await marks(), []);
  await release(at);
  assert.deepEqual(await sent(), []);
});

test("a window without sections does not drag", async () => {
  for (const sections of [[], undefined]) {
    await show(page, { channels: HELD, ...(sections && { sections }) });
    const from = await press(row(ONE));
    await page.mouse("move", from.x, from.y + 40);
    await page.mouse("move", from.x, from.y);
    await page.mouse("up", from.x, from.y);
    await waitFor("the press to choose as a click does", async () =>
      (await log(page)).includes(`choose:${ONE}`),
    );
    assert.equal(await count(page, ".pd-side-ghost"), 0);
  }
});

test("a press is a drag from 4 px on: under it the release is a click", async () => {
  await show(page, FILLED);
  let from = await press(row(ONE));
  await page.mouse("move", from.x, from.y + 3);
  await page.mouse("up", from.x, from.y + 3);
  await waitFor("the click", async () => (await log(page)).includes(`choose:${ONE}`));
  assert.equal(await count(page, ".pd-side-ghost"), 0);

  await show(page, FILLED);
  from = await press(row(ONE));
  await moveTo({ x: from.x, y: from.y + 4 });
  await release({ x: from.x, y: from.y + 4 });
  assert.deepEqual(await log(page), [], "the release of a drag chooses nothing");
  await page.click(grip(row(ONE)));
  await waitFor("the next click chooses", async () => (await log(page)).includes(`choose:${ONE}`));
});

test("the release of a drag back on its own header folds nothing", async () => {
  await show(page, FILLED);
  const from = await press(head(HOME));
  await moveTo({ x: from.x + 10, y: from.y });
  await release(from);
  assert.deepEqual(await log(page), []);
});

test("a drag from a header's own ground, not its name, drags the section and selects no text", async () => {
  await show(page, FILLED);
  const from = await point(`${head(HOME)} .pd-side-head`, 0.5, 3);
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y);
  const at = await point(head(WORK), 0.3, 120);
  await moveTo(at);
  assert.equal(await page.eval("getSelection().toString()"), "");
  await release(at);
  assert.deepEqual(await sent(), [sectionTo(HOME, undefined, WORK)]);
});

test("the ghost says the row's text and follows the pointer", async () => {
  await show(page, FILLED);
  await drag(row(ONE), row(SIX));
  assert.equal(await page.text(".pd-side-ghost"), "# alpha");
  assert.equal(await page.text(".pd-side-ghost bdi"), "alpha", "the name is isolated");
  // Captured: the moves and the release reach the list wherever the pointer goes, outside the window too.
  assert.equal(
    await page.eval(`document.querySelector(".pd-side-list").hasPointerCapture(1)`),
    true,
  );
  assert.equal(await page.style(".pd-side-ghost", "pointer-events"), "none");
  await moveTo({ x: 500, y: 300 });
  await release({ x: 500, y: 300 });

  await drag(head(HOME), row(SIX));
  assert.equal(await page.text(".pd-side-ghost"), "HOME");
  await release(await point(row(SIX)));
});

test("a name that is markup is the ghost's text and no element", async () => {
  const name = `<img src=x onerror="__pwn()">‮`;
  await show(page, { ...FILLED, names: [[ONE, name]] });
  const at = await drag(row(ONE), row(SIX));
  assert.equal(await page.text(".pd-side-ghost"), `# ${name}`);
  assert.equal(await count(page, ".pd-side-ghost *"), 1, "the bdi alone");
  await release(at);
  assert.deepEqual(await problems(page), []);
});

test("Esc cancels the drag: no mark, no ghost, no act, and its release is no click", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.2);
  assert.deepEqual(await marks(), [`top ${TWO}`]);
  await page.press("Escape");
  await page.until(`!document.querySelector(".pd-side-ghost")`);
  assert.deepEqual(await marks(), []);
  // The button is still down: no move brings the drag back.
  await page.mouse("move", at.x, at.y + 4);
  const back = await point(row(FOUR));
  await page.mouse("move", back.x, back.y);
  await page.mouse("up", back.x, back.y);
  assert.deepEqual(await sent(), []);
  assert.equal(await count(page, ".pd-side-ghost"), 0);
  assert.deepEqual(await log(page), []);
  await page.click(grip(row(ONE)));
  await waitFor("the next click chooses", async () => (await log(page)).includes(`choose:${ONE}`));
});

test("a release the page never heard ends the drag with no act", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.2);
  await page.mouse("move", at.x, at.y + 2, { button: "none" });
  await page.until(`!document.querySelector(".pd-side-ghost")`);
  assert.deepEqual(await marks(), []);
  assert.deepEqual(await sent(), []);
  await page.mouse("up", at.x, at.y + 2);
});

test("the right button and a row's `…` button start no drag", async () => {
  await show(page, FILLED);
  const from = await point(grip(row(ONE)));
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y, { button: "right" });
  await page.mouse("move", from.x, from.y + 40);
  await page.mouse("up", from.x, from.y + 40, { button: "right" });

  for (const more of [`${row(ONE)} [aria-haspopup]`, `${head(HOME)} [aria-haspopup]`]) {
    const over = await point(more.replace(" [aria-haspopup]", ""));
    await page.mouse("move", over.x, over.y, { button: "none" });
    const at = await point(more);
    await page.mouse("move", at.x, at.y, { button: "none" });
    await page.mouse("down", at.x, at.y);
    await page.mouse("move", at.x - 40, at.y + 40);
    await page.mouse("up", at.x - 40, at.y + 40);
  }
  assert.equal(await count(page, ".pd-side-ghost"), 0);
  assert.deepEqual(await sent(), []);
});

test("a press with Control, which is the context menu's, starts no drag", async () => {
  await show(page, FILLED);
  const at = await point(grip(row(ONE)));
  await page.mouse("move", at.x, at.y, { button: "none" });
  // The driver sends no modifiers with a press: the page's own events stand in, with the mouse's pointer.
  const dragged = (ctrlKey: boolean) =>
    page.eval<number>(`(() => {
      const grip = document.querySelector(${literal(grip(row(ONE)))});
      const send = (target, type, more) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, buttons: 1, ...more }));
      send(grip, "pointerdown", { clientX: ${at.x}, clientY: ${at.y}, ctrlKey: ${ctrlKey} });
      send(window, "pointermove", { clientX: ${at.x}, clientY: ${at.y + 40} });
      const ghosts = document.querySelectorAll(".pd-side-ghost").length;
      send(window, "pointercancel", {});
      return ghosts;
    })()`);
  assert.equal(await dragged(true), 0);
  assert.equal(await dragged(false), 1, "without Control the same events drag");
  assert.equal(await count(page, ".pd-side-ghost"), 0, "a cancelled pointer ends the drag");
});

test("the pointer is the arrow while a row is dragged and the hand again after", async () => {
  await show(page, FILLED);
  assert.equal(await page.style(grip(row(SIX)), "cursor"), "pointer");
  const at = await drag(row(ONE), row(SIX));
  for (const selector of [grip(row(SIX)), grip(head(HOME)), "#frame"])
    assert.equal(await page.style(selector, "cursor"), "default", selector);
  await release(at);
  assert.equal(await page.style(grip(row(SIX)), "cursor"), "pointer");
});

test("the line is 2 px of the sidebar's text and the outline a stroke of it, in both themes", async () => {
  for (const theme of ["light", "dark"] as const) {
    await show(page, FILLED, {}, theme);
    const text = await computed(page, "color", "var(--color-side-text)");
    await drag(row(FOUR), row(TWO), 0.2);
    const line = await page.eval<[string, string, string]>(`(() => {
      const s = getComputedStyle(document.querySelector("[data-drop]"), "::after");
      return [s.height, s.backgroundColor, s.top];
    })()`);
    assert.deepEqual(line, ["2px", text, "0px"], theme);
    const at = await point(head(WORK));
    await moveTo(at);
    assert.equal(await page.style("[data-drop]", "outline-style"), "solid");
    assert.equal(await page.style("[data-drop]", "outline-color"), text);
    assert.equal(await page.style("[data-drop]", "border-top-left-radius"), "7px");
    await release(at);
  }
});

test("a list that changes under a still pointer marks and drops by what it shows now", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.8);
  assert.deepEqual(await marks(), [`bottom ${TWO}`]);
  await give(page, {
    sections: [{ id: WORK, name: "Work", channels: [TWO, ONE, THREE] }, ...SECTIONS.slice(1)],
  });
  assert.deepEqual(await marks(), [`bottom ${ONE}`], "the row now under the pointer");
  await release(at);
  assert.deepEqual(await sent(), [channelTo(FOUR, WORK, THREE)]);
});

test("a fold that comes under the pointer changes the header's bands", async () => {
  await show(page, FILLED);
  await drag(head(OTHER), head(HOME), 0.8);
  assert.deepEqual(await marks(), [`inside ${HOME}`]);
  await change(page, { folded: [HOME] });
  // Folded, the lower third is after it: before "Other", where "Other" is, so the place is refused.
  assert.deepEqual(await marks(), []);
  await release(await point(head(HOME), 0.8));
  assert.deepEqual(await sent(), []);
});

for (const [name, data] of [
  ["the dragged channel goes", { channels: HELD.filter(([id]) => id !== FOUR) }],
  ["the sections stop being read", { current: false }],
] as const)
  test(`while ${name} nothing is marked and nothing is sent`, async () => {
    await show(page, FILLED);
    const at = await drag(row(FOUR), row(TWO), 0.2);
    assert.deepEqual(await marks(), [`top ${TWO}`]);
    await give(page, data as Parameters<typeof give>[1]);
    assert.deepEqual(await marks(), []);
    await release(at);
    assert.deepEqual(await sent(), []);
  });

test("a sidebar that goes mid-drag takes its ghost and its pointer with it", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.2);
  await change(page, { mounted: false });
  assert.equal(await count(page, ".pd-side-ghost"), 0);
  assert.equal(await page.eval("document.documentElement.hasAttribute('data-row-drag')"), false);
  await page.mouse("move", at.x, at.y + 10);
  await page.mouse("up", at.x, at.y + 10);
  assert.equal(await count(page, ".pd-side-ghost"), 0);
  assert.deepEqual(await calls(page, "arrange"), []);
  assert.deepEqual(await problems(page), []);
});

test("a drag begun by the press that commits a name keeps both acts", async () => {
  await show(page, FILLED);
  await page.set({ popMenu: "new-section" });
  await page.click(".pd-side-channels [aria-haspopup]");
  await page.until(`document.activeElement?.matches(".pd-side-field input")`);
  await page.type("Later");
  const at = await drag(row(FOUR), row(TWO), 0.2);
  await release(at);
  await page.until(`!document.querySelector(".pd-side-field")`);
  assert.deepEqual(await sent(), [{ is: "new", name: "Later" }, channelTo(FOUR, WORK, TWO)]);
});

test("the name field under the list still selects its text with the mouse", async () => {
  await show(page, FILLED);
  await page.set({ popMenu: "new-section" });
  await page.click(".pd-side-channels [aria-haspopup]");
  await page.until(`document.activeElement?.matches(".pd-side-field input")`);
  await page.type("Later on");
  const from = await point(".pd-side-field input", 0.5, 2);
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y);
  await page.mouse("move", from.x + 150, from.y);
  await page.mouse("up", from.x + 150, from.y);
  await page.until(`(() => { const i = document.querySelector(".pd-side-field input");
    return i.selectionStart === 0 && i.selectionEnd === 8; })()`);
  assert.equal(await count(page, ".pd-side-ghost"), 0);
});

const LONG = Array.from({ length: 40 }, (_, i) => channel(0x10 + i));
const scrollTop = () => page.eval<number>(`document.querySelector(".pd-side-list").scrollTop`);

test("the list scrolls while the pointer is held near its top or bottom edge, and the drop lands where it got to", async () => {
  await show(page, {
    channels: LONG.map((id): [string, number] => [id, 0]),
    sections: [{ id: WORK, name: "Work", channels: [] }],
  });
  const list = await page.eval<{ top: number; bottom: number }>(
    `(() => { const r = document.querySelector(".pd-side-list").getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()`,
  );
  await page.eval(`document.querySelector(".pd-side-list").scrollTop = 10000`);
  const most = await scrollTop();
  assert.ok(most > 300, `the list must scroll for this test: ${most}`);
  const source = row(LONG.at(-1) as string);
  const from = await press(source);

  await moveTo({ x: from.x, y: Math.round(list.top) + 4 });
  await page.until(`document.querySelector(".pd-side-list").scrollTop === 0`, 30_000);

  await moveTo({ x: from.x, y: Math.round(list.bottom) - 4 });
  await page.until(`document.querySelector(".pd-side-list").scrollTop > 100`, 30_000);

  const still = { x: from.x, y: Math.round((list.top + list.bottom) / 2) };
  await moveTo(still);
  const here = await scrollTop();
  await page.eval("new Promise((resolve) => setTimeout(resolve, 100))");
  assert.equal(await scrollTop(), here, "away from the edges it stays");

  // Past the edge, over the header, it still scrolls up; beside the sidebar it does not.
  await moveTo({ x: from.x, y: Math.round(list.top) - 20 });
  await page.until(`document.querySelector(".pd-side-list").scrollTop === 0`, 30_000);
  await moveTo({ x: 600, y: Math.round(list.bottom) - 4 });
  await page.eval("new Promise((resolve) => setTimeout(resolve, 100))");
  assert.equal(await scrollTop(), 0);

  const at = await point(head(WORK));
  await moveTo(at);
  assert.deepEqual(await marks(), [`inside ${WORK}`]);
  await release(at);
  assert.deepEqual(await sent(), [channelTo(LONG.at(-1) as string, WORK)]);
});

test("a scroll under a still pointer moves the mark, and a release stops the edge's scroll", async () => {
  await show(page, {
    channels: LONG.map((id): [string, number] => [id, 0]),
    sections: [{ id: WORK, name: "Work", channels: LONG.slice(0, 30) }],
  });
  const from = await press(row(LONG[0] as string));
  const at = { x: from.x, y: from.y + 200 };
  await moveTo(at);
  const was = await marks();
  assert.equal(was.length, 1);
  await page.eval(`document.querySelector(".pd-side-list").scrollTop = 64`);
  await waitFor("the mark to follow the scroll", async () => {
    const now = await marks();
    return now.length === 1 && now[0] !== was[0];
  });

  const bottom = await page.eval<number>(
    `Math.round(document.querySelector(".pd-side-list").getBoundingClientRect().bottom) - 4`,
  );
  await moveTo({ x: from.x, y: bottom });
  await page.until(`document.querySelector(".pd-side-list").scrollTop > 100`, 30_000);
  await release({ x: from.x, y: bottom });
  const here = await scrollTop();
  await page.eval("new Promise((resolve) => setTimeout(resolve, 100))");
  assert.equal(await scrollTop(), here);
});

test("the ghost has an opaque ground, so it reads over the conversation too", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.2);
  assert.match(await page.style(".pd-side-ghost", "background-color"), /^rgb\(/);
  await release(at);
});

test("while a drag is on, a key does nothing to the row pressed", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.2);
  await page.press("Enter");
  await page.press("Space");
  assert.deepEqual(await log(page), []);
  assert.deepEqual(await marks(), [`top ${TWO}`], "the drag is still on");
  await page.press("Escape");
  await page.mouse("up", at.x, at.y);
});

test("while a drag is on, no context menu opens", async () => {
  await show(page, FILLED);
  const at = await drag(row(FOUR), row(TWO), 0.2);
  await page.eval(
    `document.querySelector(${literal(grip(row(ONE)))}).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`,
  );
  await page.eval("new Promise((resolve) => setTimeout(resolve))");
  assert.deepEqual(await calls(page, "popMenu"), []);
  await release(at);
});

test("the board's entry is not picked up, even drawn as a row", async () => {
  await show(page, FILLED, { board: true });
  await page.eval(`document.querySelector("#board").classList.add("pd-row")`);
  const from = await point("#board");
  await page.mouse("move", from.x, from.y, { button: "none" });
  await page.mouse("down", from.x, from.y);
  await page.mouse("move", from.x, from.y + 40);
  await page.eval("new Promise((resolve) => setTimeout(resolve))");
  assert.equal(await count(page, ".pd-side-ghost"), 0);
  await page.mouse("up", from.x, from.y + 40);
});

/**
 * The sidebar in a real window (plan 3.1 to 3.3 and 3.5): the header and its light, the list's order, rows and counts, the section headers
 * and their folds, the lines, and the foot, in both themes. Also the header at the sidebar's least and default width,
 * the names' fall back and the empty window.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { attribute, becomes, computed, hover, problems, styleIs } from "./components.ts";
import { literal, type Page } from "./page-driver.ts";
import {
  called,
  change,
  channel,
  count,
  give,
  headerOf,
  log,
  openSidebar,
  outline,
  rowOf,
  sectionId,
  show,
  texts,
} from "./sidebar.ts";

let page: Page;
before(async () => {
  page = await openSidebar();
});
after(() => page.close());

const ONE = channel(0x01);
const TWO = channel(0x02);
const THREE = channel(0x03);
const W = sectionId(0xa1);
const C = sectionId(0xa2);
const Z = sectionId(0xa3);

/** Work holds channel 2 and the subsection Clients, which holds channel 1; Zoo is empty; channel 3 is under "Channels". */
const FILLED = {
  channels: [
    [ONE, 2],
    [TWO, 1],
    [THREE, 0],
  ] as [string, number][],
  names: [
    [ONE, "alpha"],
    [TWO, "beta"],
  ] as [string, string][],
  sections: [
    { id: W, name: "Work", channels: [TWO] },
    { id: C, name: "Clients", channels: [ONE], parent: W },
    { id: Z, name: "Zoo", channels: [] },
  ],
};

const box = (selector: string) =>
  page.eval<{
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  }>(`document.querySelector(${literal(selector)}).getBoundingClientRect().toJSON()`);
const colour = (token: string) => computed(page, "color", `var(--color-${token})`);

const WORDS = {
  connected: ["Connected", "side-light-on"],
  reconnecting: ["Reconnecting…", "side-light-wait"],
  unreached: ["Not connected", "side-light-off"],
  ended: ["Not connected", "side-light-off"],
  "other-key": ["Other relay key", "side-light-off"],
} as const;

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the header draws the logo, the title and the dot of each light, from the top edge`, async () => {
    await show(page, {}, {}, theme);
    assert.equal((await box(".pd-side-header")).top, 0);
    assert.equal((await box(".pd-side-header")).height, 56);
    assert.equal(
      await page.style(".pd-side-header", "border-bottom-color"),
      await colour("side-line"),
    );
    assert.equal(await page.style(".pd-side", "background-color"), await colour("side"));
    assert.equal(await page.text(".pd-side-title"), "Pardner");
    assert.equal(await attribute(page, ".pd-side-header svg", "aria-label"), "Pardner");
    assert.equal((await box(".pd-side-header svg")).width, 32);
    assert.equal((await box(".pd-side-header svg")).left, 80, "the room of the traffic lights");
    for (const [light, [word, token]] of Object.entries(WORDS)) {
      await change(page, { light: light as keyof typeof WORDS });
      assert.equal(await attribute(page, ".pd-side-dot", "aria-label"), word, light);
      assert.equal(await page.text(".pd-side-header [role=tooltip]"), word, light);
      assert.equal(
        await page.style(".pd-side-dot", "background-color"),
        await colour(token),
        light,
      );
    }
    assert.deepEqual(await problems(page), []);
  });
}

test("the header moves the window, and the dot with its tooltip takes the pointer", async () => {
  await show(page);
  assert.equal(await page.style(".pd-side-header", "app-region"), "drag");
  assert.equal(await page.style(".pd-side-header .pd-tooltip-anchor", "app-region"), "no-drag");
  await hover(page, ".pd-side-dot");
  await page.until("!document.querySelector('.pd-side-header [role=tooltip]').hidden");
});

test("the title keeps its size at the default width, shrinks at the least one without being cut, and the dot stays whole", async () => {
  const header = async (width: number) => {
    await show(page, {}, { width });
    return {
      size: Number.parseFloat(await page.style(".pd-side-title", "font-size")),
      cut: await page.eval<boolean>(
        "(() => { const t = document.querySelector('.pd-side-title'); return t.scrollWidth > t.clientWidth; })()",
      ),
      title: await box(".pd-side-title"),
      dot: await box(".pd-side-dot"),
    };
  };
  const roomy = await header(248);
  const least = await header(200);
  assert.equal(roomy.size, 17);
  assert.ok(least.size < 17 && least.size >= 17 * 0.8, `drawn at ${least.size}`);
  assert.ok(!roomy.cut && !least.cut);
  assert.ok(least.title.right <= least.dot.left, "the dot follows the title");
  assert.equal(least.dot.width, 8);
  assert.ok(least.dot.right <= 200 - 8, "inside the trailing inset");
});

test("the list draws the sections in their order, then Channels by id, and a channel with no name by its short id", async () => {
  await show(page, FILLED);
  assert.deepEqual(await outline(page), [
    "WORK",
    "beta",
    "CLIENTS",
    "alpha",
    "ZOO",
    "No channels",
    "CHANNELS",
    THREE.slice(0, 8),
  ]);
  const shortened = `a11ce001${"0".repeat(56)}`;
  await give(page, { channels: [[shortened, 0]] });
  assert.ok((await outline(page)).includes("a11ce001"));
  assert.deepEqual(await problems(page), []);
});

test("a row has the `#` apart, a count only while a thread waits, and the chosen one is marked", async () => {
  await show(page, FILLED, { chosen: TWO });
  assert.equal(await page.text(`${rowOf(ONE)} .pd-row-hash`), "#");
  assert.equal(await page.text(`${rowOf(ONE)} .pd-badge`), "2");
  assert.equal(await attribute(page, `${rowOf(ONE)} .pd-badge`, "aria-label"), "2 waiting for you");
  assert.equal(await count(page, `${rowOf(THREE)} .pd-badge`), 0);
  assert.equal(await attribute(page, `${rowOf(TWO)} .pd-row-main`, "aria-current"), "true");
  assert.equal(await count(page, "[aria-current]"), 1);
  assert.equal((await box(`${rowOf(TWO)} .pd-row`)).height, 26);
  await page.click(`${rowOf(THREE)} .pd-row-main`);
  await page.until("side.log.length === 1");
  assert.deepEqual(await log(page), [`choose:${THREE}`]);
  assert.equal(await attribute(page, `${rowOf(THREE)} .pd-row-main`, "aria-current"), "true");
});

test("the list is tight: a channel row takes 28 points, a subsection follows what precedes it by 2 and a section by 8, and a header is 24 high with 2 under it", async () => {
  await show(page, FILLED);
  const rowBottom = async (id: string) => (await box(`${rowOf(id)} .pd-row`)).bottom;
  const top = async (selector: string) => (await box(selector)).top;
  assert.equal(
    (await top(headerOf(C))) - (await rowBottom(TWO)),
    2,
    "a subsection under its parent's last row",
  );
  assert.equal((await top(headerOf(Z))) - (await rowBottom(ONE)), 8, "a section after a section");
  const header = await box(headerOf(W));
  assert.equal(header.height, 24, "a section's header");
  assert.equal(
    (await box(`${rowOf(TWO)} .pd-row`)).top - header.bottom,
    2,
    "a section's header to its first channel",
  );
  await show(page, { ...FILLED, sections: [{ id: W, name: "Work", channels: [TWO, ONE] }] });
  assert.equal(
    (await box(`${rowOf(ONE)} .pd-row`)).top - (await box(`${rowOf(TWO)} .pd-row`)).top,
    28,
    "two rows of one section",
  );
});

test("a section's header is upper-cased in script, indents by its depth, and folds on a click of its name", async () => {
  await show(page, FILLED);
  assert.equal(await page.style(`${headerOf(W)} .pd-side-name`, "text-transform"), "none");
  await give(page, { sections: [{ id: W, name: "straße", channels: [TWO] }] });
  assert.equal(await page.text(`${headerOf(W)} .pd-side-name`), "STRASSE");
  await show(page, FILLED);
  assert.equal(await attribute(page, `${headerOf(W)} .pd-side-fold`, "aria-label"), "Fold Work");
  const indent = async (selector: string) => (await box(`${selector} > *`)).left;
  const base = await indent(headerOf(W));
  assert.equal(await indent(headerOf(C)), base + 12, "a subsection is one step in");
  assert.equal(await indent(rowOf(TWO)), (await indent(rowOf(THREE))) + 12, "a section's channel");
  assert.equal(await indent(rowOf(ONE)), (await indent(rowOf(THREE))) + 24, "a subsection's");
  assert.equal(await attribute(page, `${headerOf(W)} svg`, "data-folded"), "false");
  await page.click(`${headerOf(W)} .pd-side-fold`);
  await page.until("side.log.length === 1");
  assert.deepEqual(await log(page), [`fold:${W}`]);
  assert.equal(await attribute(page, `${headerOf(W)} .pd-side-fold`, "aria-label"), "Unfold Work");
  assert.equal(await attribute(page, `${headerOf(W)} svg`, "data-folded"), "true");
  assert.deepEqual(await outline(page), [
    "WORK",
    "ZOO",
    "No channels",
    "CHANNELS",
    THREE.slice(0, 8),
  ]);
  await page.click(`${headerOf(W)} .pd-side-fold`);
  await page.until("side.log.length === 2");
  assert.deepEqual(await log(page), [`fold:${W}`, "fold:"]);
  assert.equal((await outline(page)).length, 8);
});

test("a folded section shows what it and its subsections hide, and an open one does not", async () => {
  await show(page, FILLED);
  assert.equal(await count(page, `${headerOf(W)} .pd-badge`), 0);
  await change(page, { folded: [W, Z] });
  assert.equal(await page.text(`${headerOf(W)} .pd-badge`), "3");
  assert.equal(await count(page, `${headerOf(Z)} .pd-badge`), 0, "nothing waits in it");
});

test("No channels stands only under a section that holds neither a channel nor a section", async () => {
  await show(page, {
    sections: [
      { id: W, name: "W", channels: [] },
      { id: C, name: "C", channels: [], parent: W },
    ],
  });
  assert.equal(await count(page, ".pd-side-empty"), 1);
  assert.equal(await count(page, `[data-empty="${C}"] .pd-side-empty`), 1);
});

test("the lines under the header say why the sections are not current, or that a change was not applied", async () => {
  await show(page, { current: false });
  assert.deepEqual(await texts(page, ".pd-side-line"), ["Reading your sections…"]);
  assert.equal(await page.style(".pd-side-line", "color"), await colour("side-muted"));
  await give(page, { behind: true });
  assert.deepEqual(await texts(page, ".pd-side-line"), [
    "Your sections from your other devices are still being read.",
  ]);
  await give(page, { current: true, notApplied: true });
  assert.deepEqual(await texts(page, ".pd-side-line"), [
    "A change to your sections was not applied: another device changed them first.",
  ]);
  await give(page, { behind: false, notApplied: false });
  assert.deepEqual(await texts(page, ".pd-side-line"), []);
});

test("Creating… stands above the rows until the channel is read, and a refusal until the next creation", async () => {
  await show(page, FILLED, {
    channels: { creating: channel(0x09), refusal: { channel: ONE, code: 7 }, faulted: [] },
  });
  assert.equal(await page.text(".pd-side-creating"), "Creating…");
  assert.equal(await page.text(".pd-side-refusal"), "The relay refused the new channel (code 7).");
  assert.equal(await page.style(".pd-side-refusal", "color"), await colour("side-del-text"));
  assert.ok((await box(".pd-side-creating")).top < (await box(rowOf(THREE))).top);
  await give(page, { channels: [[channel(0x09), 0]] });
  assert.equal(await count(page, ".pd-side-creating"), 0);
});

test("Channels takes more room above it only under a section", async () => {
  await show(page, { channels: [[ONE, 0]] });
  assert.equal(await page.style(".pd-side-channels", "margin-top"), "0px");
  await give(page, { sections: [{ id: W, name: "W", channels: [] }] });
  assert.equal(await page.style(".pd-side-channels", "margin-top"), "8px");
});

test("the board and the foot slots stand where the shell puts them: above the sections and above the person's row", async () => {
  await show(page, FILLED, { board: true, foot: true });
  assert.equal((await outline(page))[0], "Sessions");
  assert.ok((await box("#usage")).bottom <= (await box(".pd-side-user")).top);
  assert.equal(await count(page, ".pd-side-foot #usage"), 1);
  // A slot the shell passes as `false` is no slot: no empty row, which would take a gap of the list.
  await change(page, { board: false });
  assert.equal(await count(page, ".pd-side-list > [data-row]"), 0);
});

test("the foot names the person, or asks for a name, and opens Settings on its pane", async () => {
  await show(page);
  assert.equal(await page.text(".pd-side-person"), "Set your name");
  assert.equal(await page.style(".pd-side-person", "color"), await colour("side-muted"));
  assert.equal(await page.style(".pd-side-person", "font-weight"), "400");
  assert.equal(await count(page, ".pd-side-profile .pd-avatar svg"), 1, "the person glyph");
  await give(page, { personName: "carol" });
  assert.equal(await page.text(".pd-side-person"), "carol");
  assert.equal(await page.style(".pd-side-person", "font-weight"), "600");
  assert.equal(await page.style(".pd-side-person", "color"), await colour("side-text"));
  assert.equal(await page.text(".pd-side-profile .pd-avatar"), "C");
  assert.equal((await box(".pd-side-profile .pd-avatar")).width, 28);
  assert.equal(await attribute(page, ".pd-side-profile", "aria-label"), "Your profile");
  assert.equal((await box(".pd-side-user")).height, 40);
  assert.equal(await attribute(page, ".pd-side-user .pd-button-icon", "aria-label"), "Settings…");
  assert.equal((await box(".pd-side-user .pd-button-icon")).width, 30);
  await page.click(".pd-side-profile");
  await page.click(".pd-side-user .pd-button-icon");
  assert.deepEqual(await called(page, "openWindow", 2), [
    { content: { kind: "settings", pane: "Profile" } },
    { content: { kind: "settings", pane: "General" } },
  ]);
  await becomes(page, ".pd-side-user .pd-button-icon", ":hover");
  await page.until("!document.querySelector('.pd-side-user [role=tooltip]').hidden");
  assert.equal(await page.text(".pd-side-user [role=tooltip]"), "Settings…");
  assert.ok(
    (await box(".pd-side-user [role=tooltip]")).bottom <=
      (await box(".pd-side-user .pd-button-icon")).top,
  );
});

test("a development app's longer version stays on the foot's one line at the sidebar's least width, beside Update", async () => {
  await show(page, FILLED, { width: 200, version: { app: "0.19.0 (dev abcdef1)", update: true } });
  const row = await page.eval<{ over: boolean; high: number }>(
    "(() => { const r = document.querySelector('.pd-side-version'); return { over: r.scrollWidth > r.clientWidth, high: r.getBoundingClientRect().height }; })()",
  );
  assert.deepEqual(row, { over: false, high: 16 });
});

test("the foot's bottom right always shows the app's version, and the dot with Update appears with an update and opens About", async () => {
  await show(page, FILLED, { version: { app: "0.9.0", update: false } });
  assert.equal(await page.text("[data-value=app-version]"), "0.9.0");
  assert.equal(await count(page, ".pd-side-update"), 0, "no update, no button");
  const foot = await box(".pd-side-foot");
  const version = await box(".pd-side-version");
  assert.ok(version.bottom <= foot.bottom && version.right <= foot.right);
  assert.ok(version.top >= (await box(".pd-side-user")).bottom - 1, "below the person's row");
  await change(page, { version: { app: "0.9.0", update: true } });
  assert.equal(await page.text(".pd-side-update"), "Update");
  assert.equal(await count(page, ".pd-side-update-dot"), 1);
  assert.equal(await page.text("[data-value=app-version]"), "0.9.0", "the version stays");
  await styleIs(page, ".pd-side-update", "cursor", "pointer");
  await page.click(".pd-side-update");
  assert.deepEqual(await called(page, "openWindow"), [
    { content: { kind: "settings", pane: "About" } },
  ]);
  assert.deepEqual(await problems(page), []);
});

test("a warning about the link is said with the light's word, and no warning leaves the word alone", async () => {
  await show(page, FILLED, {});
  assert.equal(await attribute(page, ".pd-side-dot", "aria-label"), "Connected");
  await change(page, { warning: "This app needs a newer relay." });
  assert.equal(
    await attribute(page, ".pd-side-dot", "aria-label"),
    "Connected. This app needs a newer relay.",
  );
});

test("the empty window says there are no channels, and the next step once the devices are read", async () => {
  await show(page);
  assert.equal(await page.text(".pd-empty h2"), "No channels yet");
  assert.equal(
    await page.text(".pd-empty p"),
    "Add your bot first: in Bots, Add a bot takes the pairing string pardner setup printed on the bot's machine.",
  );
  await change(page, { ready: false });
  assert.equal(await count(page, ".pd-empty p"), 0);
});

test("a long name and a deeply nested section clip: the list never scrolls sideways", async () => {
  const sections = Array.from({ length: 20 }, (_, i) => ({
    id: sectionId(i + 1),
    name: `level ${i}`,
    channels: i === 19 ? [ONE] : [],
    ...(i > 0 && { parent: sectionId(i) }),
  }));
  await show(
    page,
    {
      channels: [
        [ONE, 3],
        [TWO, 0],
      ],
      names: [[TWO, "x".repeat(80)]],
      sections,
    },
    { width: 200 },
  );
  assert.equal(await page.style(".pd-side-list", "overflow-x"), "hidden");
  assert.equal(await page.style(`${rowOf(TWO)} .pd-row-name`, "text-overflow"), "ellipsis");
  assert.ok((await box(`${rowOf(TWO)} .pd-row`)).right <= 200);
  assert.equal(await page.eval("document.documentElement.scrollWidth <= innerWidth"), true);
});

test("a long right-to-left name is cut at the end of its text, and a short one stays beside the `#`", async () => {
  const long = `\u05d0${"\u05d1".repeat(70)}\u05d2`;
  await show(
    page,
    {
      channels: [
        [ONE, 0],
        [TWO, 0],
      ],
      names: [
        [ONE, long],
        [TWO, "\u05d0\u05d1\u05d2"],
      ],
    },
    { width: 200 },
  );
  /** Where the character `at` of a row's name is drawn, from the left and the right edge of the name's box. */
  const char = (id: string, at: number) =>
    page.eval<{ fromLeft: number; fromRight: number }>(
      `(() => { const name = document.querySelector(${literal(`${rowOf(id)} .pd-row-name`)});
        const range = document.createRange(); range.setStart(name.firstChild, ${at}); range.setEnd(name.firstChild, ${at + 1});
        const c = range.getBoundingClientRect(), b = name.getBoundingClientRect();
        return { fromLeft: c.left - b.left, fromRight: b.right - c.right }; })()`,
    );
  const first = await char(ONE, 0);
  assert.ok(first.fromRight >= -1 && first.fromLeft >= 0, `the start shows: ${first.fromRight}`);
  const last = await char(ONE, long.length - 1);
  assert.ok(last.fromLeft < 0, `the end is cut: ${last.fromLeft}`);
  const short = await char(TWO, 2);
  assert.ok(Math.abs(short.fromLeft) <= 1, `beside the #: ${short.fromLeft}`);
});

test("a delivery that changes nothing renders no row and no header again, and a new count renders its row alone", async () => {
  await show(page, FILLED);
  // React keeps the props of a drawn element on it: a component that runs again hands its elements a new object. The control below, a
  // row whose count changes, fails if that ever stops being so.
  const mark = () =>
    page.eval(`(() => { globalThis.drawn = [...document.querySelectorAll(".pd-row-main, .pd-side-fold")]
      .map((el) => [el, el[Object.keys(el).find((k) => k.startsWith("__reactProps$"))]]); })()`);
  const again = () =>
    page.eval<string[]>(`globalThis.drawn.filter(([el, was]) =>
      el[Object.keys(el).find((k) => k.startsWith("__reactProps$"))] !== was)
      .map(([el]) => el.closest("[data-channel], [data-section]").dataset.channel ?? "header")`);
  await mark();
  await page.eval("side.nothing()");
  await give(page, { personName: "someone" });
  assert.deepEqual(await again(), []);
  await give(page, {
    channels: [
      [ONE, 2],
      [TWO, 1],
      [THREE, 5],
    ],
  });
  assert.deepEqual(await again(), [THREE]);
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: a header and the lines are in the sidebar's own colours, and the clickable show the hand`, async () => {
    await show(page, { ...FILLED, current: false }, {}, theme);
    assert.equal(
      await page.style(`${headerOf(W)} .pd-side-fold`, "color"),
      await colour("side-muted"),
    );
    assert.equal(await page.style(".pd-side-title-channels", "color"), await colour("side-muted"));
    assert.equal(await page.style(".pd-side-empty", "color"), await colour("side-muted"));
    for (const selector of [
      `${headerOf(W)} .pd-side-fold`,
      ".pd-side-profile",
      ".pd-side-user .pd-button-icon",
    ])
      await styleIs(page, selector, "cursor", "pointer");
  });
}

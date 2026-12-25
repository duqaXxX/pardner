/**
 * The main window's bar (#110, W2) on the app's own page: the logo, the name and the connection's dot after the traffic lights' room, across the window, over the
 * sidebar and the header, and what moves the window.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Fixtures } from "../fake-host.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { A, B, cand, done, found, say } from "../search/rig.ts";
import { attribute, computed, focused, focusOn, hover, tabTo } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";
import { barInput } from "./search-ids.ts";
import { calls, choose, FIXTURES, names, open, openedOn, paired, tell } from "./shell.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const BAR = "#pd-bar";

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}
const box = (selector: string) =>
  page.eval<Box>(`document.querySelector(${literal(selector)}).getBoundingClientRect().toJSON()`);
const colour = (token: string) => computed(page, "color", `var(--color-${token})`);

/** What the link answers the search's calls with: two candidates of channel A, whose texts the test tells with `found`. */
const SEARCH: Fixtures = {
  searchCandidates: {
    is: "candidates",
    list: [cand(1, { channel: A }), cand(2, { channel: A })],
  },
  searchOpen: { is: "asked" },
  searchStop: undefined,
};

/** The page, paired, with its start cover gone: the window can be used. */
async function ready(theme = "light", width = 1440, height = 900) {
  await open(page, { ...SEARCH, ...openedOn(A) });
  await page.eval(`document.documentElement.dataset.theme = ${literal(theme)}`);
  await page.resize(width, height);
  await paired(page);
  const event = linkEvents();
  await tell(
    page,
    event({ is: "add", channel: A }),
    event({ is: "add", channel: B }),
    names([
      [A, "dev"],
      [B, "ops"],
    ]),
    event({ is: "startEnded" }),
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
}

const LIGHTS = {
  connected: ["Connected", "side-light-on"],
  reconnecting: ["Reconnecting…", "side-light-wait"],
  unreached: ["Not connected", "side-light-off"],
  ended: ["Not connected", "side-light-off"],
  "other-key": ["Other relay key", "side-light-off"],
} as const;

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the bar spans the window from its top edge, in the sidebar's colours, with the logo, the title and the dot of each light`, async () => {
    await ready(theme);
    const bar = await box(BAR);
    assert.deepEqual([bar.top, bar.left, bar.width, bar.height], [0, 0, 1440, 56]);
    assert.equal(await page.style(BAR, "background-color"), await colour("side"));
    assert.equal(await page.style(BAR, "border-bottom-color"), await colour("side-line"));
    assert.equal(await page.text(".pd-bar-title"), "Pardner");
    assert.equal(await attribute(page, ".pd-bar-mark svg", "aria-label"), "Pardner");
    assert.equal((await box(".pd-bar-mark svg")).width, 32);
    assert.equal((await box(".pd-bar-mark svg")).left, 80, "the room of the traffic lights");
    assert.equal(await page.eval(`document.querySelectorAll(".pd-side-header").length`), 0);
    for (const [light, [word, token]] of Object.entries(LIGHTS)) {
      await page.emit("link:light", light as keyof typeof LIGHTS);
      await page.until(`document.querySelector(".pd-bar-dot").ariaLabel === ${literal(word)}`);
      assert.equal(await page.text(".pd-bar [role=tooltip]"), word, light);
      assert.equal(await page.style(".pd-bar-dot", "background-color"), await colour(token), light);
    }
  });
}

const RELAY = { address: "relay.example:8443", key: `04${"ab".repeat(64)}` };
const told = (on: Page, shown: { version?: string; minApp?: string }) =>
  on.emit("link:relay", { reachable: true, relay: { ...RELAY, ...shown } });
/** Waits until the dot's label says `words`, and checks that its tooltip says the same. */
async function dotSays(on: Page, words: string): Promise<void> {
  await on.until(`document.querySelector(".pd-bar-dot").ariaLabel === ${literal(words)}`);
  assert.equal(await on.text(".pd-bar [role=tooltip]"), words);
}
const dotColour = async (on: Page, token: string) =>
  assert.equal(await on.style(".pd-bar-dot", "background-color"), await colour(token), token);

test("the dot says, after its word, that the relay asks a newer app, in the waiting colour while connected", async () => {
  await ready();
  // The built app judges itself by the version of the repository's `package.json`.
  const { version } = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "..", "..", "package.json"), "utf8"),
  );
  const said = `The relay needs this app at 999.0.0 or later, and this app is ${version}, so they cannot work together. Update this app.`;
  await told(page, { version: "999.0.0", minApp: "999.0.0" });
  await page.emit("link:light", "connected");
  await dotSays(page, `Connected. ${said}`);
  await dotColour(page, "side-light-wait");
  // No full stop after the ellipsis, and a light that is not on keeps its colour.
  await page.emit("link:light", "reconnecting");
  await dotSays(page, `Reconnecting… ${said}`);
  await dotColour(page, "side-light-wait");
  await page.emit("link:light", "unreached");
  await dotSays(page, `Not connected. ${said}`);
  await dotColour(page, "side-light-off");
  // A sentence this long wraps in its tooltip, which stays inside the window.
  await hover(page, ".pd-bar-dot");
  await page.until("!document.querySelector('.pd-bar [role=tooltip]').hidden");
  const tooltip = await box(".pd-bar [role=tooltip]");
  assert.ok(tooltip.width <= 280, `width ${tooltip.width}`);
  assert.ok(tooltip.height > 40, `height ${tooltip.height}`);
  assert.ok(tooltip.left >= 0 && tooltip.right <= 1440, `from ${tooltip.left} to ${tooltip.right}`);
  // Versions that satisfy each other leave the light's word alone.
  await told(page, { version: "999.0.0" });
  await page.emit("link:light", "connected");
  await dotSays(page, "Connected");
  await dotColour(page, "side-light-on");
});

test("the dot says that the relay is too old without the backticks of the command", async () => {
  const linked = await openPage({ pages: testPages() });
  try {
    await linked.load("side.html", FIXTURES);
    await linked.until("document.querySelector('#root > *') !== null");
    await paired(linked);
    await told(linked, { version: "0.15.0" });
    await linked.emit("link:light", "connected");
    await dotSays(
      linked,
      "Connected. This app needs the relay at 0.16.0 or later, and the relay is 0.15.0, so they cannot work together. Update the relay, by whoever runs it, by hand: pardner update on its machine.",
    );
    assert.equal(
      await linked.style(".pd-bar-dot", "background-color"),
      await computed(linked, "color", "var(--color-side-light-wait)"),
    );
  } finally {
    await linked.close();
  }
});

test("the bar moves the window, and the logo group with its tooltip takes the pointer", async () => {
  await ready();
  assert.equal(await page.style(BAR, "app-region"), "drag");
  assert.equal(await page.style(".pd-bar-mark", "app-region"), "no-drag");
  await hover(page, ".pd-bar-dot");
  await page.until("!document.querySelector('.pd-bar [role=tooltip]').hidden");
});

test("at the window's least size the title is whole, the dot follows it, and the bar has no sideways scroll", async () => {
  await ready("light", 942, 560);
  const title = await box(".pd-bar-title");
  const dot = await box(".pd-bar-dot");
  assert.equal(Number.parseFloat(await page.style(".pd-bar-title", "font-size")), 17);
  assert.ok(
    await page.eval<boolean>(
      "(() => { const t = document.querySelector('.pd-bar-title'); return t.scrollWidth <= t.clientWidth; })()",
    ),
    "the title is not cut",
  );
  assert.ok(title.right <= dot.left, "the dot follows the title");
  assert.equal(dot.width, 8);
  assert.ok(dot.right <= 220, "inside the brand's room");
  assert.equal(
    await page.eval(`document.documentElement.scrollWidth > innerWidth`),
    false,
    "no sideways scroll",
  );
});

test("the sidebar starts under the bar, with the list where the sidebar's own header left it", async () => {
  await ready();
  const side = await box("#pd-sidebar");
  assert.equal(side.top, 56);
  assert.equal(side.bottom, 900);
  assert.equal((await box("#pd-header")).top, 56);
});

/** The field's input, as `focused` names it: by its id, which the label names. */
const FIELD = "input[role=combobox]";
const ZONE = ".pd-search-zone";
const DROP = ".pd-search-drop";
const rowsText = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(".pd-search-row")].map((row) => row.textContent)`,
  );
const selectedRows = () =>
  page.eval<number[]>(
    `[...document.querySelectorAll(".pd-search-row")].flatMap((row, at) => row.getAttribute("aria-selected") === "true" ? [at] : [])`,
  );
const isOpen = () => page.eval<boolean>(`document.querySelector(${literal(DROP)}) !== null`);
const closed = () => waitFor("the dropdown to close", async () => !(await isOpen()));

/** ⌘F: the Edit menu's Find…, which the main process tells the page. */
const find = () => page.emit("window:find", undefined);

/** Types a text, waits for the run that follows its 250 ms wait, and tells it two messages and its end: the dropdown shows their rows. */
async function search(text: string, first = "alpha one", second = "beta alpha two") {
  await find();
  await focusOn(page, await barInput(page));
  await page.type(text);
  await waitFor("the run's batch", async () => (await calls(page, "searchOpen")).length > 0);
  const { run } = (await calls(page, "searchOpen")).at(-1) as { run: number };
  await tell(
    page,
    { is: "found", value: found(run, 1, say(first)) },
    { is: "found", value: found(run, 2, say(second)) },
    { is: "found", value: done(run) },
  );
  await page.until(`document.querySelectorAll(".pd-search-row[data-result]").length === 2`);
  return run;
}

test("the field is in the bar's middle, at most 620 wide, with the hint, and the window opens with the keyboard elsewhere", async () => {
  await ready();
  const field = await box(ZONE);
  assert.equal(field.width, 620);
  assert.equal(field.height, 32);
  assert.equal(Math.round(field.left + field.width / 2), 720, "centred in the window");
  assert.equal(await attribute(page, FIELD, "placeholder"), "Search Pardner");
  assert.equal(await attribute(page, FIELD, "aria-label"), "Search Pardner");
  assert.equal(await page.text(".pd-search-hint"), "⌘F");
  assert.notEqual(
    await focused(page),
    await barInput(page),
    "the keyboard is not in the field at the window's open",
  );
  assert.equal(
    await page.style(ZONE, "app-region"),
    "no-drag",
    "the field is out of the region that moves the window",
  );
  assert.equal(await page.style(BAR, "app-region"), "drag");
  await tabTo(page, FIELD);
});

test("a field drawn again after a request for the keyboard does not take it: only a request made while it is drawn does", async () => {
  await ready();
  await find();
  await focusOn(page, await barInput(page));
  await page.eval(`document.activeElement.blur()`);
  // The page's cover does not come back after a second pairing, so nothing makes the page inert while the new bar is drawn.
  await page.emit("link:phase", { is: "unpaired" });
  await page.until(`document.querySelector(${literal(FIELD)}) === null`);
  await paired(page);
  await page.until(`document.querySelector(${literal(FIELD)}) !== null`);
  assert.notEqual(await focused(page), await barInput(page));
});

test("in the narrowest window the field shrinks and loses its hint, and the bar stays a drag region", async () => {
  await ready("light", 942, 560);
  const field = await box(ZONE);
  assert.equal(field.width, 942 - 2 * 220, "what the brand's room at each side leaves");
  assert.equal(await page.style(".pd-search-hint", "display"), "none");
  assert.equal(await page.style(BAR, "app-region"), "drag");
  assert.equal(await page.eval(`document.documentElement.scrollWidth > innerWidth`), false);
  const brand = await box(".pd-bar-mark");
  assert.ok(brand.right <= field.left, "the brand and the field do not overlap");
  await page.resize(1440, 900);
  await page.until(
    `getComputedStyle(document.querySelector(".pd-search-hint")).display !== "none"`,
  );
});

test("⌘F gives the keyboard to the field, and nothing while a card makes the page inert", async () => {
  await ready();
  await find();
  await focusOn(page, await barInput(page));
  assert.equal(await attribute(page, FIELD, "role"), "combobox");
  assert.equal(
    await page.eval(`document.activeElement === document.querySelector(${literal(FIELD)})`),
    true,
  );
  await page.eval(`document.activeElement.blur()`);
  await page.eval(`document.querySelector(".pd-window").inert = true`);
  await find();
  // The request was made: the page did not take it (C28).
  await page.eval(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  );
  assert.equal(
    await page.eval(`document.activeElement === document.querySelector(${literal(FIELD)})`),
    false,
  );
});

test("the dropdown lists the scopes, the newest matches with the word marked and Show all, and a click on a row takes it", async () => {
  await ready();
  await choose(page, A);
  await search("alpha");
  assert.equal(await isOpen(), true);
  assert.deepEqual(await rowsText(), [
    "Search everywhere for: alpha↵",
    "Search in #dev for: alpha",
    "02020202 · #dev · " +
      (await page.eval<string>(
        `new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(${1_700_000_000_000 + 2000})`,
      )) +
      "beta alpha two",
    "02020202 · #dev · " +
      (await page.eval<string>(
        `new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(${1_700_000_000_000 + 1000})`,
      )) +
      "alpha one",
    "Show all 2 results everywhere↵",
  ]);
  assert.equal(await page.text(".pd-search-label"), "Top matches everywhere, newest first");
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(".pd-search-line mark")].map((mark) => mark.textContent)`,
    ),
    ["alpha", "alpha"],
  );
  // Rows are above the columns: the point of a row's centre is the row's.
  assert.equal(
    await page.eval(`(() => { const r = document.querySelector(".pd-search-row[data-all]").getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".pd-search-row")?.hasAttribute("data-all"); })()`),
    true,
  );
  const was = (await calls(page, "searchCandidates")).length;
  await page.click(".pd-search-row:nth-of-type(2)");
  await closed();
  // A click on the channel's scope row asks the full list of that scope: the run starts again, in the channel.
  await waitFor(
    "the channel's run",
    async () => (await calls(page, "searchCandidates")).length > was,
  );
  assert.deepEqual((await calls(page, "searchCandidates")).at(-1), {
    scope: { is: "channel", channel: A },
    from: [],
  });
});

test("Down and Up move the selection through the rows, from none to the first and back, and the focus stays in the input", async () => {
  await ready();
  await choose(page, A);
  await search("alpha");
  assert.deepEqual(await selectedRows(), []);
  await page.press("Down");
  assert.deepEqual(await selectedRows(), [0]);
  const id = await page.eval<string | null>(
    `document.activeElement.getAttribute("aria-activedescendant")`,
  );
  assert.equal(
    id,
    await page.eval(`document.querySelectorAll(".pd-search-row")[0].id`),
    "a screen reader hears the selected row",
  );
  await page.press("Down");
  await page.press("Down");
  assert.deepEqual(await selectedRows(), [2]);
  await page.press("Up");
  await page.press("Up");
  await page.press("Up");
  assert.deepEqual(await selectedRows(), []);
  assert.equal(await focused(page), await barInput(page));
});

test("Return on a selected scope row searches that scope, on a result row takes it, and on none shows the full list of the shown scope", async () => {
  // The window stands in channel A: the rows are everywhere, the channel, two matches and Show all.
  const returned = async (downs: number) => {
    await ready();
    await search("alpha");
    const was = (await calls(page, "searchCandidates")).length;
    for (let n = 0; n < downs; n++) await page.press("Down");
    await page.press("Return");
    await closed();
    assert.equal(
      await page.eval(`document.querySelector(${literal(FIELD)}).value`),
      "alpha",
      "the field keeps its text",
    );
    return (await calls(page, "searchCandidates")).slice(was);
  };
  assert.deepEqual(await returned(0), [], "nothing selected: the run on screen is the list's");
  assert.deepEqual(await returned(2), [{ scope: { is: "channel", channel: A }, from: [] }]);
  assert.deepEqual(await returned(3), [], "a result row opens its message, which starts no run");
});

test("Escape closes the dropdown, the second Escape clears the field, and a third gives the keyboard back", async () => {
  await ready();
  await search("alpha");
  await page.press("Escape");
  await closed();
  assert.equal(await page.eval(`document.querySelector(${literal(FIELD)}).value`), "alpha");
  await page.press("Escape");
  await waitFor(
    "the field to clear",
    async () => (await page.eval<string>(`document.querySelector(${literal(FIELD)}).value`)) === "",
  );
  assert.equal(await focused(page), await barInput(page));
  await page.press("Escape");
  await page.until(`document.activeElement !== document.querySelector(${literal(FIELD)})`);
});

test("a press outside the field closes the dropdown: on the bar, on the header strip and on the columns", async () => {
  for (const outside of ["#pd-bar", "#pd-header", "#pd-conversation", "#pd-sidebar"]) {
    await ready();
    await choose(page, A);
    await search("alpha");
    const at = await box(outside);
    // The empty part of each: a corner, away from every control.
    await page.mouse("down", Math.round(at.left + 2), Math.round(at.top + 2), {});
    await page.mouse("up", Math.round(at.left + 2), Math.round(at.top + 2), {});
    await closed();
    assert.equal(
      await page.eval(`document.querySelector(${literal(FIELD)}).value`),
      "alpha",
      outside,
    );
  }
});

test("a press that keeps the keyboard where it was still closes the dropdown: the listener does not rest on the blur", async () => {
  await ready();
  await search("alpha");
  // A control of the page that takes a press without moving the focus, as a list's row does.
  await page.eval(`(() => {
    const keeper = document.createElement("div");
    keeper.id = "keeper";
    keeper.style.cssText = "position: fixed; left: 4px; top: 400px; width: 60px; height: 60px; z-index: 2";
    keeper.addEventListener("mousedown", (event) => event.preventDefault());
    document.body.append(keeper);
  })()`);
  await page.click("#keeper");
  await closed();
  assert.equal(await focused(page), await barInput(page), "the keyboard stayed in the field");
});

test("while the dropdown is open the bar and the header strip are not drag regions, and they are again after it closes", async () => {
  await ready();
  await choose(page, A);
  assert.equal(await page.style("#pd-header", "app-region"), "drag");
  await search("alpha");
  assert.equal(await page.style(BAR, "app-region"), "no-drag");
  assert.equal(await page.style("#pd-header", "app-region"), "no-drag");
  assert.equal(await page.style(DROP, "app-region"), "no-drag");
  await page.press("Escape");
  await closed();
  assert.equal(await page.style(BAR, "app-region"), "drag");
  assert.equal(await page.style("#pd-header", "app-region"), "drag");
});

test("a click on the field reopens a dropdown that Escape closed over the same search", async () => {
  await ready();
  await search("alpha");
  await page.press("Escape");
  await closed();
  await page.click(FIELD);
  await page.until(`document.querySelector(${literal(DROP)}) !== null`);
});

test("the keys of an input method are ignored: a key with the composing flag, or after compositionstart, moves nothing", async () => {
  await ready();
  await search("alpha");
  const key = (init: string) =>
    page.eval(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ${init} }))`,
    );
  await key(`key: "ArrowDown", isComposing: true`);
  await key(`key: "ArrowDown", keyCode: 229`);
  assert.deepEqual(await selectedRows(), [], "the guard of the composer's field");
  await page.eval(
    `document.activeElement.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }))`,
  );
  await key(`key: "ArrowDown", keyCode: 40`);
  assert.deepEqual(await selectedRows(), [], "between compositionstart and compositionend");
  await page.eval(
    `document.activeElement.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }))`,
  );
  await key(`key: "ArrowDown", keyCode: 40`);
  assert.deepEqual(await selectedRows(), [0]);
});

test("the dropdown says that the search goes on, then that no message says the words", async () => {
  await ready();
  await find();
  await focusOn(page, await barInput(page));
  await page.type("zzz");
  await waitFor("the run's batch", async () => (await calls(page, "searchOpen")).length > 0);
  await page.until(`document.querySelector(".pd-search-status") !== null`);
  assert.equal(await page.text(".pd-search-status"), "Searching…");
  const { run } = (await calls(page, "searchOpen")).at(-1) as { run: number };
  await tell(
    page,
    { is: "found", value: found(run, 1, say("alpha")) },
    { is: "found", value: found(run, 2, say("beta")) },
    { is: "found", value: done(run) },
  );
  await page.until(
    `document.querySelector(".pd-search-status").textContent.startsWith("No message")`,
  );
  assert.equal(await page.text(".pd-search-status"), "No message says “zzz” everywhere.");
  assert.equal(
    await page.eval(`document.querySelectorAll(".pd-search-row[data-result]").length`),
    0,
  );
});

test("losing the keyboard closes the dropdown, and the keyboard coming back opens it again over the same search", async () => {
  await ready();
  await search("alpha");
  await page.press("Tab");
  await closed();
  await find();
  await page.until(`document.querySelector(${literal(DROP)}) !== null`);
});

test("M5: at the least window height the bar and the header leave the conversation 450 px, the list 321 above a 129 px composer, and nothing scrolls", async () => {
  await ready("light", 942, 560);
  await choose(page, A);
  const sizes = await page.eval<Record<string, number>>(`(() => {
    const height = (selector) => document.querySelector(selector).getBoundingClientRect().height;
    return {
      bar: height("#pd-bar"),
      header: height("#pd-header"),
      conversation: height("#pd-conversation"),
      list: height("#pd-conversation .pd-list"),
      composer: height("#pd-conversation .pd-composer"),
      scrolled: document.documentElement.scrollHeight - innerHeight,
    };
  })()`);
  assert.deepEqual(sizes, {
    bar: 56,
    header: 54,
    conversation: 450,
    list: 321,
    composer: 129,
    scrolled: 0,
  });
});

test("the scope rows follow the channel the window shows", async () => {
  await ready();
  await choose(page, B);
  await find();
  await focusOn(page, await barInput(page));
  await page.type("alpha");
  await page.until(`document.querySelector(${literal(DROP)}) !== null`);
  assert.deepEqual((await rowsText()).slice(0, 2), [
    "Search everywhere for: alpha↵",
    "Search in #ops for: alpha",
  ]);
});

for (const [what, point] of [
  ["the field's magnifier", `.pd-search-field > svg`],
  ["the hint", `.pd-search-hint`],
] as const) {
  test(`a click on ${what} keeps the keyboard in the input`, async () => {
    await ready();
    await find();
    await page.eval(`document.activeElement.blur()`);
    const at = await page.eval<{ x: number; y: number }>(`(() => {
      const r = document.querySelector(${literal(point)}).getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    assert.equal(await focused(page), await barInput(page));
  });
}

/** A press at the middle of the field's magnifier, a part of the label that is not the input. */
async function pressMagnifier() {
  const at = await page.eval<{ x: number; y: number }>(`(() => {
    const r = document.querySelector(".pd-search-field > svg").getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
}

test("a press on the field's magnifier over an open dropdown keeps it open with its row selected", async () => {
  await ready();
  await search("alpha");
  await page.press("Down");
  assert.deepEqual(await selectedRows(), [0]);
  await pressMagnifier();
  assert.equal(await isOpen(), true, "the dropdown stays open");
  assert.deepEqual(await selectedRows(), [0], "the selection is kept");
  assert.equal(await focused(page), await barInput(page));
});

test("a press on the field's magnifier within the 250 ms wait does not keep the dropdown from opening", async () => {
  await ready();
  await find();
  await focusOn(page, await barInput(page));
  await page.type("alpha");
  await pressMagnifier();
  await waitFor("the run's batch", async () => (await calls(page, "searchOpen")).length > 0);
  const { run } = (await calls(page, "searchOpen")).at(-1) as { run: number };
  await tell(
    page,
    { is: "found", value: found(run, 1, say("alpha one")) },
    { is: "found", value: done(run) },
  );
  await page.until(`document.querySelector(${literal(DROP)}) !== null`);
  assert.equal(await focused(page), await barInput(page));
});

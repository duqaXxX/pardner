/**
 * The main window's frame (B4b), on a page of its own with nothing in its columns and a panel open: three empty columns with the header across the conversation and the
 * panel, and the dividers that resize them, driven by real mouse and key events in a real window.
 * The widths are sidebar 200 to 360, default 248;
 * conversation 420 at least; panel 320 at least, default 640; a 1 px divider with 2 px of hit slop each
 * side. The keys are the window splitter pattern of the WAI-ARIA Authoring Practices Guide
 * (w3.org/WAI/ARIA/apg/patterns/windowsplitter, read 2026-12-07).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { attribute, computed, focused, tabTo } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const SIDEBAR = "#pd-sidebar";
const CONVERSATION = "#pd-conversation";
const PANEL = "#pd-panel";
const BAR = "#pd-bar";
const HEADER = "#pd-header";
const DIVIDERS = ["[aria-controls=pd-sidebar]", "[aria-controls=pd-panel]"] as const;
const [SIDE_DIVIDER, PANEL_DIVIDER] = DIVIDERS;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}
const box = (selector: string) =>
  page.eval<Box>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`,
  );
const widths = async () =>
  [(await box(SIDEBAR)).width, (await box(CONVERSATION)).width, (await box(PANEL)).width] as const;

/** A window of this content size, with the frame loaded and laid out in it. */
async function open(width = 1440, height = 900, theme = "light") {
  await page.load("columns.html");
  await page.eval(`document.documentElement.dataset.theme = ${literal(theme)}`);
  await page.resize(width, height);
  await page.until(`innerWidth === ${width} && innerHeight === ${height}`);
  await settled();
}

/** Waits until each divider says the width its column has: the separators follow the layout a frame later. */
const settled = () =>
  page.until(
    `[["pd-sidebar", 0], ["pd-panel", 1]].every(([id, i]) => {
      const now = document.querySelectorAll("hr")[i].getAttribute("aria-valuenow");
      return now > 0 && Number(now) === Math.round(document.getElementById(id).getBoundingClientRect().width);
    })`,
  );

/** The centre of an element, rounded to the pixel the mouse is at. */
async function centre(selector: string) {
  const { left, width, top, height } = await box(selector);
  return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) };
}

/** Waits two frames: a pointer's change reaches the layout a frame after its event, so "nothing changed" is read after them. */
const frames = () =>
  page.eval("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");

/** A drag from `x`, `by` pixels to the right (left when negative), in steps, ending with the button up. */
async function drag(from: { x: number; y: number }, by: number, steps = 4) {
  await page.mouse("move", from.x, from.y);
  await page.mouse("down", from.x, from.y);
  for (let step = 1; step <= steps; step++)
    await page.mouse("move", from.x + Math.round((by * step) / steps), from.y);
  await page.mouse("up", from.x + by, from.y);
}

const until = (selector: string, width: number) =>
  page.until(
    `document.querySelector(${literal(selector)}).getBoundingClientRect().width === ${width}`,
  );

test("a bar across the window, three empty columns under it and a header across the conversation and the panel", async () => {
  await open();
  // The conversation's own box stands in its column, under which another view may be drawn.
  for (const selector of [BAR, SIDEBAR, `${CONVERSATION} .pd-centre-under`, PANEL, HEADER])
    assert.equal(
      await page.eval(`document.querySelector(${literal(selector)}).childElementCount`),
      0,
      selector,
    );
  assert.deepEqual(
    await widths(),
    [248, 550, 640],
    "the default widths, the conversation takes the rest",
  );
  const [bar, side, conversation, panel, header] = await Promise.all(
    [BAR, SIDEBAR, CONVERSATION, PANEL, HEADER].map(box),
  );
  assert.ok(bar && side && conversation && panel && header);
  assert.deepEqual(
    [bar.top, bar.left, bar.width, bar.height],
    [0, 0, 1440, 56],
    "the bar spans the window",
  );
  assert.equal(header.height, 54, "the channel header's height");
  assert.equal(header.top, 56, "under the bar");
  assert.equal(header.left, conversation.left, "the header starts where the conversation does");
  assert.equal(
    header.right,
    panel.right,
    "and ends where the panel does, the divider between them under it",
  );
  assert.equal(conversation.top, 110);
  assert.equal(panel.top, 110);
  assert.equal(side.top, 56, "the sidebar starts under the bar");
  assert.equal(side.height, 844, "and has the rest of the height");
  const [sideDivider, panelDivider] = await Promise.all(DIVIDERS.map(box));
  assert.ok(sideDivider && panelDivider);
  assert.deepEqual(
    [sideDivider.top, sideDivider.bottom],
    [56, 900],
    "the first divider runs under the bar",
  );
  assert.deepEqual(
    [panelDivider.top, panelDivider.bottom],
    [110, 900],
    "the second under the header",
  );
  assert.equal(conversation.bottom, 900);
});

test("each divider is a focusable vertical separator named for the column it sizes", async () => {
  await open();
  for (const [selector, name, value, min, max] of [
    [SIDE_DIVIDER, "Sidebar width", "248", "200", "360"],
    [PANEL_DIVIDER, "Panel width", "640", "320", "770"],
  ] as const) {
    // An `hr` has the role separator without saying it.
    assert.equal(await page.eval(`document.querySelector(${literal(selector)}).tagName`), "HR");
    assert.equal(await attribute(page, selector, "aria-orientation"), "vertical");
    assert.equal(await attribute(page, selector, "aria-label"), name);
    assert.equal(await attribute(page, selector, "tabindex"), "0");
    assert.deepEqual(
      [
        await attribute(page, selector, "aria-valuenow"),
        await attribute(page, selector, "aria-valuemin"),
        await attribute(page, selector, "aria-valuemax"),
      ],
      [value, min, max],
      name,
    );
  }
  assert.equal((await box(SIDE_DIVIDER)).width, 1);
  assert.equal((await box(PANEL_DIVIDER)).width, 1);
});

test("a drag of the sidebar's divider with real mouse events resizes it, and the conversation gives way", async () => {
  await open();
  const at = await centre(SIDE_DIVIDER);
  await drag(at, 40);
  await until(SIDEBAR, 288);
  assert.deepEqual(await widths(), [288, 510, 640]);
  await settled();
  assert.equal(await attribute(page, SIDE_DIVIDER, "aria-valuenow"), "288");
  // The button is up: moving over the divider again changes nothing. Home puts the sidebar at 200, so the drag's
  // old pointer position (where 288 came from) cannot give the same width by chance, and the pointer crosses
  // the divider's hit area at two x: a drag still on would give two widths, and 200 at most for one.
  await page.press("Home");
  await until(SIDEBAR, 200);
  const { left } = await box(SIDE_DIVIDER);
  for (const x of [left - 2, left + 2]) {
    await page.mouse("move", x, at.y);
    await frames();
  }
  assert.equal((await box(SIDEBAR)).width, 200);
});

test("a drag with the right button leaves the sidebar where it was", async () => {
  await open();
  const at = await centre(SIDE_DIVIDER);
  await page.mouse("move", at.x, at.y, { button: "right" });
  await page.eval(
    `document.addEventListener("pointerdown", (e) => globalThis.__pointer = e.pointerId, true)`,
  );
  await page.mouse("down", at.x, at.y, { button: "right" });
  await page.until("globalThis.__pointer !== undefined");
  assert.equal(
    await page.eval(
      `document.querySelector(${literal(SIDE_DIVIDER)}).hasPointerCapture(globalThis.__pointer)`,
    ),
    false,
    "a right press does not take the pointer",
  );
  for (let step = 1; step <= 4; step++)
    await page.mouse("move", at.x + step * 10, at.y, { button: "right" });
  await page.mouse("up", at.x + 40, at.y, { button: "right" });
  await frames();
  assert.equal((await box(SIDEBAR)).width, 248);
});

test("a move with no button down ends a drag whose release the page never heard", async () => {
  await open();
  const at = await centre(SIDE_DIVIDER);
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  await page.mouse("move", at.x + 40, at.y);
  await until(SIDEBAR, 288);
  // A move the page hears with no button down, as one after a release it missed would be: a real window ends
  // the capture itself first (measured 2026-12-07: `lostpointercapture` precedes such a move), so the event is made here.
  await page.eval(
    `document.querySelector(${literal(SIDE_DIVIDER)}).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, buttons: 0, clientX: ${at.x + 80}, clientY: ${at.y} }))`,
  );
  await frames();
  assert.equal((await box(SIDEBAR)).width, 288, "the move with no button did not drag");
  await page.mouse("up", at.x + 80, at.y);
});

test("a drag ends when the divider loses the pointer, though the button is still down", async () => {
  await open();
  const { left, width } = await box(SIDE_DIVIDER);
  const at = await centre(SIDE_DIVIDER);
  await page.eval(
    `document.addEventListener("gotpointercapture", (e) => globalThis.__pointer = e.pointerId)`,
  );
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  // The capture reaches the divider with the next pointer event, and a release before that never says it was lost.
  await page.mouse("move", at.x, at.y);
  await page.until("globalThis.__pointer !== undefined");
  await page.eval(
    `document.querySelector(${literal(SIDE_DIVIDER)}).releasePointerCapture(globalThis.__pointer)`,
  );
  // Out of the divider and back over it, button down: no capture, so only the divider's own hits count.
  // The page coalesces moves to one a frame, so each waits for the one before it.
  for (const x of [at.x + 60, left - 2, left + width + 2]) {
    await page.mouse("move", x, at.y);
    await frames();
  }
  await page.mouse("up", at.x, at.y);
  await frames();
  assert.equal((await box(SIDEBAR)).width, 248, "the moves after the loss did not drag");
});

test("a drag of the panel's divider to the left widens the panel", async () => {
  await open();
  // The panel's most beside a 248 sidebar is 770: 1440 - 248 - 2 - 420. The pointer ends 40 px left of where it started.
  await drag(await centre(PANEL_DIVIDER), -40);
  await until(PANEL, 680);
  assert.deepEqual(await widths(), [248, 510, 680]);
});

test("no column goes below its least width or above its most: the sidebar 200 to 360, the panel 320 to what the conversation leaves", async () => {
  await open();
  await drag(await centre(SIDE_DIVIDER), -500);
  await until(SIDEBAR, 200);
  await drag(await centre(SIDE_DIVIDER), 800);
  await until(SIDEBAR, 360);
  await drag(await centre(PANEL_DIVIDER), 800);
  await until(PANEL, 320);
  // The conversation keeps 420 beside the 360 sidebar: 1440 - 360 - 420 - 2.
  await drag(await centre(PANEL_DIVIDER), -800);
  await until(PANEL, 658);
  assert.deepEqual(await widths(), [360, 420, 658]);
  await settled();
  assert.equal(await attribute(page, PANEL_DIVIDER, "aria-valuemax"), "658");
});

test("the hit area is the divider and two pixels each side of it", async () => {
  await open();
  const { left } = await box(SIDE_DIVIDER);
  // Where each press lands, as the page hears it: a press that misses is told by what it hit, never by a width that did not change.
  await page.eval(
    `(globalThis.__pressed = [], document.addEventListener("pointerdown", (e) => globalThis.__pressed.push(e.target.tagName), true), 0)`,
  );
  // The divider covers [left, left + 1); the area [left - 2, left + 3).
  for (const [offset, hits] of [
    [-3, false],
    [-2, true],
    [2, true],
    [3, false],
  ] as const) {
    const was = await page.eval<number>("globalThis.__pressed.length");
    await page.mouse("move", left + offset, 400);
    await page.mouse("down", left + offset, 400);
    await page.mouse("up", left + offset, 400);
    await page.until(`globalThis.__pressed.length === ${was + 1}`);
    const target = (await page.eval<string[]>("globalThis.__pressed")).at(-1);
    assert.equal(target === "HR", hits, `a press at ${offset} from the divider hit ${target}`);
  }
});

test("a double click on a divider sets its column to the default width", async () => {
  await open();
  await drag(await centre(PANEL_DIVIDER), 200);
  await until(PANEL, 440);
  await drag(await centre(SIDE_DIVIDER), 60);
  await until(SIDEBAR, 308);
  for (const divider of DIVIDERS) {
    const at = await centre(divider);
    await page.mouse("move", at.x, at.y);
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    await page.mouse("down", at.x, at.y, { clicks: 2 });
    await page.mouse("up", at.x, at.y, { clicks: 2 });
  }
  await until(SIDEBAR, 248);
  await until(PANEL, 640);
});

test("a double click gives the panel what the conversation leaves, when the window cannot hold its default", async () => {
  await open(1100, 700);
  // 1100 - 248 - 420 - 2: the panel's 640 does not fit, and the sidebar keeps its width.
  assert.deepEqual(await widths(), [248, 420, 430]);
  await drag(await centre(PANEL_DIVIDER), 50);
  await until(PANEL, 380);
  const at = await centre(PANEL_DIVIDER);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await page.mouse("down", at.x, at.y, { clicks: 2 });
  await page.mouse("up", at.x, at.y, { clicks: 2 });
  await until(PANEL, 430);
  assert.deepEqual(await widths(), [248, 420, 430]);
});

test("the arrow keys move the focused divider by 10 px, Home and End to the least and the most", async () => {
  await open();
  await tabTo(page, SIDE_DIVIDER);
  assert.equal(await focused(page), "HR");
  await page.press("Right");
  await until(SIDEBAR, 258);
  await page.press("Left");
  await page.press("Left");
  await until(SIDEBAR, 238);
  await page.press("Home");
  await until(SIDEBAR, 200);
  await page.press("Left");
  await page.press("Left");
  assert.equal((await box(SIDEBAR)).width, 200, "never below its least");
  await page.press("End");
  await until(SIDEBAR, 360);
  await page.press("Right");
  assert.equal((await box(SIDEBAR)).width, 360, "never above its most");
  await settled();
  assert.equal(await attribute(page, SIDE_DIVIDER, "aria-valuenow"), "360");
});

test("a key with Cmd, Alt, Ctrl or Shift held does nothing to the divider and leaves the shortcut alone", async () => {
  await open();
  await tabTo(page, SIDE_DIVIDER);
  // Where the page sees each key last: whether anything cancelled it on the way up to the document.
  await page.eval(
    `(globalThis.__keys = [], document.addEventListener("keydown", (e) => globalThis.__keys.push(e.defaultPrevented)), 0)`,
  );
  for (const modifier of ["meta", "alt", "control", "shift"] as const)
    for (const key of ["Right", "Left", "Home", "End"]) await page.press(key, [modifier]);
  await frames();
  assert.equal((await box(SIDEBAR)).width, 248);
  assert.deepEqual(
    await page.eval("globalThis.__keys"),
    Array(16).fill(false),
    "no shortcut was cancelled",
  );
  // The same probe sees a plain key cancelled, so the lines above are not a listener that sees nothing.
  await page.press("Right");
  await until(SIDEBAR, 258);
  assert.equal((await page.eval<boolean[]>("globalThis.__keys")).at(-1), true);
});

test("a column that the other one's drag squeezes keeps the width it shows", async () => {
  await open();
  await drag(await centre(PANEL_DIVIDER), -50);
  await until(PANEL, 690);
  await drag(await centre(SIDE_DIVIDER), 112);
  await until(SIDEBAR, 360);
  await until(PANEL, 658);
  await drag(await centre(SIDE_DIVIDER), -112);
  await until(SIDEBAR, 248);
  await frames();
  assert.equal(
    (await box(PANEL)).width,
    658,
    "the 690 it had is gone: the layout's width is its width",
  );
  // A double click on the sidebar's divider is the same case: the panel at 800 beside a 200 sidebar has 770 beside 248.
  await drag(await centre(SIDE_DIVIDER), -48);
  await until(SIDEBAR, 200);
  await drag(await centre(PANEL_DIVIDER), -142);
  await until(PANEL, 800);
  const at = await centre(SIDE_DIVIDER);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await page.mouse("down", at.x, at.y, { clicks: 2 });
  await page.mouse("up", at.x, at.y, { clicks: 2 });
  await until(SIDEBAR, 248);
  await until(PANEL, 770);
  await drag(await centre(SIDE_DIVIDER), -48);
  await until(SIDEBAR, 200);
  await frames();
  assert.equal((await box(PANEL)).width, 770, "the 800 it had before the reset is gone");
});

test("a key step starts from the width the divider shows, though the window squeezes it below the one chosen", async () => {
  await open();
  await drag(await centre(PANEL_DIVIDER), -50);
  await until(PANEL, 690);
  await page.resize(1000, 800);
  await page.until("innerWidth === 1000");
  await settled();
  await tabTo(page, PANEL_DIVIDER);
  // 330 shown: a step from the chosen 690 would be clamped to 330 and show no change.
  await page.press("Right");
  await until(PANEL, 320);
  assert.deepEqual(await widths(), [248, 430, 320]);
});

test("the panel's divider moves with the arrows, so Left makes the panel wider; Home is its least and End its most", async () => {
  await open();
  await tabTo(page, PANEL_DIVIDER);
  await page.press("Left");
  await until(PANEL, 650);
  await page.press("Right");
  await page.press("Right");
  await until(PANEL, 630);
  await page.press("Home");
  await until(PANEL, 320);
  await page.press("End");
  await until(PANEL, 770);
  await page.press("Left");
  assert.equal((await box(PANEL)).width, 770, "never above what the conversation leaves");
});

test("a key that is no arrow, Home or End does nothing, and a click on a divider focuses it", async () => {
  await open();
  const at = await centre(SIDE_DIVIDER);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
  await page.until(`document.activeElement === document.querySelector(${literal(SIDE_DIVIDER)})`);
  await page.press("Up");
  await page.press("Down");
  await page.press("Enter");
  // The same proof: a known step after the keys that must do nothing.
  await page.press("Right");
  await until(SIDEBAR, 258);
  assert.equal((await box(SIDEBAR)).width, 258);
});

test("at the window's least size no column is below its least width and nothing overflows", async () => {
  await open(942, 560);
  assert.deepEqual(await widths(), [200, 420, 320], "sidebar 200, conversation 420, panel 320");
  await page.until(`document.querySelectorAll("hr")[0].getAttribute("aria-valuemax") === "200"`);
  assert.equal(
    await page.eval(
      "document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight",
    ),
    true,
  );
  // Nothing can be dragged wider there: the most of each column is its least.
  assert.deepEqual(
    [
      await attribute(page, SIDE_DIVIDER, "aria-valuemax"),
      await attribute(page, PANEL_DIVIDER, "aria-valuemax"),
    ],
    ["200", "320"],
  );
  await drag(await centre(SIDE_DIVIDER), 100);
  await drag(await centre(PANEL_DIVIDER), -100);
  assert.deepEqual(await widths(), [200, 420, 320]);
});

test("a window narrowed below the columns' sum keeps the sidebar's width and takes from the panel, the conversation at its least", async () => {
  await open();
  await drag(await centre(PANEL_DIVIDER), -50);
  await until(PANEL, 690);
  await page.resize(1000, 800);
  await page.until("innerWidth === 1000");
  // 1000 - 248 - 420 - 2 = 330 for the panel, whatever its stored 690 was.
  assert.deepEqual(await widths(), [248, 420, 330]);
  await settled();
  assert.equal(await attribute(page, PANEL_DIVIDER, "aria-valuenow"), "330");
  // Narrower still, the panel is at its least and the sidebar gives the rest: 960 - 2 - 420 - 320 = 218.
  await page.resize(960, 800);
  await page.until("innerWidth === 960");
  assert.deepEqual(await widths(), [218, 420, 320]);
  await page.resize(1500, 800);
  await page.until("innerWidth === 1500");
  assert.equal(
    (await box(PANEL)).width,
    690,
    "the width the person chose comes back with the room",
  );
});

test("the columns take the tokens' colours in Light and in Dark, and the divider shows the resize cursor", async () => {
  const seen: string[] = [];
  for (const theme of ["light", "dark"]) {
    await open(1280, 800, theme);
    for (const [selector, token] of [
      [SIDEBAR, "--color-side"],
      [CONVERSATION, "--color-bg"],
      [PANEL, "--color-panel"],
      [HEADER, "--color-frame"],
    ] as const) {
      assert.equal(
        await page.style(selector, "background-color"),
        await computed(page, "background-color", `var(${token})`),
        `${theme} ${selector}`,
      );
    }
    seen.push(await page.style(SIDEBAR, "background-color"));
    for (const divider of DIVIDERS) {
      assert.equal(await page.style(divider, "cursor"), "col-resize");
      assert.equal(
        await page.style(divider, "background-color"),
        await computed(page, "background-color", "var(--color-line)"),
      );
    }
  }
  assert.notEqual(seen[0], seen[1], "the theme changes them");
});

test("a focused divider shows a focus ring, and the page raised no error", async () => {
  await open();
  await tabTo(page, SIDE_DIVIDER);
  assert.equal(await page.style(SIDE_DIVIDER, "outline-style"), "solid");
  assert.deepEqual(await page.eval("globalThis.__problems ?? []"), []);
});

test("with no panel the conversation takes its room, and the one divider is the sidebar's", async () => {
  await page.resize(942, 560);
  await page.load("columns.html?closed");
  await page.until(`document.querySelector("hr")?.getAttribute("aria-valuemax") === "360"`);
  assert.equal(await page.eval(`document.querySelectorAll("hr, #pd-panel").length`), 1);
  const [side, conversation, header] = await Promise.all([SIDEBAR, CONVERSATION, HEADER].map(box));
  assert.ok(side && conversation && header);
  assert.deepEqual([side.width, conversation.width, header.width], [248, 693, 693]);
  await drag(await centre(SIDE_DIVIDER), 200);
  await until(SIDEBAR, 360);
  assert.equal((await box(CONVERSATION)).width, 581);
});

test("Escape closes an open panel, unless something took the key or a dialog is open", async () => {
  await open();
  await page.press("Escape");
  await page.until("globalThis.closes === 1");
  // A control that takes the key stops it on its way up.
  await tabTo(page, SIDE_DIVIDER);
  await page.eval(
    `document.querySelector("hr").addEventListener("keydown", (e) => e.preventDefault(), { once: true })`,
  );
  await page.press("Escape");
  await frames();
  assert.equal(await page.eval("globalThis.closes"), 1, "the key was taken");
  await page.eval("dialog(true)");
  await page.press("Escape");
  await page.until(`document.querySelector("dialog[open]") === null`);
  assert.equal(await page.eval("globalThis.closes"), 1, "the dialog's Escape was its own");
  await page.press("Escape");
  await page.until("globalThis.closes === 2");
});

test("with no panel, Escape closes nothing", async () => {
  await page.load("columns.html?closed");
  await page.until(`document.querySelector("hr") !== null`);
  await page.press("Escape");
  await frames();
  assert.equal(await page.eval("globalThis.closes"), 0);
});

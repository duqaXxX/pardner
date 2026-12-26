/**
 * The scroll bar (issue #397): a scrolling box takes no width under macOS's "Always show scroll bars",
 * which the app's own preferences are made to say. The run is a clone of the Electron app with an
 * identifier of its own (measured 2026-12-07: `CFFIXED_USER_HOME` does not move the preferences, so the
 * installed binary's domain, `com.github.Electron`, would be written), and that domain is seeded to
 * `Always` before the start and deleted after it: the Mac's own setting and every other app's are never
 * read or changed, and the command-line argument `-AppleShowScrollBars`, which would override the app's
 * domain, is not used. AppKit reads the key as the process starts, and the app restarts for it only when
 * packaged and in an Applications folder, and the clone is neither, so the app is started twice: the first
 * launch finds `Always` and keeps that bar; it leaves its own value behind, and the second launch has the
 * overlay bar.
 * With the app's write removed, the second launch takes 15 px too (measured 2026-12-07).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { electronBinary } from "../../../desktop/build/electron-binary.ts";
import { SCROLL_BAR_KEY, SCROLL_BAR_VALUE } from "../../../desktop/main/os/scroll-bar.ts";
import { tempDirSync } from "../../support/temp.ts";
import { literal, openPage, type Page } from "./page-driver.ts";

const identifier = `io.github.duqaxxx.pardner.scroll-bar-test-${process.pid}`;
const preferences = join(homedir(), "Library", "Preferences", `${identifier}.plist`);
const run = (file: string, ...args: string[]) => execFileSync(file, args, { encoding: "utf8" });
const defaults = (...args: string[]) => run("/usr/bin/defaults", ...args).trim();

const forget = () => {
  try {
    defaults("delete", identifier);
  } catch {}
  rmSync(preferences, { force: true });
};

/** The folder of the clone: a copy of the app is about 250 MB, so it goes when the run ends, not with the process. */
let scratch: string | undefined;

const copyOfElectron = () => {
  // The installed binary's app, copied as a clone (instant on APFS) with another identifier and signed again.
  scratch = realpathSync(tempDirSync("pardner-test-scroll-app-"));
  const copy = join(scratch, "Electron.app");
  run("/bin/cp", "-cR", join(electronBinary(), "..", "..", ".."), copy);
  const info = join(copy, "Contents", "Info.plist");
  run("/usr/libexec/PlistBuddy", "-c", `Set :CFBundleIdentifier ${identifier}`, info);
  run("/usr/bin/codesign", "--force", "--deep", "--sign", "-", copy);
  return join(copy, "Contents", "MacOS", "Electron");
};

/** An app of the clone with a tall box of the shared sheet's `.scroll` in its page, and text that wraps in it. */
async function launch(binary: string): Promise<Page> {
  const page = await openPage({ binary });
  await page.load("index.html");
  await page.eval(`(() => {
    const box = document.createElement("div");
    box.id = "box";
    box.className = "scroll";
    box.style.width = "400px";
    box.style.height = "300px";
    const text = document.createElement("p");
    text.id = "text";
    text.textContent = "A line of text that is long enough to wrap in a box of this width. ".repeat(200);
    box.append(text);
    document.body.append(box);
  })()`);
  // The page's font is loaded when text first needs it, and the text is taller once it has arrived: a box measured before that
  // "rewraps" by itself. Reading a size lays the text out, which asks for the font.
  await page.eval(
    "(async () => { document.getElementById('box').offsetHeight; await document.fonts.ready; })()",
  );
  return page;
}

const widthOf = (page: Page) =>
  page.eval<number>(
    "document.getElementById('box').offsetWidth - document.getElementById('box').clientWidth",
  );
const rect = (page: Page) =>
  page.eval<[number, number, number, number]>(
    "(() => { const r = document.getElementById('text').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()",
  );

let first: number;
let page: Page;
before(async () => {
  const binary = copyOfElectron();
  defaults("write", identifier, SCROLL_BAR_KEY, "-string", "Always");
  const one = await launch(binary);
  first = await widthOf(one);
  await one.close();
  page = await launch(binary);
});
after(async () => {
  try {
    // Unset when `before` failed: the clone still goes, and the error `before` raised is the one reported.
    await page?.close();
  } finally {
    forget();
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
});

test("outside the Applications folder the first launch keeps the system bar", () => {
  assert.ok(first > 0, `the system's bar takes room: ${first} px`);
});

test("the second launch: a scrolling box takes no width, though the setting was Always", async () => {
  assert.equal(await page.style("#box", "overflow-y"), "auto", "the shared sheet makes it scroll");
  assert.equal(await widthOf(page), 0);
});

test("the app set its own preference, and no other", () => {
  assert.equal(defaults("read", identifier, SCROLL_BAR_KEY), SCROLL_BAR_VALUE);
});

test("no content moves or rewraps when the bar shows: the text's box is the same after a scroll", async () => {
  const [left, top, wide, high] = await rect(page);
  await page.eval("document.getElementById('box').scrollTop = 400");
  await page.until("document.getElementById('box').scrollTop === 400");
  assert.equal(await widthOf(page), 0);
  const [afterLeft, afterTop, afterWide, afterHigh] = await rect(page);
  assert.equal(afterLeft, left);
  assert.equal(afterWide, wide, "the text did not rewrap");
  assert.equal(afterHigh, high);
  assert.equal(afterTop, top - 400, "it moved by the scroll and no more");
});

test("the knob's colour comes from the tokens, in Light and in Dark, and on the sidebar's ground", async () => {
  /** Whether the element's `scrollbar-color` starts with the colour a token resolves to. */
  const startsWith = (selector: string, token: string) =>
    page.eval<boolean>(`(() => {
      const probe = document.createElement("i");
      probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(${literal(token)});
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(document.querySelector(${literal(selector)})).scrollbarColor.startsWith(colour);
    })()`);
  await page.eval(`(() => {
    const side = document.createElement("div");
    side.id = "side";
    side.className = "scroll";
    side.dataset.ground = "side";
    document.body.append(side);
  })()`);
  const seen: string[] = [];
  for (const theme of ["light", "dark"]) {
    await page.eval(`document.documentElement.dataset.theme = ${literal(theme)}`);
    seen.push(
      await page.eval<string>("getComputedStyle(document.getElementById('box')).scrollbarColor"),
    );
    assert.ok(await startsWith("#box", "--color-muted"), `${theme}: the page's knob`);
    assert.ok(await startsWith("#side", "--color-side-muted"), `${theme}: the sidebar's knob`);
  }
  assert.notEqual(seen[0], seen[1], "the theme changes the knob");
  // The track stays clear: the bar is an overlay, and a coloured track would show at rest.
  assert.match(seen[0] as string, /rgba\(0, 0, 0, 0\)$/);
});

/**
 * The overlay bar driven by the system's own input (measured 2026-12-07 in a real, hidden window): `mouseWheel`
 * events scroll the box by their delta; a press, moves and a release at the bar's pixels (the box's right edge)
 * drag the knob, and a press on the track below it pages the box. The box is put at the window's top and given
 * two frames first: a wheel sent right after a layout change is dropped.
 */
const frames = () =>
  page.eval("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
const scrollTop = () => page.eval<number>("document.getElementById('box').scrollTop");

/** The box at scrollTop 0 and on screen, with its edges in the page's pixels. */
async function onScreen() {
  await page.eval(`(() => {
    const box = document.getElementById("box");
    box.scrollTop = 0;
    box.scrollIntoView({ block: "start" });
  })()`);
  await frames();
  return page.eval<{ left: number; right: number; top: number; bottom: number }>(
    `(() => { const r = document.getElementById("box").getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`,
  );
}

/** The scroll the input made, read once the box has stopped moving (a click on the track animates). */
async function scrolledTo() {
  await page.until("document.getElementById('box').scrollTop > 0");
  let last = -1;
  for (let still = 0; still < 2; ) {
    const now = await scrollTop();
    still = now === last ? still + 1 : 0;
    last = now;
    await new Promise((done) => setTimeout(done, 40));
  }
  return last;
}

/** What no scroll may change: the text's box, wrapped the same, and no room taken by the bar. */
async function assertUntouched(before: [number, number, number, number], moved: number) {
  const [left, top, wide, high] = before;
  const [afterLeft, afterTop, afterWide, afterHigh] = await rect(page);
  assert.equal(await widthOf(page), 0, "the bar still takes no width");
  assert.equal(afterLeft, left);
  assert.equal(afterWide, wide, "the text did not rewrap");
  assert.equal(afterHigh, high);
  assert.equal(afterTop, top - moved, "it moved by the scroll and no more");
}

test("a real wheel event scrolls the box by its delta, and no content moves or rewraps", async () => {
  const at = await onScreen();
  const before = await rect(page);
  await page.wheel((at.left + at.right) / 2, (at.top + at.bottom) / 2, -120);
  await page.until("document.getElementById('box').scrollTop === 120");
  await assertUntouched(before, 120);
});

test("a drag of the knob with real mouse events scrolls in proportion to the pointer", async () => {
  const at = await onScreen();
  const before = await rect(page);
  // The knob rests at the top of the bar, at the box's right edge.
  const x = at.right - 3;
  const y = at.top + 12;
  const dragged = async (by: number) => {
    await page.eval("document.getElementById('box').scrollTop = 0");
    await frames();
    await page.mouse("move", x, y);
    await frames();
    await page.mouse("down", x, y);
    await frames();
    for (let step = 1; step <= 2; step++) {
      await page.mouse("move", x, y + (by * step) / 2, { scrollBar: true });
      await frames();
    }
    await page.mouse("up", x, y + by);
    return scrolledTo();
  };
  const short = await dragged(20);
  const long = await dragged(40);
  // A page click on the track gives the same scroll for both, so this is the knob: twice the way, twice the scroll.
  assert.ok(Math.abs(long - 2 * short) <= 4, `${short} for 20 px, ${long} for 40 px`);
  await assertUntouched(before, long);
});

test("a click on the track below the knob pages the box, and no content moves or rewraps", async () => {
  const at = await onScreen();
  const before = await rect(page);
  const x = at.right - 3;
  const y = at.bottom - 20;
  await page.mouse("move", x, y);
  await frames();
  await page.mouse("down", x, y);
  await page.mouse("up", x, y);
  const moved = await scrolledTo();
  assert.ok(
    moved > 0 && moved <= 300,
    `a page of a 300 px box, not a jump to the pointer: ${moved}`,
  );
  await assertUntouched(before, moved);
});

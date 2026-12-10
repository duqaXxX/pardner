/**
 * The recovery key's sheet on the app's own page with real input (P9 design 4.3): its words, the key drawn glyph by glyph and
 * typed back, and what keeps the key out of the document, its accessibility tree, the clipboard and a print. The rules of a typed
 * key and of the answers are `secret.test.ts`'s. The key is synthetic.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { formatRecoveryKey } from "../../../desktop/recovery-text.ts";
import type { Fixtures } from "../fake-host.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { calls, open, PREFS } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const SECRET = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 1) & 255);
/** As the person writes it down, and its symbols alone. */
const WRITTEN = formatRecoveryKey(SECRET);
const SYMBOLS = WRITTEN.replaceAll("-", "");
const GROUPS = WRITTEN.split("-").filter((group) => group.length === 4);
const CONTEXT = `Person: ${"9d".repeat(32)}\nRelay: relay.example:7443\nRelay key: 04${"cf".repeat(64)}`;
const SHEET: Fixtures = {
  recoveryKey: SECRET,
  sheetAnswer: undefined,
  writeClipboard: undefined,
  printWindow: undefined,
  cancel: { is: "abandoning" },
};

/** An element's box, as the page gives it. */
type Box = Record<"top" | "bottom" | "left" | "right" | "width" | "height", number>;

const DIALOG = ".pd-dialog";
const FIELD = ".pd-typed-key";

/** A fresh page whose canvas keeps each glyph drawn, told the sheet's phase. */
async function sheet(fixtures: Fixtures = {}, recovering?: true, key = true) {
  await open(page, { ...SHEET, ...fixtures });
  await page.eval(`window.drawn = [];
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      window.drawn.push({ text, x, y, ink: this.fillStyle, font: this.font });
      return fill.call(this, text, x, y);
    }; true`);
  await show(recovering);
  if (key) await drawn(53);
}

async function show(recovering?: true) {
  await page.emit("link:phase", {
    is: "sheet",
    context: CONTEXT,
    ...(recovering && { recovering }),
  });
  await page.until(`document.querySelector(${literal(DIALOG)})?.open === true`);
  await page.until(`document.activeElement?.matches(${literal(FIELD)})`);
}

const drawn = (least: number) => page.until(`window.drawn.length >= ${least}`);

interface Glyph {
  text: string;
  x: number;
  y: number;
  ink: string;
  font: string;
}
const glyphs = () => page.eval<Glyph[]>("window.drawn.slice(-53)");

const all = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );

const button = (text: string) =>
  `[...document.querySelectorAll(".pd-dialog button")].find((b) => b.textContent === ${literal(text)})`;
const disabled = (text: string) => page.eval<boolean>(`${button(text)}.disabled`);

/** The button whose text is `text`, pressed with the mouse. */
async function press(text: string) {
  await page.eval(`void ${button(text)}.setAttribute("data-test", "pressed")`);
  await page.click('[data-test="pressed"]');
  await page.eval(
    `void document.querySelector('[data-test="pressed"]')?.removeAttribute("data-test")`,
  );
}

const filled = () =>
  page.eval<number>("document.querySelectorAll('.pd-typed-key-dot[data-typed]').length");
const typedTo = (count: number) =>
  page.until(`document.querySelectorAll('.pd-typed-key-dot[data-typed]').length === ${count}`);

const answers = async () => (await calls(page, "sheetAnswer")) as unknown[];
const answered = async (times: number) => {
  await waitFor(`${times} answers`, async () => (await answers()).length >= times);
  return answers();
};
const gone = () => page.until(`document.querySelector(${literal(DIALOG)}) === null`);

interface AXNode {
  role?: { value?: string };
  name?: { value?: string };
  value?: { value?: string };
  description?: { value?: string };
}
const tree = async () => (await page.cdp<{ nodes: AXNode[] }>("Accessibility.getFullAXTree")).nodes;

/** Every place of the page a string can sit in: text nodes, attributes, form values and the accessibility tree. */
async function strings(): Promise<string> {
  const dom = await page.eval<string>(
    `[document.documentElement.outerHTML, document.documentElement.textContent,
      ...[...document.querySelectorAll("input, textarea")].map((e) => e.value),
      document.title, getSelection().toString()].join("\\n")`,
  );
  return `${dom}\n${JSON.stringify(await tree())}`.toUpperCase();
}

const noKeyIn = (said: string, where: string) => {
  for (const group of GROUPS) assert.ok(!said.includes(group), `the group ${group} is in ${where}`);
};

test("the sheet says Swift's words, shows the public lines and takes the focus in the typed field", async () => {
  await sheet();
  assert.equal(await page.text(".pd-dialog-title"), "Write down your recovery key");
  assert.deepEqual(await all(".pd-secret h3"), [
    "For your records (public, not secret)",
    "Recovery key (secret: no copy, no print)",
    "Type it back",
  ]);
  assert.deepEqual(await all(".pd-secret > p"), [
    "If every device of yours is lost, this key opens your history. Write it down and keep it away from your Macs.",
    CONTEXT,
    "Write it down now, with no screen sharing or recording running. The key is drawn on screen only; it is never copied, saved or printed.",
    "0 of 53 characters. Case and dashes do not matter.",
  ]);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(".pd-dialog button")].map((b) => [b.textContent, b.ariaLabel])`,
    ),
    [
      ["Copy", "Copy the person id, relay address and relay key"],
      ["Print", "Print the person id, relay address and relay key"],
      ["Cancel", "Cancel the setup"],
      ["Confirm", "Confirm the recovery key"],
    ],
  );
  assert.equal(await disabled("Confirm"), true);
  assert.equal(await page.text(".pd-dialog-note"), null, "no keep line in a setup");
  // The screen behind is the setup's, as before the sheet.
  assert.equal(await page.text(".pd-pairing h1"), "Setting up");
  assert.equal(
    await page.style(DIALOG, "app-region"),
    "no-drag",
    "its clicks are not the window's",
  );
  assert.equal(await page.style(".pd-secret-record", "user-select"), "text");
  assert.equal(await page.style(".pd-secret-key", "user-select"), "none");
  assert.deepEqual(await calls(page, "recoveryKey"), [undefined]);
});

test("the key is drawn one glyph a call, seven groups a row, with the check symbol alone at the end", async () => {
  await sheet();
  const drew = await glyphs();
  assert.ok(
    drew.every((glyph) => glyph.text.length === 1),
    "one character a call",
  );
  assert.equal(drew.map((glyph) => glyph.text).join(""), SYMBOLS);
  assert.match(drew[0]?.font ?? "", /^500 22px "JetBrains Mono"/);
  const rows = [...new Set(drew.map((glyph) => glyph.y))];
  assert.equal(rows.length, 2);
  assert.equal(drew.filter((glyph) => glyph.y === rows[0]).length, 28, "seven groups of four");
  assert.equal(drew.filter((glyph) => glyph.y === rows[1]).length, 25);
  // The places grow along a row, with the same gap after every fourth glyph.
  const steps = drew.slice(1, 28).map((glyph, i) => Math.round(glyph.x - (drew[i]?.x ?? 0)));
  assert.equal(new Set(steps.filter((_, i) => i % 4 !== 3)).size, 1, `${steps}`);
  assert.ok(steps.every((step, i) => (i % 4 === 3 ? step > (steps[0] ?? 0) : step === steps[0])));
  // And the whole of it is inside the sheet and in sight.
  const [key, body] = await page.eval<Box[]>(
    `[".pd-secret-key", ".pd-dialog-body"].map((s) => document.querySelector(s).getBoundingClientRect().toJSON())`,
  );
  assert.ok(key && body && key.width > 300 && key.height > 60, JSON.stringify(key));
  assert.ok(key.left >= body.left && key.right <= body.right && key.bottom <= body.bottom);
  const inked = await page.eval<number>(
    `(() => { const c = document.querySelector(".pd-secret-key");
      return c.getContext("2d").getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 3 && v > 0).length; })()`,
  );
  assert.ok(inked > 1000, `the canvas holds ink: ${inked}`);
});

test("no text, attribute or accessibility node holds a group of the key, and nothing copies it", async () => {
  await sheet();
  noKeyIn(await strings(), "the page as the key is shown");
  await page.type(WRITTEN);
  await typedTo(53);
  noKeyIn(await strings(), "the page with the key typed");
  await page.selectAll();
  noKeyIn((await page.eval<string>("getSelection().toString()")).toUpperCase(), "a selection");
  assert.deepEqual(await calls(page, "writeClipboard"), []);
  // The key is a picture with a name and no value, and the field's value is the count.
  const nodes = await tree();
  const key = nodes.filter((node) => node.name?.value === "Recovery key, shown on screen");
  assert.deepEqual(
    key.map((node) => [node.role?.value, node.value?.value]),
    [["image", undefined]],
  );
  const field = nodes.find((node) => node.name?.value === "Type the recovery key back");
  assert.equal(field?.value?.value, "53 of 53 characters typed");
  assert.equal(
    field?.description?.value,
    "Type the characters of the key you wrote down. Case and dashes do not matter.",
  );
  // A right click on the key asks for no menu, and the app builds none of its own.
  const at = await page.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector(".pd-secret-key").getBoundingClientRect();
      return { x: Math.round(r.x + 20), y: Math.round(r.y + 20) }; })()`,
  );
  await page.mouse("down", at.x, at.y, { button: "right" });
  await page.mouse("up", at.x, at.y, { button: "right" });
  assert.deepEqual(await calls(page, "popMenu"), []);
});

test("typed keys add dots and the count, Backspace removes, and a paste, a drop or an input changes nothing", async () => {
  await sheet();
  await page.type("a1-o ");
  await typedTo(3);
  await page.until(
    "[...document.querySelectorAll('.pd-secret > p')].some((p) => p.textContent === '3 of 53 characters. Case and dashes do not matter.')",
  );
  await page.press("Backspace");
  await typedTo(2);
  await page.press("v", ["meta"]);
  const prevented = await page.eval<boolean[]>(
    `(() => { const field = document.querySelector(".pd-typed-key");
      const data = new DataTransfer(); data.setData("text/plain", ${literal(WRITTEN)});
      return [new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true })]
        .map((event) => !field.dispatchEvent(event)); })()`,
  );
  assert.deepEqual(prevented, [false, false], "nothing takes them");
  await page.cdp("Input.insertText", { text: "ABCD" });
  assert.equal(await filled(), 2);
  assert.equal(await page.eval("document.querySelectorAll('.pd-dialog input').length"), 0);
});

test("a wrong key says so at 53 and answers nothing; the right one confirms by Return, once", async () => {
  await sheet();
  const wrong =
    "This does not match the key shown above. Check each character against what you wrote.";
  const says = () => page.eval<boolean>(`document.body.textContent.includes(${literal(wrong)})`);
  await page.type(`${SYMBOLS.slice(0, 52)}`);
  await typedTo(52);
  assert.equal(await says(), false);
  await page.type("2");
  await typedTo(53);
  assert.equal(await says(), true);
  assert.equal(await disabled("Confirm"), true);
  await page.press("Enter");
  await press("Confirm");
  assert.deepEqual(await answers(), []);
  await page.press("Backspace");
  await page.type("1");
  await page.until(`!${button("Confirm")}.disabled`);
  assert.equal(await says(), false);
  await page.press("Enter");
  assert.deepEqual(await answered(1), [{ confirmed: true }]);
  await page.press("Escape");
  await page.press("Enter");
  assert.deepEqual(await answers(), [{ confirmed: true }]);
});

test("Cancel and Escape decline the sheet and never cancel the pairing", async () => {
  await sheet();
  await press("Cancel");
  assert.deepEqual(await answered(1), [{ confirmed: false }]);
  await sheet();
  await page.press("Escape");
  assert.deepEqual(await answered(1), [{ confirmed: false }]);
  assert.deepEqual(await calls(page, "cancel"), []);
});

test("a phase that moves on closes the sheet with no answer, zeroes the key, and the next sheet starts empty", async () => {
  await sheet();
  // The page's copy of the key's bytes is the sheet's alone: what is zeroed of that size is read as it goes.
  await page.eval(`window.zeroed = [];
    const wipe = Uint8Array.prototype.fill;
    Uint8Array.prototype.fill = function (...args) {
      if (this.length === 32 && args[0] === 0) window.zeroed.push(Array.from(this));
      return wipe.apply(this, args);
    }; true`);
  await page.type("ABC");
  await typedTo(3);
  assert.deepEqual(await page.eval("window.zeroed"), []);
  await page.emit("link:phase", { is: "setting-up" });
  await gone();
  assert.deepEqual(await page.eval("window.zeroed"), [[...SECRET]]);
  assert.deepEqual(await answers(), []);
  await show();
  await drawn(106);
  assert.equal(await filled(), 0);
  assert.equal((await calls(page, "recoveryKey")).length, 2);
  assert.deepEqual(await answers(), []);
});

test("a sheet given no key draws none and leaves Confirm off", async () => {
  await sheet({ recoveryKey: null }, undefined, false);
  await page.type(SYMBOLS);
  await typedTo(53);
  assert.equal(await page.eval("document.querySelector('.pd-dialog canvas')"), null);
  assert.equal(await page.eval("window.drawn.length"), 0);
  assert.equal(await disabled("Confirm"), true);
  assert.ok(
    !(await all(".pd-secret > p")).some((line) => line.startsWith("This does not match")),
    "nothing is shown to match",
  );
});

test("a recovery's new key has its own words and keeps the line on the old keys in sight", async () => {
  await sheet({}, true);
  assert.equal(
    (await all(".pd-secret > p"))[0],
    "After this recovery is done, this key opens your history. Until then, keep every recovery key you have. Write it down and keep it away from your Macs.",
  );
  assert.equal(
    await page.text(".pd-dialog-note"),
    "Keep every recovery key you have until Pardner says the recovery is done",
  );
});

test("Copy writes the three lines, and the keys typed after its click still reach the field", async () => {
  await sheet();
  await press("Copy");
  await waitFor("the copy", async () => (await calls(page, "writeClipboard")).length === 1);
  assert.deepEqual(await calls(page, "writeClipboard"), [{ text: CONTEXT }]);
  await page.type("A");
  await typedTo(1);
});

/** What a print of the page would show: the text of every element with text of its own that is drawn. */
const printed = async () => {
  await page.cdp("Emulation.setEmulatedMedia", { media: "print" });
  const shown = await page.eval<{ text: string; ink: string }[]>(
    `[...document.querySelectorAll("body *")]
      .filter((e) => e.checkVisibility({ visibilityProperty: true }) &&
        [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== ""))
      .map((e) => ({ text: e.textContent, ink: getComputedStyle(e).color }))`,
  );
  const canvases = await page.eval<number>(
    `[...document.querySelectorAll("canvas")].filter((c) => c.checkVisibility()).length`,
  );
  await page.cdp("Emulation.setEmulatedMedia", { media: "" });
  return { shown, canvases };
};

test("Print asks with the key out of the document, prints the lines alone, and brings the key back with the answer", async () => {
  await sheet();
  // The paper is white whatever the appearance.
  await page.emit("prefs:changed", { ...PREFS, appearance: "Dark" });
  await page.until("document.documentElement.dataset.theme === 'dark'");
  await page.hold("printWindow");
  await press("Print");
  await page.until(`${button("Print")}.disabled`);
  const asked = (await page.calls()).filter((call) => call.method === "printWindow");
  assert.equal(asked.length, 1);
  assert.ok(asked[0]?.document?.includes("pd-secret"), "the document at the call was kept");
  assert.ok(!asked[0]?.document?.includes("<canvas"), "no canvas as the print is asked");
  noKeyIn((asked[0]?.document ?? "").toUpperCase(), "the document being printed");
  await press("Print");
  assert.equal((await calls(page, "printWindow")).length, 1, "no second print while one pends");
  // That press, on a button that is off, left the focus in the field.
  await page.type("A");
  await typedTo(1);
  assert.deepEqual(await printed(), {
    shown: [{ text: CONTEXT, ink: "rgb(31, 37, 48)" }],
    canvases: 0,
  });
  // The sheet goes on: only the key's return waits for the answer. The emulated print media hid the sheet, and a frame drawn
  // meanwhile takes the focus off a hidden field: a click gives it back.
  await page.click(FIELD);
  await page.type("A");
  await typedTo(2);
  const before = await page.eval<number>("window.drawn.length");
  await page.release("printWindow");
  await drawn(before + 53);
  assert.equal((await glyphs()).map((glyph) => glyph.text).join(""), SYMBOLS);
  assert.equal(await page.eval("document.querySelector('.pd-secret-print')"), null);
  assert.equal(await disabled("Print"), false);
});

test("an appearance that changes under the sheet draws the key again in its ink", async () => {
  await sheet();
  const ink = () => page.style(".pd-secret-key", "color");
  const hex = (rgb: string) =>
    `#${(rgb.match(/\d+/g) ?? []).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}`;
  assert.equal((await glyphs())[0]?.ink, hex(await ink()));
  const light = (await glyphs())[0]?.ink;
  await page.emit("prefs:changed", { ...PREFS, appearance: "Dark" });
  await drawn(106);
  const dark = (await glyphs())[0]?.ink;
  assert.notEqual(dark, light);
  assert.equal(dark, hex(await ink()));
});

test("in the least window the key and the typed field are in sight as the sheet opens, its buttons in the window", async () => {
  await open(page, SHEET);
  await page.resize(942, 560);
  await show(true);
  await page.until("document.querySelector('.pd-secret-key')?.getBoundingClientRect().height > 60");
  const [key, field, body, confirm] = await page.eval<Box[]>(
    `[...[".pd-secret-key", ".pd-typed-key", ".pd-dialog-body"].map((s) => document.querySelector(s)), ${button("Confirm")}]
      .map((e) => e.getBoundingClientRect().toJSON())`,
  );
  assert.ok(key && field && body && confirm);
  for (const [name, box] of Object.entries({ key, field }))
    assert.ok(
      box.top >= body.top && box.bottom <= body.bottom,
      JSON.stringify({ name, box, body }),
    );
  assert.ok(confirm.bottom <= 560);
  await page.resize(1280, 800);
});

/** A real press and release at a point of the page: what no selector names (the dialog's padding, the page behind). */
async function clickAt(x: number, y: number) {
  await page.mouse("down", Math.round(x), Math.round(y));
  await page.mouse("up", Math.round(x), Math.round(y));
}

const box = (selector: string) =>
  page.eval<Box>(`document.querySelector(${literal(selector)}).getBoundingClientRect().toJSON()`);

test("a click anywhere on the sheet that is no control leaves the typing in the typed field", async () => {
  await sheet({}, true);
  let count = 0;
  const typesOn = async (after: string) => {
    await page.type("A");
    await typedTo(++count).catch(() => assert.fail(`no key reached the field after ${after}`));
  };
  const places = [
    ".pd-dialog-title",
    ".pd-secret-line",
    ".pd-secret h3",
    ".pd-secret-record",
    ".pd-secret-card",
    ".pd-secret-key",
    ".pd-secret-note",
    ".pd-dialog-note",
    FIELD,
  ];
  for (const place of places) {
    await page.click(place);
    await typesOn(`a click on ${place}`);
  }
  const dialog = await box(DIALOG);
  await clickAt(dialog.left + 4, dialog.top + 4);
  await typesOn("a click on the dialog's padding");
  await clickAt(4, 4);
  await typesOn("a click behind the dialog");
  assert.equal(await disabled("Confirm"), true);
  await press("Confirm");
  await typesOn("a click on a Confirm that is off");
});

test("the public lines are selected by a drag, and the typing goes on in the field", async () => {
  await sheet();
  const record = await box(".pd-secret-record");
  const title = await box(".pd-dialog-title");
  const drag = async (to: { x: number; y: number }) => {
    await page.eval("void getSelection().removeAllRanges()");
    await page.mouse("down", Math.round(record.left + 14), Math.round(record.top + 14));
    await page.mouse("move", Math.round(to.x), Math.round(to.y));
    await page.mouse("up", Math.round(to.x), Math.round(to.y));
  };
  const selected = () => page.eval<string>("getSelection().toString()");
  await drag({ x: record.left + 220, y: record.top + 14 });
  assert.match(await selected(), /^erson: |^Person: |son: 9d/);
  await page.type("A");
  await typedTo(1);
  assert.notEqual(await selected(), "", "the selection is still there to be copied");
  // A drag that ends away from the lines.
  await drag({ x: title.left + 10, y: title.top + 10 });
  await page.type("A");
  await typedTo(2);
});

test("a click on the sheet's words does not scroll it back to the field", async () => {
  await open(page, SHEET);
  await page.resize(942, 560);
  await show(true);
  const scrolled = () => page.eval<number>("document.querySelector('.pd-dialog-body').scrollTop");
  await page.eval("void (document.querySelector('.pd-dialog-body').scrollTop = 0)");
  const line = await box(".pd-secret-record");
  await clickAt(line.left + 20, line.top + 8);
  await page.type("A");
  await typedTo(1);
  assert.equal(await scrolled(), 0);
  await page.resize(1280, 800);
});

/** Return as the system sends it: a focused button is pressed by its `char`, which `press` does not send. */
const enter = () =>
  page.keys([
    { type: "keyDown", keyCode: "Return" },
    { type: "char", keyCode: "\r" },
    { type: "keyUp", keyCode: "Return" },
  ]);

test("Copy, Print, Cancel and Confirm still work by the keyboard and by the mouse", async () => {
  const focused = () => page.eval<string>("document.activeElement.textContent");
  await sheet();
  await page.press("Tab", ["shift"]);
  assert.equal(await focused(), "Print");
  await page.press("Tab", ["shift"]);
  assert.equal(await focused(), "Copy");
  await enter();
  await waitFor("the copy", async () => (await calls(page, "writeClipboard")).length === 1);
  await page.press("Tab");
  await enter();
  await waitFor("the print", async () => (await calls(page, "printWindow")).length === 1);

  await sheet();
  await page.press("Tab");
  assert.equal(await focused(), "Cancel");
  await enter();
  assert.deepEqual(await answered(1), [{ confirmed: false }]);

  await sheet();
  await page.type(SYMBOLS);
  await page.until(`!${button("Confirm")}.disabled`);
  await press("Confirm");
  assert.deepEqual(await answered(1), [{ confirmed: true }]);
});

/** The screen's density as the page sees it: what a move to another screen changes. */
async function density(deviceScaleFactor: number) {
  await page.cdp("Emulation.setDeviceMetricsOverride", {
    width: 0,
    height: 0,
    deviceScaleFactor,
    mobile: false,
  });
  // A change of an emulated density is told at a frame, and the hidden window draws none by itself: one point of it is
  // captured, which holds nothing of the sheet.
  await page.cdp("Page.captureScreenshot", { clip: { x: 0, y: 0, width: 1, height: 1, scale: 1 } });
}

/** The canvas's own pixels, once it holds this height. */
const pixels = (ratio: number) =>
  page.until(
    `document.querySelector(".pd-secret-key")?.height === ${Math.floor(76 * ratio)}`,
    5_000,
  );

test("a screen of another density draws the key again, sharp, with no string of it, and its bytes are still zeroed", async () => {
  await sheet();
  await page.eval(`window.zeroed = [];
    const wipe = Uint8Array.prototype.fill;
    Uint8Array.prototype.fill = function (...args) {
      if (this.length === 32 && args[0] === 0) window.zeroed.push(Array.from(this));
      return wipe.apply(this, args);
    }; true`);
  let drawings = 1;
  // One change after another: each is heard, whole and fractional (a zoom) alike.
  for (const ratio of [3, 1.25, 2.2]) {
    await density(ratio);
    await pixels(ratio);
    await drawn(53 * ++drawings);
    assert.equal((await glyphs()).map((glyph) => glyph.text).join(""), SYMBOLS);
    const [width, css] = await page.eval<number[]>(
      `(() => { const c = document.querySelector(".pd-secret-key");
        return [c.width, parseFloat(c.style.width)]; })()`,
    );
    assert.ok(Math.abs((width ?? 0) / (css ?? 1) - ratio) < 0.01, `${width} ${css} at ${ratio}`);
  }
  noKeyIn(await strings(), "the page after the key was drawn again");

  // A change while a print holds the key out of the document: it comes back at the new density.
  await page.hold("printWindow");
  await press("Print");
  await page.until("document.querySelector('.pd-secret-key') === null");
  await density(3);
  await page.release("printWindow");
  await pixels(3);

  await page.emit("link:phase", { is: "setting-up" });
  await gone();
  assert.deepEqual(await page.eval("window.zeroed"), [[...SECRET]]);
  const before = await page.eval<number>("window.drawn.length");
  await density(1.25);
  await page.until("window.devicePixelRatio === 1.25");
  assert.equal(
    await page.eval("window.drawn.length"),
    before,
    "a sheet that is gone draws nothing",
  );
  await page.cdp("Emulation.clearDeviceMetricsOverride");
});

test("in the least window the line of a wrong key comes into view as it appears", async () => {
  await open(page, SHEET);
  await page.resize(942, 560);
  await show(true);
  await page.type(`${SYMBOLS.slice(0, 52)}2`);
  await typedTo(53);
  await page.until("document.querySelector('.pd-secret-wrong') !== null");
  const body = await box(".pd-dialog-body");
  for (const selector of [".pd-secret-wrong", FIELD]) {
    const at = await box(selector);
    assert.ok(
      at.top >= body.top && at.bottom <= body.bottom,
      JSON.stringify({ selector, at, body }),
    );
  }
  await page.resize(1280, 800);
});

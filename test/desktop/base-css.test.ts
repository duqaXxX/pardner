/**
 * The pages' base stylesheet (`app/pages/shared/base.css`) and the `@font-face` rules beside it
 * against the font files, and the pointing hand rule as text. What a browser computes from it is a page test's
 * (the real-window driver).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { WINDOWS } from "../../app/host-interface.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const PAGES = join(ROOT, "app", "pages");
const SHARED = join(PAGES, "shared");
const BASE = readFileSync(join(SHARED, "base.css"), "utf8");
const FONTS = readFileSync(join(SHARED, "fonts.css"), "utf8");
const PHONE = join(PAGES, "phone");

/** The `wght` axis of a font file's `fvar` table, as [least, most]: what the file really offers. */
function weightAxis(font: Buffer): [number, number] {
  const tables = font.readUInt16BE(4);
  for (let i = 0; i < tables; i++) {
    const record = 12 + 16 * i;
    if (font.toString("latin1", record, record + 4) !== "fvar") continue;
    const table = font.readUInt32BE(record + 8);
    const axes = font.readUInt16BE(table + 8);
    const size = font.readUInt16BE(table + 10);
    for (let a = 0; a < axes; a++) {
      const axis = table + font.readUInt16BE(table + 4) + a * size;
      if (font.toString("latin1", axis, axis + 4) === "wght") {
        return [font.readInt32BE(axis + 4) / 65536, font.readInt32BE(axis + 12) / 65536];
      }
    }
  }
  throw new Error("the font has no wght axis");
}

function declaration(block: string, property: string): string {
  const value = new RegExp(`${property}\\s*:\\s*([^;]+);`).exec(block)?.[1];
  assert.ok(value !== undefined, `${property} is declared`);
  return value.trim();
}

test("each @font-face names a file of shared/fonts and the weights its axis has", () => {
  const faces = [...FONTS.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((match) => match[1] ?? "");
  const seen = faces.map((face) => {
    const family = declaration(face, "font-family").replaceAll('"', "");
    const style = declaration(face, "font-style");
    const url = /url\(\s*"\.\/fonts\/([^"]+)"\s*\)/.exec(declaration(face, "src"))?.[1];
    assert.ok(url !== undefined, `${family}: src is a relative url into fonts/`);
    assert.ok(readdirSync(join(SHARED, "fonts")).includes(url), `${url} is in shared/fonts`);
    const [least, most] = weightAxis(readFileSync(join(SHARED, "fonts", url)));
    // A range inside the axis: a weight the file lacks would be synthesised by the browser, not drawn.
    assert.equal(declaration(face, "font-weight"), `${least} ${most}`, `${family} ${style}`);
    return `${family} ${style}`;
  });
  assert.deepEqual(seen.sort(), [
    "Inter italic",
    "Inter normal",
    "JetBrains Mono normal",
    "Space Grotesk normal",
  ]);
});

/** The `@font-face` rules of a stylesheet: family, style, weight range and the file named. */
function fontFaces(css: string) {
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((match) => {
    const face = match[1] ?? "";
    const [least, most] = declaration(face, "font-weight").split(" ").map(Number);
    return {
      family: declaration(face, "font-family").replaceAll('"', ""),
      style: declaration(face, "font-style"),
      least: least as number,
      most: (most ?? least) as number,
      file: /url\(\s*"\.\/fonts\/([^"]+)"\s*\)/.exec(declaration(face, "src"))?.[1] ?? "",
    };
  });
}

/** Whether a WOFF2 file holds an `fvar` table, the one that makes a font variable (tag 47 of the spec). */
function isVariable(font: Buffer): boolean {
  assert.equal(font.toString("latin1", 0, 4), "wOF2");
  let at = 48;
  /** Steps over one `UIntBase128`. */
  const skipLength = () => {
    while (((font[at++] as number) & 0x80) !== 0) {}
  };
  for (let table = font.readUInt16BE(12); table > 0; table--) {
    const flags = font[at++] as number;
    const tag = flags & 0x3f;
    const version = flags >> 6;
    if (tag === 63) {
      if (font.toString("latin1", at, at + 4) === "fvar") return true;
      at += 4;
    }
    if (tag === 47) return true;
    skipLength();
    // `glyf` and `loca` (10, 11) are transformed at version 0, every other table at any other one.
    if (tag === 10 || tag === 11 ? version === 0 : version !== 0) skipLength();
  }
  return false;
}

test("every page but the phone's declares the variable faces", () => {
  const pages = readdirSync(PAGES, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith("main.tsx") && !file.startsWith("phone"),
  );
  const based = pages.filter((page) =>
    readFileSync(join(PAGES, page), "utf8").includes('shared/base.css"'),
  );
  assert.ok(based.length >= 10, based.join(" "));
  for (const page of based)
    assert.match(readFileSync(join(PAGES, page), "utf8"), /shared\/fonts\.css";/, page);
});

// Under Lockdown Mode WebKit draws a variable font at its default weight alone, so the phone's page
// declares a static file for every weight the desktop's faces offer, under the same names.
test("the phone's faces are static files, one for every weight the variable faces offer", () => {
  const faces = fontFaces(readFileSync(join(PHONE, "fonts.css"), "utf8"));
  assert.deepEqual(faces.map((face) => face.file).sort(), readdirSync(join(PHONE, "fonts")).sort());
  const nominal: Record<string, number> = {
    Regular: 400,
    Italic: 400,
    Medium: 500,
    SemiBold: 600,
    Bold: 700,
    BoldItalic: 700,
  };
  for (const face of faces) {
    assert.equal(isVariable(readFileSync(join(PHONE, "fonts", face.file))), false, face.file);
    const weight = nominal[/-(\w+)\.woff2$/.exec(face.file)?.[1] ?? ""] as number;
    assert.ok(
      face.least <= weight && weight <= face.most,
      `${face.file} is declared at its weight`,
    );
  }
  for (const variable of fontFaces(FONTS)) {
    const same = faces.filter(
      (face) => face.family === variable.family && face.style === variable.style,
    );
    for (let weight = variable.least; weight <= variable.most; weight += 100)
      assert.equal(
        same.filter((face) => face.least <= weight && weight <= face.most).length,
        1,
        `${variable.family} ${variable.style} ${weight}`,
      );
  }
});

test("the font stacks name the three families, each with a fallback", () => {
  const root = /:root\s*\{([^}]*)\}/.exec(BASE)?.[1] ?? "";
  assert.match(declaration(root, "--font-ui"), /^"Inter", .*sans-serif$/);
  assert.match(declaration(root, "--font-display"), /^"Space Grotesk", .*sans-serif$/);
  assert.match(declaration(root, "--font-mono"), /^"JetBrains Mono", .*monospace$/);
});

test("the pointing hand: pointer on what is clicked, default when disabled, text on a field", () => {
  const rules = [...BASE.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
    selector: (match[1] ?? "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ")
      .trim(),
    body: match[2] ?? "",
  }));
  const cursors = (value: string) =>
    rules.filter((rule) => new RegExp(`cursor:\\s*${value}\\s*;`).test(rule.body));
  const pointer = cursors("pointer");
  assert.equal(pointer.length, 1);
  for (const selector of [
    "button",
    '[role="button"]',
    "a[href]",
    '[role="menuitem"]',
    "summary",
    "select",
    'input[type="checkbox"]',
    'input[type="radio"]',
    ...["button", "submit", "reset", "file", "range"].map((type) => `input[type="${type}"]`),
    ...["tab", "link", "switch", "checkbox", "option", "menuitemcheckbox", "menuitemradio"].map(
      (role) => `[role="${role}"]`,
    ),
  ]) {
    assert.ok(pointer[0]?.selector.includes(selector), `${selector} is clicked`);
  }
  // The rules do not overlap, so their order cannot decide: a disabled element is out of the others.
  assert.match(pointer[0]?.selector ?? "", /:not\(:disabled, \[aria-disabled="true"\]\)$/);
  const arrow = cursors("default");
  assert.equal(arrow.length, 1);
  assert.equal(arrow[0]?.selector, ':is(:disabled, [aria-disabled="true"])');
  const text = cursors("text");
  assert.equal(text.length, 1);
  assert.ok(text[0]?.selector.includes("textarea"));
  assert.ok(text[0]?.selector.includes('[type="text"]'));
});

test("the page's ground and text come from the tokens, and no page names a theme before the Mac's", () => {
  assert.match(BASE, /background:\s*var\(--color-bg\)/);
  assert.match(BASE, /color:\s*var\(--color-text\)/);
  // A page that names one flashes it, on a Mac of the other, until its script has read the setting.
  const entries = readdirSync(PAGES, { recursive: true, encoding: "utf8" }).filter((name) =>
    name.endsWith("index.html"),
  );
  assert.ok(entries.length >= 9, entries.join(" "));
  for (const entry of entries)
    assert.doesNotMatch(readFileSync(join(PAGES, entry), "utf8"), /data-theme/, entry);
  const main = readFileSync(join(PAGES, "main.tsx"), "utf8");
  assert.match(main, /^import "\.\/shared\/tokens\.css";$/m);
  assert.match(main, /^import "\.\/shared\/base\.css";$/m);
});

test("the main window's least size is the columns' least widths with the two dividers, and the least height", () => {
  const px = (property: string) => Number.parseInt(declaration(BASE, property), 10);
  assert.deepEqual(WINDOWS.main.least, {
    width:
      px("--sidebar-least") +
      px("--divider") +
      px("--conversation-least") +
      px("--divider") +
      px("--panel-least"),
    height: px("--window-least-height"),
  });
});

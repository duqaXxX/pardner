/**
 * The pages' base stylesheet (`desktop/pages/shared/base.css`): its `@font-face` rules against the
 * font files, and the pointing hand rule as text. What a browser computes from it is a page test's
 * (the real-window driver).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { WINDOWS } from "../../desktop/host-interface.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const PAGES = join(ROOT, "desktop", "pages");
const SHARED = join(PAGES, "shared");
const BASE = readFileSync(join(SHARED, "base.css"), "utf8");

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
  const faces = [...BASE.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((match) => match[1] ?? "");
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

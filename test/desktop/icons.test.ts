/**
 * #698: `shared/icons.tsx` against the table of its drawings: each one's grid, paint, caps and shapes, and the size and
 * stroke it has when its place passes none. The file is rendered to markup through Vite, which reads its JSX.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { before, test } from "node:test";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const FILE = join(import.meta.dirname, "..", "..", "app", "pages", "shared", "icons.tsx");

let icons: Record<string, FunctionComponent<Record<string, unknown>>>;
before(async () => {
  ({ module: icons } = await runnerImport<typeof icons>(FILE, {
    configFile: false,
    logLevel: "silent",
  }));
});

/** The drawing's markup, as its root's attributes and what it holds. */
function drawn(name: string, props: Record<string, unknown> = {}) {
  const component = icons[name];
  assert.ok(component, `${name} is exported`);
  const markup = renderToStaticMarkup(createElement(component, props));
  const [, open = "", inner = ""] = /^<svg([^>]*)>(.*)<\/svg>$/s.exec(markup) ?? [];
  const root = Object.fromEntries(
    [...open.matchAll(/([\w-]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]),
  );
  return { markup, root, inner };
}

const d = (path: string) => `<path d="${path}"></path>`;
const circle = (cx: number, cy: number, r: number, more = "") =>
  `<circle cx="${cx}" cy="${cy}" r="${r}"${more}></circle>`;
const rect = (x: number, y: number, width: number, height: number, rx: number) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}"></rect>`;

interface Drawn {
  name: string;
  props?: Record<string, unknown>;
  grid?: number;
  /** `filled`: `fill="currentColor"` on the root; `none`: no paint there. Absent: lines in the current colour. */
  paint?: "filled" | "none";
  /** The line's cap, and its join where it is round too. */
  caps?: "cap" | "round";
  /** The size and stroke when the place passes none. */
  size?: number;
  stroke?: number;
  shapes: string;
}

/** A glyph of the composer: 16 and 1.3, round. */
const composer = (name: string, shapes: string): Drawn => ({
  name,
  caps: "round",
  size: 16,
  stroke: 1.3,
  shapes,
});
/** A glyph of the sidebar or the settings: 16 and 1.6, round. */
const sidebar = (name: string, shapes: string): Drawn => ({
  name,
  caps: "round",
  size: 16,
  stroke: 1.6,
  shapes,
});

const SEARCH = "M2.3 7a4.7 4.7 0 1 0 9.4 0 4.7 4.7 0 1 0-9.4 0M10.4 10.4 14 14";
const SESSIONS = "M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1";
const KINDS: Record<string, string> = {
  wrench:
    "M10 2.5a3.5 3.5 0 0 0-3.2 4.9L2.5 11.7a1.3 1.3 0 0 0 1.8 1.8l4.3-4.3A3.5 3.5 0 0 0 13.4 5l-2 2-2.4-.4L8.6 4.2l2-1.6z",
  terminal: "M2.5 3h11v10h-11zM5 6l2 2-2 2M8.5 10.5H11",
  page: "M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 8.5h4M6 11h4",
  pencil: "M11 2.5 13.5 5 6 12.5l-3.2.7.7-3.2zM9.5 4 12 6.5",
  book: "M8 4.5C6.5 3 4.5 3 2.5 3.5v9c2-.5 4-.5 5.5 1 1.5-1.5 3.5-1.5 5.5-1v-9C11.5 3 9.5 3 8 4.5v9",
  robot: "M3 6h10v7.5H3zM8 6V3.5M6.5 3h3M6 9v1.5M10 9v1.5",
  bubble: "M2.5 3h11v8H8l-3.5 2.5V11h-2z",
};

const TABLE: Drawn[] = [
  { name: "Cross", shapes: d("M3 3l10 10M13 3 3 13") },
  composer("Close", d("M4 4l8 8M12 4l-8 8")),
  { name: "CloseWide", caps: "cap", shapes: d("M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5") },
  { name: "CloseSmall", caps: "cap", grid: 10, shapes: d("M2 2 8 8M8 2 2 8") },
  { name: "Search", caps: "cap", shapes: d(SEARCH) },
  { name: "SearchFiles", shapes: d("M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5l3 3") },
  { name: "Refresh", shapes: d("M13 8a5 5 0 1 1-1.8-3.8M11.5 1.5v3h-3") },
  {
    name: "RefreshSmall",
    caps: "round",
    grid: 12,
    shapes: d("M10 6a4 4 0 1 1-1.2-2.85M10 1.25v2.3H7.7"),
  },
  { name: "Back", caps: "round", shapes: d("M10 3 5 8l5 5") },
  { name: "ArrowLeft", shapes: d("M10 3 5 8l5 5") },
  { name: "ArrowRight", shapes: d("m6 3 5 5-5 5") },
  { name: "Fold", props: { open: true }, shapes: d("m3 6 5 5 5-5") },
  { name: "Fold", props: { open: false }, shapes: d("m6 3 5 5-5 5") },
  { name: "TreeFold", props: { open: true }, shapes: d("M4 6l4 4 4-4") },
  { name: "TreeFold", props: { open: false }, shapes: d("M6 4l4 4-4 4") },
  { name: "PhoneFold", props: { open: true }, caps: "round", shapes: d("m3 6 5 5 5-5") },
  { name: "PhoneFold", props: { open: false }, caps: "round", shapes: d("m6 3 5 5-5 5") },
  {
    name: "SmallFold",
    props: { open: true },
    caps: "round",
    grid: 10,
    shapes: d("M1.5 3.5L5 7L8.5 3.5"),
  },
  {
    name: "SmallFold",
    props: { open: false },
    caps: "round",
    grid: 10,
    shapes: d("M3.5 1.5L7 5L3.5 8.5"),
  },
  { name: "ImageFold", props: { open: true }, grid: 10, shapes: d("M2 3.5l3 3 3-3") },
  { name: "ImageFold", props: { open: false }, grid: 10, shapes: d("M3.5 2l3 3-3 3") },
  { name: "RowChevron", shapes: d("m6 3.5 4.5 4.5L6 12.5") },
  composer("ChevronDown", d("m3 6 5 5 5-5")),
  composer("Doc", d("M4 1.8h5l3 3v9.4H4zM9 1.8v3h3")),
  { name: "File", shapes: d("M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3") },
  { name: "Folder", shapes: d("M1.5 4.5v8h13v-7H8L6.5 3.5h-5z") },
  { name: "Sidebar", shapes: d("M1.5 2.5h13v11h-13z M10 2.5v11") },
  {
    name: "OpenOut",
    caps: "round",
    shapes: d(
      "M9.5 2.5h4v4M13.5 2.5 7.75 8.25M12 9.75v2.75a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.75",
    ),
  },
  { name: "Settings", caps: "round", shapes: d("M2 5h6M12 5h2M2 11h2M8 11h6M10 3v4M6 9v4") },
  { name: "FilesPanel", caps: "round", shapes: d("M1.8 12.6V3.8h4.4l1.5 1.7h6.5v7.1Z") },
  {
    name: "GithubPanel",
    caps: "round",
    shapes: d(
      "M4 5.4v5.2M12 10.6V6a2 2 0 0 0-2-2H8.6M10 2 8 4l2 2M2.5 3.9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M2.5 12.1a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M10.5 12.1a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
    ),
  },
  {
    name: "GitPanel",
    caps: "round",
    shapes:
      circle(4.5, 3.6, 1.7) +
      circle(4.5, 12.4, 1.7) +
      circle(11.5, 5.2, 1.7) +
      d("M4.5 5.3v5.4M11.5 6.9c0 2.6-7 1.6-7 3.8"),
  },
  composer("Warning", d("M8 2.2l6.2 11H1.8zM8 6.5v3M8 11.3v.2")),
  { name: "Alert", caps: "round", shapes: d("M8 2 1.5 13.5h13ZM8 6.5v3.2M8 11.6v.2") },
  { name: "Failed", caps: "round", shapes: d("M8 2.5 14.5 13.5h-13zM8 6.5v3.2M8 11.6v.1") },
  { name: "Stopped", caps: "cap", shapes: rect(4, 4, 8, 8, 1) },
  {
    name: "Note",
    caps: "cap",
    shapes: d("M8 1.75a6.25 6.25 0 1 0 0 12.5a6.25 6.25 0 1 0 0-12.5M8 7.25v4M8 4.75v.1"),
  },
  {
    name: "Eye",
    caps: "round",
    shapes:
      d("M1.4 8S3.8 3.6 8 3.6 14.6 8 14.6 8 12.2 12.4 8 12.4 1.4 8 1.4 8Z") + circle(8, 8, 1.6),
  },
  { name: "TickCard", caps: "round", shapes: d("m3 8.5 3.2 3.2L13 5") },
  { name: "TickPhone", caps: "round", shapes: d("M3 8.5 6.5 12 13 4.5") },
  { name: "Dash", caps: "round", shapes: d("M4 8h8") },
  { name: "Clock", caps: "round", shapes: circle(8, 8, 6) + d("M8 4.8V8l2 1.5") },
  { name: "Checkbox", props: { on: false }, caps: "round", shapes: rect(2, 2, 12, 12, 2.5) },
  {
    name: "Checkbox",
    props: { on: true },
    caps: "round",
    shapes: rect(2, 2, 12, 12, 2.5) + d("m4.8 8.3 2.2 2.2 4.2-4.6"),
  },
  { name: "Radio", props: { on: false }, caps: "round", shapes: circle(8, 8, 6.2) },
  {
    name: "Radio",
    props: { on: true },
    caps: "round",
    shapes: `${circle(8, 8, 6.2)}${circle(8, 8, 3, ' fill="currentColor" stroke="none"')}`,
  },
  { name: "Sessions", caps: "cap", shapes: d(SESSIONS) },
  { name: "Filter", caps: "cap", shapes: d("M2 4h12M4.5 8h7M6.5 12h3") },
  { name: "Lines", caps: "cap", shapes: d("M2.5 4h11M2.5 8h11M2.5 12h7") },
  { name: "Menu", caps: "cap", shapes: d("M2 4h12M2 8h12M2 12h12") },
  { name: "Copy", shapes: rect(5.5, 5.5, 8, 8, 1.5) + rect(2.5, 2.5, 8, 8, 1.5) },
  { name: "Lock", shapes: rect(3, 7, 10, 7, 1.5) + d("M5.5 7V5a2.5 2.5 0 0 1 5 0v2") },
  {
    name: "Background",
    caps: "round",
    shapes: d("M8 2 14.5 5.5 8 9 1.5 5.5zM1.5 9 8 12.5 14.5 9"),
  },
  {
    name: "Grip",
    paint: "filled",
    grid: 14,
    shapes: [3, 7, 11].map((cy) => circle(4.5, cy, 1.2) + circle(9.5, cy, 1.2)).join(""),
  },
  ...Object.entries(KINDS).map(
    ([shape, path]): Drawn => ({
      name: "KindMark",
      props: { shape },
      caps: "round",
      shapes: d(path),
    }),
  ),
  composer("Plus", d("M8 3v10M3 8h10")),
  { ...sidebar("PlusBold", d("M8 2v12M2 8h12")), size: 12, stroke: 2.2 },
  composer("Emoji", circle(8, 8, 6) + d("M5.5 9.5A3 3 0 0 0 10.5 9.5M6 6.3v.4M10 6.3v.4")),
  composer("At", circle(8, 8, 2.2) + d("M10.2 8v1.2a1.6 1.6 0 0 0 3.2 0V8a5.4 5.4 0 1 0-2.1 4.3")),
  composer("Video", rect(2, 4.5, 8, 7, 1.5) + d("M10 7l4-2v6l-4-2z")),
  composer("Mic", rect(6, 2, 4, 7.5, 2) + d("M3.8 8a4.2 4.2 0 0 0 8.4 0M8 12.2V14")),
  composer(
    "Sparkles",
    d(
      "M6.5 2.5l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3L2 7l3.3-1.2zM12 9.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z",
    ),
  ),
  composer("Expand", d("M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9")),
  composer(
    "Pencil",
    d(
      "M9 3H4.5A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13h7a1.5 1.5 0 0 0 1.5-1.5V7M6.5 9.5l.4-2 5.3-5.3a1.1 1.1 0 0 1 1.6 1.6L8.5 9.1z",
    ),
  ),
  composer("ArrowUp", d("M8 13V3M3.8 7.2L8 3l4.2 4.2")),
  composer(
    "LinkGlyph",
    d(
      "M6.8 9.2a2.5 2.5 0 0 0 3.5 0l2.2-2.2a2.5 2.5 0 0 0-3.5-3.5l-.6.6M9.2 6.8a2.5 2.5 0 0 0-3.5 0L3.5 9a2.5 2.5 0 0 0 3.5 3.5l.6-.6",
    ),
  ),
  composer("NumberList", d("M7 4h7M7 8h7M7 12h7M2.5 3.2L3.7 2.5v3M2.3 9.5h2.3L2.3 12h2.4")),
  composer("BulletList", d("M7 4h7M7 8h7M7 12h7M3 4v.01M3 8v.01M3 12v.01")),
  composer("Quote", d("M3 3.5v9M6.5 5h7M6.5 8h7M6.5 11h4")),
  composer("Code", d("M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5")),
  composer(
    "PullRequest",
    d("M4 5.5v5M12 10.5V6a2 2 0 0 0-2-2H8.5m1.5-2L8 4l2 2") +
      circle(4, 4, 1.5) +
      circle(4, 12, 1.5) +
      circle(12, 12, 1.5),
  ),
  composer(
    "IssueDot",
    circle(8, 8, 6, ' stroke-dasharray="2.4 2.3"') + circle(8, 8, 1.6, ' fill="currentColor"'),
  ),
  composer("CommitDot", circle(8, 8, 5) + circle(8, 8, 2.2, ' fill="currentColor"')),
  sidebar(
    "Gear",
    circle(8, 8, 2.2) +
      d(
        "M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4",
      ) +
      circle(8, 8, 4.6),
  ),
  sidebar("Laptop", d("M3.5 3.5h9v7h-9zM1.5 13h13")),
  sidebar(
    "Network",
    circle(8, 8, 6.2) + d("M1.8 8h12.4M8 1.8c-4 3.7-4 8.7 0 12.4M8 1.8c4 3.7 4 8.7 0 12.4"),
  ),
  sidebar(
    "Bell",
    d("M3 11.5c1.2-1.1 1.4-2.6 1.4-4.5a3.6 3.6 0 0 1 7.2 0c0 1.9.2 3.4 1.4 4.5zM6.7 14h2.6"),
  ),
  {
    name: "Ellipsis",
    paint: "filled",
    size: 14,
    shapes: circle(3, 8, 1.5) + circle(8, 8, 1.5) + circle(13, 8, 1.5),
  },
  {
    name: "Info",
    paint: "filled",
    size: 16,
    shapes:
      circle(8, 8, 6.3, ' fill="none" stroke="currentColor" stroke-width="1.4"') +
      circle(8, 4.9, 1) +
      '<path d="M8 7.3v4.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path>',
  },
  {
    name: "Person",
    paint: "filled",
    size: 14,
    shapes: circle(8, 5, 3.2) + d("M2 15c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5z"),
  },
];

test("each drawing has the grid, paint, caps and shapes of the table, and its own size only where it has one", () => {
  for (const row of TABLE) {
    const { root, inner } = drawn(row.name, row.props);
    const expected: Record<string, string> = {
      viewBox: `0 0 ${row.grid ?? 16} ${row.grid ?? 16}`,
      "aria-hidden": "true",
      ...(row.paint === undefined && { fill: "none", stroke: "currentColor" }),
      ...(row.paint === "filled" && { fill: "currentColor" }),
      ...(row.caps !== undefined && { "stroke-linecap": "round" }),
      ...(row.caps === "round" && { "stroke-linejoin": "round" }),
      ...(row.size !== undefined && { width: `${row.size}`, height: `${row.size}` }),
      ...(row.stroke !== undefined && { "stroke-width": `${row.stroke}` }),
    };
    assert.deepEqual(root, expected, `${row.name} ${JSON.stringify(row.props ?? {})}`);
    assert.equal(inner, row.shapes, `${row.name} ${JSON.stringify(row.props ?? {})}`);
  }
});

test("the header's chevron paints its path, and says whether it is folded", () => {
  for (const [folded, path] of [
    [true, "M3.5 1.5L7 5L3.5 8.5"],
    [false, "M1.5 3.5L5 7L8.5 3.5"],
  ] as const) {
    const { root, inner } = drawn("SideChevron", { folded });
    assert.deepEqual(root, {
      viewBox: "0 0 10 10",
      width: "10",
      height: "10",
      "aria-hidden": "true",
      "data-folded": `${folded}`,
    });
    assert.equal(
      inner,
      `<path d="${path}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path>`,
    );
  }
});

test("a place gives the size, stroke, class, data and name", () => {
  const { root } = drawn("Close", {
    size: 10,
    stroke: 2.4,
    className: "own",
    "data-tone": "bad",
    label: "Refused",
  });
  assert.deepEqual(
    [root.width, root.height, root["stroke-width"], root.class, root["data-tone"]],
    ["10", "10", "2.4", "own", "bad"],
  );
  assert.deepEqual(
    [root.role, root["aria-label"], root["aria-hidden"]],
    ["img", "Refused", undefined],
  );
});

test("the formatting row's letters are spans", () => {
  for (const [name, markup] of [
    ["Format", '<span aria-hidden="true">Aa</span>'],
    ["Bold", '<span class="pd-glyph-bold" aria-hidden="true">B</span>'],
    ["Italic", '<span class="pd-glyph-italic" aria-hidden="true">I</span>'],
    ["Strike", '<span class="pd-glyph-strike" aria-hidden="true">S</span>'],
    ["Paragraph", '<span aria-hidden="true">¶</span>'],
    ["CodeBlock", '<span aria-hidden="true">{ }</span>'],
  ] as const) {
    const component = icons[name];
    assert.ok(component, `${name} is exported`);
    assert.equal(renderToStaticMarkup(createElement(component)), markup);
  }
});

test("each kind of step takes its drawing, and a step with none the wrench", async () => {
  const { module } = await runnerImport<{
    KindIcon: FunctionComponent<{ kind?: string }>;
  }>(join(FILE, "..", "rows", "kind-icon.tsx"), { configFile: false, logLevel: "silent" });
  for (const [kind, shape] of [
    ["shell", "terminal"],
    ["read", "page"],
    ["write", "pencil"],
    ["skill", "book"],
    ["agent", "robot"],
    ["message", "bubble"],
    [undefined, "wrench"],
  ] as const) {
    const markup = renderToStaticMarkup(createElement(module.KindIcon, kind ? { kind } : {}));
    assert.ok(markup.includes(d(KINDS[shape] as string)), `${kind}: ${shape}`);
    assert.ok(markup.includes(`data-kind="${kind ?? "tool"}"`), `${kind}`);
    assert.ok(markup.includes('class="pd-call-mark"'), `${kind}`);
  }
});

test("every export is in the table", () => {
  const listed = new Set([
    ...TABLE.map((row) => row.name),
    ...["SideChevron", "Format", "Bold", "Italic", "Strike", "Paragraph", "CodeBlock"],
  ]);
  assert.deepEqual(Object.keys(icons).sort(), [...listed].sort());
});

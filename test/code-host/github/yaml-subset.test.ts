/**
 * The reader of a subset of YAML (issue templates design 3, "Parsed where, and with what"): what it
 * reads is checked against the values Ruby's Psych gives for the same text, since GitHub reads a
 * template as YAML 1.1 the way Psych resolves it (scalar resolution: `lib/psych/scalar_scanner.rb`
 * at commit b374869c of 2026-07-02, read 2026-12-05; the expected values were also run through
 * `YAML.safe_load` on Psych 3.1.0, which differs from that file only in the integer pattern), what
 * it refuses is a table, and the limits are the design's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readFrontMatter,
  readYaml,
  type Yaml,
  YamlNumber,
} from "../../../src/code-host/github/yaml-subset.ts";
import { BUG_FORM, CONFIG, FEATURE_FORM } from "../../support/issue-templates.ts";

/** The value of every number, as Psych gives it; `numbers` below checks the text each one keeps. */
const valuesOf = (yaml: Yaml | undefined): unknown =>
  yaml instanceof YamlNumber
    ? yaml.value
    : Array.isArray(yaml)
      ? yaml.map(valuesOf)
      : typeof yaml === "object" && yaml !== null
        ? Object.fromEntries(Object.entries(yaml).map(([key, item]) => [key, valuesOf(item)]))
        : yaml;
const read = (text: string) => valuesOf(readYaml(text));

test("an issue form of the shape GitHub documents reads to its maps and sequences", () => {
  const form = read(BUG_FORM) as Record<string, unknown>;
  assert.equal(form.name, "Bug report");
  assert.deepEqual(form.labels, ["bug"]);
  const body = form.body as Record<string, unknown>[];
  const attributes = (index: number) => (body[index]?.attributes ?? {}) as Record<string, unknown>;
  assert.deepEqual(
    body.map((element) => element.type),
    ["markdown", "input", "input", "textarea", "textarea", "textarea", "checkboxes"],
  );
  assert.deepEqual(body[1], {
    type: "input",
    id: "version",
    attributes: {
      label: "Version or commit",
      description: "The output of `tool --version`, or the commit you installed from.",
      placeholder: "1.2.3, or 79fc27b",
    },
    validations: { required: true },
  });
  assert.deepEqual(
    attributes(0).value,
    [
      "This repository is public. Leave out tokens and real ids,",
      "paths from your machine: replace them with placeholders.",
      "",
    ].join("\n"),
  );
  assert.deepEqual(attributes(3).placeholder, "1. `run it`\n2. A file attached\n");
  assert.deepEqual(body[6]?.attributes, {
    label: "Before you submit",
    options: [{ label: "This issue holds no token, real id or personal path.", required: true }],
  });
});

test("the second form and the config read", () => {
  const feature = read(FEATURE_FORM) as Record<string, unknown>;
  assert.equal(feature.name, "Feature request");
  assert.deepEqual(feature.labels, ["enhancement", "Help Wanted"]);
  const config = read(CONFIG) as Record<string, unknown>;
  assert.equal(config.blank_issues_enabled, false);
  assert.deepEqual(config.contact_links, [
    {
      name: "Report a security vulnerability",
      url: "https://example.com/security/advisories/new",
      about: "Privately, never in a public issue (see SECURITY.md).",
    },
  ]);
});

// Each text and the value Psych gives it.
const READS: [string, string, unknown][] = [
  ["a plain scalar", "a: hello world", { a: "hello world" }],
  ["a plain scalar with a comment", "a: hello # not this\nb: 1 #x", { a: "hello", b: 1 }],
  ["a hash inside a plain scalar is text", "a: c#d", { a: "c#d" }],
  ["a comment line, a blank line", "# top\n\na: 1\n  # mid\n\nb: 2\n", { a: 1, b: 2 }],
  ["the booleans", "a: true\nb: False\nc: TRUE", { a: true, b: false, c: true }],
  ["null, empty and tilde", "a:\nb: null\nc: ~", { a: null, b: null, c: null }],
  ["double quotes and their escapes", 'a: "x\\ty\\n\\"q\\" \\u00e9 \\\\"', { a: 'x\ty\n"q" é \\' }],
  [
    "single quotes and a doubled quote",
    "a: 'it''s # not a comment'",
    { a: "it's # not a comment" },
  ],
  ["a quoted number is text", "a: \"12\"\nb: 'true'", { a: "12", b: "true" }],
  ["a quoted scalar followed by a comment", 'a: "x" # c', { a: "x" }],
  [
    "a colon without a space is text",
    "a: http://x.example/p?q=1:2",
    { a: "http://x.example/p?q=1:2" },
  ],
  [
    "a flow sequence of scalars",
    "a: [\"bug\", feature, 'x, y', 3]\nb: []\nc: [a, b,]",
    { a: ["bug", "feature", "x, y", 3], b: [], c: ["a", "b"] },
  ],
  ["a block sequence", 'a:\n  - 1\n  - two\n  - "3"\nb: 1', { a: [1, "two", "3"], b: 1 }],
  [
    "a block sequence at the key's indentation",
    "a:\n- bug\n- help wanted\nb: x",
    { a: ["bug", "help wanted"], b: "x" },
  ],
  ["a map in a sequence", "a:\n  - x: 1\n    y: 2\n  - x: 3", { a: [{ x: 1, y: 2 }, { x: 3 }] }],
  ["a map under a dash on its own line", "a:\n  -\n    x: 1\n  - y", { a: [{ x: 1 }, "y"] }],
  [
    "a sequence in a map in a sequence at the key's indentation",
    "a:\n  - k:\n    - 1\n    - 2\n    m: 3",
    { a: [{ k: [1, 2], m: 3 }] },
  ],
  ["an empty item", "a:\n  -\n  - x", { a: [null, "x"] }],
  [
    "a literal block, clipped",
    "a: |\n  one\n   two\n\n  three\n\nb: 1",
    { a: "one\n two\n\nthree\n", b: 1 },
  ],
  [
    "a literal block, stripped and kept",
    "a: |-\n  x\n\nb: |+\n  y\n\n\nc: 1",
    { a: "x", b: "y\n\n\n", c: 1 },
  ],
  [
    "a folded block",
    "a: >\n  one\n  two\n\n  three\n   more\n  four\n",
    { a: "one two\nthree\n more\nfour\n" },
  ],
  [
    "a block scalar holds comments and dashes",
    "a: |\n  # not a comment\n  - not a dash\n  ---\nb: 1",
    { a: "# not a comment\n- not a dash\n---\n", b: 1 },
  ],
  ["a block scalar in a sequence", "a:\n  - |\n    x\n  - y", { a: ["x\n", "y"] }],
  [
    "a block scalar in a map in a sequence",
    "a:\n  - k: |\n      x\n      y\n    m: 1",
    { a: [{ k: "x\ny\n", m: 1 }] },
  ],
  ["an empty block scalar", "a: |\nb: 1", { a: "", b: 1 }],
  ["a single leading ---", "---\na: 1\n", { a: 1 }],
  ["a single closing ...", "---\na: 1\n...\n", { a: 1 }],
  ["CRLF and a byte order mark", "\ufeffa: 1\r\nb:\r\n  - x\r\n", { a: 1, b: ["x"] }],
  ["a key that is a number or has spaces", "1: a\nsome key: b", { 1: "a", "some key": "b" }],
  ["a document with only comments", "# nothing\n", null],
  ["an empty document", "", null],
  ["a bare scalar document", "hello", "hello"],
];
for (const [name, text, expected] of READS) {
  test(`reads: ${name}`, () => {
    assert.deepEqual(read(text), expected);
  });
}

// Syntax the reader does not read is a refusal, never a wrong value (design 1, cases accepted).
const REFUSED: [string, string][] = [
  ["an anchor", "a: &x 1\nb: 2"],
  ["an alias", "a: &x 1\nb: *x"],
  ["a tag", "a: !!str 1"],
  ["a flow map", "a: {b: 1}"],
  ["a flow map in a sequence", "a:\n  - {b: 1}"],
  ["a nested flow sequence", "a: [[1], 2]"],
  ["a flow sequence over two lines", "a: [1,\n  2]"],
  ["a multi-line plain scalar", "a: one\n  two"],
  ["a multi-line double quoted scalar", 'a: "one\n  two"'],
  ["a multi-line single quoted scalar", "a: 'one\n  two'"],
  ["an unterminated quote", 'a: "one'],
  ["text after a closing quote", 'a: "one" two'],
  ["a second document", "a: 1\n---\nb: 2"],
  ["a document end marker with a document after it", "a: 1\n...\nb: 2\n"],
  ["a tab in the indentation", "a:\n\t- b"],
  ["an indentation indicator", "a: |2\n    x"],
  ["a quoted key", '"a": 1'],
  ["a complex key", "? a\n: b"],
  ["a colon inside a plain value", "a: b: c"],
  ["an unknown escape", 'a: "\\q"'],
  ["a key named __proto__", "__proto__: 1"],
  ["a line that is no key or item", "a: 1\njust text"],
  ["an over-indented line", "a: 1\n    b: 2"],
  ["a dash where a key is due", "a: 1\n- b"],
  ["a nested dash on one line", "a:\n  - - b"],
  ["a reserved indicator", "a: @b"],
  ["a percent directive", "%YAML 1.2\n---\na: 1"],
  ["a document that is a scalar and then more", "hello\nworld: 1"],
];
for (const [name, text] of REFUSED) {
  test(`refuses: ${name}`, () => {
    assert.equal(read(text), undefined);
  });
}

test("depth and size are capped: 17 levels refuse, 16 read, and over 64 KiB refuses", () => {
  const nest = (levels: number) =>
    `${Array.from({ length: levels }, (_, i) => `${"  ".repeat(i)}k:`).join("\n")} 1`;
  assert.notEqual(read(nest(16)), undefined);
  assert.equal(read(nest(17)), undefined);
  assert.notEqual(read(`a: ${"x".repeat(64 * 1024 - 10)}`), undefined);
  assert.equal(read(`a: ${"x".repeat(64 * 1024)}`), undefined);
});

test("front matter: the YAML between the first two --- lines and the text after them", () => {
  const text =
    "---\nname: Bug\nabout: Something broke\nlabels: bug, help wanted\n---\n\n## What happened\n\ntext\n";
  assert.deepEqual(readFrontMatter(text), {
    data: { name: "Bug", about: "Something broke", labels: "bug, help wanted" },
    body: "## What happened\n\ntext\n",
  });
  assert.deepEqual(readFrontMatter("---\r\nname: Bug\r\n---\r\nbody"), {
    data: { name: "Bug" },
    body: "body",
  });
  assert.deepEqual(readFrontMatter("---\nname: Bug\n---"), { data: { name: "Bug" }, body: "" });
});

test("front matter: none, unclosed, or unreadable YAML is a refusal", () => {
  assert.equal(readFrontMatter("name: Bug\nno front matter"), undefined);
  assert.equal(readFrontMatter("---\nname: Bug\nnever closed"), undefined);
  assert.equal(readFrontMatter("---\nname: &x Bug\n---\nbody"), undefined);
  assert.equal(readFrontMatter("---\n---\nbody")?.data, null);
});

test("a line of 60,000 spaces or colons takes a linear time (a backtracking key pattern took 5 s on spaces)", () => {
  for (const text of [
    `a${" ".repeat(60_000)}x`,
    `a${":".repeat(60_000)}`,
    `- ${" ".repeat(60_000)}x: 1`,
  ]) {
    const started = performance.now();
    read(text);
    assert.ok(performance.now() - started < 1000, text.slice(0, 5));
  }
});

test("a 64 KiB key line reads in a linear time (the entry pattern backtracked; 3 to 6 s on this line)", () => {
  const started = performance.now();
  read(`a${" ".repeat(65_000)}b: c`);
  assert.ok(performance.now() - started < 500);
});

test("U+2028 and U+2029 inside a value never cut it (Psych refuses the file, a cut would drop the tail silently)", () => {
  for (const separator of ["\u2028", "\u2029"]) {
    const value = read(`label: shown${separator}hidden tail\n`) as { label?: string } | undefined;
    assert.ok(
      value === undefined || value.label === `shown${separator}hidden tail`,
      JSON.stringify(value),
    );
  }
});

// What Psych (Ruby 3.1, libyaml) gives for the same text; checked with YAML.safe_load.
const BLOCKS: [string, string, unknown][] = [
  ["a space-only line deeper than a folded block's indent", "v: >\n  a\n    \n  b\n", "a\n  \nb\n"],
  ["the same in a literal block", "v: |\n  a\n    \n  b\n", "a\n  \nb\n"],
  ["a space-only line as deep as the indent is an empty line", "v: |\n  a\n  \n  b\n", "a\n\nb\n"],
  ["a space-only line less deep than the indent", "v: |\n    a\n  \n    b\n", "a\n\nb\n"],
  ["a deep space-only last line, clipped", "v: |\n  a\n    \nb: 1\n", "a\n  \n"],
  ["a deep space-only last line, stripped", "v: |-\n  a\n    \nb: 1\n", "a\n  "],
  ["a deep space-only last line, kept", "v: |+\n  a\n    \nb: 1\n", "a\n  \n"],
  ["a leading blank line as deep as the indent", "v: |\n  \n  a\n", "\na\n"],
  ["only blank lines", "v: |\n    \nb: 1\n", ""],
];
for (const [name, text, expected] of BLOCKS) {
  test(`block scalar: ${name}`, () => {
    const value = read(text) as { v?: unknown } | undefined;
    assert.equal(value?.v, expected);
  });
}

test("block scalar: a leading blank line deeper than the first text line refuses (Psych: syntax error)", () => {
  assert.equal(read("v: |\n    \n  a\n"), undefined);
  assert.equal(read("v: >\n    \n  a\n"), undefined);
});

const FLOW_REFUSED: [string, string][] = [
  ["an item that starts with #", "a: [#x, b]"],
  ["an item that starts with a dash and a space", "a: [- x, b]"],
  ["an item that starts with ?", "a: [? x, b]"],
  ["an item that starts with ? and no space (Psych: a map)", "a: [?x, b]"],
  ["an item that starts with a comma", "a: [, b]"],
  ["a closing bracket after the sequence", "a: [a, ]]"],
  ["an item that starts with }", "a: [}x]"],
  ["an item that ends with a colon", "a: [x:, b]"],
  ["an item that starts with a colon", "a: [:x]"],
  ["an item that is a pair", "a: [x: y]"],
  ["a plain value that starts with a comma", "a: ,x"],
  ["a plain value that starts with ]", "a: ]x"],
  ["a plain value that starts with }", "a: }x"],
  ["a plain value that starts with ? and a space", "a: ? x"],
];
for (const [name, text] of FLOW_REFUSED) {
  test(`refuses: ${name}`, () => {
    assert.equal(read(text), undefined);
  });
}

test("a flow item may start with a dash that no space follows, or hold a hash that no space precedes", () => {
  assert.deepEqual(read("a: [-x, d#e]"), { a: ["-x", "d#e"] });
});

test("only a space or a tab is white space: a no-break space is text (Psych keeps it)", () => {
  assert.deepEqual(read("k: a\u00a0#b\n"), { k: "a\u00a0#b" });
  assert.deepEqual(read("k: a\u00a0\n"), { k: "a\u00a0" });
  assert.equal(read("k:\u00a0v\n"), "k:\u00a0v", "no space after the colon: no entry");
  assert.deepEqual(read("k: a\u2003#b\n"), { k: "a\u2003#b" });
  assert.deepEqual(read("k: a \u00a0 #b\n"), { k: "a \u00a0" });
  assert.deepEqual(read("v: |\n  a\n  \u00a0\n  b\n"), { v: "a\n\u00a0\nb\n" });
});

test("refuses: a merge key", () => {
  assert.equal(read("<<:\n  a: b\nc: d\n"), undefined);
  assert.equal(read("a:\n  <<: 1\n"), undefined);
  assert.equal(read("<<: 1\n"), undefined);
  assert.deepEqual(read("a: <<\nb: x<<y"), { a: "<<", b: "x<<y" });
});

test("a surrogate code point in an escape refuses; the code points around the range read", () => {
  for (const code of [
    "\\ud800",
    "\\udbff",
    "\\udc00",
    "\\udfff",
    "\\U0000d800",
    "\\ud83d\\ude00",
  ]) {
    assert.equal(read(`a: "${code}"`), undefined, code);
  }
  assert.deepEqual(read('a: "\\ud7ff\\ue000\\U0001f600\\xe9"'), { a: "\ud7ff\ue000\u{1F600}é" });
});

test("a --- indented on the first line is no document marker", () => {
  assert.equal(read("  ---\na: 1\n"), undefined);
  assert.equal(read(" ---\n a: 1\n"), undefined);
  assert.deepEqual(read("--- \na: 1\n"), { a: 1 });
});

const NEXT_LINE: [string, string, unknown][] = [
  ["a plain scalar", "a:\n  b\n", { a: "b" }],
  ["a plain scalar with a comment", "a:\n  b # c\n", { a: "b" }],
  ["a quoted scalar", 'a:\n  "b: c"\n', { a: "b: c" }],
  ["a flow sequence", "a:\n  [x, y]\n", { a: ["x", "y"] }],
  ["a plain scalar, then the next key", "a:\n  b\nc: d\n", { a: "b", c: "d" }],
  ["a plain scalar in a nested map", "a:\n  b:\n    c\n", { a: { b: "c" } }],
  ["a plain scalar after a dash", "-\n  x\n", ["x"]],
  ["a plain scalar after a dash, then an item", "-\n  x\n- y\n", ["x", "y"]],
  ["a plain scalar in a map in a sequence", "a:\n  - b:\n      c\n", { a: [{ b: "c" }] }],
  ["a map still reads as a map", "a:\n  b: c\n", { a: { b: "c" } }],
];
for (const [name, text, expected] of NEXT_LINE) {
  test(`reads: a scalar on the line after its key or dash: ${name}`, () => {
    assert.deepEqual(read(text), expected);
  });
}

const NEXT_LINE_REFUSED: [string, string][] = [
  ["two lines", "a:\n  b\n  c\n"],
  ["a second, deeper line", "a:\n  b\n    c\n"],
  ["two lines after a dash", "-\n  x\n  y\n"],
  ["a block scalar header", "a:\n  |\n  x\n"],
  ["a scalar at the key's own indentation", "a:\nb\n"],
  ["an unterminated quote", 'a:\n  "b\n'],
];
for (const [name, text] of NEXT_LINE_REFUSED) {
  test(`refuses: a scalar on the line after its key: ${name}`, () => {
    assert.equal(read(text), undefined);
  });
}

// A plain scalar and what Psych makes of it (`YAML.safe_load("v: <text>")`): YAML 1.1, so `yes`
// is a Boolean and `012` is octal. `y` and `n` are text in Psych, though GitHub forbids them as keys.
const SCALARS: [string, unknown][] = [
  ...["yes", "Yes", "YES", "on", "On", "ON", "true", "True", "TRUE", "tRuE"].map(
    (text): [string, unknown] => [text, true],
  ),
  ...["no", "No", "NO", "off", "Off", "OFF", "false", "False", "FALSE"].map(
    (text): [string, unknown] => [text, false],
  ),
  ...["~", "null", "Null", "NULL", "nUll"].map((text): [string, unknown] => [text, null]),
  ["ON ", true],
  ["falſe", false], // Ruby's case-insensitive match takes the long s for s, and ff for the ligature
  ["oﬀ", false],
  ["y", "y"],
  ["Y", "Y"],
  ["n", "n"],
  ["N", "N"],
  ["nil", "nil"],
  ["Nul", "Nul"],
  ["nope", "nope"],
  ["onn", "onn"],
  ["yes please", "yes please"],
  ["été", "été"],
  ["12", 12],
  ["-3", -3],
  ["+4", 4],
  ["0", 0],
  ["-0", 0],
  ["+0", 0],
  ["007", 7],
  ["012", 10],
  ["00", 0],
  ["0_7", 7],
  ["-007", -7],
  ["0x1f", 31],
  ["-0x1f", -31],
  ["+0x1f", 31],
  ["0x_1f", 31],
  ["0b101", 5],
  ["0b1_1", 3],
  ["0b1,1", 3],
  ["1_000", 1000],
  ["1,000", 1000],
  ["1__0", "1__0"], // Psych 3.1 reads 10; the file read allows one underscore between digits
  ["08", "08"],
  ["09", "09"],
  ["0o17", "0o17"],
  ["0X1F", "0X1F"],
  ["0b2", "0b2"],
  ["0b", "0b"],
  ["0x", "0x"],
  ["_1", "_1"],
  ["1_", "1_"],
  ["1.5", 1.5],
  ["12.10", 12.1],
  ["12.2", 12.2],
  ["-.5", -0.5],
  ["+.5", 0.5],
  [".5", 0.5],
  ["5.", 5],
  ["1.5e+3", 1500],
  ["1.5E+03", 1500],
  ["1,5.25", 15.25],
  ["1_0.5", 10.5],
  ["10.0", 10],
  [".inf", Number.POSITIVE_INFINITY],
  [".Inf", Number.POSITIVE_INFINITY],
  ["+.inf", Number.POSITIVE_INFINITY],
  ["-.inf", Number.NEGATIVE_INFINITY],
  [".nan", Number.NaN],
  ["1e3", "1e3"],
  ["1.5e3", "1.5e3"],
  ["1.e3", "1.e3"],
  ["1.2.3", "1.2.3"],
  ["1..2", "1..2"],
  ["0.5.", "0.5."],
  ["v1.2", "v1.2"],
  [".", "."],
  ["+.", "+."],
  ["-.", "-."],
  ["+", "+"],
  ["inf", "inf"],
  ["1 2", "1 2"],
  ["12:60", "12:60"],
  ["2024-13-45", "2024-13-45"],
];
for (const [text, expected] of SCALARS) {
  test(`resolves: ${JSON.stringify(text)} as Psych does`, () => {
    assert.deepEqual(read(`v: ${text}\n`), { v: expected });
    assert.deepEqual(read(`- ${text}\n`), [expected]);
    if (!text.includes(",")) assert.deepEqual(read(`v: [${text}]\n`), { v: [expected] });
  });
}

test("a number keeps the text it was written with, not a reformatted value", () => {
  const texts = ["12.10", "12.2", "007", "0x1f", "1,000", "1_000", "+4", "5.", ".5", "-0", ".inf"];
  for (const text of texts) {
    const value = readYaml(`v: ${text}\n`) as { v: YamlNumber };
    assert.ok(value.v instanceof YamlNumber, text);
    assert.equal(value.v.text, text);
  }
  assert.equal((readYaml("v: 12.10 # c\n") as { v: YamlNumber }).v.text, "12.10");
  assert.equal((readYaml("v: [12.10, 3.0]\n") as { v: YamlNumber[] }).v[1]?.text, "3.0");
});

test("quoted and block scalars are text, never resolved", () => {
  assert.deepEqual(read('a: "yes"\nb: \'12\'\nc: "~"\nd: "0x1f"\ne: [\'on\', "1.50"]'), {
    a: "yes",
    b: "12",
    c: "~",
    d: "0x1f",
    e: ["on", "1.50"],
  });
  assert.deepEqual(read("a: |\n  yes\nb: >-\n  12\n"), { a: "yes\n", b: "12" });
});

// Psych turns these into a Time, a Date or a Symbol (`safe_load` refuses them), a base 60 number,
// or raises: the reader keeps no object and no source text that is not the value, so it refuses.
const OBJECT_SCALARS = [
  "2024-01-01",
  "2024-02-31",
  "2024-01-01 10:00:00",
  "2024-1-1T10:00:00.5Z",
  "2024-01-01 10:00:00 +01:00",
  ":sym",
  "12:30",
  "1:30:45",
  "-1:30",
  "1:30.5",
  ".e+3",
];
for (const text of OBJECT_SCALARS) {
  test(`refuses: the scalar ${JSON.stringify(text)}, which Psych does not read as text or a plain number`, () => {
    assert.equal(readYaml(`v: ${text}\n`), undefined);
    assert.equal(readYaml(`v: [${text}]\n`.replace("[:sym]", "[:sym, x]")), undefined);
  });
}

test("a Boolean or a null scalar where the document is only that", () => {
  assert.equal(read("yes"), true);
  assert.equal(read("12.10"), 12.1);
  assert.equal(read("~"), null);
});

test("a long run of digits, commas or underscores takes a linear time", () => {
  for (const text of [
    `v: ${"1,".repeat(30_000)}x`,
    `v: ${"1_".repeat(30_000)}x`,
    `v: 1${"0".repeat(60_000)}.x`,
    `v: ${"0b1".repeat(20_000)}`,
    `v: 1:${"0".repeat(60_000)}x`,
    `v: ${" ".repeat(30_000)}x`,
  ]) {
    const started = performance.now();
    readYaml(text);
    assert.ok(performance.now() - started < 1000, text.slice(0, 12));
  }
});

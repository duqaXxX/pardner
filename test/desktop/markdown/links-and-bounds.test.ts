/**
 * The link filter, the delimiter-row pre-scan and the numeric columns of `MarkdownBlocksTests.swift`,
 * each test named after its Swift counterpart. The same cases through the whole parser are in
 * `blocks.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isKept } from "../../../desktop/pages/shared/markdown/links.ts";
import { hasWideDelimiterRow } from "../../../desktop/pages/shared/markdown/prescan.ts";
import { type Inline, isNumeric, type Table } from "../../../desktop/pages/shared/markdown/tree.ts";
import { linear } from "../../support/linear-time.ts";

test("testHostsThatAreNotDomainNamesAreRefused", () => {
  const refused = [
    "http://127.0.0.1/",
    "http://0x7f.0x1/",
    "http://1.0xa/",
    "http://127.0.0.0x1/",
    "http://0x7f.1/",
    "http://3232235521/",
    "http://foo.localhost/",
    "http://localhost/",
    "http://example.com./",
    "http://u@example.com/",
    "http://u:p@example.com/",
    "http://127。0。0。1/",
    "http://１２７.０.０.１/",
    "http://𝟏𝟐𝟕.0.0.1/",
    "http://%30x1.0x1/",
    "http://0x1%2E/",
    "http://[::1]/",
    "http://example/",
    "http://a..com/",
    "http://example.c/",
    "ftp://example.com/",
    "mailto:a@example.com",
  ];
  for (const url of refused) assert.equal(isKept(url), false, url);
});

test("testHostsThatAreDomainNamesAreKept", () => {
  const accepted = [
    "https://example.com",
    "HTTPS://Example.COM/a?b#c",
    "http://127.0.0.1%2Ecom/",
    "http://xn--bcher-kva.de/",
    "http://a-b.example.org:8080/x",
    "http://bücher.de/",
  ];
  for (const url of accepted) assert.equal(isKept(url), true, url);
});

// Probed on macOS 27.2.1, Swift 6.4.2: Foundation's `URL(string:)` gives an IDN host as punycode, so its ASCII
// host test keeps a CJK or Cyrillic host (the finding of P2a-1's review that Swift drew it as text is not
// reproduced) and the test above has always required `http://bücher.de/`. The port keeps the host as written
// in ASCII form, as Swift does.
test("an IDN host is kept as its punycode, as Swift's host test does", () => {
  for (const url of [
    "http://пример.рф/",
    "http://аpple.com/",
    "http://例え.jp/",
    "http://bücher.de/",
  ]) {
    assert.equal(isKept(url), true, url);
  }
  assert.equal(new URL("http://例え.jp/").hostname, "xn--r8jz45g.jp");
});

// The same spellings through `URL(string:)` of Foundation give no host, no URL, or a user: Swift refused them.
// The URL standard reads each as a host, and a link list keeps the written address, so another reader of it
// (the main process's check, the system's opener) could read a different host.
test("an address the URL standard reads more kindly than Foundation is refused", () => {
  const refused = [
    "http:example.com",
    "http:/example.com",
    "http:///example.com",
    "http:\\\\example.com",
    "http:\\example.com",
    "https:example.com/x",
    "http://a.com\\@evil.com",
    "http://a.com\\x",
    " http://example.com",
    "http://example.com ",
    "http://exa\tmple.com/",
    "http://example.com/\n",
  ];
  for (const url of refused) assert.equal(isKept(url), false, JSON.stringify(url));
  for (const url of ["http://example.com/a b", "HTTP://EXAMPLE.COM", "https://example.com/é"]) {
    assert.equal(isKept(url), true, url);
  }
});

// Probed on macOS 27.2.1, Swift 6.4.2 (2026-12-07): Foundation's `URL(string:)` and a Markdown link both percent-encode each
// of these in the path (`%01`, `%00`, `%7F`, `%C2%85`, `%E2%80%A8`, `%C2%A0`), keep the host `a.com` and no user, and Swift's
// `isKept` kept them. They stay kept, in the middle of an address and last (the URL standard strips only a C0 control or a
// space at the end, so no reader takes a different address).
test("a control, a DEL, a next-line, a line separator or a no-break space in the path is kept as Foundation keeps it", () => {
  for (const code of [0x00, 0x01, 0x1f, 0x7f, 0x85, 0xa0, 0x2028, 0x2029, 0x3000, 0x200b]) {
    const text = String.fromCodePoint(code);
    const middle = `http://a.com/x${text}y`;
    assert.equal(isKept(middle), true, JSON.stringify(middle));
    if (code >= 0x7f) assert.equal(isKept(`http://a.com/${text}`), true, JSON.stringify(text));
  }
});

// Foundation gives the user `""` (not nil) to each of these, and Swift refused them as it refused any user;
// the URL standard gives the user `""` too and has no way to tell it from none.
test("an empty user part is refused, as Foundation's user is not nil", () => {
  for (const url of [
    "http://@a.com/",
    "http://:@a.com/",
    "https://@a.com",
    "HTTP://@A.COM/",
    "http://@@a.com/",
    "http://a.com:@/",
  ]) {
    assert.equal(isKept(url), false, url);
  }
  // An `@` after the authority is a path, a query or a fragment.
  for (const url of [
    "http://a.com/@x",
    "http://a.com?@x",
    "http://a.com#@x",
    "http://a.com/?u=a@b",
  ]) {
    assert.equal(isKept(url), true, url);
  }
});

test("an address the URL standard cannot read is no link", () => {
  for (const url of [
    "",
    "foo",
    "//example.com/",
    "http://",
    "http://exa mple.com/",
    "https://:80/",
  ]) {
    assert.equal(isKept(url), false, JSON.stringify(url));
  }
});

const WIDE = `|${" - |".repeat(21)}`;
const OK = `|${" - |".repeat(20)}`;

test("testAWideDelimiterRowIsRefusedWhereverItStands", () => {
  assert.equal(hasWideDelimiterRow(`a\n${WIDE}\nb`), true);
  assert.equal(hasWideDelimiterRow(`> ${WIDE}`), true);
  assert.equal(hasWideDelimiterRow(`>>\t> ${WIDE}`), true);
  assert.equal(hasWideDelimiterRow(`a\r${WIDE}\rb`), true);
  assert.equal(hasWideDelimiterRow(`a\r\n${WIDE}\r\nb`), true);
  assert.equal(hasWideDelimiterRow(`a\n${OK}\nb`), false);
});

test("testAFormFeedAndAVerticalTabAreSpacesOfADelimiterRow", () => {
  assert.equal(hasWideDelimiterRow(`${WIDE}\u{0C}`), true);
  assert.equal(hasWideDelimiterRow(`\u{0B}${WIDE}\u{0B}`), true);
  assert.equal(hasWideDelimiterRow(`|${"-\u{0B}|".repeat(21)}`), true);
  assert.equal(hasWideDelimiterRow(`|${"-|".repeat(999)}\u{0C}`), true);
});

test("testCellsAreCountedAsGFMCountsThem", () => {
  // Without outer pipes the cells are the pieces between pipes: 21 of them.
  assert.equal(hasWideDelimiterRow(Array(21).fill("-").join("|")), true);
  assert.equal(hasWideDelimiterRow(Array(20).fill("-").join("|")), false);
  // A line with no `-` or no `|` is no delimiter row.
  assert.equal(hasWideDelimiterRow("|".repeat(40)), false);
  assert.equal(hasWideDelimiterRow("-".repeat(40)), false);
});

const cell = (text: string): Inline[] => (text === "" ? [] : [{ text }]);

function grid(rows: string[][]): Table {
  return { columns: rows[0]?.length ?? 0, rows: rows.map((row) => row.map(cell)) };
}

test("testAColumnOfNumbersAndSizesIsNumericWhateverItsHeaderSays", () => {
  const table = grid([
    ["Name", "Weight", "Count", "Share"],
    ["a", "100 B", "1,204", "12.5%"],
    ["b", "2.4 MB", "-3", "7%"],
    ["c", "\u{2014}", "+8", "100 %"],
  ]);
  assert.deepEqual(
    [0, 1, 2, 3].map((column) => isNumeric(table, column)),
    [false, true, true, true],
  );
});

test("testAColumnWithAnyWordInItsBodyIsNotNumeric", () => {
  const table = grid([
    ["Size", "Version", "Note"],
    ["10", "v1.2", "3 files"],
    ["n/a text", "2", "-"],
  ]);
  assert.deepEqual(
    [0, 1, 2].map((column) => isNumeric(table, column)),
    [false, false, false],
  );
});

test("testAColumnOfPlaceholdersAloneIsNotNumeric", () => {
  assert.equal(
    isNumeric(grid([["x"], ["\u{2014}"], [""]]), 0),
    false,
    "there is no number to align",
  );
  assert.equal(isNumeric(grid([["x"]]), 0), false, "a header alone has no body");
});

test("a column of a cell of 100,000 spaces or digits is judged in linear time", () => {
  linear(
    (size) => size,
    (size) => {
      assert.equal(isNumeric(grid([["x"], [`${" ".repeat(size)}z`]]), 0), false);
      assert.equal(isNumeric(grid([["x"], [`1${"1".repeat(size)}zzzz`]]), 0), false);
      assert.equal(isNumeric(grid([["x"], [`${" ".repeat(size)}12${" ".repeat(size)}`]]), 0), true);
    },
    100_000,
  );
});

test("the pre-scan reads a 1 MB text of delimiter-looking lines in linear time", () => {
  linear(
    (size) => size,
    (size) => {
      assert.equal(hasWideDelimiterRow("|-|-\n".repeat(size / 5)), false);
      assert.equal(hasWideDelimiterRow(`${"|-".repeat(size / 2)}`), true);
      assert.equal(hasWideDelimiterRow(`${" ".repeat(size)}x`), false);
      assert.equal(hasWideDelimiterRow("\r".repeat(size)), false);
    },
  );
});

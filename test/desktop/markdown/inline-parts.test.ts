/**
 * The parts the inline parser reads with: the character classes, the character references, the bare-URL
 * autolinks and the `<` constructs. Each value is what Foundation gave on macOS 27.2.1 (Swift 6.4.2, 2026-12-07)
 * for the same text; the whole is checked against Foundation in `inline-structure.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { autolinkReader } from "../../../desktop/pages/shared/markdown/autolinks.ts";
import { isPunctuation, isSpace } from "../../../desktop/pages/shared/markdown/char-classes.ts";
import { entityText } from "../../../desktop/pages/shared/markdown/entities.ts";
import { pointyReader } from "../../../desktop/pages/shared/markdown/raw-html.ts";

const classOf = (cp: number) =>
  isPunctuation(cp) ? "punctuation" : isSpace(cp) ? "space" : "other";

test("ASCII punctuation is punctuation except the tilde, which is not a flanking mark", () => {
  for (const ch of "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}")
    assert.equal(classOf(ch.charCodeAt(0)), "punctuation", ch);
  assert.equal(classOf(0x7e), "other");
  assert.equal(classOf(0x7f), "other");
});

test("Unicode punctuation and spaces are Foundation's: a symbol is neither, a no-break space is a space", () => {
  for (const cp of [0xa1, 0xab, 0xb7, 0xbb, 0x2014, 0x2018, 0x201c, 0x3001, 0x3002, 0xff01])
    assert.equal(classOf(cp), "punctuation", cp.toString(16));
  for (const cp of [0xa0, 0x1680, 0x2000, 0x2003, 0x202f, 0x205f, 0x3000, 0xc, 0x20])
    assert.equal(classOf(cp), "space", cp.toString(16));
  for (const cp of [0xa2, 0xa9, 0xd7, 0x20ac, 0xff0b, 0x200b, 0x2028, 0x85, 0xb, 0x1f600, 0x61])
    assert.equal(classOf(cp), "other", cp.toString(16));
});

test("a character reference is its text, and a name that Foundation does not read is nothing", () => {
  assert.equal(entityText("amp"), "&");
  assert.equal(entityText("copy"), "©");
  assert.equal(entityText("nbsp"), " ");
  assert.equal(entityText("HilbertSpace"), "ℋ");
  assert.equal(entityText("ngE"), "≧̸");
  assert.equal(entityText("Dcaron"), "Ď");
  assert.equal(entityText("bogus"), undefined);
  assert.equal(entityText(""), undefined);
  assert.equal(entityText("amp;"), undefined);
});

const autolinkAt = (text: string, at: number) => autolinkReader(text)(at);

test("a bare URL ends before the punctuation, the unbalanced parenthesis and a trailing reference", () => {
  assert.deepEqual(autolinkAt("see http://x.com/a. ok", 8), {
    start: 4,
    end: 18,
    url: "http://x.com/a",
  });
  assert.deepEqual(autolinkAt("see http://x.com/a(b)). ok", 8), {
    start: 4,
    end: 21,
    url: "http://x.com/a(b)",
  });
  assert.deepEqual(autolinkAt("see http://x.com/a&amp;", 8), {
    start: 4,
    end: 18,
    url: "http://x.com/a",
  });
  assert.deepEqual(autolinkAt("see http://x.com/a<b", 8), {
    start: 4,
    end: 18,
    url: "http://x.com/a",
  });
  assert.deepEqual(autolinkAt("see (http://x.com/a)", 9), {
    start: 5,
    end: 19,
    url: "http://x.com/a",
  });
  assert.deepEqual(autolinkAt("see http://x.com/a_b. ok", 8), {
    start: 4,
    end: 20,
    url: "http://x.com/a_b",
  });
});

test("www. gets http:// as its address, and only at a word start", () => {
  assert.deepEqual(autolinkAt("see www.x.com/a?b=c&d;", 4), {
    start: 4,
    end: 19,
    url: "http://www.x.com/a?b=c",
  });
  assert.equal(autolinkAt("awww.x.com", 1), undefined);
  // One reader asked twice in one run: the underscore that refuses the first start is before the second.
  const read = autolinkReader("_www._www.com");
  assert.equal(read(1), undefined);
  assert.deepEqual(read(6), { start: 6, end: 13, url: "http://www.com" });
});

test("a scheme is read back over its letters and must be http, https or ftp", () => {
  assert.deepEqual(autolinkAt("see ftp://a.b/c d", 7), { start: 4, end: 15, url: "ftp://a.b/c" });
  assert.deepEqual(autolinkAt("1http://a.b", 5), { start: 1, end: 11, url: "http://a.b" });
  assert.equal(autolinkAt("xhttp://a.b", 5), undefined);
  assert.equal(autolinkAt("fhttp://a.b", 5), undefined);
});

test("a domain needs a name, and an underscore in its last two labels makes it none", () => {
  assert.equal(autolinkAt("http://", 4), undefined);
  assert.equal(autolinkAt("http://.com", 4), undefined);
  assert.equal(autolinkAt("http://a.b_c/", 4), undefined);
  assert.equal(autolinkAt("www.a.b_c.d", 0), undefined);
  assert.deepEqual(autolinkAt("http://a-b.com/", 4), { start: 0, end: 15, url: "http://a-b.com/" });
});

test("a domain's first character past ASCII is read whole", () => {
  assert.deepEqual(autolinkAt("http://é.com", 4), { start: 0, end: 12, url: "http://é.com" });
});

test("`<` starts a tag, an autolink, a comment, an instruction, a declaration or CDATA, or nothing", () => {
  const at = (text: string) => pointyReader(text)(0);
  assert.deepEqual(at("<a>"), { text: "<a>", end: 3 });
  assert.deepEqual(at("</a >"), { text: "</a >", end: 5 });
  assert.deepEqual(at("<a b='c'>"), { text: "<a b='c'>", end: 9 });
  assert.deepEqual(at("<http://x.com>"), { text: "http://x.com", end: 14, url: "http://x.com" });
  assert.deepEqual(at("<a@example.com>"), {
    text: "a@example.com",
    end: 15,
    url: "mailto:a@example.com",
  });
  assert.deepEqual(at("<!-- a -->"), { text: "<!-- a -->", end: 10 });
  assert.deepEqual(at("<!--a--b-->"), { text: "<!--a--b-->", end: 11 });
  assert.deepEqual(at("<?x?>"), { text: "<?x?>", end: 5 });
  assert.deepEqual(at("<![CDATA[a]]>"), { text: "<![CDATA[a]]>", end: 13 });
  assert.deepEqual(at("<!A b>"), { text: "<!A b>", end: 6 });
  for (const text of ["<>", "<33>", "<a b='c>", "<!-->", "<a", "<!--", "<?", "< a>"])
    assert.equal(at(text), undefined, text);
});

test("a declaration or a CDATA section is read in the middle of a text, not only at its start", () => {
  const read = pointyReader("x <!A b> <![CDATA[c]]>");
  assert.deepEqual(read(2), { text: "<!A b>", end: 8 });
  assert.deepEqual(read(9), { text: "<![CDATA[c]]>", end: 22 });
});

test("after a comment that never ends, a declaration and CDATA are not read either", () => {
  const read = pointyReader("<!-- a <![CDATA[ b ]]> <!A b>");
  assert.equal(read(0), undefined);
  assert.equal(read(7), undefined);
  assert.equal(read(23), undefined);
});

test("a construct before a comment that never ends is read whatever the order of the calls", () => {
  const text = "<![CDATA[a]]> <!A b> <!-- c <![CDATA[d]]> <!E f>";
  const cdata = { text: "<![CDATA[a]]>", end: 13 };
  const declaration = { text: "<!A b>", end: 20 };
  const inOrder = pointyReader(text);
  assert.deepEqual([inOrder(0), inOrder(14), inOrder(21)], [cdata, declaration, undefined]);
  // The comment is probed first: what stands before it is read as it was in order, what stands after it is not.
  const late = pointyReader(text);
  assert.equal(late(21), undefined);
  assert.deepEqual(late(0), cdata);
  assert.deepEqual(late(14), declaration);
  assert.equal(late(28), undefined);
  assert.equal(late(42), undefined);
  assert.equal(late(21), undefined);
});

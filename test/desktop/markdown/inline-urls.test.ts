/**
 * The address of a link or an image as Foundation spells it (`foundation-url.ts`), against `fixtures/inline-urls.json`:
 * the `absoluteString` of `NSURL(string:)` for each input. The gaps the file lists are held too, so that closing one
 * is noticed. The tests read the fixture alone.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { foundationUrl } from "../../../desktop/pages/shared/markdown/foundation-url.ts";
import { inlines } from "../../../desktop/pages/shared/markdown/inline-parser.ts";

const { cases, gaps, runtime } = JSON.parse(
  readFileSync(new URL("fixtures/inline-urls.json", import.meta.url), "utf8"),
) as Record<"cases" | "gaps" | "runtime", [string, string | null][]>;

test("the fixture holds over 1,500 addresses, a third of them no URL", () => {
  assert.ok(cases.length >= 1_500, `${cases.length} cases`);
  const none = cases.filter(([, url]) => url === null).length;
  assert.ok(none > cases.length / 4 && none < cases.length / 2, `${none} are no URL`);
});

test("every address is spelled as Foundation spells it", () => {
  const failures = cases
    .filter(([address, url]) => foundationUrl(address) !== url)
    .map(([address, url]) => `${JSON.stringify(address)}: ${foundationUrl(address)} vs ${url}`);
  assert.deepEqual(failures, []);
});

test("the gaps are still gaps: a host with a Unicode space or an NFKC-mapped character is not read", () => {
  assert.ok(gaps.length >= 7);
  for (const [address, url] of gaps) {
    assert.notEqual(foundationUrl(address), url, address);
  }
});

test("an address the runtime's URL parser decides is Foundation's answer or a punycode host", () => {
  // ada 4.0.0 reads these hosts and 4.1.1 (Node 26.15.1) refuses them, as Foundation does.
  assert.equal(runtime.length, 2);
  for (const [address, url] of runtime) {
    const ours = foundationUrl(address);
    assert.ok(ours === url || ours?.startsWith("http://xn--"), `${address}: ${ours}`);
  }
});

test("an empty address is no URL, so an empty destination draws no link", () => {
  assert.equal(foundationUrl(""), null);
  assert.deepEqual(inlines("[a]()", new Map(), [], false), [{ text: "a" }]);
});

test("an image's address is drawn as Foundation spells it", () => {
  const draw = (text: string) => inlines(text, new Map(), [], false)[0]?.text;
  assert.equal(draw("![](<a b>)"), " (a%20b)");
  assert.equal(draw("![](http://é.com/ü)"), " (http://xn--9ca.com/%C3%BC)");
  assert.equal(draw("![](x://[%41]/)"), " (x://[%2541]/)");
  assert.equal(draw("![a](http://x.com:/)"), "a (http://x.com:/)");
  assert.equal(draw("![a](http://a.com:z/)"), "a");
});

test("the reader drops the 12 bidirectional controls from an address before it reads it (found by P2a-4's differential)", () => {
  const controls = "؜‎‏‪‫‬‭‮⁦⁧⁨⁩";
  assert.equal([...controls].length, 12);
  for (const control of controls) {
    const links: string[] = [];
    // In the path, the query, the fragment, the host, the scheme and the port, as Foundation's Markdown reader does.
    assert.deepEqual(
      inlines(`[t](http://a.com/x${control}y?q=${control}#f${control}g)`, new Map(), links, false),
      [{ text: "t", link: 0 }],
    );
    assert.deepEqual(links, ["http://a.com/xy?q=#fg"]);
    for (const address of [
      `http://a${control}.com/`,
      `http://${control}a.com/`,
      `ht${control}tp://a.com/`,
      `${control}http://a.com/`,
      `http://a.com:80${control}80/`,
    ]) {
      const kept: string[] = [];
      inlines(`[t](${address})`, new Map(), kept, false);
      assert.equal(kept.length, 1, address);
    }
    const bare: string[] = [];
    inlines(`www.a${control}.com`, new Map(), bare, false);
    assert.deepEqual(bare, ["http://www.a.com"]);
    assert.equal(
      inlines(`![t](http://a.com/x${control}y)`, new Map(), [], false)[0]?.text,
      "t (http://a.com/xy)",
    );
  }
  // An address that is only controls is empty, so no URL.
  assert.equal(foundationUrl("‮"), null);
  // The other format characters stay: Foundation keeps a zero-width space and a joiner as percent-escapes.
  assert.equal(foundationUrl("http://a.com/x​y"), "http://a.com/x%E2%80%8By");
});

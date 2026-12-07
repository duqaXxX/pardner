/**
 * What a link can reach (design 4.1, layer 6, and P2a-1's finding 4): the view sends the host an address of the
 * parse result's list, and the host opens only an address that passes `isKept`. So every address the parser puts in
 * that list over every text of the fixtures must pass it, and the files that draw may not make an anchor.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hostOf, isKept } from "../../../desktop/pages/shared/markdown/links.ts";
import { shown } from "../../../desktop/pages/shared/markdown/marks.ts";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
import { fixtureTexts } from "./fixture-texts.ts";

const FOLDER = join(import.meta.dirname, "../../../desktop/pages/shared/markdown");

test("every address the tree offers over every text of the fixtures passes isKept", () => {
  let texts = 0;
  let offered = 0;
  for (const text of fixtureTexts()) {
    texts++;
    const decision = parse(text);
    if (decision.type !== "read") continue;
    for (const address of decision.links) {
      offered++;
      assert.ok(
        isKept(address),
        `${JSON.stringify(address)} from ${JSON.stringify(text.slice(0, 80))}`,
      );
    }
  }
  assert.ok(texts > 4_000, `${texts} texts`);
  assert.ok(offered > 500, `${offered} addresses were offered: the check saw links`);
});

test("the files that draw make no anchor, no element with an address, and no HTML from a string", () => {
  const drawing = readdirSync(FOLDER).filter((name) => /\.tsx$/.test(name));
  assert.ok(drawing.includes("view.tsx"), drawing.join(", "));
  for (const name of drawing) {
    const source = readFileSync(join(FOLDER, name), "utf8").replace(
      /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
      "",
    );
    assert.doesNotMatch(
      source,
      /<a[\s>]|\bhref\b|\bsrc\s*=|\bsrcSet\b|\baction\s*=|dangerouslySetInnerHTML|innerHTML/,
      name,
    );
  }
});

test("the host a link's question shows is the URL's host, and empty for an address that does not parse", () => {
  assert.equal(hostOf("https://Example.COM/a?b=1"), "example.com");
  assert.equal(hostOf("https://example.com:8080/"), "example.com:8080");
  assert.equal(hostOf("http://xn--bcher-kva.example/"), "xn--bcher-kva.example");
  for (const broken of ["", "not an address", "http://", "https://a b.com/", "//example.com"])
    assert.equal(hostOf(broken), "", JSON.stringify(broken));
});

test("no address the parser offers holds a character the code block writes as a number, so the question shows the address as it opens", () => {
  // The question draws the list's address as text. The reading of an address strips a direction control and
  // percent-encodes the other invisible characters; if it ever stops, the question must draw them as `shown` does.
  for (let cp = 0; cp < 0x30000; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const mark = String.fromCodePoint(cp);
    for (const written of [`[x](https://good.com/a${mark}b)`, `[x](https://good${mark}.com/a)`]) {
      const decision = parse(written);
      if (decision.type !== "read") continue;
      for (const address of decision.links)
        assert.equal(shown(address), address, `U+${cp.toString(16)} in ${JSON.stringify(address)}`);
    }
  }
});

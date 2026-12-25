/**
 * A link the field accepts (`linkAddress`, the http and https rule) survives a restore: the reader keeps the destinations the
 * field makes, not only those the message view offers (`isKept` refuses `localhost`, single-label hosts, IP hosts and user info).
 * A destination that is no web address is still no link.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { block, doc, run } from "../../../../app/pages/composer/field/model.ts";
import { linkAddress } from "../../../../app/pages/composer/field/ops.ts";
import { parse, restored } from "../../../../app/pages/composer/field/parse.ts";
import { serialize } from "../../../../app/pages/composer/field/serialize.ts";
import { sameDoc } from "./rig.ts";

const TYPED = [
  "example.com/a",
  "localhost:3000",
  "http://203.0.113.10:8080/ui",
  "http://nas/share",
  "http://router.local/",
  "router.local",
  "https://user:pw@example.com/",
  "http://[::1]:8080/",
  "http://exämple.com/",
  "http://198.51.100.1",
];

test("a link the field makes is a link again on a restored draft", () => {
  for (const typed of TYPED) {
    const url = linkAddress(typed);
    assert.ok(url, `${typed} is a link of the field`);
    const model = doc([block("p", [run("see "), run("docs", { link: url })])]);
    const back = restored(serialize(model));
    assert.ok(sameDoc(model, back), `${typed} (${url}) comes back as a link`);
  }
});

test("a link keeps every other mark of the draft when its host is not a domain name", () => {
  const model = doc([
    block("p", [
      run("a", { strong: true }),
      run(" "),
      run("b", { link: "http://localhost:3000/x" }),
    ]),
    block("bullet", [run("c", { em: true })]),
  ]);
  const back = restored(serialize(model));
  assert.ok(sameDoc(model, back));
});

test("a destination that is not http or https is no link", () => {
  for (const md of [
    "[x](javascript:alert(1))",
    "[x](mailto:someone)",
    "[x](ftp://example.com/)",
    "[x](file:///etc/hosts)",
    "[x](example.com/a)",
    "[x](localhost:3000)",
    "[x](data:text/html,hi)",
  ])
    assert.ok(
      parse(md).blocks.every((b) => b.runs.every((r) => r.marks.link === undefined)),
      md,
    );
});

test("a bare autolink to a host the view refuses is read as the others are", () => {
  const d = parse("<http://localhost:3000/x>");
  assert.equal(d.blocks[0]?.runs[0]?.marks.link, "http://localhost:3000/x");
});

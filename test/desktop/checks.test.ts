/**
 * What the main process checks of a name a page gives it (`desktop/main/checks.ts`): the address a
 * link opens (design 4.1, layer 6) and a file name offered to the save panel.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkedLink, safeName } from "../../desktop/main/checks.ts";

test("a link opens as the normalised address, for https and http alone", () => {
  assert.equal(checkedLink("https://example.com/a b?q=1#x"), "https://example.com/a%20b?q=1#x");
  assert.equal(checkedLink("http://example.com"), "http://example.com/");
  // The raw string never reaches the system: case, whitespace and control characters are the parser's.
  assert.equal(checkedLink("  HTTPS://Example.COM:443/Ü\t"), "https://example.com/%C3%9C");
  assert.equal(checkedLink("https://münchen.example/"), "https://xn--mnchen-3ya.example/");
});

test("every other scheme, and every string that is no absolute address, is refused", () => {
  for (const url of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<p>x</p>",
    "blob:https://example.com/1",
    "view-source:https://example.com/",
    "mailto:a@example.com",
    "ftp://example.com/",
    "ssh://example.com/",
    "app://main/",
    "x-apple.systempreferences:com.apple.preference",
    "//example.com/",
    "/etc/passwd",
    "example.com",
    "https:",
    "https://",
    "http://:80/",
    "",
    " ",
    "not a url",
    "https://exa mple.com/",
    "https://example.com:99999/",
  ])
    assert.equal(checkedLink(url), undefined, JSON.stringify(url));
});

test("a name for the save panel holds no folder: a slash or a NUL becomes an underscore, and a dot name is replaced", () => {
  assert.equal(safeName("report.pdf"), "report.pdf");
  assert.equal(safeName("../../etc/passwd"), ".._.._etc_passwd");
  assert.equal(safeName("a\0b/c"), "a_b_c");
  assert.equal(safeName(".."), "_");
  assert.equal(safeName("."), "_");
  assert.equal(safeName("...a"), "...a");
  assert.equal(safeName("ünï cödé 1.txt"), "ünï cödé 1.txt");
});

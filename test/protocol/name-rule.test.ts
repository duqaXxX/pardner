/** The text rules every codec reads by: which code points are hidden, and what reads as a name's text or a folder's. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import {
  checkPairingName,
  folderText,
  hidden,
  hiddenInName,
  text,
} from "../../src/protocol/name-rule.ts";

test("a code point hidden everywhere is hidden in a name; one that renders as nothing is hidden in a name alone", () => {
  for (const code of [0x00, 0x1f, 0x7f, 0x9f, 0x2028, 0x2029, 0xd800, 0xdfff]) {
    assert.equal(hidden(code), true, code.toString(16));
    assert.equal(hiddenInName(code), true, code.toString(16));
  }
  for (const code of [0x200b, 0xfeff, 0x3164, 0xe0000]) {
    assert.equal(hidden(code), false, code.toString(16));
    assert.equal(hiddenInName(code), true, code.toString(16));
  }
  for (const code of [0x20, 0x61, 0x1f600]) assert.equal(hiddenInName(code), false);
});

test("over every code point, hidden is the controls, the separators and the surrogates, and a name also hides what renders as nothing", () => {
  const everywhere = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
  // The interlinear annotations are not default-ignorable.
  const inName = /[\p{Default_Ignorable_Code_Point}\u{FFF9}-\u{FFFB}]/u;
  const wrong: string[] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    const character = String.fromCodePoint(c);
    const control = everywhere.test(character);
    if (hidden(c) !== control || hiddenInName(c) !== (control || inName.test(character)))
      wrong.push(c.toString(16));
  }
  assert.deepEqual(wrong.slice(0, 20), []);
});

test("a text reads when it holds so many code points and none hidden in a name", () => {
  assert.equal(text("abc", 1, 3), true);
  assert.equal(text("abcd", 1, 3), false);
  assert.equal(text("", 1, 3), false);
  assert.equal(text("", 0, 3), true);
  assert.equal(text("a\u{1F600}", 1, 2), true, "a pair of units is one code point");
  assert.equal(text("a\u{1F600}b", 1, 2), false);
  assert.equal(text("\u{1F600}\u{1F600}", 1, 2), true, "at the most units of the limit");
  assert.equal(text("a\nb", 1, 8), false);
  assert.equal(text("a\u200bb", 1, 8), false, "a zero width space is hidden in a name");
  assert.equal(text("a\uD800", 1, 8), false, "a lone surrogate");
  for (const other of [undefined, null, 1, ["a"]]) assert.equal(text(other, 0, 8), false);
});

test("a name a device carries is 1 to 64 bytes, with no hidden character and no space at an end", () => {
  const platform = createNodePlatform();
  for (const name of ["Studio Mac", "a".repeat(64)])
    assert.equal(checkPairingName(platform, name), true, name);
  for (const name of ["", "a".repeat(65), " Mac", "Mac ", "   ", "Mac\u200b", "Mac\ud800"])
    assert.equal(checkPairingName(platform, name), false, JSON.stringify(name));
});

test("a folder's text is 1 to 1,024 code points with none hidden everywhere", () => {
  assert.equal(folderText("/srv/demo"), true);
  assert.equal(folderText("a\u200bb"), true, "a zero width space is hidden in a name only");
  assert.equal(folderText("x".repeat(1_024)), true);
  assert.equal(folderText("\u{1F600}".repeat(1_024)), true);
  assert.equal(folderText("x".repeat(1_025)), false);
  assert.equal(folderText(""), false);
  assert.equal(folderText("a\nb"), false);
  assert.equal(folderText(3), false);
});

/** The code points the protocol's text rules refuse: the reading's copy agrees with `name-rule` on every code point. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fits, hidden, hiddenInName } from "../../../desktop/pages/shared/reading/code-points.ts";
import {
  hidden as protocolHidden,
  hiddenInName as protocolHiddenInName,
} from "../../../src/protocol/name-rule.ts";

test("hidden and hidden in a name give the protocol's verdict for every code point", () => {
  for (let c = 0; c <= 0x10ffff; c++) {
    if (hidden(c) !== protocolHidden(c)) assert.fail(`hidden(${c.toString(16)})`);
    if (hiddenInName(c) !== protocolHiddenInName(c)) assert.fail(`hiddenInName(${c.toString(16)})`);
  }
});

test("a text fits when it holds so many code points and none that is refused", () => {
  assert.equal(fits("abc", 1, 3, hidden), true);
  assert.equal(fits("abcd", 1, 3, hidden), false);
  assert.equal(fits("", 1, 3, hidden), false);
  assert.equal(fits("a\u{1F600}", 1, 2, hidden), true, "a pair of units is one code point");
  assert.equal(fits("a\u{1F600}b", 1, 2, hidden), false);
  assert.equal(fits("a\nb", 1, 8, hidden), false);
  assert.equal(fits("a​b", 1, 8, hidden), true, "a zero width space is hidden in a name only");
  assert.equal(fits("a​b", 1, 8, hiddenInName), false);
});

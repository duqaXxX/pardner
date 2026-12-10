/**
 * What a bot's display name and description may hold (`BotNameRule.swift`; `testANameFollowsTheHandlesRule`
 * and the rule's other cases of `BotNamingTests`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  composed,
  DESCRIPTION_RULE,
  descriptionProblem,
  NAME_RULE,
  nameProblem,
} from "../../../desktop/bot-name-rule.ts";
import { hiddenInName } from "../../../src/protocol/name-rule.ts";
import { within } from "../../support/linear-time.ts";

const BRAND_LINE = "A bot's name may not hold “Claude Code”.";

test("a name follows the handle's rule", () => {
  const good = ["Mini", "a", "x".repeat(32), "Café", "my bot", "日本語", "Studio-2.0"];
  for (const name of good) assert.equal(nameProblem(name), undefined, name);
  assert.equal(nameProblem(""), undefined, "a cleared field goes back to the handle");
  const bad = [
    "x".repeat(33),
    "a@b",
    " mini",
    "mini ",
    "e\u{301}",
    "mi\u{200B}ni",
    "mi\u{202E}ni",
    "mi\u{FE0F}ni",
    "mi\nni",
    "mi\u{2028}ni",
    "mi\u007fni",
    "mi\u{AD}ni",
    "mi\ud800ni",
  ];
  for (const name of bad) assert.equal(nameProblem(name), NAME_RULE, JSON.stringify(name));
  assert.equal(nameProblem("\u{1F600}".repeat(32)), undefined, "32 code points of two units each");
  assert.equal(nameProblem("\u{1F600}".repeat(33)), NAME_RULE);
});

test("a name that holds the brand is refused as the bot's configuration refuses it", () => {
  for (const name of [
    "Claude Code",
    "my claude_code",
    "claude.code-2",
    "CLAUDECODE",
    "Claude  Code",
  ])
    assert.equal(nameProblem(name), BRAND_LINE, name);
  for (const name of ["Claude", "Code", "claudette code"])
    assert.equal(nameProblem(name), undefined, name);
  assert.equal(descriptionProblem("Runs Claude Code on the Mac mini"), undefined, "no brand check");
});

test("a description is one line of up to 120 code points", () => {
  for (const good of ["", "The Mac mini in the study, @home", "x".repeat(120)])
    assert.equal(descriptionProblem(good), undefined, good);
  for (const bad of [
    "x".repeat(121),
    "two\nlines",
    "tab\there",
    " leading",
    "trailing ",
    "e\u{301}",
    "zero\u{200B}width",
  ])
    assert.equal(descriptionProblem(bad), DESCRIPTION_RULE, JSON.stringify(bad));
});

test("the code points a name may not hold are the protocol's, with the format and separator categories", () => {
  const category = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
  const wrong: string[] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    const character = String.fromCodePoint(c);
    // Between two letters, so that a space is one in the middle and no end of the text.
    const text = `a${character}b`;
    const refused = text.normalize("NFC") !== text || category.test(character) || hiddenInName(c);
    if ((descriptionProblem(text) !== undefined) !== refused) wrong.push(c.toString(16));
  }
  assert.deepEqual(wrong.slice(0, 20), []);
});

test("a field is composed and trimmed of white space before the rule and the store read it", () => {
  assert.equal(composed("Cafe\u{301}"), "Café");
  assert.equal(composed("  Den \n"), "Den");
  assert.equal(composed("\u{3000}\t Den \u0085"), "Den");
  assert.equal(composed("   "), "");
  assert.equal(composed("a  b"), "a  b");
  // A byte order mark is no white space: it stays, and the rule refuses it.
  assert.equal(composed("\u{FEFF}Den"), "\u{FEFF}Den");
});

test("a long pasted run of spaces is trimmed in linear time", () => {
  const text = `a${" ".repeat(200_000)}b`;
  assert.equal(within(text, composed), text);
});

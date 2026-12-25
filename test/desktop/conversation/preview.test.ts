/** The preview under a session's title (`conversation/preview.ts`): the lines a prompt was typed with do not break it. Synthetic content. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { promptPreview } from "../../../app/pages/conversation/preview.ts";

const preview = (...lines: string[]) => promptPreview(lines.join("\n"), "A title");

test("a prompt with hard breaks reads as one paragraph", () => {
  assert.equal(
    preview("Make the session easier to find in the", "channel, and on", "  the board.  "),
    "Make the session easier to find in the channel, and on the board.",
  );
  assert.equal(
    promptPreview("one\r\ntwo\rthree  \nfour\\\nfive", "A title"),
    "one two three four five",
  );
  assert.equal(preview("> quoted on", "> two lines"), "quoted on two lines");
  assert.equal(preview("A heading", "over two lines", "==="), "A heading over two lines");
});

test("a list keeps one item a line, and an item typed over two lines is one", () => {
  assert.equal(
    preview("- read the design", "  and the issue", "- write the test", "1. run it"),
    "read the design and the issue\nwrite the test\n1. run it",
  );
});

test("the breaks between blocks stay, and so do the lines of code and the rows of a table", () => {
  assert.equal(
    preview("First", "paragraph.", "", "Second", "paragraph."),
    "First paragraph.\nSecond paragraph.",
  );
  assert.equal(
    preview("Run:", "```", "make build", "make test", "```"),
    "Run:\nmake build\nmake test",
  );
  assert.equal(preview("| a | b |", "|---|---|", "| 1 | 2 |"), "a b\n1 2");
});

test("a prompt too long to read as Markdown joins its single breaks alone", () => {
  const long = `${"word ".repeat(4_000)}`;
  const shown = promptPreview(
    `first\nsecond \r\n  third\n \nfourth\u202E\nfifth\n\n${long}`,
    "A title",
  );
  assert.ok(
    shown.startsWith("first second third\nfourth[U+202E] fifth\nword word"),
    shown.slice(0, 80),
  );
});

test("a preview that would only say the title again is none, however its lines were broken", () => {
  assert.equal(promptPreview("Do the\nplan", "Do the plan"), "");
  assert.equal(promptPreview("", "A title"), "");
  assert.equal(promptPreview("\n \n", "A title"), "");
});

test("many blanks with no break are read in linear time", () => {
  const started = performance.now();
  promptPreview(`a${" ".repeat(15_000)}b`, "A title");
  promptPreview(`a${" ".repeat(400_000)}b`, "A title");
  assert.ok(performance.now() - started < 2_000);
});

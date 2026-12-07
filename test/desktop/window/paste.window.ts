/**
 * The pasted HTML case (design 4.1, layer 1): the engine inserts pasted HTML into an editable field
 * as elements, so a field cancels the paste and inserts the text through its model. The paste
 * event is built by the test, with HTML on its data, and dispatched on a test field of the page;
 * no test touches the system's pasteboard.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testPages } from "./pages.ts";
import { runScenario } from "./run.ts";

test("a paste that carries HTML inserts its text, makes no element and runs no script", async () => {
  const outcome = await runScenario({
    name: "page",
    options: { pages: testPages() },
    params: { page: "paste.html" },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const { result } = outcome.result as {
    result: {
      both: { cancelled: boolean; text: string; elements: number };
      htmlOnly: { cancelled: boolean; text: string; elements: number };
      hits: string[];
    };
  };
  // The text of the board is inserted as text: its angle brackets are characters.
  assert.deepEqual(result.both, { cancelled: true, text: "plain <b>text</b>", elements: 0 });
  // HTML alone has no text to insert: nothing is added, and nothing is made of the HTML.
  assert.deepEqual(result.htmlOnly, { cancelled: true, text: "plain <b>text</b>", elements: 0 });
  assert.deepEqual(result.hits, []);
});

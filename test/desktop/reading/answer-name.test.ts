/** The answer name through Web Crypto (`AnswerNameTests`): every `answer-name` vector of the protocol, as the Swift test reads them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerName } from "../../../desktop/pages/shared/reading/answer-name.ts";
import { fixture } from "./fixtures.ts";

interface Vector {
  op: string;
  name: string;
  input: string;
  id: string;
  output: string;
}

test("every answer-name vector of the protocol comes", async () => {
  const cases = fixture<Vector>("vectors", "deletion").filter((c) => c.op === "answer-name");
  assert.ok(cases.length >= 2);
  for (const c of cases)
    assert.equal(await answerName({ device: c.input, name: c.id }), c.output, c.name);
});

test("the name is 16 bytes of lowercase hex, and two prompts have two names", async () => {
  const one = await answerName({ device: "01".repeat(32), name: "02".repeat(16) });
  const other = await answerName({ device: "01".repeat(32), name: "03".repeat(16) });
  assert.match(one, /^[0-9a-f]{32}$/);
  assert.notEqual(one, other);
  assert.equal(await answerName({ device: "01".repeat(32), name: "02".repeat(16) }), one);
});

/**
 * The parity oracle (R2 trial plan, 1): `cases/` is what the scenarios make, `expected/` what the Swift app's `ReadingModel` held after folding
 * each case (`record/`, run by hand: `cd record && timeout -k 10 900 swift run record ../cases ../expected`). The recorded files stay after the
 * Swift app is removed. Each test folds the same cases with the page's thread and compares, field by field, with what Swift recorded after every step.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { answerName } from "../../../../desktop/pages/shared/reading/answer-name.ts";
import { isRecord } from "../../../../desktop/pages/shared/reading/ids.ts";
import { readMessage } from "../../../../desktop/pages/shared/reading/message.ts";
import type { ReadingState } from "../../../../desktop/pages/shared/reading/reading.ts";
import { hexOf } from "../fixtures.ts";
import { caseOf, play, scenarios } from "./all-scenarios.ts";
import { modelJson } from "./normalize.ts";
import { answerNameOf } from "./reading-fold.ts";
import { fromJson, toJson } from "./world.ts";
import { CASES, serialize } from "./write-cases.ts";

const EXPECTED = join(import.meta.dirname, "expected");
const SWIFT_TESTS = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "app",
  "Tests",
  "ConversationTests",
);

interface Recorded {
  case: string;
  snapshots: {
    step: number;
    model: { channels: Record<string, { threads: Record<string, Json> }> };
  }[];
}
type Json = Record<string, unknown>;

const names = (folder: string) =>
  readdirSync(folder)
    .filter((file) => file.endsWith(".json"))
    .sort();

const recorded = (name: string): Recorded =>
  JSON.parse(readFileSync(join(EXPECTED, `${name}.json`), "utf8"));

/** A value as JSON writes it: an absent field and an `undefined` are the same. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test("every scenario has its case on disk, as the scenario makes it, and no other case is there", () => {
  assert.deepEqual(
    names(CASES),
    scenarios.map((s) => `${s.name}.json`).sort(),
    "run `node test/desktop/reading/parity/write-cases.ts`",
  );
  for (const scenario of scenarios)
    assert.equal(
      readFileSync(join(CASES, `${scenario.name}.json`), "utf8"),
      serialize(caseOf(scenario)),
      `${scenario.name}: run write-cases.ts`,
    );
});

test("every case has the Swift model's record, of the same name, and no other record is there", () => {
  assert.deepEqual(names(EXPECTED), names(CASES), "run the recorder (see the header)");
  for (const scenario of scenarios) {
    const { made } = play(scenario);
    const swift = recorded(scenario.name);
    assert.equal(swift.case, made.name);
    assert.deepEqual(
      swift.snapshots.map((s) => s.step),
      made.steps.map((_, i) => i),
      `${scenario.name}: a record after every step`,
    );
  }
});

test("the page's model equals the Swift model, field by field, after every step of every case", () => {
  assert.ok(scenarios.length >= 200, "the cases of R2");
  for (const scenario of scenarios) {
    const { fold } = play(scenario);
    for (const { step, model } of recorded(scenario.name).snapshots)
      assert.deepEqual(
        plain(modelJson(fold.states[step] as ReadingState)),
        model,
        `${scenario.name}, after step ${step}`,
      );
  }
});

test("the answer name the cases use is the one the page computes with Web Crypto", async () => {
  for (const sender of [2, 4, 5, 7]) {
    for (const name of [10, 11, 12, 100, 255]) {
      const ref = { device: hexOf(sender, 32), name: hexOf(name, 16) };
      assert.equal(answerNameOf(ref), await answerName(ref));
    }
  }
});

test("every Swift test a case names is in the Swift app's tests (while the app is there)", {
  skip: !existsSync(SWIFT_TESTS),
}, () => {
  const swift = readdirSync(SWIFT_TESTS)
    .filter((file) => file.endsWith(".swift"))
    .map((file) => ({ file, text: readFileSync(join(SWIFT_TESTS, file), "utf8") }));
  for (const scenario of scenarios) {
    for (const from of scenario.from) {
      // A case with no Swift test of its own names the plan or the Swift lines it checks, which a test cannot look up.
      if (!/^[A-Za-z]+Tests\.test/.test(from)) continue;
      const [klass, test] = from.split(" ")[0]?.split(".") ?? [];
      const file = swift.find((s) => s.file === `${klass}.swift`);
      assert.ok(file?.text.includes(`func ${test}(`), `${scenario.name}: ${from}`);
    }
  }
});

/** The cases that hand the model a view it must skip: the only ones whose views may not read. */
const HANDS_UNREADABLE_VIEWS = new Set([
  "a-changed-incarnation-empties-nothing",
  "a-deletion-of-a-channel-takes-the-channel",
  "a-message-that-changes-nothing-and-a-view-that-does-not-read-leave-the-model-as-it-was",
]);

test("a case's views are messages the page reads (or deletions), and their JSON is the one the world wrote", () => {
  for (const scenario of scenarios)
    for (const step of caseOf(scenario).steps)
      if ("views" in step)
        for (const view of step.views) {
          const deletion = isRecord(view) && view.do === "deletion";
          if (!deletion && !HANDS_UNREADABLE_VIEWS.has(scenario.name))
            assert.ok(readMessage(fromJson(view)), `${scenario.name}: a view that reads`);
          assert.deepEqual(plain(toJson(fromJson(view))), plain(view));
        }
});

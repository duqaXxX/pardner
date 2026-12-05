import assert from "node:assert/strict";
import { test } from "node:test";
import { assertRanAll, xunitTotals } from "./xunit.ts";

// The shapes are those of `swift test --parallel --xunit-output` (Swift 6.4.2, 2026-12-05): a passing
// run, one with a failing test, one that selected nothing, and a test that threw `XCTSkip`, which is
// counted in `tests` and carries no `<skipped>` element.
const header = '<?xml version="1.0" encoding="UTF-8"?>\n\n<testsuites>\n';
const suite = (errors: number, tests: number, failures: number, body = "") =>
  `${header}<testsuite name="TestResults" errors="${errors}" tests="${tests}" failures="${failures}" time="20.25">\n${body}</testsuite>\n</testsuites>\n`;
const passing =
  '<testcase classname="slowTests.SkipTests" name="testPasses" time="0.07">\n</testcase>\n';
const skipped =
  '<testcase classname="slowTests.SkipTests" name="testSkipped" time="0.07">\n</testcase>\n';
const failing =
  '<testcase classname="slowTests.FailTests" name="testFails" time="0.34">\n<failure message="failure"></failure>\n</testcase>\n';

test("the totals are read from the TestResults suite", () => {
  assert.deepEqual(xunitTotals(suite(0, 3, 1, passing + failing + skipped)), {
    tests: 3,
    failures: 1,
    errors: 0,
  });
});

test("a file with no TestResults suite is refused", () => {
  assert.throws(() => xunitTotals(`${header}</testsuites>\n`), /no TestResults suite/);
  assert.throws(() => xunitTotals(""), /no TestResults suite/);
});

test("a passing run that executed every defined test passes, a skipped test included", () => {
  assert.equal(assertRanAll(suite(0, 2, 0, passing + skipped), 2), 2);
  // More than the package defines (a helper test, an inherited one) is not a failure.
  assert.equal(assertRanAll(suite(0, 3, 0), 2), 3);
});

test("a run with a failure is no pass", () => {
  assert.throws(() => assertRanAll(suite(0, 2, 1, passing + failing), 2), /1 failures/);
});

test("a run with an error is no pass", () => {
  assert.throws(() => assertRanAll(suite(1, 2, 0, passing), 2), /1 errors/);
});

test("a run that executed no test is no pass", () => {
  assert.throws(() => assertRanAll(suite(0, 0, 0), 2), /executed 0 of 2 tests/);
  // And a package that defines none is a broken count, not a pass.
  assert.throws(() => assertRanAll(suite(0, 0, 0), 0), /executed 0 of 0 tests/);
});

test("a run with fewer tests than the package defines is no pass", () => {
  assert.throws(() => assertRanAll(suite(0, 1, 0, passing), 2), /executed 1 of 2 tests/);
});

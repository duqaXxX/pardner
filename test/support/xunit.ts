import assert from "node:assert/strict";

/**
 * The counts of `swift test --xunit-output`: the attributes of its `<testsuite name="TestResults">`.
 * `tests` holds every test that ran, a test that threw `XCTSkip` included (it has no `<skipped>`
 * element), as the "Executed N tests" lines of a serial run did.
 */
export function xunitTotals(xml: string): { tests: number; failures: number; errors: number } {
  const tag = xml.match(/<testsuite\b[^>]*\bname="TestResults"[^>]*>/)?.[0];
  assert.ok(tag, "the xUnit file has no TestResults suite");
  const count = (name: string) => {
    const value = tag.match(new RegExp(`\\b${name}="(\\d+)"`))?.[1];
    assert.ok(value !== undefined, `the TestResults suite has no ${name} count: ${tag}`);
    return Number(value);
  };
  return { tests: count("tests"), failures: count("failures"), errors: count("errors") };
}

/**
 * The number of tests a run executed, asserting that it is no pass otherwise: no failure, no error,
 * never zero and never fewer than the `defined` the package declares.
 */
export function assertRanAll(xml: string, defined: number): number {
  const { tests, failures, errors } = xunitTotals(xml);
  assert.equal(failures, 0, `${failures} failures in the xUnit file`);
  assert.equal(errors, 0, `${errors} errors in the xUnit file`);
  assert.ok(defined > 0 && tests >= defined, `executed ${tests} of ${defined} tests`);
  return tests;
}

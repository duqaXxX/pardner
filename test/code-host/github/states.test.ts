/**
 * `states`, `changesOf` and `commitsHeld` of the GitHub module, over a fake `gh`. The answers in
 * `test/fixtures/github/` have the shape GitHub gave on 2026-12-27 (gh 2.107.0), every name, number
 * and text replaced: data beside errors and exit 1 when some item is not there. The pages of checks
 * and of commits, and `oid`, `baseRefName`, `endCursor`, `completedAt` and `event` in the fixture, are
 * written to GitHub's published schema (docs.github.com/public/fpt/schema.docs.graphql, read 2026-12-27).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { systemClock } from "../../../src/clock.ts";
import { githubHost } from "../../../src/code-host/github/module.ts";
import type { HostRun, ItemRef, Place } from "../../../src/code-host/seam.ts";
import { FakeClock } from "../../support/fake-clock.ts";
import { fakeGh, withoutGh } from "../../support/fake-gh.ts";
import { tempDirSync } from "../../support/temp.ts";

const fixture = (name: string): string =>
  readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "github", name), "utf8");
const STATES = fixture("states.json");
const CHANGES = fixture("changes.json");
const GONE = "gh: Could not resolve to a Repository with the name 'acme/gone'.\n";

const host = githubHost();
const PLACE: Place = { host: "github.com", path: "acme/widgets" };
const AWAY: Place = { host: "github.com", path: "acme/gone" };
const issue = (number: number, place = PLACE): ItemRef => ({ place, kind: "issue", number });
const change = (number: number, place = PLACE): ItemRef => ({ place, kind: "change", number });

const run = (): HostRun => ({
  folder: tempDirSync("pardner-test-states-"),
  seconds: 30,
  clock: systemClock,
});

/** The `-f name=value` fields of a call, `query` among them. */
const fieldsOf = (args: readonly string[]): Record<string, string> =>
  Object.fromEntries(
    args.flatMap((arg, at) => {
      if (args[at - 1] !== "-f") return [];
      const split = arg.indexOf("=");
      return [[arg.slice(0, split), arg.slice(split + 1)]];
    }),
  );

const ASKED = [
  issue(11),
  issue(12),
  change(13),
  change(14),
  issue(98),
  change(99),
  issue(13),
  issue(1, AWAY),
];

test("states asks every item in one request, each repository once", async (t) => {
  const gh = fakeGh(t, { "api graphql": { stdout: STATES, stderr: GONE, code: 1 } });
  // An owner and name that differ in case are one repository, and one item asked twice is one alias.
  const again = change(14, { host: "github.com", path: "Acme/Widgets" });
  await host.states([...ASKED, again], run());
  const calls = gh.calls();
  assert.equal(calls.length, 1);
  const args = calls[0]?.args ?? [];
  assert.deepEqual(args.slice(0, 4), ["api", "graphql", "--hostname", "github.com"]);
  const { query = "", ...variables } = fieldsOf(args);
  assert.deepEqual(variables, { o0: "acme", n0: "widgets", o1: "acme", n1: "gone" });
  assert.match(query, /^query\(\$o0:String!,\$n0:String!,\$o1:String!,\$n1:String!\)\{/);
  // An issue's ref may be a pull request's number, so either is asked for.
  assert.match(
    query,
    /r0:repository\(owner:\$o0,name:\$n0\)\{i11:issueOrPullRequest\(number:11\)\{__typename \.\.\.i \.\.\.c\}/,
  );
  // The two states have different types, which one field name cannot hold.
  assert.match(query, /fragment i on Issue\{number title url issueState:state\}/);
  assert.match(query, /c14:pullRequest\(number:14\)\{\.\.\.c\}/);
  assert.equal(query.match(/pullRequest\(number:14\)/g)?.length, 1);
  assert.match(query, /r1:repository\(owner:\$o1,name:\$n1\)\{i1:issueOrPullRequest\(number:1\)/);
});

test("states answers each item once, whichever refs ask for it", async (t) => {
  const node = {
    number: 14,
    title: "T",
    url: "https://github.com/acme/widgets/pull/14",
    state: "OPEN",
  };
  const stdout = JSON.stringify({
    data: { r0: { i14: { __typename: "PullRequest", ...node }, c14: node } },
  });
  fakeGh(t, { "api graphql": { stdout } });
  const again = change(14, { host: "github.com", path: "Acme/Widgets" });
  const answer = await host.states([issue(14), change(14), again, issue(14)], run());
  assert.ok("ok" in answer);
  assert.deepEqual(
    answer.ok.map(({ kind, number }) => `${kind} ${number}`),
    ["change 14"],
  );
  // Asked as an issue alone, it is answered as what it is.
  const alone = await host.states([issue(14)], run());
  assert.ok("ok" in alone);
  assert.deepEqual(
    alone.ok.map(({ kind, number }) => `${kind} ${number}`),
    ["change 14"],
  );
});

test("states leaves out what GitHub does not know and keeps the others", async (t) => {
  fakeGh(t, { "api graphql": { stdout: STATES, stderr: GONE, code: 1 } });
  assert.deepEqual(await host.states(ASKED, run()), {
    ok: [
      {
        ...issue(11),
        title: "An issue still open",
        url: "https://github.com/acme/widgets/issues/11",
        state: "open",
      },
      {
        ...issue(12),
        title: "An issue closed",
        url: "https://github.com/acme/widgets/issues/12",
        state: "closed",
      },
      {
        ...change(13),
        title: "Change 13",
        url: "https://github.com/acme/widgets/pull/13",
        state: "merged",
        head: "a".repeat(40),
        base: "main",
        checks: {
          failing: 0,
          pending: 0,
          passed: 2,
          all: 2,
          endedAt: Date.parse("2026-12-23T17:17:33Z"),
        },
        reviewDecision: "APPROVED",
        approvals: 1,
      },
      {
        ...change(14),
        title: "Change 14",
        url: "https://github.com/acme/widgets/pull/14",
        state: "open",
        head: "b".repeat(40),
        base: "main",
        // The newest run of `build` failed; an older one had passed.
        checks: { failing: 1, pending: 2, passed: 2, all: 5 },
        reviewDecision: "CHANGES_REQUESTED",
        approvals: 2,
      },
      // Issue 13, asked too, is the change request above.
    ],
  });
});

test("checks GitHub refused to give are left out, not counted as none or as pending", async (t) => {
  const node = JSON.parse(STATES).data.r0.c14;
  const rollup = ["r0", "c14", "commits", "nodes", 0, "commit", "statusCheckRollup"];
  const refusal = {
    type: "FORBIDDEN",
    message: "Resource not accessible by personal access token",
  };
  const one = structuredClone(node);
  one.commits.nodes[0].commit.statusCheckRollup.contexts.nodes = [null];
  const gh = fakeGh(t);
  for (const [commits, path] of [
    [{ nodes: [{ commit: { statusCheckRollup: null } }] }, rollup],
    [one.commits, [...rollup, "contexts", "nodes", 0]],
    [null, ["r0", "c14", "commits"]],
  ] as const) {
    gh.behave({
      "api graphql": {
        stdout: JSON.stringify({
          data: { r0: { c14: { ...node, commits } } },
          errors: [{ ...refusal, path }],
        }),
        stderr: `gh: ${refusal.message}\n`,
        code: 1,
      },
    });
    const found = await host.states([change(14)], run());
    assert.ok("ok" in found);
    assert.equal(found.ok[0]?.state, "open");
    assert.equal(found.ok[0] !== undefined && "checks" in found.ok[0], false, path.join("."));
    assert.equal(found.ok[0]?.approvals, 2);
  }
});

test("reviews past the first hundred, or refused, leave the approvals out", async (t) => {
  const node = JSON.parse(STATES).data.r0.c14;
  const more = { ...node.latestOpinionatedReviews, pageInfo: { hasNextPage: true } };
  const gh = fakeGh(t);
  for (const [reviews, errors] of [
    [more, []],
    [
      { nodes: [null], pageInfo: { hasNextPage: false } },
      [{ type: "FORBIDDEN", path: ["r0", "c14", "latestOpinionatedReviews", "nodes", 0] }],
    ],
  ] as const) {
    const stdout = JSON.stringify({
      data: { r0: { c14: { ...node, latestOpinionatedReviews: reviews } } },
      errors,
    });
    gh.behave({ "api graphql": { stdout } });
    const found = await host.states([change(14)], run());
    assert.ok("ok" in found);
    assert.equal(found.ok[0] !== undefined && "approvals" in found.ok[0], false);
    assert.equal(found.ok[0]?.checks?.all, 5);
  }
});

/** The answer to one change request, its node changed by `values`. */
const oneChange = (values: Record<string, unknown>): string => {
  const node = JSON.parse(STATES).data.r0.c14;
  return JSON.stringify({ data: { r0: { c14: { ...node, ...values } } } });
};

test("a state leaves out what GitHub does not say, and no checks count as none", async (t) => {
  const stdout = oneChange({
    headRefOid: null,
    baseRefName: null,
    reviewDecision: null,
    latestOpinionatedReviews: null,
    commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
  });
  fakeGh(t, { "api graphql": { stdout } });
  assert.deepEqual(await host.states([change(14)], run()), {
    ok: [
      {
        ...change(14),
        title: "Change 14",
        url: "https://github.com/acme/widgets/pull/14",
        state: "open",
        checks: { failing: 0, pending: 0, passed: 0, all: 0 },
      },
    ],
  });
});

const checkRun = (name: string, completedAt?: string | null, more: object = {}) => ({
  __typename: "CheckRun",
  name,
  status: "COMPLETED",
  conclusion: "SUCCESS",
  startedAt: "2026-12-23T17:00:00Z",
  completedAt,
  ...more,
});
const statusContext = (context: string, createdAt?: string, state = "SUCCESS") => ({
  __typename: "StatusContext",
  context,
  state,
  createdAt,
});
/** One page of the checks of a change request at `oid`; `after` when there are more, from that cursor. */
const checksPage = (nodes: readonly object[], after?: string, oid = "b".repeat(40)) => {
  const pageInfo = { hasNextPage: after !== undefined, endCursor: after ?? null };
  return { nodes: [{ commit: { oid, statusCheckRollup: { contexts: { nodes, pageInfo } } } }] };
};
/** The answer to a second page of checks of change request 14. */
const secondPage = (commits: unknown, errors?: unknown): string =>
  JSON.stringify({ data: { r0: { c14: { commits } } }, ...(errors ? { errors } : {}) });
const hundred = (completedAt?: string) =>
  Array.from({ length: 100 }, (_, at) => checkRun(`check ${at}`, completedAt));
const HUNDRED = hundred();

test("checks past the first hundred are read with a second page", async (t) => {
  const gh = fakeGh(t, {
    "api graphql": {
      stdout: oneChange({ commits: checksPage(HUNDRED, "cur=1") }),
      // A check run again stands on both pages, and counts once.
      next: [{ stdout: secondPage(checksPage([checkRun("check 0"), checkRun("check 100")])) }],
    },
  });
  const found = await host.states([change(14)], run());
  assert.ok("ok" in found);
  assert.deepEqual(found.ok[0]?.checks, { failing: 0, pending: 0, passed: 101, all: 101 });
  const calls = gh.calls();
  assert.equal(calls.length, 2);
  const { query = "", ...variables } = fieldsOf(calls[1]?.args ?? []);
  assert.deepEqual(variables, { o0: "acme", n0: "widgets", a0: "cur=1" });
  assert.match(query, /c14:pullRequest\(number:14\)\{commits\(last:1\)/);
  assert.match(query, /contexts\(first:100,after:\$a0\)/);
  assert.match(fieldsOf(calls[0]?.args ?? []).query ?? "", /pageInfo\{hasNextPage endCursor\}/);
});

test("one second page is asked for all the change requests that need it", async (t) => {
  const node = JSON.parse(STATES).data.r0.c14;
  const more = (cursor: string) => ({ ...node, commits: checksPage(HUNDRED, cursor) });
  const gh = fakeGh(t, {
    "api graphql": {
      stdout: JSON.stringify({
        data: { r0: { c14: more("x"), c13: node }, r1: { c14: more("y") } },
      }),
      next: [
        {
          stdout: JSON.stringify({
            data: {
              r0: { c14: { commits: checksPage([checkRun("a"), checkRun("b")]) } },
              r1: { c14: { commits: checksPage([checkRun("a")]) } },
            },
          }),
        },
      ],
    },
  });
  const found = await host.states([change(14), change(13), change(14, AWAY)], run());
  assert.ok("ok" in found);
  assert.deepEqual(
    found.ok.map(({ place, number, checks }) => [place.path, number, checks?.all]),
    [
      ["acme/widgets", 14, 102],
      ["acme/widgets", 13, 5],
      ["acme/gone", 14, 101],
    ],
  );
  assert.equal(gh.calls().length, 2);
});

test("the end of checks past the first hundred counts the second page", async (t) => {
  const first = oneChange({ commits: checksPage(hundred("2026-12-23T17:05:00Z"), "x") });
  const gh = fakeGh(t);
  for (const [completedAt, endedAt] of [
    ["2026-12-23T18:00:00Z", Date.parse("2026-12-23T18:00:00Z")],
    ["2026-12-23T17:01:00Z", Date.parse("2026-12-23T17:05:00Z")],
    [undefined, undefined],
  ] as const) {
    const stdout = secondPage(checksPage([checkRun("last", completedAt)]));
    gh.behave({ "api graphql": { stdout: first, next: [{ stdout }] } });
    const found = await host.states([change(14)], run());
    assert.ok("ok" in found);
    assert.equal(found.ok[0]?.checks?.all, 101);
    assert.equal(found.ok[0]?.checks?.endedAt, endedAt, completedAt);
  }
  // Both pages ask for the time.
  for (const { args } of gh.calls()) {
    assert.match(fieldsOf(args).query ?? "", /on CheckRun\{[^{]*completedAt/);
    assert.match(fieldsOf(args).query ?? "", /workflowRun\{event workflow\{name\}\}/);
  }
});

/** The checks read of change request 14 when its head has `nodes`. */
async function checksRead(t: TestContext, nodes: readonly object[]) {
  fakeGh(t, { "api graphql": { stdout: oneChange({ commits: checksPage(nodes) }) } });
  const found = await host.states([change(14)], run());
  assert.ok("ok" in found);
  const checks = found.ok[0]?.checks;
  assert.ok(checks);
  return checks;
}

const AT_FIVE = "2026-12-23T17:05:00Z";
const AT_SIX = "2026-12-23T18:00:00Z";

for (const [why, nodes, newest] of [
  ["a check run ends last", [checkRun("a", AT_SIX), statusContext("s", AT_FIVE)], AT_SIX],
  ["a status context ends last", [checkRun("a", AT_FIVE), statusContext("s", AT_SIX)], AT_SIX],
  [
    "a failed and a skipped run end too",
    [
      checkRun("a", AT_FIVE, { conclusion: "FAILURE" }),
      checkRun("b", AT_SIX, { conclusion: "SKIPPED" }),
    ],
    AT_SIX,
  ],
  [
    "a run that was run again says nothing",
    [
      checkRun("a", AT_SIX, { startedAt: "2026-12-23T16:00:00Z" }),
      checkRun("a", AT_FIVE),
      checkRun("b", null, { startedAt: "2026-12-23T16:00:00Z" }),
      checkRun("b", AT_FIVE),
    ],
    AT_FIVE,
  ],
] as const) {
  test(`the end of a head's checks is the newest of their times: ${why}`, async (t) => {
    assert.equal((await checksRead(t, nodes)).endedAt, Date.parse(newest));
  });
}

for (const [why, nodes] of [
  ["a run is pending", [checkRun("a", AT_FIVE), checkRun("b", null, { status: "IN_PROGRESS" })]],
  ["a status is pending", [checkRun("a", AT_FIVE), statusContext("s", AT_SIX, "PENDING")]],
  ["a run has a null time", [checkRun("a", AT_FIVE), checkRun("b", null)]],
  ["a run has no time", [checkRun("a", AT_FIVE), checkRun("b")]],
  ["a status has no time", [checkRun("a", AT_FIVE), statusContext("s")]],
  ["a time does not parse", [checkRun("a", AT_FIVE), checkRun("b", "soon")]],
  ["a time is before 1970", [checkRun("a", AT_FIVE), checkRun("b", "0001-01-01T00:00:00Z")]],
  ["there are no checks", []],
] as const) {
  test(`the end of a head's checks is left out when ${why}`, async (t) => {
    const checks = await checksRead(t, nodes);
    assert.equal(checks.all, nodes.length);
    assert.equal("endedAt" in checks, false);
  });
}

/** A check run of the workflow `CI`, started by `event`. */
const ranOn = (event: string, more: object = {}) =>
  checkRun("build", AT_FIVE, {
    checkSuite: { workflowRun: { event, workflow: { name: "CI" } } },
    ...more,
  });
const PUSH_FAILED = ranOn("push", { conclusion: "FAILURE", startedAt: "2026-12-23T16:00:00Z" });

test("a workflow's runs of two events are two checks, as gh keeps them", async (t) => {
  const passed = await checksRead(t, [PUSH_FAILED, ranOn("pull_request")]);
  assert.deepEqual(passed, {
    failing: 1,
    pending: 0,
    passed: 1,
    all: 2,
    endedAt: Date.parse(AT_FIVE),
  });
});

test("a pending run of one event is not hidden by a later one of another", async (t) => {
  const running = ranOn("push", { status: "IN_PROGRESS", startedAt: "2026-12-23T16:00:00Z" });
  const checks = await checksRead(t, [running, ranOn("pull_request")]);
  assert.deepEqual(checks, { failing: 0, pending: 1, passed: 1, all: 2 });
});

test("a run of the same event again is one check", async (t) => {
  const checks = await checksRead(t, [PUSH_FAILED, ranOn("push")]);
  assert.deepEqual(checks, {
    failing: 0,
    pending: 0,
    passed: 1,
    all: 1,
    endedAt: Date.parse(AT_FIVE),
  });
});

test("checks not all read leave the counts out, not wrong", async (t) => {
  const gh = fakeGh(t);
  const first = oneChange({ commits: checksPage(HUNDRED, "x") });
  const refusal = [{ type: "FORBIDDEN", path: ["r0", "c14", "commits"], message: "No" }];
  for (const [why, stdout, next] of [
    ["past two hundred", first, { stdout: secondPage(checksPage(HUNDRED, "y")) }],
    ["the second page fails", first, { stderr: "gh: HTTP 504\n", code: 1 }],
    ["the second page is refused", first, { stdout: secondPage(null, refusal), code: 1 }],
    [
      "a push between the two pages",
      first,
      { stdout: secondPage(checksPage([checkRun("a")], undefined, "c".repeat(40))) },
    ],
    ["no cursor", oneChange({ commits: checksPage(HUNDRED, "") }), { stdout: first }],
  ] as const) {
    gh.behave({ "api graphql": { stdout, next: [next] } });
    const found = await host.states([change(14)], run());
    assert.ok("ok" in found, why);
    assert.equal(found.ok[0]?.state, "open", why);
    assert.equal(found.ok[0] !== undefined && "checks" in found.ok[0], false, why);
  }
});

test("with nothing to ask there is no run, and a number GitHub cannot take is not asked", async (t) => {
  const gh = fakeGh(t);
  assert.deepEqual(await host.states([], run()), { ok: [] });
  const huge = [issue(2 ** 31), issue(0), issue(1.5), issue(-1), issue(Number.NaN)];
  assert.deepEqual(await host.states(huge, run()), { ok: [] });
  assert.deepEqual(gh.calls(), []);
});

test("every item unknown is an empty answer", async (t) => {
  const answer = JSON.parse(STATES);
  answer.data = { r0: { i98: null } };
  answer.errors = [answer.errors[1]];
  fakeGh(t, { "api graphql": { stdout: JSON.stringify(answer), code: 1, stderr: "gh: x\n" } });
  assert.deepEqual(await host.states([issue(98)], run()), { ok: [] });
});

test("a refusal of the whole request fails, in gh's words", async (t) => {
  const gh = fakeGh(t);
  const limited = {
    errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }],
  };
  // Nothing came and the reason is not "not found": the read failed, it did not find nothing.
  const forbidden = {
    data: { r0: null },
    errors: [{ type: "FORBIDDEN", path: ["r0"], message: "Resource protected" }],
  };
  for (const [answer, line] of [
    [limited, "gh: API rate limit exceeded"],
    [forbidden, "gh: Resource protected"],
  ] as const) {
    gh.behave({
      "api graphql": { stdout: JSON.stringify(answer), code: 1, stderr: `${line}\n` },
    });
    const found = await host.states([issue(11)], run());
    assert.ok("failed" in found);
    assert.equal(found.failed, "refused");
    assert.ok(found.sentence.includes(line), found.sentence);
  }
});

test("one repository refused does not fail the items of another", async (t) => {
  const answer = JSON.parse(STATES);
  answer.errors = [{ type: "FORBIDDEN", path: ["r1"], message: "Resource protected" }];
  fakeGh(t, { "api graphql": { stdout: JSON.stringify(answer), code: 1 } });
  const found = await host.states(ASKED, run());
  assert.ok("ok" in found);
  assert.deepEqual(
    found.ok.map(({ number }) => number),
    [11, 12, 13, 14],
  );
});

test("signed out, no gh and an unreadable answer are failures", async (t) => {
  const gh = fakeGh(t, {
    "api graphql": {
      code: 1,
      stdout: '{"message":"Bad credentials","status":"401"}',
      stderr: "gh: Bad credentials (HTTP 401)\n",
    },
  });
  const signedOut = await host.states([issue(11)], run());
  assert.equal("failed" in signedOut && signedOut.failed, "signed-out");
  for (const stdout of ["not JSON", "[]", '{"data":null}']) {
    gh.behave({ "api graphql": { stdout } });
    const found = await host.states([issue(11)], run());
    assert.equal("failed" in found && found.failed, "refused", stdout);
  }
  withoutGh(t);
  const missing = await host.states([issue(11)], run());
  assert.equal("failed" in missing && missing.failed, "missing");
});

test("states and changesOf end within the run's limit", { timeout: 20_000 }, async (t) => {
  const gh = fakeGh(t, { "api graphql": { hang: true } });
  const clock = new FakeClock();
  const limited: HostRun = { ...run(), clock };
  const asked = [host.states([issue(11)], limited), host.changesOf(PLACE, ["a"], limited)];
  while (gh.calls().length < 2) await new Promise((resolve) => setTimeout(resolve, 20));
  await clock.advance(30);
  for (const found of await Promise.all(asked)) {
    assert.equal("failed" in found && found.failed, "timed-out");
  }
});

test("states and changesOf end when the run is aborted", { timeout: 20_000 }, async (t) => {
  const gh = fakeGh(t, { "api graphql": { hang: true } });
  const gone = new AbortController();
  const stopped: HostRun = { ...run(), signal: gone.signal };
  const asked = [host.states([issue(11)], stopped), host.changesOf(PLACE, ["a"], stopped)];
  while (gh.calls().length < 2) await new Promise((resolve) => setTimeout(resolve, 20));
  gone.abort();
  for (const found of await Promise.all(asked)) {
    assert.equal("failed" in found && found.failed, "refused");
  }
});

test("changesOf asks all the branches in one request and tells a fork's", async (t) => {
  const gh = fakeGh(t, { "api graphql": { stdout: CHANGES } });
  const odd = 'feat/è "x"=$y @z';
  const found = await host.changesOf(PLACE, ["feat/one", "main", odd, "main", ""], run());
  assert.deepEqual(found, {
    ok: [
      { number: 14, branch: "feat/one", head: "b".repeat(40), fork: false },
      { number: 7, branch: "main", head: "c".repeat(40), fork: true },
      { number: 6, branch: "main", head: "d".repeat(40), fork: true },
    ],
  });
  const calls = gh.calls();
  assert.equal(calls.length, 1);
  const { query = "", ...variables } = fieldsOf(calls[0]?.args ?? []);
  assert.deepEqual(variables, {
    owner: "acme",
    name: "widgets",
    b0: "feat/one",
    b1: "main",
    b2: odd,
  });
  assert.match(
    query,
    /b2:pullRequests\(headRefName:\$b2,first:30,orderBy:\{field:CREATED_AT,direction:DESC\}\)/,
  );
});

test("changesOf with no branch runs nothing", async (t) => {
  const gh = fakeGh(t);
  assert.deepEqual(await host.changesOf(PLACE, [], run()), { ok: [] });
  assert.deepEqual(await host.changesOf(PLACE, [""], run()), { ok: [] });
  assert.deepEqual(gh.calls(), []);
});

test("changesOf of a repository GitHub does not know, or an answer it cannot read, fails", async (t) => {
  const answer = JSON.parse(STATES);
  const gh = fakeGh(t, {
    "api graphql": {
      stdout: JSON.stringify({ data: { repository: null }, errors: [answer.errors[0]] }),
      stderr: GONE,
      code: 1,
    },
  });
  const gone = await host.changesOf(AWAY, ["main"], run());
  assert.ok("failed" in gone);
  assert.ok(gone.sentence.includes("acme/gone"), gone.sentence);
  gh.behave({ "api graphql": { stdout: '{"data":{"repository":null}}' } });
  const unread = await host.changesOf(AWAY, ["main"], run());
  assert.equal("failed" in unread && unread.failed, "refused");
});

const oid = (at: number): string => at.toString(16).padStart(40, "0");
/**
 * What GitHub lists of the commits of a change request, `after` when there are more, and how many
 * the request has in all.
 */
const commitsPage = (numbers: readonly number[], after?: string, total = numbers.length) => ({
  commits: {
    totalCount: total,
    nodes: numbers.map((at) => ({ commit: { oid: oid(at) } })),
    pageInfo: { hasNextPage: after !== undefined, endCursor: after ?? null },
  },
});
const listing = (nodes: Record<string, unknown>, errors?: unknown): string =>
  JSON.stringify({ data: { r0: nodes }, ...(errors ? { errors } : {}) });

test("commitsHeld says which commits GitHub lists for each change request", async (t) => {
  const gh = fakeGh(t, {
    "api graphql": { stdout: listing({ c14: commitsPage([1, 2, 3]), c15: commitsPage([4]) }) },
  });
  const sought = [
    { number: 14, commits: [oid(2), oid(9)] },
    { number: 15, commits: [oid(9)] },
  ];
  assert.deepEqual(await host.commitsHeld(PLACE, sought, run()), {
    ok: [
      { number: 14, commits: [oid(2)] },
      { number: 15, commits: [] },
    ],
  });
  const [call, ...others] = gh.calls();
  assert.equal(others.length, 0);
  const { query = "", ...variables } = fieldsOf(call?.args ?? []);
  assert.deepEqual(variables, { o0: "acme", n0: "widgets" });
  assert.match(
    query,
    /c14:pullRequest\(number:14\)\{commits\(first:100\)\{totalCount nodes\{commit\{oid\}\} pageInfo\{hasNextPage endCursor\}\}\}/,
  );
});

test("commitsHeld pages until it has found all or the list ends", async (t) => {
  const page = (from: number, after?: string) =>
    commitsPage(
      Array.from({ length: 100 }, (_, at) => from + at),
      after,
    );
  const gh = fakeGh(t, {
    "api graphql": {
      stdout: listing({ c14: page(0, "p1"), c15: page(0, "q1"), c16: page(0, "r1") }),
      next: [
        { stdout: listing({ c14: page(100, "p2"), c15: page(100, "q2") }) },
        { stdout: listing({ c15: commitsPage([200]) }) },
      ],
    },
  });
  const sought = [
    { number: 14, commits: [oid(7), oid(150)] },
    { number: 15, commits: [oid(200), oid(999)] },
    { number: 16, commits: [oid(8)] },
  ];
  assert.deepEqual(await host.commitsHeld(PLACE, sought, run()), {
    ok: [
      { number: 14, commits: [oid(7), oid(150)] },
      { number: 15, commits: [oid(200)] },
      { number: 16, commits: [oid(8)] },
    ],
  });
  const asked = gh.calls().map(({ args }) => fieldsOf(args));
  assert.deepEqual(
    asked.map(({ query = "" }) => query.match(/c\d+:/g)),
    [["c14:", "c15:", "c16:"], ["c14:", "c15:"], ["c15:"]],
  );
  assert.deepEqual([asked[1]?.a0, asked[1]?.a1, asked[2]?.a0], ["p1", "q1", "q2"]);
  assert.match(asked[1]?.query ?? "", /c14:.*first:100,after:\$a0.*c15:.*first:100,after:\$a1/);
});

test("commitsHeld says when GitHub lists a part of a request's commits alone", async (t) => {
  // GitHub ends the list of a request at 250 of its commits, with no next page.
  const page = (from: number, to: number, after?: string) =>
    commitsPage(
      Array.from({ length: to - from }, (_, at) => from + at),
      after,
      597,
    );
  const both = (from: number, to: number, after?: string) => ({
    stdout: listing({ c14: page(from, to, after), c15: page(from, to, after) }),
  });
  fakeGh(t, {
    "api graphql": {
      ...both(0, 100, "p1"),
      next: [both(100, 200, "p2"), both(200, 250)],
    },
  });
  const sought = [
    { number: 14, commits: [oid(7), oid(400)] },
    // All of its own were listed: nothing is left that the cut could hide.
    { number: 15, commits: [oid(7), oid(240)] },
  ];
  assert.deepEqual(await host.commitsHeld(PLACE, sought, run()), {
    ok: [
      { number: 14, commits: [oid(7)], cut: true },
      { number: 15, commits: [oid(7), oid(240)] },
    ],
  });
});

test("commitsHeld asks no more of a gh that is signed out", async (t) => {
  const gh = fakeGh(t, {
    "api graphql": { stderr: "gh: Bad credentials (HTTP 401)\n", code: 1 },
  });
  const sought = Array.from({ length: 101 }, (_, at) => ({ number: at + 1, commits: [oid(1)] }));
  const failed = await host.commitsHeld(PLACE, sought, run());
  assert.equal("failed" in failed && failed.failed, "signed-out");
  assert.equal(gh.calls().length, 1);
});

test("commitsHeld leaves out a change request GitHub does not tell of", async (t) => {
  const gh = fakeGh(t);
  const errors = [{ type: "NOT_FOUND", path: ["r0", "c15"], message: "Could not resolve" }];
  const sought = [
    { number: 14, commits: [oid(1)] },
    { number: 15, commits: [oid(1)] },
  ];
  const known = { ok: [{ number: 14, commits: [oid(1)] }] };
  for (const [why, stdout, next] of [
    ["not found", listing({ c14: commitsPage([1]), c15: null }, errors), {}],
    // A request holds a commit at least: a list of none is no answer.
    ["no commit", listing({ c14: commitsPage([1]), c15: commitsPage([]) }), {}],
    [
      "a commit of the list refused",
      listing({ c14: commitsPage([1]), c15: commitsPage([2]) }, [
        { type: "INTERNAL", path: ["r0", "c15", "commits", "nodes", 1], message: "Went wrong" },
      ]),
      {},
    ],
    [
      "a later page that fails",
      listing({ c14: commitsPage([1]), c15: commitsPage([2], "x") }),
      { stderr: "gh: HTTP 502\n", code: 1 },
    ],
    ["no cursor", listing({ c14: commitsPage([1]), c15: commitsPage([2], "") }), {}],
    [
      "the same cursor again",
      listing({ c14: commitsPage([1]), c15: commitsPage([2], "x") }),
      { stdout: listing({ c15: commitsPage([3], "x") }) },
    ],
  ] as const) {
    gh.behave({ "api graphql": { stdout, code: why === "not found" ? 1 : 0, next: [next] } });
    const unread = why === "a later page that fails" ? { unread: "refused" } : {};
    assert.deepEqual(await host.commitsHeld(PLACE, sought, run()), { ...known, ...unread }, why);
  }
  gh.behave({ "api graphql": { stderr: "gh: Bad credentials (HTTP 401)\n", code: 1 } });
  const failed = await host.commitsHeld(PLACE, sought, run());
  assert.equal("failed" in failed && failed.failed, "signed-out");
});

test("commitsHeld asks for fifty change requests at once, and nothing for none", async (t) => {
  const nodes = (from: number, to: number) =>
    Object.fromEntries(
      Array.from({ length: to - from }, (_, at) => [`c${from + at}`, commitsPage([1])]),
    );
  const gh = fakeGh(t, {
    "api graphql": {
      stdout: listing(nodes(1, 51)),
      next: [{ stderr: "gh: HTTP 504\n", code: 1 }, { stdout: listing(nodes(101, 102)) }],
    },
  });
  assert.deepEqual(await host.commitsHeld(PLACE, [], run()), { ok: [] });
  assert.deepEqual(await host.commitsHeld(PLACE, [{ number: 3, commits: [] }], run()), { ok: [] });
  assert.deepEqual(gh.calls(), []);
  const sought = Array.from({ length: 101 }, (_, at) => ({ number: at + 1, commits: [oid(1)] }));
  const found = await host.commitsHeld(PLACE, sought, run());
  assert.ok("ok" in found);
  // The fifty whose run failed are left out, and hide none of the others; the failure is told.
  assert.equal(found.unread, "refused");
  assert.deepEqual([found.ok.length, found.ok[0]?.number, found.ok.at(-1)?.number], [51, 1, 101]);
  assert.deepEqual(
    gh.calls().map(({ args }) => fieldsOf(args).query?.match(/c\d+:/g)?.length),
    [50, 50, 1],
  );
});

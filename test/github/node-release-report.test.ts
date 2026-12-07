import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The script is plain JavaScript (it runs on the runner's own node) and the tsconfig does not
// read .mjs files, so the module is loaded by URL and given the type its JSDoc declares.
interface ReleaseReport {
  title: string;
  body: string;
  security: boolean;
}
const SCRIPT_URL = new URL("../../.github/scripts/node-release-report.mjs", import.meta.url);
const SCRIPT = fileURLToPath(SCRIPT_URL);
const { report } = (await import(SCRIPT_URL.href)) as {
  report: (run: { indexText: string; pinned: string }) => ReleaseReport | null;
};

/** An entry of nodejs.org/dist/index.json: synthetic versions in the real shape. */
function release(version: string, date: string, security = false): Record<string, unknown> {
  return {
    version,
    date,
    files: ["headers", "linux-x64", "osx-arm64-tar"],
    npm: "11.0.0",
    v8: "14.0.0.0",
    uv: "1.0.0",
    zlib: "1.0.0",
    openssl: "4.0.0",
    modules: "150",
    lts: false,
    security,
  };
}

/** The index as nodejs.org serves it: newest first, with the next major's prereleases on top. */
function indexOf(...extra: Record<string, unknown>[]): string {
  return JSON.stringify([
    release("v27.0.0-alpha.0.2.0", "2026-11-25"),
    ...extra,
    release("v26.14.0", "2026-11-30"),
    release("v26.13.1", "2026-11-10", true),
    release("v26.13.0", "2026-10-28"),
    release("v25.9.0", "2026-03-01"),
  ]);
}

/** The report of a run that is not on the latest release: never null. */
function issue(indexText: string, pinned: string): ReleaseReport {
  const out = report({ indexText, pinned });
  assert.notEqual(out, null);
  return out as ReleaseReport;
}

test("a newer release names the pin, the latest and the releases in between", () => {
  const out = issue(indexOf(release("v26.14.1", "2026-12-03")), "26.14.0");
  assert.equal(out.title, "Node 26.14.1 is out: .node-version pins 26.14.0");
  assert.equal(out.security, false);
  assert.ok(out.body.includes("| 26.14.1 | 2026-12-03 | no |"));
  assert.ok(out.body.includes("None of the releases in between is a security release."));
  // The pin itself and what is older are not between.
  assert.ok(!out.body.includes("| 26.14.0 |"));
  assert.ok(!out.body.includes("26.13.1"));
});

test("the issue names .node-version and the rule for updates", () => {
  const { body } = issue(indexOf(release("v26.14.1", "2026-12-03")), "26.14.0");
  assert.ok(body.includes("`.node-version`"));
  assert.match(body, /security release is taken at once, any other release weekly/);
});

test("the issue asks for a pull request and for no update of the machine, and names the 3 days", () => {
  const { body } = issue(indexOf(release("v26.14.1", "2026-12-03")), "26.14.0");
  assert.match(body, /A pull request sets `\.node-version` to 26\.14\.1/);
  assert.doesNotMatch(body, /machine/);
  assert.match(body, /weekly, once it is at least 3 days old/);
});

test("the latest is the greatest version, not the first entry of the index", () => {
  const out = issue(
    JSON.stringify([
      release("v26.2.0", "2026-01-01"),
      release("v26.10.0", "2026-06-01"),
      release("v26.9.0", "2026-05-01"),
    ]),
    "26.1.0",
  );
  assert.ok(out.title.startsWith("Node 26.10.0 is out"));
  // A numeric order puts 26.10.0 above 26.9.0 and 26.2.0.
  const rows = out.body.split("\n").filter((line) => /^\| 26\./.test(line));
  assert.deepEqual(
    rows.map((row) => row.split(" | ")[0]),
    ["| 26.10.0", "| 26.9.0", "| 26.2.0"],
  );
});

test("the pinned version being the latest prints no issue", () => {
  assert.equal(report({ indexText: indexOf(), pinned: "26.14.0" }), null);
});

test("a pin newer than the index's latest prints no issue", () => {
  assert.equal(report({ indexText: indexOf(), pinned: "26.15.0" }), null);
});

test("a major with no release in the index prints no issue", () => {
  assert.equal(report({ indexText: indexOf(), pinned: "30.0.0" }), null);
});

test("a security release between the pin and the latest is flagged", () => {
  const out = issue(indexOf(), "26.13.0");
  assert.equal(out.security, true);
  assert.ok(out.title.includes("a security release is in between"));
  assert.ok(out.body.includes("A security release is among them: 26.13.1."));
  assert.ok(out.body.includes("| 26.13.1 | 2026-11-10 | yes |"));
  assert.ok(out.body.includes("| 26.14.0 | 2026-11-30 | no |"));
});

test("a security release older than the pin is not flagged", () => {
  assert.equal(issue(indexOf(release("v26.14.1", "2026-12-03")), "26.13.1").security, false);
});

test("a v in front of the pin is accepted", () => {
  assert.equal(report({ indexText: indexOf(), pinned: "v26.14.0" }), null);
});

test("the next major's prereleases are never read", () => {
  // `v27.0.0-alpha.0.2.0` is in every fixture: a run on the 26 line neither fails nor names it.
  assert.ok(!issue(indexOf(), "26.13.0").body.includes("27"));
});

// Fixtures: each of these reaches the issue's text or a shell, and must be refused.
const MALFORMED: Record<string, string> = {
  "an empty string": "",
  "a word": "latest",
  "two numbers": "26.14",
  "four numbers": "26.14.0.1",
  "a prerelease": "26.14.0-rc.1",
  "a build suffix": "26.14.0+x",
  "a trailing newline": "26.14.0\n",
  "a command": "26.14.0; rm -rf /",
  "a substitution": "$(id)",
  "a leading space": " 26.14.0",
  "a double v": "vv26.14.0",
};

for (const [what, value] of Object.entries(MALFORMED)) {
  test(`a pin with ${what} is refused`, () => {
    assert.throws(() => report({ indexText: indexOf(), pinned: value }), /not a version/);
  });

  test(`an index entry of the pinned major with ${what} is refused`, () => {
    // The entry must claim the pinned major to be read: the prefix is added when it lacks one.
    const version = value.startsWith("26.") ? `v${value}` : `v26.${value}`;
    assert.throws(
      () => report({ indexText: indexOf(release(version, "2026-12-03")), pinned: "26.14.0" }),
      /not a version/,
    );
  });
}

test("an entry of the pinned major whose version is not text is refused", () => {
  assert.throws(
    () =>
      report({
        indexText: indexOf({ version: "v26.14.1\u0000", date: "2026-12-03" }),
        pinned: "26.14.0",
      }),
    /not a version/,
  );
});

test("a date that is not a date is refused", () => {
  for (const date of ["tomorrow", "2026-12-03\n| x | y |", "", "20261203"]) {
    assert.throws(
      () => report({ indexText: indexOf(release("v26.14.1", date)), pinned: "26.14.0" }),
      /not a date/,
    );
  }
  assert.throws(
    () => report({ indexText: indexOf({ version: "v26.14.1" }), pinned: "26.14.0" }),
    /not a date/,
  );
});

test("an index that is not a list, or not JSON, is refused", () => {
  assert.throws(() => report({ indexText: "{}", pinned: "26.14.0" }), /not a list/);
  assert.throws(() => report({ indexText: "not json", pinned: "26.14.0" }), SyntaxError);
});

test("a security field that is not the boolean true does not flag", () => {
  const out = issue(
    JSON.stringify([
      { ...release("v26.14.1", "2026-12-03"), security: "true" },
      release("v26.14.0", "2026-11-30"),
    ]),
    "26.14.0",
  );
  assert.equal(out.security, false);
});

function run(indexText: string, pinned: string | undefined) {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
  if (pinned !== undefined) env.PINNED = pinned;
  return spawnSync(process.execPath, [SCRIPT], { input: indexText, env, encoding: "utf8" });
}

test("run as a script, it reads the index on stdin and prints the issue as JSON", () => {
  const out = run(indexOf(release("v26.14.1", "2026-12-03")), "26.14.0");
  assert.equal(out.status, 0, out.stderr);
  const printed = JSON.parse(out.stdout) as ReleaseReport;
  assert.equal(printed.title, "Node 26.14.1 is out: .node-version pins 26.14.0");
  assert.equal(printed.security, false);
});

test("run as a script with the pin as the latest, it prints nothing", () => {
  const out = run(indexOf(), "26.14.0");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "");
});

test("run as a script, it ends non-zero on a malformed pin and with no pin", () => {
  assert.notEqual(run(indexOf(), "26.14.0; id").status, 0);
  assert.match(run(indexOf(), "26.14.0; id").stderr, /not a version/);
  assert.notEqual(run(indexOf(), undefined).status, 0);
  assert.match(run(indexOf(), undefined).stderr, /PINNED is required/);
});

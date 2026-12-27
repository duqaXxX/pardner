/**
 * `shellCommands`: the simple commands of a shell command line, read as the shell splits it, so that
 * a text which only quotes a command (a quoted argument, a heredoc, a comment) is no command.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { shellCalls, shellCommands, skipFlags } from "../src/shell-commands.ts";
import { linear } from "./support/linear-time.ts";

/** The words of each command, a word the shell would expand marked with a leading `?`. */
const read = (line: string): string[][] =>
  shellCommands(line).map((words) =>
    words.map(({ value, literal }) => (literal ? value : `?${value}`)),
  );

const cases: readonly [name: string, line: string, commands: string[][]][] = [
  ["nothing", "  \n ; ", []],
  [
    "operators part the commands",
    "a 1 && b || c; d | e & f\ng",
    [["a", "1"], ["b"], ["c"], ["d"], ["e"], ["f"], ["g"]],
  ],
  [
    "parentheses part them too",
    "(cd x && a) ; case y in z) b;; esac",
    [["cd", "x"], ["a"], ["case", "y", "in", "z"], ["b"], ["esac"]],
  ],
  [
    "quotes join a word and keep operators",
    `a 'b && c' "d; e" f'g'"h" ''`,
    [["a", "b && c", "d; e", "fgh", ""]],
  ],
  ["escapes", `a b\\ c "d\\"e\\$f" 'g\\' h\\;`, [["a", "b c", 'd"e$f', "g\\", "h;"]]],
  ["a continued line", "a \\\n  b \\\nc", [["a", "b", "c"]]],
  ["ANSI-C quotes", "a $'it\\'s\\n' b", [["a", "it's\n", "b"]]],
  ["a comment ends at its line", "a b#c # gh issue close 5\nd #1", [["a", "b#c"], ["d"]]],
  [
    "redirections and their files are no words",
    "a 2>&1 >out.txt <in >> log &>all 2> 'e rr' b <<<text c",
    [["a", "b", "c"]],
  ],
  [
    "a heredoc is no command",
    "cat <<'EOF' > f\ngh issue close 5\n$(gh pr merge 1)\nEOF\nnext",
    [["cat"], ["next"]],
  ],
  [
    "two heredocs, a tabbed delimiter and an unquoted one",
    "cat <<-A <<B\n\tx\n\tA\ny\nB\nz",
    [["cat"], ["z"]],
  ],
  ["a heredoc with no end takes the rest", "cat <<EOF\ngh issue close 5", [["cat"]]],
  [
    "a variable makes a word not literal",
    'a $X "${Y}z" \'$n\' $1 $ "$"',
    [["a", "?$X", "?${Y}z", "$n", "?$1", "$", "$"]],
  ],
  [
    "a substitution's commands are commands of their own",
    'u=$(a "$(b c)") d `e f` "g `h`" <(i)',
    [
      ["b", "c"],
      ["a", "?$(b c)"],
      ["e", "f"],
      ["h"],
      ["i"],
      ['?u=$(a "$(b c)")', "d", "?`e f`", "?g `h`", "?<(i)"],
    ],
  ],
  [
    "a heredoc inside a substitution inside quotes",
    'a --body "$(cat <<\'EOF\'\n"quoted" `gh issue close 5` )\nEOF\n)" 5 && b',
    [
      ["cat"],
      ["a", "--body", "?$(cat <<'EOF'\n\"quoted\" `gh issue close 5` )\nEOF\n)", "5"],
      ["b"],
    ],
  ],
  [
    "arithmetic is no command and its shift no heredoc",
    "a $((1 << 2)) ; ((x <<= 1))\nb",
    [["a", "?$((1 << 2))"], ["b"]],
  ],
  ["an unclosed quote ends at the text's end", "a 'b c", [["a", "b c"]]],
  ["an unclosed substitution too", "a $(b", [["b"], ["a", "?$(b"]]],
  ["non-ASCII", 'a "é 中 😀" --t=più', [["a", "é 中 😀", "--t=più"]]],
  [
    "a comment inside backticks ends with them",
    'echo "see `#5`"; b `c # d` e\nf',
    [["echo", "?see `#5`"], ["c"], ["b", "?`c # d`", "e"], ["f"]],
  ],
  [
    "backticks inside backticks are escaped",
    "a `b \\`c d\\` e`",
    [
      ["c", "d"],
      ["b", "?`c d`", "e"],
      ["a", "?`b \\`c d\\` e`"],
    ],
  ],
  [
    "a quote escaped inside quoted backticks is a quote",
    'a "`b \\"c; d\\"`"',
    [
      ["b", "c; d"],
      ["a", '?`b \\"c; d\\"`'],
    ],
  ],
  [
    "a glob, a brace expansion and a tilde are expanded",
    "a *.md x? f[12] {b,c} {1..3} ~ ~/d E=~/f",
    [["a", "?*.md", "?x?", "?f[12]", "?{b,c}", "?{1..3}", "?~", "?~/d", "?E=~/f"]],
  ],
  [
    "quoted, escaped or alone, their characters are themselves",
    '[ a ] { b; } \'*\' \\? "~" c~ {} {owner} x[] "{d,e}"',
    [
      ["[", "a", "]", "{", "b"],
      ["}", "*", "?", "~", "c~", "{}", "{owner}", "x[]", "{d,e}"],
    ],
  ],
  [
    "an array's list holds words and no command",
    "a=(gh pr merge 1 # x)\n 'y)' $(b)) c+=(d) e",
    [["b"], ["?a=(gh pr merge 1 # x)\n 'y)' $(b))", "?c+=(d)", "e"]],
  ],
  ["an array with no end takes the rest", "a=(b; c\nd", [["?a=(b; c\nd"]]],
];

for (const [name, line, commands] of cases) {
  test(`a shell line: ${name}`, () => assert.deepEqual(read(line), commands));
}

// A reading that does not end would hang the suite, so it runs in a thread that can be stopped.
test("a backtick ends its substitution whatever parentheses are open, and the reading ends", async () => {
  const lines = [
    "echo `(`",
    "echo `case $x in a) echo b;; esac`",
    'git commit -m "call `foo(` first"',
    'gh pr comment 5 --body "step `1)` is done"',
    "echo `(echo a)`",
    "echo $(case $x in a) echo b;; esac)",
    "echo ) ) `)` $(`(`)",
  ];
  const worker = new Worker(
    `const { parentPort, workerData } = require("node:worker_threads");
     import(workerData.module).then(({ shellCommands }) =>
       parentPort.postMessage(workerData.lines.map((line) => shellCommands(line).length)));`,
    {
      eval: true,
      workerData: { module: import.meta.resolve("../src/shell-commands.ts"), lines },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    },
  );
  try {
    const [counts] = await once(worker, "message", { signal: AbortSignal.timeout(10_000) });
    assert.equal(counts.length, lines.length);
    assert.ok(counts.every((count: number) => count > 0));
  } finally {
    await worker.terminate();
  }
});

/** Each program with its arguments, the variables asked for that the line gave it before it. */
const calls = (line: string): string[] =>
  shellCalls(line, ["A", "B"]).map(({ program, args, env }) =>
    [
      ...[...env].map(([name, { value }]) => `${name}=${value}`),
      program.value,
      ...args.map(({ value }) => value),
    ].join(" "),
  );

test("a program is found behind the shell's words and behind what runs it", () => {
  assert.deepEqual(
    calls(
      "if a 1; then ! b; fi; while true; do c; done; { d; }; time e; command f; nohup g; exec h; " +
        "nice -n 5 i; timeout -k 10 60 j; env -u X k; rtk l; rtk proxy m; builtin n",
    ),
    "a 1|b|fi|true|c|done|d|e|f|g|h|i|j|k|l|m|n".split("|"),
  );
});

test("a program gets the variables exported so far and the ones before its name", () => {
  for (const [line, expected] of [
    ["A=1 a", ["A=1 a"]],
    ["env A=1 C=2 a", ["A=1 a"]],
    ["A=1; a", ["a"]],
    ["A=1; export A; a", ["export A", "A=1 a"]],
    ["export A=1 B; B=2; a", ["export A=1 B", "A=1 B=2 a"]],
    ["export A; A=1; a; A=2; b", ["export A", "A=1 a", "A=2 b"]],
    ["export A=1; A=2 a; b", ["export A=1", "A=2 a", "A=1 b"]],
    ["export A=1; unset A; a", ["export A=1", "unset A", "a"]],
    ["export A=1; export -n A; a", ["export A=1", "export -n A", "a"]],
    ["export A=1; env -u A a; b", ["export A=1", "a", "A=1 b"]],
  ] as const) {
    assert.deepEqual(
      calls(line).map((call) => call.replace(/^A=\S+ (?=export|unset)/, "")),
      expected,
      line,
    );
  }
  // Appended to what the line does not say.
  const [appended] = shellCalls("A+=x a", ["A"]);
  assert.equal(appended?.env.get("A")?.literal, false);
});

/** What the last program of `line` got, as `calls` writes it. */
const lastCall = (line: string): string => calls(line).at(-1) ?? "";

test("env takes variables away from the program it runs", () => {
  for (const line of [
    "export A=1; env -i a",
    "export A=1; env - a",
    "export A=1; env --ignore-environment a",
    "export A=1; env -uA a",
    "export A=1; env -iu X a",
    "export A=1; env -ivuA a",
    "export A=1; env --unset A a",
    "export A=1; env --unset=A a",
    "export A=1; env -u A -u X a",
    "export A=1; env -i -- a",
    "export A=1; /usr/bin/env -i a",
    "A=1 env -i a",
    "A=1 env -u A a",
  ]) {
    assert.equal(lastCall(line), "a", line);
  }
  assert.equal(lastCall("export A=1; env -i A=2 a"), "A=2 a");
  assert.equal(lastCall("export A=1; env -u A A=2 a"), "A=2 a");
  assert.equal(lastCall("export A=1; env -uX -v a"), "A=1 a");
  assert.equal(lastCall("export A=1; env -C /x -P /y a"), "A=1 a");
  assert.equal(lastCall("export A=1; env --chdir=/x a"), "A=1 a");
  // With no program env prints the variables: it runs none.
  assert.equal(lastCall("export A=1; env -u"), "export A=1");
});

test("a program is found behind one written with its path", () => {
  assert.deepEqual(calls("/usr/bin/env a; /usr/bin/nice -n 5 b; /opt/x/rtk proxy c; ./if d"), [
    "a",
    "b",
    "c",
    "./if d",
  ]);
});

test("every way of exporting a variable is seen", () => {
  for (const line of [
    "declare -x A=1; a",
    "typeset -x A=1; a",
    "typeset -gx A=1; a",
    "A=1; declare -x A; a",
    "set -a; A=1; a",
    "set -ea; A=1; set +a; a",
    "set -o allexport; A=1; a",
    "set -eo pipefail -a; A=1; a",
    "set -a; declare A=1; a",
    "export A=2; declare A=1; a",
  ]) {
    assert.equal(lastCall(line), "A=1 a", line);
  }
  for (const line of [
    "declare A=1; a",
    "declare -r A=1; a",
    "export A=1; declare +x A; a",
    "A=1; set -a; a",
    "set -a; set +a; A=1; a",
    "set -a; set +o allexport; A=1; a",
    "set -o pipefail; A=1; a",
    "set -- -a; A=1; a",
    "set x -a; A=1; a",
  ]) {
    assert.equal(lastCall(line), "a", line);
  }
});

test("a variable set in a shell of its own ends there", () => {
  for (const line of [
    "(export A=1); a",
    "(export A=1; b) && a",
    "((export A=1); b); a",
    "x=$(export A=1; b) c; a",
    'echo "$(export A=1)"; a',
    "echo `export A=1`; a",
    "cat <(export A=1); a",
    "export A=1 | b; a",
    "b | export A=1; a",
    "b |& export A=1\na",
    "b |\n export A=1\na",
    "b && export A=1 | c; a",
    "{ export A=1; b; } | c; a",
    "b | { export A=1; c; }; a",
    "b | while read x; do export A=1; done; a",
    "if b; then export A=1; fi | c; a",
    "for x in 1 2; do export A=1; done | c; a",
    "case x in x) export A=1;; esac | c; a",
    "until b; do { export A=1; }; done 2>&1 | c && a",
    "export A=1 & a",
    "b && export A=1 & a",
    "{ export A=1; } & a",
    "(set -a); A=1; a",
    "(set -a; A=1; b | (c)); a",
    // A `case` arm's `)` ends its pattern, not the shell around it (M5 of the review of 2026-12-27).
    "(case $x in a) export A=1;; esac; b); a",
    "y=$(case $x in a) export A=1;; b|c) d;; esac); a",
    "(case $x in (a) export A=1;; esac); a",
  ]) {
    assert.equal(lastCall(line), "a", line);
  }
  for (const line of [
    "export A=1; (a)",
    "export A=1; b | a",
    "export A=1; x=$(a",
    "(export A=1; a",
    "(export A=2); export A=1; a",
    "export A=1; (unset A); a",
    "export A=1; (export A=2 | b; unset A) | c; a",
    "{ export A=1; }; a",
    "if b; then export A=1; fi; a",
    "for x in 1; do export A=1; done; a",
    "case x in x|y) export A=1;; esac; a",
    "case x in (x|y) export A=1;; esac; a",
    "f() { export A=1; }; f; a",
    "b | c; export A=1; a",
    "b & export A=1; a",
    "b | c && export A=1; a",
    "b && export A=1; a",
    "b || export A=1\na",
    "export A=1 2>&1; a",
    "echo { | b; export A=1; a",
    'echo "{" done; export A=1; a',
    "} ; done ; ) ; export A=1; a",
  ]) {
    assert.equal(lastCall(line), "A=1 a", line);
  }
  // Both in the shell of the substitution, which begins with what the line set before it.
  assert.deepEqual(calls("export A=1; b $(export A=2; c)"), [
    "export A=1",
    "A=1 export A=2",
    "A=2 c",
    "A=1 b $(export A=2; c)",
  ]);
});

test("a line of many substitutions and quotes is read without stopping", () => {
  const line = `${"$(".repeat(5000)}${'"'.repeat(5000)}${"<<a\n".repeat(5000)}`;
  assert.doesNotThrow(() => shellCommands(line));
});

test("the cost of following a line's shells grows with its size", () => {
  for (const part of [
    "(",
    "{ ",
    "( { ",
    "a | ",
    "a & ",
    "(a) | ",
    "{ a; } & ",
    "done; ",
    "if ",
    "time ",
  ]) {
    linear(
      (size) => `export A=1; ${part.repeat(size)}a`,
      (line) => shellCalls(line, ["A"]),
      10_000,
    );
  }
});

test("a call says where its output goes and whether a pipeline feeds it", () => {
  /** Each program with `|` for piped, `-` for kept, and a leading `<` for one that is fed. */
  const flows = (line: string): string =>
    shellCalls(line, [])
      .map(({ program, output, fed }) => {
        const goes = { shown: "", piped: "|", kept: "-" }[output];
        return `${fed ? "<" : ""}${program.value}${goes}`;
      })
      .join(" ");
  for (const [line, expected] of [
    ["a; b && c", "a b c"],
    ["a | b | c; d", "a| <b| <c d"],
    ["a |& b || c", "a| <b c"],
    ["a |\n b\nc", "a| <b c"],
    ["a | while read x; do b; done; c", "a| <read <b <done c"],
    ["(a; b) | c", "a| b| <c"],
    ["{ a | b; } | c", "a| <b| <c"],
    ['a "$(b | c)"; d', "b- <c- a d"],
    ["x=$(a); b `c`", "a- c- b"],
    ["a <(b)", "b- a"],
    ["a | b $(c)", "a| <c- <b"],
    ["a > f; b", "a- b"],
    ["a >> f 2>&1; b 1>f; c >| f; d &> f; e &>> f; f >& f", "a- b- c- d- e- f-"],
    ["> f a", "a-"],
    ["a 2> f; b >&2; c 2>&1; d > /dev/stderr; e < f; g 3> f", "a b c d e g"],
    ["a 2> f > g", "a-"],
    ["a 1 > f", "a-"],
    ["cat > f <<EOF\nx > y\nEOF\nb", "cat- b"],
    ["a > f | b", "a- <b"],
    ["a > >(b); c 2> >(d)", "b- a d- c"],
  ] as const) {
    assert.equal(flows(line), expected, line);
  }
});

test("a call right of || names the one it runs in place of", () => {
  /** Each program that runs when another fails, after that one. */
  const fallbacks = (line: string): string[] =>
    shellCalls(line, []).flatMap(({ program, insteadOf }) =>
      insteadOf === undefined ? [] : [`${insteadOf.program.value} ${program.value}`],
    );
  for (const [line, expected] of [
    ["a || b", ["a b"]],
    ["a ||\n\nb", ["a b"]],
    ["x; a || b; c", ["a b"]],
    ['a || b "$(c)"', ["a b"]],
    ["(a) || (b; c)", ["a b"]],
    ["a || { b; c; }", ["a b"]],
    ["a | b || c", ["b c"]],
    ["a || b || c", ["a b", "b c"]],
    ["a && b; c | d; e & f\ng", []],
    ["x=1 || a", []],
    ["a; ((0)) || b", []],
  ] as const) {
    assert.deepEqual(fallbacks(line), expected, line);
  }
});

test("the flags before a command end at the first word that is none", () => {
  const values = new Set(["-C"]);
  assert.equal(skipFlags(["-C", "x", "-v", "a", "-b"], 0, values), 3);
  assert.equal(skipFlags(["a", "-b"], 0, values), 0);
  assert.equal(skipFlags([], 0, values), 0);
});

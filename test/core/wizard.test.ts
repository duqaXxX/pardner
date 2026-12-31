/**
 * `pardner setup` as the core runs it: a fake prompter answers, a fake chat asks, and the
 * configuration folder is a temporary home.
 */

import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { ConfigError, REQUIRED, SELECTORS } from "../../src/core/config.ts";
import { DEFAULT_INSTANCE } from "../../src/core/instance.ts";
import { AlreadyRunning, singleInstance } from "../../src/core/lock.ts";
import {
  answerWizard,
  envText,
  INTERRUPTED,
  type SetupModules,
  type WizardHost,
} from "../../src/core/wizard.ts";
import type { Check, ModuleSetup, SetupQuestion } from "../../src/module-setup.ts";
import { tempDirSync } from "../support/temp.ts";

/** A path under the home as the wizard shows it: `~`, then the system's separator. */
const onScreen = (...parts: string[]): string => join("~", ...parts);

const DEV = { name: "dev" };

function question(
  variable: string,
  check: (answer: string) => Check,
  more: Partial<SetupQuestion> = {},
) {
  return {
    variable,
    message: `Ask ${variable}:`,
    secret: false,
    check: async (answer: string) => check(answer),
    ...more,
  } satisfies SetupQuestion;
}

const accept = (): Check => ({});

const DEFAULTS = { agent: "alpha" };
const SELECTED = { PARDNER_AGENT: "alpha" };

/** The modules of a setup: a chat that asks `questions` and ends with `finish`, and an agent with `values` to write. */
function chatOf(
  questions: readonly SetupQuestion[],
  finish?: ModuleSetup["finish"],
  values?: Readonly<Record<string, string>>,
): SetupModules {
  const setup: ModuleSetup = {
    intro: ["1. Do this first."],
    questions,
    ...(finish && { finish }),
  };
  return {
    chat: { name: "beta", setup: () => setup },
    agents: { alpha: values === undefined ? {} : { setupValues: values } },
    defaults: DEFAULTS,
  };
}

function setupOf(root: string) {
  const home = tempDirSync("pardner-test-wizard-");
  const output = {
    stdout: "",
    stderr: "",
    out: (t: string) => {
      output.stdout += t;
    },
    err: (t: string) => {
      output.stderr += t;
    },
  };
  const asked: { message: string; secret: boolean }[] = [];
  return { home, output, asked, root };
}

/** A list the prompter showed: the question and the names in order. */
interface Listed {
  message: string;
  names: string[];
}

/** A host whose prompter types `answers` in order; a `null` is Ctrl-C. A list takes the next of `picks`. */
function hostOf(
  home: string,
  answers: (string | null)[],
  asked: { message: string; secret: boolean }[],
  options: Partial<WizardHost> = {},
  chosen: { picks?: (string | null)[]; listed?: Listed[] } = {},
): WizardHost {
  const queue = [...answers];
  const picks = [...(chosen.picks ?? [])];
  const listed = chosen.listed ?? [];
  return {
    home,
    interactive: true,
    prompter: {
      ask: async (message, secret) => {
        asked.push({ message, secret });
        if (queue.length === 0) assert.fail(`asked more than answered: ${message}`);
        return queue.shift() as string | null;
      },
      choose: async (message, names) => {
        listed.push({ message, names: [...names] });
        if (picks.length === 0) assert.fail(`picked more than given: ${message}`);
        return picks.shift() as string | null;
      },
    },
    installService: null,
    ...options,
  };
}

const envOf = (home: string, folder = ".config/pardner") => join(home, folder, ".env");

test("the happy path writes the file, readable by its owner alone, and prints only what the design shows", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  const file = envOf(home);
  const chat = chatOf(
    [question("A_TOKEN", () => ({ value: "read from the token" }), { secret: true })],
    async (configDir, terminal) => {
      assert.equal(configDir, join(home, ".config/pardner"));
      assert.equal(existsSync(file), false, "the module's last step comes before the file");
      terminal.say("Joined.");
      return { name: "mac-mini" };
    },
    { X_TIMEOUT: "14400000" },
  );
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chat,
    output,
    hostOf(home, ["a1", projects], asked),
  );
  assert.equal(code, 0, output.stderr);
  assert.equal(
    readFileSync(file, "utf8"),
    `PARDNER_AGENT=alpha\nA_TOKEN="read from the token"\nALLOWED_ROOT=${projects}\nX_TIMEOUT=14400000\n`,
  );
  if (process.platform !== "win32") {
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(join(home, ".config/pardner")).mode & 0o777, 0o700);
  }
  assert.deepEqual(
    readdirSync(join(home, ".config/pardner")),
    [".env"],
    "no temporary file is left",
  );
  assert.deepEqual(
    asked.map((a) => a.message),
    ["Ask A_TOKEN:", "Folder your projects live under:"],
  );
  assert.equal(
    output.stdout,
    [
      "1. Do this first.",
      "",
      "? Ask A_TOKEN: ********   ✔",
      `? Folder your projects live under: ${projects}   ✔`,
      "Joined.",
      "Start it with `pardner`.",
      "",
    ].join("\n"),
  );
});

test("--instance writes that instance's folder", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  const code = await answerWizard(
    DEV,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, ["x", projects], asked),
  );
  assert.equal(code, 0);
  assert.ok(existsSync(envOf(home, ".config/pardner-dev")));
  assert.ok(!existsSync(envOf(home)));
  assert.match(output.stdout, /pardner --instance dev/);
});

test("a configuration folder open to others is closed to them, and the setup goes on", {
  skip: process.platform === "win32" && "folder modes are POSIX",
}, async () => {
  const { home, output, asked } = setupOf("");
  const folder = join(home, ".config/pardner");
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o755);
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, ["a1", tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 0, output.stderr);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.ok(output.stdout.includes("pardner setup: ~/.config/pardner was mode 755; it is now 700"));
});

test("a configuration folder that is a link is refused before anything is asked", {
  skip: process.platform === "win32" && "links need rights on Windows",
}, async () => {
  const { home, output, asked } = setupOf("");
  mkdirSync(join(home, ".config"), { recursive: true });
  mkdirSync(join(home, "elsewhere"));
  symlinkSync(join(home, "elsewhere"), join(home, ".config/pardner"));
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, [], asked),
  );
  assert.equal(code, 1);
  assert.deepEqual(asked, []);
  assert.match(
    output.stderr,
    /^pardner setup: ~\/\.config\/pardner must be a folder, not a link$/m,
  );
  assert.deepEqual(readdirSync(join(home, "elsewhere")), []);
});

/** A chat whose first answer is checked by `during`, which runs between the questions and the write. */
function chatDuring(during: () => void, finish?: ModuleSetup["finish"]): SetupModules {
  return chatOf(
    [
      question("A", () => {
        during();
        return {};
      }),
    ],
    finish,
  );
}

/** The folder, which the wizard made before it asked anything, swapped for a link to `target`. */
function swapped(home: string, target: string): void {
  const folder = join(home, ".config/pardner");
  rmSync(folder, { recursive: true });
  symlinkSync(target, folder);
}

test("a folder made open to others while the questions run is closed to them", {
  skip: process.platform === "win32" && "folder modes are POSIX",
}, async () => {
  const { home, output, asked } = setupOf("");
  const folder = join(home, ".config/pardner");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatDuring(() => chmodSync(folder, 0o755)),
    output,
    hostOf(home, ["a1", tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 0, output.stderr);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.ok(output.stdout.includes("pardner setup: ~/.config/pardner was mode 755; it is now 700"));
  assert.ok(existsSync(envOf(home)));
});

test("a folder swapped for a link while the questions run is refused before the last step", {
  skip: process.platform === "win32" && "links need rights on Windows",
}, async () => {
  const { home, output, asked } = setupOf("");
  const elsewhere = join(home, "elsewhere");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatDuring(
      () => {
        mkdirSync(elsewhere);
        swapped(home, elsewhere);
      },
      async () => assert.fail("the last step ran"),
    ),
    output,
    hostOf(home, ["a1", tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 1);
  assert.match(output.stderr, /pardner setup: ~\/\.config\/pardner must be a folder, not a link/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

for (const [when, finish] of [
  ["before the owner's Yes", true],
  ["during the questions", false],
] as const) {
  test(`a folder swapped for a link ${when} is refused, and nothing is written through it`, {
    skip: process.platform === "win32" && "links need rights on Windows",
  }, async () => {
    const { home, output, asked } = setupOf("");
    const elsewhere = join(home, "elsewhere");
    mkdirSync(elsewhere);
    const swap = () => swapped(home, elsewhere);
    const chat = finish
      ? chatOf([question("A", accept)], async (_configDir, terminal) => {
          swap();
          await terminal.confirm("Sure?");
          assert.fail("the writes of the last step were reached");
        })
      : chatDuring(swap);
    const code = await answerWizard(
      DEFAULT_INSTANCE,
      chat,
      output,
      hostOf(home, ["a1", tempDirSync("pardner-test-projects-")], asked, {}, { picks: ["Yes"] }),
    );
    assert.equal(code, 1);
    assert.match(output.stderr, /pardner setup: ~\/\.config\/pardner must be a folder, not a link/);
    assert.deepEqual(readdirSync(elsewhere), []);
  });
}

test("a dangling link swapped in for the folder while the questions run is refused as a link", {
  skip: process.platform === "win32" && "links need rights on Windows",
}, async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatDuring(() => swapped(home, join(home, "nowhere"))),
    output,
    hostOf(home, ["a1", tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 1);
  assert.match(
    output.stderr,
    /^pardner setup: ~\/\.config\/pardner must be a folder, not a link$/m,
  );
  assert.ok(!existsSync(join(home, "nowhere")));
});

test("an .env that exists is refused with its folder left as it was", {
  skip: process.platform === "win32" && "folder modes are POSIX",
}, async () => {
  const { home, output, asked } = setupOf("");
  const folder = join(home, ".config/pardner");
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o755);
  writeFileSync(envOf(home), "KEEP=me\n");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, [], asked),
  );
  assert.equal(code, 1);
  assert.ok(output.stderr.includes("exists already"));
  assert.equal(statSync(folder).mode & 0o777, 0o755);
  assert.ok(!output.stdout.includes("was mode"));
});

test("an .env that exists is refused before anything is asked, and left as it is", async () => {
  const { home, output, asked } = setupOf("");
  mkdirSync(join(home, ".config/pardner"), { recursive: true, mode: 0o700 });
  writeFileSync(envOf(home), "KEEP=me\n");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, [], asked),
  );
  assert.equal(code, 1);
  assert.deepEqual(asked, []);
  assert.equal(readFileSync(envOf(home), "utf8"), "KEEP=me\n");
  assert.ok(output.stderr.includes(`${onScreen(".config", "pardner", ".env")} exists already`));
  assert.equal(output.stdout, "");
});

test("a refused answer is said and asked again", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  const chat = chatOf([
    question("A", (answer): Check => (answer === "good" ? {} : { refusal: "Not that one." })),
  ]);
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chat,
    output,
    hostOf(home, ["bad", "", "good", projects], asked),
  );
  assert.equal(code, 0);
  assert.equal(asked.filter((a) => a.message === "Ask A:").length, 3);
  assert.match(output.stdout, /^\? Ask A: bad {3}✖ Not that one\.$/m);
  assert.match(output.stdout, /^\? Ask A: {3}✖ Nothing was typed; this one is needed\.$/m);
  assert.equal(parseEnv(readFileSync(envOf(home), "utf8")).A, "good");
});

test("a value that cannot be written is refused when it is typed and asked again", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, [`a$${"{"}B}`, "fine", projects], asked),
  );
  assert.equal(code, 0);
  assert.equal(asked.filter((a) => a.message === "Ask A:").length, 2);
  assert.match(output.stdout, /^\? Ask A: a\$\{B\} {3}✖ A cannot be written to \.env/m);
  assert.equal(parseEnv(readFileSync(envOf(home), "utf8")).A, "fine");
});

test("a configuration folder that cannot be looked at is a refusal naming the code", async (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0) {
    t.skip("modes are not enforced here");
    return;
  }
  const { home, output, asked } = setupOf("");
  const folder = join(home, ".config/pardner");
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o000);
  try {
    const code = await answerWizard(
      DEFAULT_INSTANCE,
      chatOf([question("A", accept)]),
      output,
      hostOf(home, [], asked),
    );
    assert.equal(code, 1);
    assert.deepEqual(asked, []);
    assert.match(output.stderr, /cannot look at ~\/\.config\/pardner\/\.env \(EACCES\)/);
  } finally {
    chmodSync(folder, 0o700);
  }
});

test("the allowed root follows the daemon's rule: a relative path and a missing folder are refused", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([]),
    output,
    hostOf(home, ["relative/dir", join(projects, "missing"), projects], asked),
  );
  assert.equal(code, 0);
  assert.match(output.stdout, /ALLOWED_ROOT must be an absolute path, or one starting with ~\//);
  assert.match(output.stdout, /ALLOWED_ROOT is not a directory/);
});

test("without a terminal it refuses before asking anything", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, [], asked, { interactive: false }),
  );
  assert.equal(code, 1);
  assert.match(output.stderr, /needs a terminal/);
  assert.deepEqual(asked, []);
  assert.ok(!existsSync(join(home, ".config")));
});

test("a chat that declares no setup is told so, and nothing is asked", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    { chat: { name: "beta" }, agents: { alpha: {} }, defaults: DEFAULTS },
    output,
    hostOf(home, [], asked),
  );
  assert.equal(code, 1);
  assert.match(output.stderr, /offers no setup/);
  assert.ok(!existsSync(envOf(home)));
});

for (const at of [0, 1, 2]) {
  test(`Ctrl-C at question ${at + 1} writes nothing and ends with 130`, async () => {
    const { home, output, asked } = setupOf("");
    const answers: (string | null)[] = ["a", "b"].slice(0, at);
    const chat = chatOf([question("A", accept), question("B", accept)]);
    const code = await answerWizard(
      DEFAULT_INSTANCE,
      chat,
      output,
      hostOf(home, [...answers, null], asked),
    );
    assert.equal(code, INTERRUPTED);
    assert.ok(!existsSync(envOf(home)));
    assert.match(output.stdout, /nothing was written/);
  });
}

test("the file is never replaced: an .env that appears while the owner answers survives", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  const chat = chatOf([
    question("A", () => {
      mkdirSync(join(home, ".config/pardner"), { recursive: true });
      writeFileSync(envOf(home), "OTHER=1\n");
      return {};
    }),
  ]);
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chat,
    output,
    hostOf(home, ["a", projects], asked),
  );
  assert.equal(code, 1);
  assert.equal(readFileSync(envOf(home), "utf8"), "OTHER=1\n");
  assert.deepEqual(readdirSync(join(home, ".config/pardner")), [".env"]);
  assert.match(output.stderr, /appeared while you answered/);
});

test("envText quotes what a bare value would not read back, and refuses what cannot be written", () => {
  const values = {
    PLAIN: "plain-1-abc",
    SPACED: "a b",
    HASH: "a#b",
    QUOTED: 'say "hi" now',
    TILDE: "~/code",
  };
  assert.deepEqual({ ...parseEnv(envText(values)) }, values);
  assert.equal(envText({ PLAIN: "x" }), "PLAIN=x\n");
  assert.throws(() => envText({ K: "a\nb" }), /line break/);
  assert.throws(() => envText({ K: `a$${"{"}B}` }), /line break or/);
  assert.throws(() => envText({ K: `"a'b\`c d` }), /every quote/);
});

test("the selectors are written first from the registry's defaults and never asked", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)]),
    output,
    hostOf(home, ["a", projects], asked),
  );
  assert.ok(!asked.some((a) => /PARDNER_/.test(a.message)));
  assert.deepEqual(
    { ...parseEnv(readFileSync(envOf(home), "utf8")) },
    { ...SELECTED, A: "a", ALLOWED_ROOT: projects },
  );
});

test("the variables the core writes are its selectors and its required ones", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  // A chat and an agent that ask nothing: what is written is the core's own.
  await answerWizard(DEFAULT_INSTANCE, chatOf([]), output, hostOf(home, [projects], asked));
  assert.deepEqual(
    Object.keys(parseEnv(readFileSync(envOf(home), "utf8"))).sort(),
    [...SELECTORS, ...REQUIRED].sort(),
  );
});

test("the instance's lock is held before anything is asked: a bot still running is said at once", {
  skip: process.platform === "win32" && "the lock's folder is POSIX",
}, async () => {
  const { home, output, asked } = setupOf("");
  const folder = join(home, ".config/pardner");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const running = await singleInstance(folder);
  try {
    const code = await answerWizard(
      DEFAULT_INSTANCE,
      chatOf([question("A", accept)]),
      output,
      hostOf(home, [], asked),
    );
    assert.equal(code, 1);
    assert.deepEqual(asked, []);
    assert.match(output.stderr, /this instance is running, or another setup is/);
    assert.doesNotMatch(output.stdout, /Do this first/);
  } finally {
    await running.release();
  }
});

test("the lock is held through the questions and the last step, and released before the service", async () => {
  const { home, output, asked } = setupOf("");
  const folder = join(home, ".config/pardner");
  const held = async () => {
    await assert.rejects(singleInstance(folder), AlreadyRunning);
  };
  let stepped = false;
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)], async () => {
      await held();
      stepped = true;
      return { name: "mac-mini" };
    }),
    output,
    hostOf(home, ["a", tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 0, output.stderr);
  assert.ok(stepped);
  await (await singleInstance(folder)).release();
});

test("`again` asks the module's questions anew, and not the folder", async () => {
  const { home, output, asked } = setupOf("");
  const projects = tempDirSync("pardner-test-projects-");
  const ends: ("again" | { name: string })[] = ["again", { name: "mac-mini" }];
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)], async () => ends.shift() ?? assert.fail("a third time")),
    output,
    hostOf(home, ["first", projects, "second"], asked),
  );
  assert.equal(code, 0, output.stderr);
  assert.deepEqual(
    asked.map((a) => a.message),
    ["Ask A:", "Folder your projects live under:", "Ask A:"],
  );
  assert.equal(parseEnv(readFileSync(envOf(home), "utf8")).A, "second");
});

test("a last step the owner ends writes nothing and ends with 130", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)], async () => null),
    output,
    hostOf(home, ["a", tempDirSync("pardner-test-projects-")], asked, {
      installService: () => assert.fail("installed"),
    }),
  );
  assert.equal(code, INTERRUPTED);
  assert.ok(!existsSync(envOf(home)));
});

test("a last step that fails is said, writes nothing and releases the lock", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([question("A", accept)], async () => {
      throw new ConfigError("keys.json is readable by other users");
    }),
    output,
    hostOf(home, ["a", tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 1);
  assert.equal(output.stderr, "pardner setup: keys.json is readable by other users\n");
  assert.ok(!existsSync(envOf(home)));
  await (await singleInstance(join(home, ".config/pardner"))).release();
});

test("the module's question of yes or no lists No, then Yes; Ctrl-C is no", async () => {
  for (const [pick, answer] of [
    ["Yes", true],
    ["No", false],
    [null, false],
  ] as const) {
    const { home, output, asked } = setupOf("");
    const listed: Listed[] = [];
    let got: boolean | undefined;
    await answerWizard(
      DEFAULT_INSTANCE,
      chatOf([], async (_configDir, terminal) => {
        got = await terminal.confirm('Does the app say that "mac-mini" is added?');
        return null;
      }),
      output,
      hostOf(home, [tempDirSync("pardner-test-projects-")], asked, {}, { picks: [pick], listed }),
    );
    assert.equal(got, answer, String(pick));
    assert.deepEqual(listed, [
      {
        message: 'Does the app say that "mac-mini" is added?',
        names: ["No", "Yes"],
      },
    ]);
    const line = `? Does the app say that "mac-mini" is added? ${pick}   ✔`;
    assert.equal(output.stdout.includes(line), pick !== null);
  }
});

test("the service is installed with no question, and says that the bot is running", async () => {
  const { home, output, asked } = setupOf("");
  let installed = 0;
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([], async () => ({ name: "mac-mini" })),
    output,
    hostOf(home, [tempDirSync("pardner-test-projects-")], asked, {
      installService: () => {
        installed += 1;
        return { code: 0, out: ["Wrote the plist."], err: [] };
      },
    }),
  );
  assert.equal(code, 0);
  assert.equal(installed, 1);
  assert.match(output.stdout, /\nmac-mini is running, and starts again at every login\.\n$/);
  assert.doesNotMatch(output.stdout, /Wrote the plist/);
});

test("a service that does not install says what it said, and the file stays", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([], async () => ({ name: "mac-mini" })),
    output,
    hostOf(home, [tempDirSync("pardner-test-projects-")], asked, {
      installService: () => ({ code: 3, out: ["Wrote the plist."], err: ["not loaded"] }),
    }),
  );
  assert.equal(code, 3);
  assert.match(output.stdout, /Wrote the plist\./);
  assert.match(output.stderr, /not loaded/);
  assert.doesNotMatch(output.stdout, /is running/);
  assert.match(
    output.stdout,
    /^mac-mini is added and \.env is written: pardner service install starts it\.$/m,
  );
  assert.ok(existsSync(envOf(home)));
});

test("a service of a named instance that does not install names the instance in the command", async () => {
  const { home, output, asked } = setupOf("");
  await answerWizard(
    DEV,
    chatOf([], async () => ({ name: "mac-mini" })),
    output,
    hostOf(home, [tempDirSync("pardner-test-projects-")], asked, {
      installService: () => ({ code: 1, out: [], err: ["not loaded"] }),
    }),
  );
  assert.match(output.stdout, /: pardner service install --instance dev starts it\.$/m);
});

const COPY = "Copy any other setting of your earlier .env into the new one";

/** A service that installs. */
const installed = () => ({ code: 0, out: [], err: [] });

for (const [what, instance, installService, line] of [
  ["a service", DEFAULT_INSTANCE, installed, `${COPY}, then run pardner service restart.`],
  [
    "a named instance's service",
    DEV,
    installed,
    `${COPY}, then run pardner service restart --instance dev.`,
  ],
  ["no service manager", DEFAULT_INSTANCE, null, `${COPY}.`],
] as const) {
  test(`with ${what}, a bot still in is told once .env is written to copy its earlier settings`, async () => {
    const { home, output, asked } = setupOf("");
    const file = envOf(home, instance === DEV ? ".config/pardner-dev" : undefined);
    const written: boolean[] = [];
    const code = await answerWizard(
      instance,
      chatOf([], async () => ({ name: "mac-mini", stillIn: true })),
      {
        ...output,
        out: (text) => {
          if (text.startsWith(COPY)) written.push(existsSync(file));
          output.out(text);
        },
      },
      hostOf(home, [tempDirSync("pardner-test-projects-")], asked, { installService }),
    );
    assert.equal(code, 0, output.stderr);
    assert.ok(output.stdout.split("\n").includes(line), output.stdout);
    assert.deepEqual(written, [true]);
  });
}

test("a bot that entered as new is not told of an earlier .env", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([], async () => ({ name: "mac-mini" })),
    output,
    hostOf(home, [tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 0, output.stderr);
  assert.doesNotMatch(output.stdout, /earlier \.env/);
});

test("a setup that wrote no .env does not speak of the new one", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([], async () => {
      writeFileSync(envOf(home), "OLD=1\n");
      return { name: "mac-mini", stillIn: true };
    }),
    output,
    hostOf(home, [tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 1);
  assert.doesNotMatch(output.stdout, /into the new one/);
});

test("an .env put back while the questions run stops setup before the last step", async () => {
  const { home, output, asked } = setupOf("");
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatDuring(
      () => writeFileSync(envOf(home), "OLD=1\n"),
      async () => assert.fail("the last step ran"),
    ),
    output,
    hostOf(home, ["a", tempDirSync("pardner-test-projects-")], asked),
  );
  assert.equal(code, 1);
  assert.match(output.stderr, /appeared while you answered/);
  assert.equal(readFileSync(envOf(home), "utf8"), "OLD=1\n");
});

test("an .env put back during the last step stops it at its `Yes`, before anything is written", async () => {
  const { home, output, asked } = setupOf("");
  let reached = false;
  const code = await answerWizard(
    DEFAULT_INSTANCE,
    chatOf([], async (_configDir, terminal) => {
      writeFileSync(envOf(home), "OLD=1\n");
      await terminal.confirm("Sure?");
      reached = true;
      return { name: "mac-mini" };
    }),
    output,
    hostOf(home, [tempDirSync("pardner-test-projects-")], asked, {}, { picks: ["Yes"] }),
  );
  assert.equal(code, 1);
  assert.equal(reached, false, "the writes of the last step were reached");
  assert.match(output.stderr, /appeared while you answered/);
  assert.equal(readFileSync(envOf(home), "utf8"), "OLD=1\n");
});

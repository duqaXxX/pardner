import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";
import { inspect } from "node:util";
import {
  ConfigError,
  type Env,
  expandEnv,
  loadConfig,
  type Modules,
  privateConfigDir,
} from "../src/core/config.ts";
import { REGISTRY } from "../src/registry.ts";

const POSIX_ONLY = {
  skip:
    process.platform === "win32" &&
    "file modes, owners, links, the home and paths are read by POSIX rules",
};

const HANDLE = "handle-fake";
const ADDRESS = "127.0.0.1:4433";

const made: string[] = [];

/** `loadConfig` over the registry the daemon ships: the relay and Claude variables. */
function load(directory: string, env?: Env) {
  return loadConfig(REGISTRY, directory, env);
}

function scratch(): string {
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), "pardner-test-config-")));
  made.push(directory);
  return directory;
}

after(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});

/** Writes `.env` in `directory`; an empty override leaves its variable out. */
function writeEnv(
  directory: string,
  root: string,
  overrides: Record<string, string> = {},
  mode = 0o600,
): string {
  const values: Record<string, string> = {
    RELAY_ADDRESS: ADDRESS,
    PARDNER_BOT_HANDLE: HANDLE,
    ALLOWED_ROOT: root,
    ...overrides,
  };
  const env = join(directory, ".env");
  writeFileSync(
    env,
    Object.entries(values)
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
  chmodSync(env, mode);
  return env;
}

test("loads a private env", () => {
  const directory = scratch();
  writeEnv(directory, directory);
  const config = load(directory);
  assert.equal(config.chatVariables.PARDNER_BOT_HANDLE, HANDLE);
  assert.equal(config.allowedRoot, directory);
  assert.equal(config.configDir, directory);
});

test("shell commands are on unless the file turns them off", () => {
  const directory = scratch();
  writeEnv(directory, directory);
  assert.equal(load(directory).shellCommands, true);
  writeEnv(directory, directory, { PARDNER_SHELL: "OFF" });
  assert.equal(load(directory).shellCommands, false);
  writeEnv(directory, directory, { PARDNER_SHELL: "on" });
  assert.equal(load(directory).shellCommands, true);
});

test("a mistyped shell switch stops the daemon instead of leaving the commands on", () => {
  const directory = scratch();
  writeEnv(directory, directory, { PARDNER_SHELL: "of" });
  assert.throws(() => load(directory), /PARDNER_SHELL must be on or off; it is "of"/);
});

/** A private `.env` in a fresh directory, then `lines` appended as the owner would write them. */
function withLines(lines: string): string {
  const directory = scratch();
  const env = writeEnv(directory, directory);
  writeFileSync(env, `${readFileSync(env, "utf8")}${lines}`);
  return directory;
}

test("a shell switch that expands to nothing stops the daemon, naming the variable and the text", () => {
  // An environment variable set to nothing counts as set, so the written default is not used.
  const empty = withLines("PARDNER_SHELL=${V:-off}\n");
  assert.throws(
    () => load(empty, { V: "" }),
    /PARDNER_SHELL must be on or off; "\$\{V:-off\}" expands to nothing/,
  );
  // The same through a `V=` line above it in the file.
  const above = withLines("V=\nPARDNER_SHELL=${V:-off}\n");
  assert.throws(() => load(above, {}), /PARDNER_SHELL .* "\$\{V:-off\}" expands to nothing/);
  // No default at all, and the variable unset.
  const bare = withLines("PARDNER_SHELL=${V}\n");
  assert.throws(() => load(bare, {}), /"\$\{V\}" expands to nothing/);
});

test("a shell switch that expands to something is read as before", () => {
  const unset = withLines("PARDNER_SHELL=${V:-off}\n");
  assert.equal(load(unset, {}).shellCommands, false);
  assert.equal(load(unset, { V: "on" }).shellCommands, true);
});

test("a file that writes nothing for the shell switch keeps the default", () => {
  for (const lines of ["", "PARDNER_SHELL=\n", "PARDNER_SHELL=   \n", "# PARDNER_SHELL=off\n"]) {
    assert.equal(load(withLines(lines), {}).shellCommands, true, JSON.stringify(lines));
  }
});

test("reads an env that starts with a byte order mark", () => {
  // Some editors write one, and python-dotenv, whose reading the loader follows, strips it.
  const directory = scratch();
  const env = writeEnv(directory, directory);
  writeFileSync(env, `\ufeff${readFileSync(env, "utf8")}`, { mode: 0o600 });
  assert.equal(load(directory).chatVariables.RELAY_ADDRESS, ADDRESS);
});

test("a value is stripped as Python strips it", () => {
  // U+001C is whitespace to Python and U+FEFF is not: `\u001c` alone is no value, and the
  // byte order mark inside a value stays.
  const directory = scratch();
  writeEnv(directory, directory, {
    PARDNER_BOT_HANDLE: "\u001calice\u001c",
    RELAY_ADDRESS: "\u001c",
  });
  assert.throws(() => load(directory), /missing in .*RELAY_ADDRESS/);
  writeEnv(directory, directory, { PARDNER_BOT_HANDLE: "\u001calice\u001c" });
  assert.equal(load(directory).chatVariables.PARDNER_BOT_HANDLE, "alice");
  writeEnv(directory, directory, { PARDNER_BOT_HANDLE: "alice\ufeff" });
  assert.equal(load(directory).chatVariables.PARDNER_BOT_HANDLE, "alice\ufeff");
});

for (const mode of [0o640, 0o604, 0o660, 0o644]) {
  test(
    `refuses an env readable by others [${mode.toString(8).padStart(4, "0")}]`,
    POSIX_ONLY,
    () => {
      const directory = scratch();
      writeEnv(directory, directory, {}, mode);
      assert.throws(
        () => load(directory),
        (error: unknown) => error instanceof ConfigError && /chmod 600/.test(error.message),
      );
    },
  );
}

test("refuses an env owned by another user", POSIX_ONLY, (t) => {
  const directory = scratch();
  writeEnv(directory, directory);
  // A test cannot chown a file without root: the file stays ours and the process answers with
  // another uid, which is the same inequality `loadConfig` checks.
  // `getuid` is optional in the types (absent on Windows); POSIX_ONLY keeps this off there.
  const posix = process as { getuid(): number };
  const own = posix.getuid();
  t.mock.method(posix, "getuid", () => own + 1);
  assert.throws(
    () => load(directory),
    (error: unknown) =>
      error instanceof ConfigError && /must belong to the user running pardner/.test(error.message),
  );
});

test("refuses a symlinked env", POSIX_ONLY, () => {
  const directory = scratch();
  const real = writeEnv(directory, directory);
  const linkDirectory = join(directory, "link");
  mkdirSync(linkDirectory);
  symlinkSync(real, join(linkDirectory, ".env"));
  assert.throws(
    () => load(linkDirectory),
    (error: unknown) => error instanceof ConfigError && /regular file/.test(error.message),
  );
});

test("missing env points to the setup guide", () => {
  assert.throws(
    () => load(scratch()),
    (error: unknown) => error instanceof ConfigError && /docs\/setup\.md/.test(error.message),
  );
});

test("names every missing variable", () => {
  const directory = scratch();
  writeEnv(directory, directory, { RELAY_ADDRESS: "", ALLOWED_ROOT: "" });
  assert.throws(
    () => load(directory),
    (error: unknown) =>
      error instanceof ConfigError && error.message.includes("RELAY_ADDRESS, ALLOWED_ROOT"),
  );
});

test("expands a tilde root", POSIX_ONLY, () => {
  // `os.homedir()` reads $HOME on POSIX, as Python's `Path.home()` does.
  const directory = scratch();
  mkdirSync(join(directory, "code"));
  const home = process.env.HOME;
  process.env.HOME = directory;
  try {
    writeEnv(directory, "~/code");
    assert.equal(load(directory).allowedRoot, join(directory, "code"));
  } finally {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
  }
});

test("rejects a root that is not a directory", () => {
  const directory = scratch();
  writeEnv(directory, join(directory, "nowhere"));
  assert.throws(
    () => load(directory),
    (error: unknown) => error instanceof ConfigError && /ALLOWED_ROOT/.test(error.message),
  );
});

// Review round 2026-10-11: a relative `ALLOWED_ROOT` was read from the working directory, which
// is the terminal's folder at Checkpoint 2 and `/` under launchd.

test("a relative root is refused whatever the working directory", () => {
  const directory = scratch();
  mkdirSync(join(directory, "proj"));
  writeEnv(directory, "proj");
  const before = process.cwd();
  try {
    // Once from the folder that holds `proj`, where it used to load, once from `/`.
    for (const cwd of [directory, "/"]) {
      process.chdir(cwd);
      assert.throws(
        () => load(directory),
        (error: unknown) =>
          error instanceof ConfigError &&
          error.message ===
            'ALLOWED_ROOT must be an absolute path, or one starting with ~/; it is "proj"',
      );
    }
  } finally {
    process.chdir(before);
  }
});

test("a root that names another user or the current folder is refused", () => {
  const directory = scratch();
  for (const value of ["./proj", "../proj", ".", "~alice/proj"]) {
    writeEnv(directory, value);
    assert.throws(
      () => load(directory),
      (error: unknown) =>
        error instanceof ConfigError && error.message.endsWith(`; it is "${value}"`),
      value,
    );
  }
});

test("repr never shows a token", () => {
  // The closest ways a TypeScript object reaches a log line: `inspect` and JSON.
  const directory = scratch();
  writeEnv(directory, directory);
  const config = load(directory);
  for (const text of [inspect(config), JSON.stringify(config), `${JSON.stringify(config)}`]) {
    assert.ok(!text.includes(HANDLE));
  }
  assert.equal(config.chatVariables.PARDNER_BOT_HANDLE, HANDLE);
});

test("does not touch the process environment", () => {
  const directory = scratch();
  writeEnv(directory, directory);
  load(directory);
  assert.ok(!("PARDNER_BOT_HANDLE" in process.env));
});

// Review round 2026-10-10: `ALLOWED_ROOT` is made absolute as text and resolved on the disk, so a
// `..` after a link is followed from where the link leads, as Python's `Path.resolve()` does.

/** `root/link` leads to `elsewhere/deep`; Python resolves `root/link/..` to `elsewhere`. */
function linkLayout(): string {
  const directory = scratch();
  mkdirSync(join(directory, "root"));
  mkdirSync(join(directory, "elsewhere", "deep"), { recursive: true });
  symlinkSync(join("..", "elsewhere", "deep"), join(directory, "root", "link"));
  return directory;
}

test("a root with dot dot after a link is followed from the link s target", POSIX_ONLY, () => {
  const directory = linkLayout();
  // Written as text: `join` would fold the `..` before the disk is asked.
  writeEnv(directory, `${directory}/root/link/..`);
  assert.equal(load(directory).allowedRoot, join(directory, "elsewhere"));
});

test(
  "a tilde root with dot dot after a link is followed from the link s target",
  POSIX_ONLY,
  () => {
    const directory = linkLayout();
    const home = process.env.HOME;
    process.env.HOME = join(directory, "root");
    try {
      writeEnv(directory, "~/link/..");
      assert.equal(load(directory).allowedRoot, join(directory, "elsewhere"));
    } finally {
      if (home === undefined) delete process.env.HOME;
      else process.env.HOME = home;
    }
  },
);

test("a root whose tail does not exist keeps the link s target", POSIX_ONLY, () => {
  // Python: `root/link/../nothere` resolves to `elsewhere/nothere`; that folder is absent, so the
  // root is refused with the resolved path in the message.
  const directory = linkLayout();
  writeEnv(directory, `${directory}/root/link/../nothere`);
  assert.throws(
    () => load(directory),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.message ===
        `ALLOWED_ROOT is not a directory: ${join(directory, "elsewhere", "nothere")}`,
  );
});

test("a root whose missing part is followed by dot dot folds it as Python does", POSIX_ONLY, () => {
  // Python: `root/missing/../deep` resolves to `root/deep`.
  const directory = linkLayout();
  mkdirSync(join(directory, "root", "deep"));
  writeEnv(directory, `${directory}/root/missing/../deep`);
  assert.equal(load(directory).allowedRoot, join(directory, "root", "deep"));
});

// Review round 2026-10-10: python-dotenv, whose reading the loader follows, expands `${NAME}` and
// `${NAME:-default}` by default. The sample below is a scratch file read by python-dotenv 1.2.4
// (`dotenv_values`, interpolate on) with the process environment set to PROC below; each expected
// value is what it returned. A name resolves from the file's earlier values, then the process
// environment, then its default, then to nothing; a `$` that is not `${...}` stays.
const PROC: Record<string, string> = {
  HOME: "/h",
  EMPTY_PROC: "",
  PROC_ONLY: "fromproc",
  EARLIER: "procearlier",
  LATER: "proclater",
};

const DOTENV_SAMPLE = `A_HOME=\${HOME}/code
EARLIER=one
USES_EARLIER=\${EARLIER}-x
USES_LATER=\${LATER}-y
LATER=two
UNSET=\${NOPE_NOT_SET}|
DEF=\${NOPE_NOT_SET:-d}|
DEF_SET=\${EARLIER:-d}|
DEF_EMPTY=\${EMPTY_PROC:-d}|
NOBRACE=$HOME/x
DOLLAR=tok$en$
DOLLAR2=a$
SQ='\${HOME}/sq'
DQ="\${HOME}/dq"
BADCOLON=\${HOME:x}
NESTED=\${A:-\${HOME}}
EMPTYNAME=\${}|
EMPTYDEFNAME=\${:-zz}|
SELF=\${SELF}x
PROTO=\${constructor}|\${__proto__}|\${toString:-t}|
MULTI=\${HOME}\${HOME}
SPACE= \${HOME} 
ESC=\\\${HOME}
FROM_PROC=\${PROC_ONLY}!\${EARLIER}
export EXPORTED=\${HOME}/e
LAST_KEY=\${HOME}
`;

const DOTENV_EXPECTED: Record<string, string> = {
  A_HOME: "/h/code",
  EARLIER: "one",
  USES_EARLIER: "one-x",
  USES_LATER: "proclater-y",
  LATER: "two",
  UNSET: "|",
  DEF: "d|",
  DEF_SET: "one|",
  DEF_EMPTY: "|",
  NOBRACE: "$HOME/x",
  DOLLAR: "tok$en$",
  DOLLAR2: "a$",
  SQ: "/h/sq",
  DQ: "/h/dq",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal `${...}` of a .env value
  BADCOLON: "${HOME:x}",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal `${...}` of a .env value
  NESTED: "${HOME}",
  EMPTYNAME: "|",
  EMPTYDEFNAME: "zz|",
  SELF: "x",
  PROTO: "||t|",
  MULTI: "/h/h",
  SPACE: "/h",
  ESC: "\\/h",
  FROM_PROC: "fromproc!one",
  EXPORTED: "/h/e",
  LAST_KEY: "/h",
};

for (const [key, expected] of Object.entries(DOTENV_EXPECTED)) {
  test(`an env value is expanded as python-dotenv does [${key}]`, () => {
    assert.equal(expandEnv(DOTENV_SAMPLE, PROC)[key], expected);
  });
}

// The reading is Node's `util.parseEnv`, and `docs/setup.md` and the comment of `expandEnv` state
// where it differs from python-dotenv 1.2.1 (measured 2026-10-11 on Node 26.5.1).
const NODE_READS: ReadonlyArray<readonly [name: string, text: string, expected: string]> = [
  ["a # with no space before it starts a comment", "A=a#b", "a"],
  ["a value that is only a comment is empty", "A= # note", ""],
  ["a backslash and a t in double quotes stay two characters", 'A="x\\ty"', "x\\ty"],
  ["two backslashes in double quotes stay two", 'A="x\\\\y"', "x\\\\y"],
  ["a backslash in single quotes is kept", "A='x\\ny'", "x\\ny"],
  ["a quote after a backslash still ends the value", 'A="a\\"b"', "a\\"],
  ["\\n in double quotes is a line break", 'A="x\\ny"', "x\ny"],
];

for (const [name, text, expected] of NODE_READS) {
  test(`the file is read as Node reads it: ${name}`, () => {
    assert.equal(expandEnv(text, {}).A, expected);
  });
}

test("a name with a space, text after a quote and an unclosed quote are read, not skipped", () => {
  assert.equal(expandEnv("KEY WITH SPACE=1", {})["KEY WITH SPACE"], "1");
  assert.equal(expandEnv('B="p"q', {}).B, "p");
  assert.equal(expandEnv('A="open\nB=2', {}).A, '"open');
});

test("an env is expanded to the keys python-dotenv returned", () => {
  assert.deepEqual(expandEnv(DOTENV_SAMPLE, PROC), DOTENV_EXPECTED);
});

test("the root is read from the process environment by default", POSIX_ONLY, () => {
  const directory = scratch();
  mkdirSync(join(directory, "code"));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal `${...}` of a .env value
  writeEnv(directory, "${HOME}/code");
  assert.equal(load(directory, { HOME: directory }).allowedRoot, join(directory, "code"));
});

test("a root named by a variable defined earlier in the file", () => {
  const directory = scratch();
  mkdirSync(join(directory, "code"));
  const env = writeEnv(directory, directory);
  writeFileSync(env, `BASE=${directory}\n${readFileSync(env, "utf8")}`, { mode: 0o600 });
  writeFileSync(
    env,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal `${...}` of a .env value
    readFileSync(env, "utf8").replace(/^ALLOWED_ROOT=.*$/m, "ALLOWED_ROOT=${BASE}/code"),
  );
  assert.equal(load(directory, {}).allowedRoot, join(directory, "code"));
});

test("expanding an env never touches the process environment", () => {
  const before = { ...process.env };
  expandEnv(DOTENV_SAMPLE, PROC);
  assert.deepEqual({ ...process.env }, before);
});

// The agent is selected by name; the agent and the chat each get only the variables they name.

const MODULES: Modules = {
  defaults: { agent: "alpha" },
  agents: {
    alpha: { required: ["ALPHA_KEY"], optional: ["ALPHA_EXTRA"] },
    beta: { required: [], optional: [] },
  },
  chat: { required: ["DELTA_KEY", "DELTA_USER"], optional: ["DELTA_EXTRA"] },
};

/** Writes a private `.env` holding `lines` and returns the directory (its own ALLOWED_ROOT). */
function envWith(...lines: string[]): string {
  const directory = scratch();
  const env = join(directory, ".env");
  writeFileSync(env, `${lines.join("\n")}\n`);
  chmodSync(env, 0o600);
  return directory;
}

/** What the file holds for the two modules `MODULES` selects by default. */
function defaultLines(directory = "/", ...more: string[]): string[] {
  return [
    `ALLOWED_ROOT=${directory}`,
    "ALPHA_KEY=a-secret",
    "DELTA_KEY=d-secret",
    "DELTA_USER=d-user",
    ...more,
  ];
}

test("an absent selection variable means the registry's default agent", () => {
  const config = loadConfig(MODULES, envWith(...defaultLines()));
  assert.equal(config.agent, "alpha");
  assert.equal(config.chatVariables.DELTA_KEY, "d-secret");
});

test("the selection variable picks the agent and each module gets only its own variables", () => {
  const directory = envWith(...defaultLines("/", "PARDNER_AGENT=beta", "ALPHA_KEY=not-read"));
  const config = loadConfig(MODULES, directory);
  assert.equal(config.agent, "beta");
  assert.equal(config.chatVariables.DELTA_KEY, "d-secret");
  assert.equal(config.agentVariables.ALPHA_KEY, undefined); // beta reads none
});

test("a blank selection variable counts as absent", () => {
  const config = loadConfig(MODULES, envWith(...defaultLines("/", "PARDNER_AGENT=  ")));
  assert.equal(config.agent, "alpha");
});

test("a name the registry does not hold stops the start with the variable, the value and the valid names", () => {
  const refusal = (line: string): string => {
    try {
      loadConfig(MODULES, envWith(...defaultLines("/", line)));
    } catch (error) {
      assert.ok(error instanceof ConfigError);
      return error.message;
    }
    return assert.fail("the start was not refused");
  };
  assert.equal(
    refusal("PARDNER_AGENT=zeta"),
    'PARDNER_AGENT is "zeta", which this daemon does not hold; the valid names are: alpha, beta',
  );
  // A name of `Object.prototype` is no entry of the registry.
  assert.equal(
    refusal("PARDNER_AGENT=toString"),
    'PARDNER_AGENT is "toString", which this daemon does not hold; the valid names are: alpha, beta',
  );
});

test("a leftover PARDNER_CHAT line is a line the daemon does not read", () => {
  const config = loadConfig(MODULES, envWith(...defaultLines("/", "PARDNER_CHAT=relay")));
  assert.equal(config.agent, "alpha");
  assert.equal(config.chatVariables.DELTA_KEY, "d-secret");
});

test("a missing module variable is named with the chat's first, then the agent's, then the root", () => {
  const directory = envWith("PARDNER_AGENT=alpha");
  assert.throws(
    () => loadConfig(MODULES, directory),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.message ===
        `missing in ${join(directory, ".env")}: DELTA_KEY, DELTA_USER, ALPHA_KEY, ALLOWED_ROOT`,
  );
});

test("a module's variables give their value on lookup and show nothing otherwise", () => {
  const config = loadConfig(MODULES, envWith(...defaultLines("/", "ALPHA_EXTRA=a-extra")));
  for (const [variables, name, value] of [
    [config.agentVariables, "ALPHA_KEY", "a-secret"],
    [config.agentVariables, "ALPHA_EXTRA", "a-extra"],
    [config.chatVariables, "DELTA_KEY", "d-secret"],
    [config.chatVariables, "DELTA_USER", "d-user"],
  ] as const) {
    assert.equal(variables[name], value);
    assert.deepEqual(Object.keys(variables), []);
    assert.deepEqual(Object.entries({ ...variables }), []);
    assert.equal(JSON.stringify(variables), "{}");
    assert.ok(!inspect(variables).includes(value));
    assert.ok(!inspect(variables, { depth: null }).includes(value));
  }
  // Nor does the object they hang on show them, in any of the ways a log line reaches it.
  for (const text of [inspect(config), JSON.stringify(config), JSON.stringify({ ...config })]) {
    for (const secret of ["a-secret", "a-extra", "d-secret", "d-user"]) {
      assert.ok(!text.includes(secret), `${secret} is shown`);
    }
  }
});

test("a variable the module did not name is not handed to it", () => {
  const config = loadConfig(MODULES, envWith(...defaultLines("/", "GAMMA_KEY=g-secret")));
  assert.equal(config.chatVariables.GAMMA_KEY, undefined);
  assert.equal(config.agentVariables.DELTA_KEY, undefined);
});

const ME = process.getuid?.() ?? 0;

test(
  "a configuration folder open to others is closed to them, and the change is said once",
  POSIX_ONLY,
  () => {
    const directory = scratch();
    chmodSync(directory, 0o755);
    const said: string[] = [];
    privateConfigDir(directory, (line) => said.push(line));
    assert.equal(lstatSync(directory).mode & 0o777, 0o700);
    assert.equal(said.length, 1);
    assert.equal(said[0], `${directory} was mode 755; it is now 700`);
  },
);

test(
  "a private configuration folder, or none yet, is left alone and says nothing",
  POSIX_ONLY,
  () => {
    const directory = scratch();
    chmodSync(directory, 0o700);
    const said: string[] = [];
    privateConfigDir(directory, (line) => said.push(line));
    privateConfigDir(join(directory, "not-made-yet"), (line) => said.push(line));
    writeFileSync(join(directory, "a-file"), "");
    privateConfigDir(join(directory, "a-file", "pardner"), (line) => said.push(line));
    assert.equal(lstatSync(directory).mode & 0o777, 0o700);
    assert.deepEqual(said, []);
  },
);

test(
  "a configuration folder of another user is refused, untouched, naming the folder",
  POSIX_ONLY,
  () => {
    const directory = scratch();
    chmodSync(directory, 0o755);
    // The current user is taken to be someone else: the folder is owned by the test's user.
    assert.throws(
      () => privateConfigDir(directory, () => assert.fail("said"), { uid: ME + 1 }),
      (error) =>
        error instanceof ConfigError &&
        error.message === `${directory} must belong to the user running pardner`,
    );
    assert.equal(lstatSync(directory).mode & 0o777, 0o755);
  },
);

test("a configuration folder that is a link is refused", POSIX_ONLY, () => {
  const target = scratch();
  const link = join(scratch(), "pardner");
  symlinkSync(target, link);
  assert.throws(() => privateConfigDir(link, () => {}), /must be a folder, not a link/);
});

test(
  "a configuration folder that is a link, dangling or not, is refused naming the folder",
  POSIX_ONLY,
  () => {
    const holder = scratch();
    symlinkSync(scratch(), join(holder, "live"));
    symlinkSync(join(holder, "nowhere"), join(holder, "dangling"));
    for (const name of ["live", "dangling"]) {
      const link = join(holder, name);
      assert.throws(
        () => privateConfigDir(link, () => {}),
        (error) =>
          error instanceof ConfigError && error.message === `${link} must be a folder, not a link`,
        name,
      );
    }
  },
);

test("a file, or a FIFO, where the folder should be is refused as not a folder", POSIX_ONLY, () => {
  const holder = scratch();
  writeFileSync(join(holder, "file"), "");
  const made = spawnSync("mkfifo", [join(holder, "fifo")]);
  assert.equal(made.status, 0, String(made.stderr));
  for (const name of ["file", "fifo"]) {
    const path = join(holder, name);
    assert.throws(
      () => privateConfigDir(path, () => {}),
      (error) => error instanceof ConfigError && error.message === `${path} must be a folder`,
      name,
    );
  }
});

test("the tighten removes group and other permissions and keeps the owner's", POSIX_ONLY, () => {
  const directory = scratch();
  chmodSync(directory, 0o555);
  const said: string[] = [];
  privateConfigDir(directory, (line) => said.push(line));
  try {
    assert.equal(lstatSync(directory).mode & 0o777, 0o500);
    assert.deepEqual(said, [`${directory} was mode 555; it is now 500`]);
  } finally {
    chmodSync(directory, 0o700);
  }
});

test("the tighten keeps the setuid, setgid and sticky bits", POSIX_ONLY, () => {
  const directory = scratch();
  chmodSync(directory, 0o2755);
  const said: string[] = [];
  privateConfigDir(directory, (line) => said.push(line));
  assert.equal(lstatSync(directory).mode & 0o7777, 0o2700);
  assert.deepEqual(said, [`${directory} was mode 755; it is now 700`]);
});

test(
  "a folder the owner cannot enter is refused with the command to run, not narrowed",
  POSIX_ONLY,
  () => {
    const directory = scratch();
    chmodSync(directory, 0o644);
    try {
      assert.throws(
        () => privateConfigDir(directory, () => assert.fail("said")),
        (error) =>
          error instanceof ConfigError &&
          error.message === `${directory} cannot be read (mode 644); run: chmod 700 ${directory}`,
      );
      assert.equal(lstatSync(directory).mode & 0o777, 0o644);
    } finally {
      chmodSync(directory, 0o700);
    }
  },
);

test(
  "the command to run quotes a path with a space, and keeps a leading ~ to expand",
  POSIX_ONLY,
  () => {
    const directory = join(scratch(), "my config");
    mkdirSync(directory);
    chmodSync(directory, 0o644);
    try {
      assert.throws(
        () => privateConfigDir(directory, () => {}),
        (error) =>
          error instanceof ConfigError && error.message.endsWith(`run: chmod 700 '${directory}'`),
      );
      assert.throws(
        () => privateConfigDir(directory, () => {}, { label: "~/my config" }),
        (error) =>
          error instanceof ConfigError && error.message.endsWith("run: chmod 700 ~/'my config'"),
      );
    } finally {
      chmodSync(directory, 0o700);
    }
  },
);

test("the env's chmod command quotes a path with a space", POSIX_ONLY, () => {
  const directory = join(scratch(), "my config");
  mkdirSync(directory);
  const file = writeEnv(directory, directory, {}, 0o644);
  assert.throws(
    () => load(directory),
    (error: unknown) =>
      error instanceof ConfigError && error.message.endsWith(`run: chmod 600 '${file}'`),
  );
});

test("a folder whose mode cannot be changed is refused with the command to run", POSIX_ONLY, () => {
  const directory = scratch();
  chmodSync(directory, 0o755);
  for (const code of ["EPERM", "EROFS"]) {
    const failing = mock.method(fs, "fchmodSync", () => {
      throw Object.assign(new Error(`${code}: injected`), { code });
    });
    syncBuiltinESMExports();
    try {
      assert.throws(
        () => privateConfigDir(directory, () => assert.fail("said")),
        (error) =>
          error instanceof ConfigError &&
          error.message ===
            `${directory} grants access to others and its mode cannot be changed (${code}); run: chmod 700 ${directory}`,
        code,
      );
    } finally {
      failing.mock.restore();
      syncBuiltinESMExports();
    }
  }
  assert.equal(lstatSync(directory).mode & 0o777, 0o755);
});

test("a folder that cannot be read is refused with the command to run", {
  skip: (process.platform === "win32" || process.getuid?.() === 0) && "needs POSIX and not root",
}, () => {
  const directory = scratch();
  chmodSync(directory, 0o000);
  try {
    assert.throws(
      () => privateConfigDir(directory, () => {}),
      (error) =>
        error instanceof ConfigError &&
        error.message === `${directory} cannot be read (EACCES); run: chmod 700 ${directory}`,
    );
  } finally {
    chmodSync(directory, 0o700);
  }
});

test("the folder is named as the caller shows it", POSIX_ONLY, () => {
  const directory = scratch();
  chmodSync(directory, 0o755);
  const said: string[] = [];
  privateConfigDir(directory, (line) => said.push(line), { label: "~/pardner" });
  assert.deepEqual(said, ["~/pardner was mode 755; it is now 700"]);
  assert.throws(
    () => privateConfigDir(directory, () => {}, { uid: ME + 1, label: "~/pardner" }),
    /^ConfigError: ~\/pardner must belong/,
  );
});

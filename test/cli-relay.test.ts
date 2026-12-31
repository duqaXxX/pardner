/**
 * `pardner relay init|serve`: the arguments it reads, the names per instance, and what
 * `answerRelay` hands the child (a stub entry; see `test/host/relay-child.test.ts`).
 */
import assert from "node:assert/strict";

import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  answerRelay,
  machineRelayHost,
  type Output,
  parseArguments,
  type RelayHost,
} from "../src/cli.ts";
import { DEFAULT_INSTANCE } from "../src/core/instance.ts";
import { relayDirOf } from "../src/host/relay-child.ts";
import type { RelayManager } from "../src/host/service/relay.ts";
import type { Report } from "../src/host/service/seam.ts";

const relay = (action: string, name: string | null, listen: string | null) =>
  listen === null
    ? { kind: "relay", action, instance: { name } }
    : { kind: "relay", action, instance: { name }, listen };

const refused = (args: string[], reason: string, env = {}) =>
  assert.deepEqual(parseArguments(args, env), { kind: "invalid", reason });

test("relay init and relay serve parse, with an instance from the flag", () => {
  assert.deepEqual(parseArguments(["relay", "init"]), relay("init", null, null));
  assert.deepEqual(
    parseArguments(["relay", "init", "--instance", "mini"]),
    relay("init", "mini", null),
  );
  assert.deepEqual(
    parseArguments(["relay", "serve", "--listen", "0.0.0.0:7443"]),
    relay("serve", null, "0.0.0.0:7443"),
  );
  assert.deepEqual(
    parseArguments(["relay", "serve", "--instance", "mini", "--listen", "[::1]:7443"]),
    relay("serve", "mini", "[::1]:7443"),
  );
});

const pushFlags = [
  ["--environment", "sandbox"],
  ["--key", "keys/apns key.pem"],
  ["--key-id", "KEY1234567"],
  ["--team-id", "TEAM123456"],
  ["--topic", "com.example.app"],
];

test("relay push-key hands what follows it on as typed, for the relay to read and to refuse", () => {
  const given = (name: string | null, flags: string[]) => ({
    kind: "relay",
    action: "push-key",
    instance: { name },
    flags,
  });
  const flags = pushFlags.flat();
  assert.deepEqual(parseArguments(["relay", "push-key", ...flags]), given(null, flags));
  // `--instance` alone is the command line's, wherever it stands.
  assert.deepEqual(
    parseArguments(["relay", "push-key", "--topic", "b", "--instance", "mini", "now"]),
    given("mini", ["--topic", "b", "now"]),
  );
  assert.deepEqual(
    parseArguments(["relay", "push-key", "--key", "--listen"]),
    given(null, ["--key", "--listen"]),
  );
  assert.equal(parseArguments(["relay", "push-key", "--instance", "Bad"]).kind, "invalid");
});

test("relay service parses its three actions, with an instance from the flag", () => {
  assert.deepEqual(
    parseArguments(["relay", "service", "install", "--listen", "127.0.0.1:7443"]),
    relay("install", null, "127.0.0.1:7443"),
  );
  assert.deepEqual(
    parseArguments(["relay", "service", "install", "--instance", "mini", "--listen", "[::1]:7443"]),
    relay("install", "mini", "[::1]:7443"),
  );
  assert.deepEqual(
    parseArguments(["relay", "service", "uninstall", "--instance", "mini"]),
    relay("uninstall", "mini", null),
  );
  assert.deepEqual(parseArguments(["relay", "service", "list"]), relay("list", null, null));
  assert.equal(
    parseArguments(["relay", "service", "uninstall", "--instance", "Bad"]).kind,
    "invalid",
  );
});

test("PARDNER_INSTANCE does not apply to a relay, whatever it holds", () => {
  assert.deepEqual(
    parseArguments(["relay", "init"], { PARDNER_INSTANCE: "dev" }),
    relay("init", null, null),
  );
  assert.deepEqual(
    parseArguments(["relay", "init"], { PARDNER_INSTANCE: "Bad Name" }),
    relay("init", null, null),
  );
  // A variable that would be refused for a daemon does not stop a relay's list, either.
  assert.deepEqual(
    parseArguments(["relay", "service", "list"], { PARDNER_INSTANCE: "dev" }),
    relay("list", null, null),
  );
  assert.deepEqual(
    parseArguments(["relay", "service", "uninstall"], { PARDNER_INSTANCE: "dev" }),
    relay("uninstall", null, null),
  );
});

test("relay refuses what it does not know", () => {
  refused(["relay"], "relay needs init, serve, push-key or service");
  refused(["relay", "service"], "relay service needs install, uninstall or list");
  refused(["relay", "service", "start"], "relay service needs install, uninstall or list");
  refused(["relay", "service", "install"], "relay service install needs --listen <host>:<port>");
  refused(
    ["relay", "service", "install", "--listen", "h:70000"],
    "relay service install needs --listen <host>:<port>",
  );
  refused(
    ["relay", "service", "uninstall", "--listen", "h:1"],
    "relay service uninstall takes no --listen",
  );
  refused(["relay", "service", "list", "--listen", "h:1"], "relay service list takes no --listen");
  refused(["relay", "service", "list", "now"], 'unknown argument "now"');
  refused(
    ["relay", "service", "list", "--instance", "mini"],
    "relay service list takes no --instance: it lists every relay job",
  );
  refused(["relay", "init", "now"], 'unknown argument "now"');
  refused(["relay", "init", "--listen", "h:1"], "relay init takes no --listen");
  refused(["relay", "serve"], "relay serve needs --listen <host>:<port>");
  refused(["relay", "serve", "--listen", "host"], "relay serve needs --listen <host>:<port>");
  refused(["relay", "serve", "--listen", "h:70000"], "relay serve needs --listen <host>:<port>");
  refused(["relay", "serve", "--listen"], "--listen needs a value");
  refused(["relay", "serve", "--listen", "a:1", "--listen", "a:2"], "--listen is given twice");
  refused(
    ["relay", "init", "--instance", "default"],
    '--instance: the instance name "default" would read as the default instance, which has no name: leave the instance out to use it',
  );
  assert.equal(parseArguments(["relay", "init", "--instance", "Bad"]).kind, "invalid");
});

test("the relay's folder is per instance", () => {
  assert.equal(relayDirOf(null, "/h"), "/h/.local/share/pardner-relay");
  assert.equal(relayDirOf("mini", "/h"), "/h/.local/share/pardner-relay-mini");
});

/** A job manager that records what it is asked and answers `report`. */
const calls: string[] = [];
const report: Report = { code: 0, out: ["said"], err: [] };
const manager: RelayManager = {
  install: (program, directory, listen) => {
    calls.push(`install ${program.node} ${program.entry} ${directory} ${listen}`);
    return report;
  },
  uninstall: (directory) => {
    calls.push(`uninstall ${directory}`);
    return report;
  },
  restart: () => report,
  list: () => {
    calls.push("list");
    return report;
  },
  instances: () => ({ rows: [], refused: [] }),
};

function setup(t: { after(fn: () => void): void }) {
  calls.length = 0;
  const home = mkdtempSync(join(tmpdir(), "pardner-test-cli-relay-"));
  const entry = join(home, "main.mjs");
  writeFileSync(
    entry,
    'import { writeFileSync } from "node:fs";\nwriteFileSync(process.env.STUB_OUT, JSON.stringify(process.argv.slice(2)));\nprocess.exit(5);\n',
  );
  process.env.STUB_OUT = join(home, "args.json");
  t.after(() => {
    delete process.env.STUB_OUT;
    rmSync(home, { recursive: true, force: true });
  });
  const host: RelayHost = {
    home,
    relayProgram: () => ({ node: process.execPath, entry }),
    relayServiceProgram: () => ({ node: "/n/node", entry }),
    relayService: () => manager,
    interactive: () => true,
    ask: async () => "",
    hostname: () => "mac-mini.lan",
  };
  const err: string[] = [];
  const output: Output = { out: () => {}, err: (text) => err.push(text) };
  return { home, host, output, err };
}

test("init makes the parent folder with mode 0700 and runs the entry with the instance's directory", async (t) => {
  const { home, host, output } = setup(t);
  const code = await answerRelay(relay("init", "mini", null) as never, output, host);
  assert.equal(code, 5, "the child's exit code");
  const dir = relayDirOf("mini", home);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "args.json"), "utf8")), [
    "init",
    "--dir",
    dir,
    "--address",
    "mac-mini.local:4433",
  ]);
  assert.equal(statSync(join(home, ".local", "share")).mode & 0o777, 0o700);
  // `~/.local` takes the default mode, as a folder made here with none: never 0700 because of
  // the share folder's.
  mkdirSync(join(home, "default-mode"));
  assert.equal(
    statSync(join(home, ".local")).mode & 0o777,
    statSync(join(home, "default-mode")).mode & 0o777,
  );
  assert.equal(existsSync(dir), false, "the relay's own init makes the directory, not the CLI");
});

/** The `--address` the child got, or null where no child ran. */
const addressOf = (home: string): string | null =>
  existsSync(join(home, "args.json"))
    ? JSON.parse(readFileSync(join(home, "args.json"), "utf8"))[4]
    : null;

const UNDIALABLE = (host: string) =>
  `no device can reach a relay at ${host}: give the name or address your devices call. What the relay listens on is set by "service install --listen".`;

test("relay init takes --address, read as a relay's address, and no other action does", () => {
  assert.deepEqual(parseArguments(["relay", "init", "--address", " [::1]:04433 "]), {
    kind: "relay",
    action: "init",
    instance: DEFAULT_INSTANCE,
    address: "[::1]:4433",
  });
  for (const bad of ["no-port", "h:0", "h:65536", `${"a".repeat(255)}:1`]) {
    refused(
      ["relay", "init", "--address", bad],
      "--address: write the address as host:port, for example 127.0.0.1:4433.",
    );
  }
  for (const [typed, host] of [
    ["0.0.0.0:4433", "0.0.0.0"],
    ["0.0.0.0.:4433", "0.0.0.0."],
    ["[::]:4433", "::"],
    ["[0:0:0:0:0:0:0:0]:4433", "0:0:0:0:0:0:0:0"],
    ["0:4433", "0"],
    ["00.00.00.00:4433", "00.00.00.00"],
    ["[::0.0.0.0]:4433", "::0.0.0.0"],
    ["[::ffff:0.0.0.0]:4433", "::ffff:0.0.0.0"],
  ] as const) {
    refused(["relay", "init", "--address", typed], `--address: ${UNDIALABLE(host)}`);
  }
  refused(["relay", "init", "--address"], "--address needs a value");
  refused(["relay", "init", "--address", "a:1", "--address", "a:1"], "--address is given twice");
  refused(
    ["relay", "serve", "--listen", "h:1", "--address", "a:1"],
    "relay serve takes no --address",
  );
  refused(
    ["relay", "service", "list", "--address", "a:1"],
    "relay service list takes no --address",
  );
});

test("init asks the address, Enter taking this Mac's name; --address asks nothing", async (t) => {
  for (const [typed, flag, address] of [
    ["", undefined, "mac-mini.local:4433"],
    [" relay.example:443 ", undefined, "relay.example:443"],
    [undefined, "10.0.0.2:4433", "10.0.0.2:4433"],
  ] as const) {
    const { home, host, output } = setup(t);
    const questions: string[] = [];
    host.ask = async (question) => {
      questions.push(question);
      return typed ?? assert.fail("asked");
    };
    const args = ["relay", "init", ...(flag === undefined ? [] : ["--address", flag])];
    assert.equal(await answerRelay(parseArguments(args) as never, output, host), 5);
    assert.equal(addressOf(home), address);
    assert.deepEqual(
      questions,
      flag === undefined
        ? ["Address your devices reach this relay at (Enter for mac-mini.local:4433): "]
        : [],
    );
  }
});

test("a refused address is asked again; Ctrl-C and no terminal run nothing", async (t) => {
  const { home, host, output, err } = setup(t);
  const answers = ["nowhere", "0.0.0.0:4433", "h:1"];
  host.ask = async () => answers.shift() as string;
  await answerRelay(relay("init", null, null) as never, output, host);
  assert.match(err.join(""), /write the address as host:port/);
  assert.ok(err.join("").includes(`pardner relay: ${UNDIALABLE("0.0.0.0")}\n`));
  assert.equal(addressOf(home), "h:1");

  const stopped = setup(t);
  stopped.host.ask = async () => {
    throw new DOMException("The input ended", "AbortError");
  };
  const code = await answerRelay(relay("init", null, null) as never, stopped.output, stopped.host);
  assert.equal(code, 130);
  assert.equal(addressOf(stopped.home), null);
  assert.equal(existsSync(join(stopped.home, ".local")), false);

  const piped = setup(t);
  piped.host.interactive = () => false;
  piped.host.ask = async () => assert.fail("asked");
  assert.equal(await answerRelay(relay("init", null, null) as never, piped.output, piped.host), 1);
  assert.match(piped.err.join(""), /without a terminal, give --address <host>:<port>/);
  assert.equal(addressOf(piped.home), null);
});

test("a Mac whose name makes no address is offered no default", async (t) => {
  const { home, host, output, err } = setup(t);
  host.hostname = () => "";
  const questions: string[] = [];
  const answers = ["", "h:1"];
  host.ask = async (question) => {
    questions.push(question);
    return answers.shift() as string;
  };
  await answerRelay(relay("init", null, null) as never, output, host);
  assert.deepEqual(questions, Array(2).fill("Address your devices reach this relay at: "));
  assert.match(err.join(""), /write the address as host:port/);
  assert.equal(addressOf(home), "h:1");
});

test("init leaves a ~/.local/share that exists as it is", async (t) => {
  const { home, host, output } = setup(t);
  const share = join(home, ".local", "share");
  mkdirSync(share, { recursive: true, mode: 0o755 });
  chmodSync(share, 0o755);
  await answerRelay(relay("init", null, null) as never, output, host);
  assert.equal(statSync(share).mode & 0o777, 0o755);
});

test("serve passes the directory and the address", async (t) => {
  const { home, host, output } = setup(t);
  await answerRelay(relay("serve", null, "127.0.0.1:0") as never, output, host);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "args.json"), "utf8")), [
    "serve",
    "--dir",
    relayDirOf(null, home),
    "--listen",
    "127.0.0.1:0",
  ]);
});

test("push-key passes the directory and its flags to the relay's entry", async (t) => {
  const { home, host, output } = setup(t);
  const flags = pushFlags.flat();
  const invocation = parseArguments(["relay", "push-key", "--instance", "mini", ...flags]);
  assert.equal(await answerRelay(invocation as never, output, host), 5);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "args.json"), "utf8")), [
    "push-key",
    "--dir",
    relayDirOf("mini", home),
    ...flags,
  ]);
});

test("an entry that is missing is told on stderr and gives 1", async (t) => {
  const { host, output, err } = setup(t);
  host.relayProgram = () => {
    throw new Error("ENOENT: no such file, realpath '/x/relay/main.ts'");
  };
  assert.equal(await answerRelay(relay("serve", null, "h:1") as never, output, host), 1);
  assert.match(err.join(""), /^pardner relay: ENOENT/);
});

test("the relay runs on this command's Node, from the entry beside this command", () => {
  const { node, entry } = machineRelayHost.relayProgram();
  assert.equal(node, process.execPath, "the Node that passed main.ts's version check");
  assert.ok(entry.endsWith(join("src", "relay", "main.ts")), entry);
  assert.ok(existsSync(entry), entry);
});

test("the relay's job runs on the Node the daemon's job uses, from the same entry", () => {
  const { entry } = machineRelayHost.relayProgram();
  assert.equal(machineRelayHost.relayServiceProgram().entry, entry);
});

const outputOf = (t: { after(fn: () => void): void }) => {
  const made = setup(t);
  const out: string[] = [];
  const output: Output = { out: (text) => out.push(text), err: (text) => made.err.push(text) };
  return { ...made, output, out };
};

/** A relay that `init` made: the directory holds the key file. */
function initialised(home: string, name: string | null): string {
  const dir = relayDirOf(name, home);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "key"), "");
  return dir;
}

test("install refuses a directory with no key file, and asks the manager nothing", async (t) => {
  const { home, host, output, err } = outputOf(t);
  const code = await answerRelay(relay("install", "mini", "127.0.0.1:7443") as never, output, host);
  assert.equal(code, 1);
  assert.equal(
    err.join(""),
    `pardner relay: ${relayDirOf("mini", home)} holds no relay: \`pardner relay init --instance mini\` makes it.\n`,
  );
  assert.deepEqual(calls, []);
});

test("install refuses a directory a running relay holds", {
  skip: process.platform !== "darwin",
}, async (t) => {
  const { home, host, output, err } = outputOf(t);
  const dir = initialised(home, null);
  // A relay holds its directory with `O_EXLOCK` (0x20 on macOS, which Node does not export).
  const fd = openSync(
    dir,
    constants.O_RDONLY | constants.O_DIRECTORY | 0x20 | constants.O_NONBLOCK,
  );
  t.after(() => closeSync(fd));
  assert.equal(
    await answerRelay(relay("install", null, "127.0.0.1:7443") as never, output, host),
    1,
  );
  assert.equal(
    err.join(""),
    `pardner relay: a relay is running on ${dir}: \`pardner relay service uninstall\` stops one installed as a service, \`pgrep -f relay/main\` finds one started by hand, to stop with \`kill\`; then install.\n`,
  );
  assert.deepEqual(calls, []);
});

test("install hands the manager the service program, the directory and the address, and prints its lines", async (t) => {
  const { home, host, output, out } = outputOf(t);
  const dir = initialised(home, "mini");
  assert.equal(
    await answerRelay(relay("install", "mini", "0.0.0.0:7443") as never, output, host),
    0,
  );
  assert.deepEqual(calls, [`install /n/node ${join(home, "main.mjs")} ${dir} 0.0.0.0:7443`]);
  assert.deepEqual(out, ["said\n"]);
});

test("uninstall and list go to the manager; a system with none refuses", async (t) => {
  const { home, host, output } = outputOf(t);
  assert.equal(await answerRelay(relay("uninstall", "mini", null) as never, output, host), 0);
  assert.equal(await answerRelay(relay("list", null, null) as never, output, host), 0);
  assert.deepEqual(calls, [`uninstall ${relayDirOf("mini", home)}`, "list"]);
  const refusing = outputOf(t);
  refusing.host.relayService = () => null;
  assert.equal(
    await answerRelay(relay("list", null, null) as never, refusing.output, refusing.host),
    1,
  );
  assert.equal(
    refusing.err.join(""),
    "pardner relay: it runs as a service on macOS only, for now.\n",
  );
});

test("a manager's refusal is printed on stderr with its status", async (t) => {
  const { host, output, err } = outputOf(t);
  host.relayService = () => ({ ...manager, uninstall: () => ({ code: 1, out: [], err: ["no"] }) });
  assert.equal(await answerRelay(relay("uninstall", null, null) as never, output, host), 1);
  assert.deepEqual(err, ["no\n"]);
});

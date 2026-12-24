/**
 * What every LaunchAgent does with its file, whichever program it runs: each step of an install
 * and of its undo, and what a listing does with a folder it cannot read. Each row runs over both
 * kinds of service, through their own `install` and `instances`. `launchctl` is faked at `Run`,
 * `plutil` too unless a test says otherwise, and every home is a temporary folder.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runCommand } from "../../../src/host/run.ts";
import { agentLogPath } from "../../../src/host/service/launch-agent.ts";
import { Launchd, logPath, plistFor } from "../../../src/host/service/launchd.ts";
import { RELAY, RelayLaunchd, relayPlistFor } from "../../../src/host/service/relay.ts";
import type { InstanceListing, Report, Run } from "../../../src/host/service/seam.ts";
import { type Call, recordingRun, home as temporaryHome } from "../../support/launch-agent.ts";

const UID = 501;
const PROGRAM = {
  node: "/opt/homebrew/bin/node",
  main: "/Us" + "ers/alice/lib/node_modules/pardner/dist/main.js",
  npmBin: null,
  agentExecutables: [],
};
const RELAY_PROGRAM = {
  node: PROGRAM.node,
  entry: "/Us" + "ers/alice/lib/node_modules/pardner/dist/relay/main.js",
};
const NONE = "PID\tStatus\tLabel\n";
// Folder modes, and root ignores them: not on Windows, nor as root.
const POSIX = { skip: process.platform === "win32" || process.getuid?.() === 0 };

interface Kind {
  name: string;
  label: string;
  /** Whether a load is preceded by `enable` and an undone one followed by `disable`. */
  stops: boolean;
  noun: string;
  text(home: string): string;
  install(home: string, run: Run): Report;
  instances(home: string, run: Run): InstanceListing;
}

const daemon = (home: string, run: Run) =>
  new Launchd({ home, uid: UID, instance: null, configDir: join(home, ".config"), run });
const relay = (home: string, run: Run) => new RelayLaunchd({ home, uid: UID, instance: null, run });

const KINDS: readonly Kind[] = [
  {
    name: "daemon",
    label: "local.pardner",
    stops: true,
    noun: "pardner instance",
    text: (home) => plistFor(PROGRAM, logPath(home, null)),
    install: (home, run) => daemon(home, run).install(PROGRAM),
    instances: (home, run) => daemon(home, run).instances(),
  },
  {
    name: "relay",
    label: "local.pardner-relay",
    stops: false,
    noun: "pardner relay job",
    text: (home) =>
      relayPlistFor(RELAY_PROGRAM, "/d", "h:1", agentLogPath(RELAY, home, null), null),
    install: (home, run) => relay(home, run).install(RELAY_PROGRAM, "/d", "h:1"),
    instances: (home, run) => relay(home, run).instances(),
  },
];

interface Home {
  path: string;
  agents: string;
  plist: string;
  temporary: string;
  earlier: string;
}

/** A home with a space and an accent in its path, and the names an install of `kind` uses in it. */
function home(t: { after(fn: () => void): void }, kind: Kind): Home {
  const path = temporaryHome(t, "a home é");
  const agents = join(path, "Library", "LaunchAgents");
  mkdirSync(agents, { recursive: true });
  const plist = join(agents, `${kind.label}.plist`);
  return {
    path,
    agents,
    plist,
    temporary: `${plist}.${process.pid}.tmp`,
    earlier: `${plist}.${process.pid}.earlier`,
  };
}

interface Script {
  /** The calls (`launchctl bootstrap`, `plutil -lint`) that end with status 1. */
  fail?: readonly string[];
  /** What each `launchctl list` in turn answers, the last one from then on; null fails it. */
  lists?: readonly (string | null)[];
  /** Run as the call is made, before it is answered. */
  on?: Record<string, () => void>;
}

function fake(script: Script = {}) {
  let listed = 0;
  return recordingRun((command, args) => {
    const key = `${command} ${args[0]}`;
    script.on?.[key]?.();
    if (key === "launchctl list") {
      const lists = script.lists ?? [NONE];
      const answer = lists[Math.min(listed++, lists.length - 1)] as string | null;
      return answer === null ? { status: 1, stderr: "Could not connect" } : { stdout: answer };
    }
    return script.fail?.includes(key) ? { status: 1, stderr: "refused" } : undefined;
  });
}

/** Each call as its command and first argument. */
const keys = (run: { calls: Call[] }) =>
  run.calls.map(({ command, args }) => `${command} ${args[0]}`);

const BOOTSTRAP = "launchctl bootstrap";
const REFUSED = "launchctl bootstrap failed: refused";
const BINARY = Buffer.from([0x62, 0x70, 0x6c, 0x69, 0x73, 0x74, 0x30, 0x30, 0xff, 0xfe, 0x00]);

/** What tells a file from a copy of it. */
function identity(file: string): unknown {
  const { ino, mode, nlink, mtimeMs } = lstatSync(file);
  return { ino, mode, nlink, mtimeMs };
}

for (const kind of KINDS) {
  const named = (title: string) => `${kind.name}: ${title}`;
  const PLIST = `${kind.label}.plist`;

  test(
    named("a success leaves the new file alone, mode 0644 whatever the earlier one had"),
    (t) => {
      // The mode asked for passes through the umask: the usual one, whatever this run's is.
      const umask = process.umask(0o022);
      t.after(() => process.umask(umask));
      const h = home(t, kind);
      writeFileSync(h.plist, "earlier", { mode: 0o600 });
      const run = fake();
      assert.equal(kind.install(h.path, run).code, 0);
      assert.equal(readFileSync(h.plist, "utf8"), kind.text(h.path));
      assert.equal(statSync(h.plist).mode & 0o777, 0o644);
      assert.deepEqual(readdirSync(h.agents), [PLIST]);
      assert.deepEqual(keys(run), [
        "launchctl list",
        "plutil -lint",
        ...(kind.stops ? ["launchctl enable"] : []),
        BOOTSTRAP,
      ]);
    },
  );

  test(named("the path holds the earlier file whole until plutil has read the new one"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "earlier");
    let seen: string[] = [];
    const run = fake({
      on: {
        "plutil -lint": () => {
          seen = [readFileSync(h.plist, "utf8"), readFileSync(h.temporary, "utf8")];
        },
      },
    });
    assert.equal(kind.install(h.path, run).code, 0);
    assert.deepEqual(seen, ["earlier", kind.text(h.path)]);
  });

  test(
    named("a folder it cannot write leaves the earlier file, and nothing is asked of it"),
    POSIX,
    (t) => {
      const h = home(t, kind);
      writeFileSync(h.plist, "earlier");
      chmodSync(h.agents, 0o500);
      const run = fake();
      const report = kind.install(h.path, run);
      assert.equal(report.code, 1);
      assert.match(report.err[0] as string, /^EACCES: permission denied/);
      assert.equal(readFileSync(h.plist, "utf8"), "earlier");
      assert.deepEqual(keys(run), ["launchctl list"]);
    },
  );

  test(named("a temporary file a killed install left is removed by the next, which fails"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.temporary, "half a text");
    const report = kind.install(h.path, fake());
    assert.match(report.err[0] as string, /^EEXIST/);
    assert.deepEqual(readdirSync(h.agents), []);
    assert.equal(kind.install(h.path, fake()).code, 0);
  });

  test(named("a plist plutil refuses never touches the earlier file"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "earlier");
    const before = identity(h.plist);
    const run = fake({ fail: ["plutil -lint"] });
    const report = kind.install(h.path, run);
    assert.equal(report.code, 1);
    assert.deepEqual(report.err, [`plutil refused ${h.plist}: refused`]);
    assert.deepEqual(identity(h.plist), before);
    assert.equal(readFileSync(h.plist, "utf8"), "earlier");
    assert.deepEqual(readdirSync(h.agents), [PLIST]);
    assert.deepEqual(keys(run), ["launchctl list", "plutil -lint"]);
  });

  test(
    named("a plist plutil refuses leaves no file where there was none, and loads nothing"),
    (t) => {
      const h = home(t, kind);
      const run = fake({ fail: ["plutil -lint"] });
      const report = kind.install(h.path, run);
      assert.equal(report.code, 1);
      assert.deepEqual(report.err, [`plutil refused ${h.plist}: refused`]);
      assert.deepEqual(readdirSync(h.agents), []);
      assert.deepEqual(keys(run), ["launchctl list", "plutil -lint"]);
    },
  );

  test(named("a rename that fails removes the second name it had made"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "earlier");
    const before = identity(h.plist);
    // The temporary file is gone by the time it is renamed.
    const report = kind.install(
      h.path,
      fake({ on: { "plutil -lint": () => rmSync(h.temporary) } }),
    );
    assert.match(report.err[0] as string, /^ENOENT/);
    assert.deepEqual(identity(h.plist), before);
    assert.deepEqual(readdirSync(h.agents), [PLIST]);
  });

  test(named("an earlier file an older install kept under the same pid is not deleted"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "the owner's");
    const kept = fake({ fail: [BOOTSTRAP], lists: [NONE, null] });
    assert.equal(kind.install(h.path, kept).code, 1);
    const report = kind.install(h.path, fake());
    assert.equal(report.code, 1);
    assert.match(report.err[0] as string, /^EEXIST/);
    assert.equal(readFileSync(h.earlier, "utf8"), "the owner's");
    assert.equal(readFileSync(h.plist, "utf8"), kind.text(h.path));
    assert.ok(!existsSync(h.temporary));
  });

  test(named("a folder where the plist goes is reported and left as it is"), (t) => {
    const h = home(t, kind);
    mkdirSync(h.plist);
    assert.equal(kind.install(h.path, fake()).code, 1);
    assert.ok(statSync(h.plist).isDirectory());
    assert.deepEqual(readdirSync(h.agents), [PLIST]);
  });

  test(named("a failed load with no earlier file removes the new one"), (t) => {
    const h = home(t, kind);
    const run = fake({ fail: [BOOTSTRAP] });
    const report = kind.install(h.path, run);
    assert.equal(report.code, 1);
    assert.deepEqual(report.err, [REFUSED, `Removed ${h.plist}.`]);
    assert.deepEqual(readdirSync(h.agents), []);
    assert.ok(!keys(run).includes("launchctl disable"), "there was no service to keep stopped");
  });

  test(
    named("a failed load puts the earlier file back, disabled only for a kind that stops"),
    (t) => {
      const h = home(t, kind);
      writeFileSync(h.plist, "earlier");
      const run = fake({ fail: [BOOTSTRAP] });
      const report = kind.install(h.path, run);
      assert.equal(report.code, 1);
      assert.deepEqual(report.err, [REFUSED, `Put back the earlier ${h.plist}.`]);
      assert.equal(readFileSync(h.plist, "utf8"), "earlier");
      assert.deepEqual(readdirSync(h.agents), [PLIST]);
      assert.deepEqual(keys(run), [
        "launchctl list",
        "plutil -lint",
        ...(kind.stops ? ["launchctl enable"] : []),
        BOOTSTRAP,
        "launchctl list",
        ...(kind.stops ? ["launchctl disable"] : []),
      ]);
    },
  );

  test(named("a disable that fails after the put-back is said"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "earlier");
    const run = fake({ fail: [BOOTSTRAP, "launchctl disable"] });
    const said =
      "Could not disable the service again: launchctl disable failed: refused. It may start at the next login.";
    assert.deepEqual(kind.install(h.path, run).err, [
      REFUSED,
      ...(kind.stops ? [said] : []),
      `Put back the earlier ${h.plist}.`,
    ]);
    assert.equal(readFileSync(h.plist, "utf8"), "earlier");
    assert.deepEqual(readdirSync(h.agents), [PLIST]);
  });

  for (const [what, bytes, mode] of [
    ["a binary file", BINARY, 0o644],
    ["a file of mode 0600", Buffer.from("earlier"), 0o600],
    ["a file with the very text of the new one", null, 0o600],
  ] as const) {
    test(named(`${what} is put back as the same file`), (t) => {
      const h = home(t, kind);
      writeFileSync(h.plist, bytes ?? kind.text(h.path), { mode });
      const content = readFileSync(h.plist);
      const before = identity(h.plist);
      assert.equal(kind.install(h.path, fake({ fail: [BOOTSTRAP] })).code, 1);
      assert.deepEqual(identity(h.plist), before);
      assert.deepEqual(readFileSync(h.plist), content);
      assert.deepEqual(readdirSync(h.agents), [PLIST]);
    });
  }

  for (const target of ["dotfile", "missing"]) {
    for (const failing of ["plutil -lint", BOOTSTRAP]) {
      test(named(`a link to ${target} comes back after ${failing} fails`), POSIX, (t) => {
        const h = home(t, kind);
        writeFileSync(join(h.agents, "dotfile"), "linked to");
        symlinkSync(target, h.plist);
        assert.equal(kind.install(h.path, fake({ fail: [failing] })).code, 1);
        assert.equal(readlinkSync(h.plist), target);
        assert.equal(readFileSync(join(h.agents, "dotfile"), "utf8"), "linked to");
        assert.deepEqual(readdirSync(h.agents).sort(), ["dotfile", PLIST].sort());
      });
    }
  }

  test(named("a success replaces a link by a file and leaves what it named"), POSIX, (t) => {
    const h = home(t, kind);
    writeFileSync(join(h.agents, "dotfile"), "linked to");
    symlinkSync("dotfile", h.plist);
    assert.equal(kind.install(h.path, fake()).code, 0);
    assert.ok(lstatSync(h.plist).isFile());
    assert.equal(readFileSync(join(h.agents, "dotfile"), "utf8"), "linked to");
    assert.deepEqual(readdirSync(h.agents).sort(), ["dotfile", PLIST].sort());
  });

  test(named("the job another install loaded meanwhile keeps the file"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "earlier");
    const run = fake({ fail: [BOOTSTRAP], lists: [NONE, `${NONE}7\t0\t${kind.label}\n`] });
    assert.deepEqual(kind.install(h.path, run).err, [REFUSED]);
    assert.equal(readFileSync(h.plist, "utf8"), kind.text(h.path));
    assert.deepEqual(readdirSync(h.agents), [PLIST]);
    assert.ok(!keys(run).includes("launchctl disable"));
  });

  for (const earlier of [true, false]) {
    const state = earlier ? "with" : "without";
    test(named(`another install's text is left alone, ${state} an earlier file`), (t) => {
      const h = home(t, kind);
      if (earlier) writeFileSync(h.plist, "earlier");
      // The other install has put its file in place and has not loaded it yet.
      const run = fake({
        fail: [BOOTSTRAP],
        on: {
          [BOOTSTRAP]: () => {
            writeFileSync(`${h.plist}.other`, "another install's");
            renameSync(`${h.plist}.other`, h.plist);
          },
        },
      });
      assert.deepEqual(kind.install(h.path, run).err, [REFUSED]);
      assert.equal(readFileSync(h.plist, "utf8"), "another install's");
      assert.deepEqual(readdirSync(h.agents), [PLIST]);
      assert.ok(!keys(run).includes("launchctl disable"));
    });
  }

  test(named("a put-back over the same file leaves no second name"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, kind.text(h.path));
    // Two installs of the same text overlap, and the other one's put-back has run: the plist and
    // this install's earlier name are then one file, which `rename` leaves under both names.
    const run = fake({
      fail: [BOOTSTRAP],
      on: {
        [BOOTSTRAP]: () => {
          linkSync(h.earlier, `${h.plist}.other`);
          renameSync(`${h.plist}.other`, h.plist);
        },
      },
    });
    assert.equal(kind.install(h.path, run).err.at(-1), `Put back the earlier ${h.plist}.`);
    assert.deepEqual(readdirSync(h.agents), [PLIST]);
  });

  for (const earlier of [true, false]) {
    const state = earlier ? "with" : "without";
    test(
      named(`a launchctl that cannot list leaves the new file, ${state} an earlier one`),
      (t) => {
        const h = home(t, kind);
        if (earlier) writeFileSync(h.plist, "earlier");
        const report = kind.install(h.path, fake({ fail: [BOOTSTRAP], lists: [NONE, null] }));
        const left = `Left ${h.plist} as this install wrote it: launchd does not say whether the service is loaded.`;
        assert.deepEqual(report.err, [
          REFUSED,
          earlier ? `${left} The earlier one is kept as ${h.earlier}.` : left,
        ]);
        assert.equal(readFileSync(h.plist, "utf8"), kind.text(h.path));
        assert.deepEqual(
          readdirSync(h.agents).sort(),
          earlier ? [PLIST, `${PLIST}.${process.pid}.earlier`] : [PLIST],
        );
        if (earlier) assert.equal(readFileSync(h.earlier, "utf8"), "earlier");
      },
    );
  }

  test(named("a put-back that fails says where the earlier file is kept"), POSIX, (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "earlier");
    const run = fake({ fail: [BOOTSTRAP], on: { [BOOTSTRAP]: () => chmodSync(h.agents, 0o500) } });
    const report = kind.install(h.path, run);
    assert.equal(report.err.length, 2);
    assert.equal(report.err[0], REFUSED);
    assert.ok(
      report.err[1]?.startsWith(`Could not put back the earlier ${h.plist}: EACCES: `),
      report.err[1],
    );
    assert.ok(report.err[1]?.endsWith(`. It is kept as ${h.earlier}.`), report.err[1]);
    assert.equal(readFileSync(h.earlier, "utf8"), "earlier");
  });

  test(named("a new file that cannot be removed is named after launchctl's words"), POSIX, (t) => {
    const h = home(t, kind);
    const run = fake({ fail: [BOOTSTRAP], on: { [BOOTSTRAP]: () => chmodSync(h.agents, 0o500) } });
    const report = kind.install(h.path, run);
    assert.equal(report.err.length, 2);
    assert.equal(report.err[0], REFUSED);
    assert.ok(report.err[1]?.startsWith(`Could not remove ${h.plist}: EACCES, `), report.err[1]);
  });

  test(
    named("an earlier file that cannot be removed keeps the success and is named"),
    POSIX,
    (t) => {
      const h = home(t, kind);
      writeFileSync(h.plist, "earlier");
      const run = fake({ on: { [BOOTSTRAP]: () => chmodSync(h.agents, 0o500) } });
      const report = kind.install(h.path, run);
      assert.equal(report.code, 0);
      assert.equal(report.out[0], `Wrote ${h.plist}.`);
      const last = report.out.at(-1) as string;
      assert.ok(
        last.startsWith(`Could not remove ${h.earlier}, which holds the earlier plist: EACCES, `),
        last,
      );
      assert.ok(existsSync(h.earlier));
    },
  );

  test(named("the real plutil reads the temporary file, and the listing reads what it left"), {
    skip: process.platform !== "darwin",
  }, (t) => {
    const h = home(t, kind);
    const faked = fake();
    const run: Run = (command, args) =>
      command === "plutil" ? runCommand(command, args) : faked(command, args);
    assert.deepEqual(kind.install(h.path, run).err, []);
    const listing = kind.instances(h.path, run);
    assert.ok("rows" in listing);
    assert.deepEqual(listing.refused, []);
    assert.deepEqual(
      listing.rows.map((row) => row.instance),
      [null],
    );
  });

  test(named("what an install leaves beside a plist is no service to the listing"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.temporary, "x");
    writeFileSync(h.earlier, "x");
    assert.deepEqual(kind.instances(h.path, fake()), { rows: [], refused: [] });
  });

  test(named("a plist that cannot be read gives that reason, whatever its name says"), (t) => {
    const h = home(t, kind);
    writeFileSync(join(h.agents, `${kind.label}.Bad_Name.plist`), "x");
    const listing = kind.instances(h.path, fake({ fail: ["plutil -convert"] }));
    assert.ok("refused" in listing);
    assert.equal(listing.refused.length, 1);
    assert.match(listing.refused[0] as string, /Bad_Name\.plist: .*: its plist cannot be read$/);
  });

  test(named("a plist with no Label says so"), (t) => {
    const h = home(t, kind);
    writeFileSync(h.plist, "x");
    const facts = JSON.stringify({ ProgramArguments: ["/n/node", "/c/dist/main.js"] });
    const run = recordingRun((command) => ({ stdout: command === "plutil" ? facts : NONE }));
    assert.deepEqual(kind.instances(h.path, run), {
      rows: [],
      refused: [`${PLIST}: not a ${kind.noun} it can manage: it has no Label`],
    });
  });

  test(named("a home with no LaunchAgents folder has no service"), (t) => {
    const h = home(t, kind);
    rmSync(join(h.path, "Library"), { recursive: true });
    assert.deepEqual(kind.instances(h.path, fake()), { rows: [], refused: [] });
  });

  for (const [what, folder] of [
    ["LaunchAgents", ["Library", "LaunchAgents"]],
    ["Library", ["Library"]],
  ] as const) {
    test(named(`a ${what} folder that cannot be read is the listing's failure`), POSIX, (t) => {
      const h = home(t, kind);
      chmodSync(join(h.path, ...folder), 0o000);
      const listing = kind.instances(h.path, fake());
      assert.ok("failure" in listing, JSON.stringify(listing));
      assert.match(listing.failure, /^EACCES: permission denied, scandir /);
    });
  }

  test(named("a LaunchAgents that is a file is the listing's failure"), (t) => {
    const h = home(t, kind);
    rmSync(h.agents, { recursive: true });
    writeFileSync(h.agents, "x");
    const listing = kind.instances(h.path, fake());
    assert.ok("failure" in listing);
    assert.match(listing.failure, /^ENOTDIR/);
  });
}

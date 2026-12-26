/**
 * The scroll bar's setting at a launch and the one restart of a first launch (issue #616), with fakes in
 * place of the system's calls: what is called and in which order, and that each condition alone stops the
 * restart. An untouched Mac reads `""`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  restartForScrollBar,
  SCROLL_BAR_KEY,
  SCROLL_BAR_VALUE,
} from "../../desktop/main/os/scroll-bar.ts";

interface Mac {
  platform?: NodeJS.Platform;
  packaged?: boolean;
  inApplications?: boolean;
  /** What the preferences hold as the launch reads them. */
  stored?: string;
  /** Whether what the app writes is what it reads back: not under a managed preference. */
  takes?: boolean;
}

/** One launch on a Mac where the app restarts unless `change` says otherwise: its answer and its calls. */
function launch(change: Mac = {}) {
  const {
    platform = "darwin",
    packaged = true,
    inApplications = true,
    stored = "",
    takes = true,
  } = change;
  const calls: string[] = [];
  let value = stored;
  const restarts = restartForScrollBar({
    platform,
    packaged,
    inApplications: () => {
      calls.push("inApplications");
      return inApplications;
    },
    read: (key) => {
      calls.push(`read ${key}`);
      return value;
    },
    write: (key, written) => {
      calls.push(`write ${key} ${written}`);
      if (takes) value = written;
    },
    relaunch: (args) => calls.push(`relaunch ${args.join(" ")}`),
    exit: () => calls.push("exit"),
  });
  return { restarts, calls };
}

const READ = `read ${SCROLL_BAR_KEY}`;
const WRITE = `write ${SCROLL_BAR_KEY} ${SCROLL_BAR_VALUE}`;

/** The launch writes the value, as every launch does, and starts no other process. */
function stays({ restarts, calls }: ReturnType<typeof launch>, what: string) {
  assert.equal(restarts, false, what);
  assert.ok(calls.includes(WRITE), `${what}: the value is written`);
  assert.deepEqual(
    calls.filter((call) => call === "exit" || call.startsWith("relaunch")),
    [],
    what,
  );
}

test("a first launch reads, writes, reads back, relaunches with the key and value, then exits", () => {
  for (const stored of ["", "Always", "Automatic"]) {
    const { restarts, calls } = launch({ stored });
    assert.equal(restarts, true, `read "${stored}"`);
    assert.deepEqual(calls, [
      READ,
      WRITE,
      READ,
      "inApplications",
      `relaunch -${SCROLL_BAR_KEY} ${SCROLL_BAR_VALUE}`,
      "exit",
    ]);
  }
});

test("off macOS nothing is called", () => {
  for (const platform of ["linux", "win32"] as const)
    assert.deepEqual(launch({ platform }), { restarts: false, calls: [] }, platform);
});

test("no restart when the value was already there as the launch read it", () => {
  stays(launch({ stored: SCROLL_BAR_VALUE }), "already there");
});

test("no restart when the write did not take, as under a managed preference", () => {
  for (const stored of ["", "Always", "Automatic"])
    stays(launch({ stored, takes: false }), `read back "${stored}"`);
});

test("no restart from a run from source, whose restart would lose its app path", () => {
  stays(launch({ packaged: false }), "unpackaged");
});

test("no restart outside an Applications folder", () => {
  stays(launch({ inApplications: false }), "outside");
});

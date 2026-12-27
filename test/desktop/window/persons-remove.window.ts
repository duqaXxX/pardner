/**
 * Removing a person in the real app (persons design, P8), with real hidden windows and each person's own link process. The set's
 * rules, the cuts and the files are `persons.test.ts`; what each part takes no write of after its end, `prefs.test.ts`,
 * `windows-file.test.ts`, `notifications.test.ts` and `link/link-client.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { runScenario } from "./run.ts";

const DONE = `done/${"ab".repeat(32)}/${"01".repeat(48)}/0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f`;
const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

function data(folders: string[], files: Record<string, string> = {}): string {
  const userData = join(tempDirSync("pardner-test-persons-remove-"), "data");
  for (const folder of folders) mkdirSync(join(userData, folder), { recursive: true, mode: 0o700 });
  for (const [file, content] of Object.entries(files)) writeFileSync(join(userData, file), content);
  return userData;
}

test("removing a person closes their windows and panel, ends their link, deletes their files and notifications, and leaves the other working", async () => {
  // As the link leaves a person's folders: the first's pairing store, and a second person.
  const userData = data(["pairing", join("persons", "2"), "updates"], { "updates/result": "kept" });

  const outcome = await runScenario({
    name: "persons-remove",
    userData,
    params: { run: "remove" },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, {
    before: { current: "2", windows: 5, calling: 1 },
    second: {
      current: "1",
      windows: ["app://main/", "app://menu-panel/"],
      processEnded: true,
      // Deleted after their link's process was gone, which holds their keys until then.
      keysAtItsExit: true,
      // Their queued writes were waited for before the link was stopped, and the files then deleted.
      writtenAtStop: true,
      folder: false,
      file: { version: 1, current: "1", persons: ["1"], removing: [] },
      drafts: { saved: [], entries: 0 },
      notifications: { theirs: [true, true], mine: [false] },
      pressed: { current: "1", focused: 0, windows: 2 },
      works: "connected",
    },
    first: {
      current: "2",
      processEnded: true,
      windows: ["app://main/", "app://menu-panel/"],
      file: { version: 1, current: "2", persons: ["2"], removing: [] },
      appearance: "Dark",
    },
  });
  assert.deepEqual(
    ["keys", "pairing", "link", "drafts.json", "windows.json", "who.json"].filter((name) =>
      existsSync(join(userData, name)),
    ),
    [],
  );
  assert.deepEqual(
    readdirSync(userData).filter((name) => name.endsWith(".tmp")),
    [],
  );
  assert.equal(readFileSync(join(userData, "updates", "result"), "utf8"), "kept");
  assert.equal((read(join(userData, "prefs.json")) as { appearance: string }).appearance, "Dark");
  // The one added after the removal has the number again, and nothing of the one removed.
  assert.ok(!existsSync(join(userData, "persons", "2", "windows.json")));
});

test("a removal cut by a quit is finished at the next start, with its notifications, and the other starts", async () => {
  const userData = data(
    ["pairing", join("persons", "2", "keys"), join("persons", "2", "pairing")],
    {
      "persons/2/keys/device.sign": "x",
      "persons/2/drafts.json": "[]",
      "persons/2/who.json": "{}",
      "persons/2/windows.json": "{}",
      "person.json": JSON.stringify({
        version: 1,
        current: "1",
        persons: ["1", "2"],
        removing: ["2"],
      }),
    },
  );

  const outcome = await runScenario({
    name: "persons-remove",
    userData,
    params: { run: "cut", notifications: { history: [DONE, `2:${DONE}`] } },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, {
    persons: ["1"],
    folder: false,
    file: { version: 1, current: "1", persons: ["1"], removing: [] },
    notifications: [false, true],
    windows: ["app://main/", "app://menu-panel/"],
    works: "connected",
  });
});

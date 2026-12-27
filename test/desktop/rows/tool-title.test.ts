/** A call's path and title as drawn. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { previewParts, titleParts } from "../../../app/pages/shared/rows/tool-title.ts";
import { relativePath } from "../../../src/text.ts";

const FOLDER = "/srv/example/project";

test("a path inside the folder is written from it, and the folder itself is a dot", () => {
  assert.equal(relativePath(`${FOLDER}/src/a.swift`, FOLDER), "src/a.swift");
  assert.equal(relativePath(`${FOLDER}/src/a.swift`, `${FOLDER}/`), "src/a.swift");
  assert.equal(relativePath(`${FOLDER}//a b.é`, FOLDER), "a b.é");
  assert.equal(relativePath(FOLDER, FOLDER), ".");
  assert.equal(relativePath(`${FOLDER}/`, FOLDER), ".");
});

test("a path outside the folder, a sibling that shares a prefix, and a path with no bind stay as written", () => {
  assert.equal(relativePath("/srv/example/other/a.swift", FOLDER), "/srv/example/other/a.swift");
  assert.equal(relativePath("/a/bc/file", "/a/b"), "/a/bc/file");
  assert.equal(relativePath("/a/bc", "/a/b"), "/a/bc");
  assert.equal(relativePath(`${FOLDER}/a.swift`, undefined), `${FOLDER}/a.swift`);
  assert.equal(relativePath(`${FOLDER}/a.swift`, ""), `${FOLDER}/a.swift`);
  assert.equal(relativePath("", FOLDER), "");
});

test("the root of the disk is no bind", () => {
  assert.equal(relativePath("/srv/example/a.swift", "/"), "/srv/example/a.swift");
  assert.equal(relativePath("/srv/example/a.swift", "//"), "/srv/example/a.swift");
});

test("a folder of a million slashes costs no more than a pass over it", { timeout: 60_000 }, () => {
  const slashes = "/".repeat(1_000_000);
  assert.equal(relativePath(`${slashes}x`, `${slashes}y`), `${slashes}x`);
});

test("a long path the core cut at 80 characters is still written from the folder", () => {
  const parts = Array.from({ length: 8 }, (_, i) => `directory-number-${i + 1}`);
  const path = `${FOLDER}/${parts.join("/")}/file.swift`;
  assert.ok(path.length > 80);
  const relative = path.slice(FOLDER.length + 1);
  assert.equal(titleParts(`Read: ${path.slice(0, 79)}…`, path, FOLDER).subject, relative);
  assert.equal(titleParts(`Read: ${path}`, path, FOLDER).subject, relative);
  assert.equal(
    titleParts("Read: /srv/example/other/file.swift…", path, FOLDER).subject,
    "/srv/example/other/file.swift…",
    "a title that is no beginning of the path",
  );
});

test("a title splits into its verb and its subject, at the first colon", () => {
  const path = `${FOLDER}/src/a.swift`;
  assert.deepEqual(titleParts(`Read: ${path}`, path, FOLDER), {
    verb: "Read",
    subject: "src/a.swift",
    isPath: true,
  });
  assert.equal(titleParts(`Read: ${path}`, path, undefined).subject, path, "no bind known");
  assert.equal(titleParts("Bash: ls -la", undefined, FOLDER).subject, "ls -la");
  assert.deepEqual(
    titleParts(`Bash: ${FOLDER}/run.sh`, undefined, FOLDER),
    { verb: "Bash", subject: `${FOLDER}/run.sh`, isPath: false },
    "only a call's own path is cut",
  );
  assert.deepEqual(titleParts("Update(a.txt)", undefined, undefined), {
    verb: "Update(a.txt)",
    isPath: false,
  });
  assert.equal(titleParts("Run: a: b", undefined, undefined).subject, "a: b");
  assert.equal(
    titleParts("Read: /a/abq", "/a/abc.txt", "/a").isPath,
    false,
    "only a subject the core cut stands for a longer path",
  );
  assert.deepEqual(titleParts("", undefined, undefined), { verb: "", isPath: false });
  assert.deepEqual(titleParts("Read: ", undefined, undefined), {
    verb: "Read",
    subject: "",
    isPath: false,
  });
});

test("a preview's title is read as its verb and the path in the parentheses", () => {
  assert.deepEqual(previewParts("Write(src/a.ts)"), {
    verb: "Write",
    subject: "src/a.ts",
    isPath: true,
  });
  assert.deepEqual(previewParts("Update(a (copy).txt)"), {
    verb: "Update",
    subject: "a (copy).txt",
    isPath: true,
  });
  assert.equal(
    previewParts("Write(a)(b)")?.subject,
    "a)(b",
    "the first parenthesis opens it, the last closes it",
  );
});

test("a title that is not a verb and a path in parentheses is no preview's", () => {
  for (const title of [
    "Write",
    "Write()",
    "(a.txt)",
    "Write(a.txt",
    "Write(a.txt) done",
    "Read: a.txt",
    "",
  ])
    assert.equal(previewParts(title), undefined, title);
});

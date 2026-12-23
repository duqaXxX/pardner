/**
 * Whether a call of a session named a file, and which files its writes changed: the session's
 * transcript and its subagents' (`<session>/subagents/`), read line by line.
 */
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { isRecord } from "../../values.ts";
import { projectFolder } from "./listing.ts";

/** The blocks of a `user` or `assistant` entry's message; any other entry holds none. */
function blocksOf(entry: unknown, type: string): readonly Record<string, unknown>[] {
  if (!isRecord(entry) || entry.type !== type || !isRecord(entry.message)) return [];
  const { content } = entry.message;
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

/** An absolute path with no `..`, folded of its repeated separators and dots; else null. */
function folded(named: string): string | null {
  return isAbsolute(named) && !named.split(/[\\/]/).includes("..") ? resolve(named) : null;
}

/**
 * Each record of a transcript that parses; a line that is no JSON is skipped. A line ends at `\n`
 * alone: `readline` also ends it at a raw U+2028 or U+2029, which JSON.stringify leaves
 * unescaped and the transcripts hold, and the entry would be cut in two.
 */
export async function* entriesOf(file: string): AsyncGenerator<unknown> {
  const input = createReadStream(file, { encoding: "utf8" });
  let partial = "";
  try {
    for await (const chunk of input) {
      // Only the chunk is split, so a line of megabytes is joined once, not copied at every chunk.
      const lines = (chunk as string).split("\n");
      const last = lines.pop() ?? "";
      if (lines.length === 0) {
        partial += last;
        continue;
      }
      lines[0] = partial + lines[0];
      partial = last;
      for (const line of lines) {
        const entry = parsed(line);
        if (entry !== undefined) yield entry;
      }
    }
    const entry = parsed(partial);
    if (entry !== undefined) yield entry;
  } finally {
    input.destroy();
  }
}

/** The record a line holds; undefined when it is no JSON. */
function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/** The calls an `assistant` entry makes to a tool of `files`: the call id and the path it named, folded (null when none). */
function called(
  entry: unknown,
  files: Readonly<Record<string, string>>,
): [id: string, path: string | null][] {
  const calls: [string, string | null][] = [];
  for (const { type, id, name, input: given } of blocksOf(entry, "assistant")) {
    const key = typeof name === "string" && Object.hasOwn(files, name) ? files[name] : undefined;
    if (type !== "tool_use" || typeof id !== "string" || key === undefined) continue;
    const named = isRecord(given) ? given[key] : undefined;
    // A `..` is followed after the links before it: a path with one is refused, never read as its folded form.
    calls.push([id, typeof named === "string" ? folded(named) : null]);
  }
  return calls;
}

/** The ids of the calls a `user` entry answers with a result that is no error. */
function answered(entry: unknown): string[] {
  return blocksOf(entry, "user").flatMap((block) =>
    block.type === "tool_result" && block.is_error !== true && typeof block.tool_use_id === "string"
      ? [block.tool_use_id]
      : [],
  );
}

/** A call of a tool of `files` on `path`, then its result with no `is_error`, matched by id. */
async function holds(
  file: string,
  files: Readonly<Record<string, string>>,
  path: string,
): Promise<boolean> {
  const wanted = resolve(path);
  const calls = new Set<string>();
  try {
    for await (const entry of entriesOf(file)) {
      for (const [id, named] of called(entry, files)) if (named === wanted) calls.add(id);
      if (answered(entry).some((id) => calls.has(id))) return true;
    }
    return false;
  } catch (error) {
    // No record, no call; any other failure is the caller's to see.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * Whether a call of the session `session` of `folder`, or of a subagent of it, named `path` as
 * written, through the input key `files` gives its tool, and ended with no error.
 */
export async function touched(
  projects: string,
  files: Readonly<Record<string, string>>,
  folder: string,
  session: string,
  path: string,
): Promise<boolean> {
  const project = await projectFolder(folder, projects);
  if (project === null) return false;
  if (await holds(join(project, `${session}.jsonl`), files, path)) return true;
  const nested = join(project, session, "subagents");
  const names = await readdir(nested).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const name of names.filter((n) => n.endsWith(".jsonl")).sort()) {
    if (await holds(join(nested, name), files, path)) return true;
  }
  return false;
}

/** What `changedBy` keeps of a session: the state of its files when it read them, and the paths found. */
export type ChangedCache = Map<
  string,
  { readonly key: string; readonly paths: ReadonlySet<string> }
>;
/** How many sessions' sets the cache keeps: the panel asks about the thread the owner looks at. */
const CACHED_SETS = 16;

/** The paths of the calls of `writes` in one transcript that ended with no error, added to `into`. */
async function writtenIn(
  file: string,
  writes: Readonly<Record<string, string>>,
  into: Set<string>,
): Promise<void> {
  const calls = new Map<string, string>();
  try {
    for await (const entry of entriesOf(file)) {
      for (const [id, path] of called(entry, writes)) if (path !== null) calls.set(id, path);
      for (const id of answered(entry)) {
        const path = calls.get(id);
        if (path !== undefined) into.add(path);
      }
    }
  } catch (error) {
    // A subagent's file gone since the listing wrote nothing; any other failure is the caller's.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/**
 * The paths a call of a tool of `writes` named in the session `session` of `folder`, or in a
 * subagent of it, and whose result came back with no error; null when the session has no record.
 * The set is kept in `cache` while the main file, each subagent's file (size and time) and the
 * subagents' listing stay as they were: the state is taken before the read, so a line appended
 * during it is seen by the next call.
 */
export async function changedBy(
  projects: string,
  writes: Readonly<Record<string, string>>,
  folder: string,
  session: string,
  cache: ChangedCache,
): Promise<ReadonlySet<string> | null> {
  const project = await projectFolder(folder, projects);
  if (project === null) return null;
  const main = join(project, `${session}.jsonl`);
  const nested = join(project, session, "subagents");
  const mainInfo = await stat(main).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (mainInfo === null) return null;
  const names = (
    await readdir(nested).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    })
  )
    .filter((name) => name.endsWith(".jsonl"))
    .sort();
  const files = [main, ...names.map((name) => join(nested, name))];
  const infos = await Promise.all(files.map((file) => stat(file).catch(() => null)));
  const key = JSON.stringify(files.map((file, at) => [file, infos[at]?.size, infos[at]?.mtimeMs]));
  const kept = cache.get(main);
  if (kept?.key === key) {
    // Eviction is by use: the set the owner looks at again is the last to go.
    cache.delete(main);
    cache.set(main, kept);
    return kept.paths;
  }
  const paths = new Set<string>();
  for (const file of files) await writtenIn(file, writes, paths);
  cache.delete(main);
  cache.set(main, { key, paths });
  for (const [oldest] of cache) {
    if (cache.size <= CACHED_SETS) break;
    cache.delete(oldest);
  }
  return paths;
}

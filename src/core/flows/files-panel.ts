/**
 * `ChatInbound.panelFiles` and `panelOpen`: the Files panel of a channel or of one of its threads,
 * served from `state.json` and the live sessions alone, so no session or turn starts. Every git
 * call takes its repository from the agent's record of trust (`repositoryBy`): an untrusted
 * repository is walked, with no branch and no git label.
 */
import { lstat, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { SessionPlace } from "../../agent/seam.ts";
import type { FilesPanel, PanelAbout, PanelFile } from "../../chat/seam.ts";
import { type Clock, monotonicClock } from "../../clock.ts";
import { compareCodePoints, strip } from "../../text.ts";
import { errorName } from "../../values.ts";
import { changedAcross } from "../files/changed.ts";
import { folderFiles, LISTING_BUDGET, repositoriesOf, usable } from "../files/listing.ts";
import { relativeTo } from "../files/paths.ts";
import { realpathLoose } from "../files/read.ts";
import { TIMED_OUT, within } from "../files/waiting.ts";
import { repositoryBy } from "../sessions/directory.ts";
import * as texts from "../texts.ts";
import { named } from "../texts.ts";
import { GIT_TIMEOUT, runGit } from "../turn-end.ts";
import { readForOwner, touchedBy } from "./open.ts";
import { type FlowDeps, logger } from "./talk.ts";

/** The most entries one answer lists. */
export const PANEL_ENTRIES = 20_000;
/**
 * Seconds the agent's record of a session's writes has. A cold read of the largest real
 * transcripts took 0.4 to 1.6 s (2026-12-05), a cached one 0 to 2 ms: 4 s is 2.5 times the
 * slowest, and under the git step's limit, which runs beside it, so the panel never waits longer
 * for the record than it can for git.
 */
export const WRITES_BUDGET = 4;
/** How many files are measured at once. */
const MEASURED_AT_ONCE = 256;

/** Where a panel lists, and what it needs to label: the folder, the thread's session and start. */
interface Place {
  readonly folder: string;
  readonly directory: string;
  readonly session: string | null;
  /** The thread's start in milliseconds; null with no thread, or when it cannot be told. */
  readonly startedAt: number | null;
  readonly thread: boolean;
  /** False when the agent's record of the session could not be read: the list is then partial. */
  readonly read: boolean;
}

async function isDirectory(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() === true;
}

/**
 * The folder a thread's panel lists for the working folder `folder`: the top of the trusted
 * repository that holds it (a linked worktree's own top), so a `cd` into a subfolder keeps the
 * root's files in the panel, but never above the channel's folder: a top that is a strict ancestor
 * of the thread's `directory` (by real paths, on a segment boundary) lists `directory`, so a
 * channel bound to `~/notes` never lists the `~` repository that holds it. A folder in no
 * repository, or in one the owner never trusted (git runs in none), lists `directory`; null when
 * that is not a folder either.
 */
async function topOf(deps: FlowDeps, folder: string, directory: string): Promise<string | null> {
  let top: string | null = null;
  try {
    top = usable(await repositoryBy(deps.agent)(folder))?.root ?? null;
  } catch (error) {
    logger.warning(`could not look for the repository of a folder: ${errorName(error)}`);
  }
  if (top !== null && (await aboveFolder(top, directory))) top = null;
  const listed = top ?? directory;
  return (await isDirectory(listed)) ? listed : null;
}

/** Whether `top` is a strict ancestor of `directory`, compared as real paths. */
async function aboveFolder(top: string, directory: string): Promise<boolean> {
  const inside = relativeTo(await realpathLoose(top), await realpathLoose(directory));
  return inside !== null && inside !== "";
}

/**
 * The folder `about` lists, or the sentence that refuses it (section "Which folder" of the design).
 * `withStart` false leaves the thread's start unread: an open needs the folder alone.
 */
export async function placeOf(
  deps: FlowDeps,
  about: PanelAbout,
  withStart: boolean,
): Promise<Place | { refusal: string }> {
  const { state, sessions, agent } = deps;
  const channel = state.channel(about.channel);
  if (channel === null) return { refusal: texts.PANEL_NO_FOLDER };
  if (about.thread === undefined) {
    const { directory } = channel;
    // A channel whose folder `/unbind` removed has none to list: its threads keep theirs.
    if (directory === null) return { refusal: texts.PANEL_NO_FOLDER };
    if (!(await isDirectory(directory))) return { refusal: texts.PANEL_FOLDER_GONE };
    return {
      folder: directory,
      directory,
      session: null,
      startedAt: null,
      thread: false,
      read: true,
    };
  }
  const stored = state.thread(about.channel, about.thread);
  if (stored === null) return { refusal: texts.PANEL_NO_FOLDER };
  const { directory, sessionId: session } = stored;
  // A live session's folder is the newest word; the record's newest folder still there comes next.
  // Either follows the shell's `cd`, so what is listed is the top of the repository holding it.
  const live = sessions.workingFolder(about.channel, about.thread);
  const there = typeof live === "string" && (await isDirectory(live)) ? live : null;
  // An open needs the folder alone: with the live one there, the transcript is not read.
  if (!withStart && there !== null) {
    const folder = await topOf(deps, there, directory);
    if (folder === null) return { refusal: texts.PANEL_FOLDER_GONE };
    return { folder, directory, session, startedAt: null, thread: true, read: true };
  }
  let recorded: SessionPlace | null = null;
  let read = true;
  if (session !== null && agent.sessionPlace !== undefined) {
    try {
      recorded = await agent.sessionPlace(directory, session, { startedAt: withStart });
      read = recorded.startRead !== false;
    } catch (error) {
      read = !withStart;
      logger.warning(`could not read where a session works: ${errorName(error)}`);
    }
  }
  for (const chosen of [there, recorded?.folder, directory]) {
    if (typeof chosen === "string" && (await isDirectory(chosen))) {
      const folder = await topOf(deps, chosen, directory);
      if (folder === null) break;
      return {
        folder,
        directory,
        session,
        startedAt: recorded?.startedAt ?? null,
        thread: true,
        read,
      };
    }
  }
  return { refusal: texts.PANEL_FOLDER_GONE };
}

/**
 * The host and the parts of the path of a remote's URL, read as `repositoryName` reads them: a URL
 * with a scheme by `new URL` (its `hostname` and `pathname`, so the credentials and the port are
 * no part of either), an scp-like `[user@]host:path` after its first colon. A local path or a
 * `file:` URL names no host and gives null. The host is as written, checked by no one yet.
 */
export function remoteOf(url: string): { host: string; parts: string[] } | null {
  const text = strip(url);
  let host: string;
  let path: string;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text)) {
    try {
      const parsed = new URL(text);
      if (parsed.protocol === "file:") return null;
      host = parsed.hostname;
      path = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    const colon = text.indexOf(":");
    // No colon, or a slash before it, is a local path.
    if (colon < 1 || text.slice(0, colon).includes("/")) return null;
    host = text.slice(0, colon).split("@").at(-1) ?? "";
    path = text.slice(colon + 1);
  }
  const parts = path
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .split("/")
    .filter((part) => part !== "");
  return { host, parts };
}

/**
 * `owner/name` from a remote's URL, the last two parts of its path; null when the path has fewer, or
 * when either holds an `@` (an scp-like `user:token@host:path`, whose first colon is not the host's).
 * Only the path is read, so the host and any credentials in the URL never reach the name.
 */
export function repositoryName(url: string): string | null {
  const name = remoteOf(url)?.parts.slice(-2) ?? [];
  return name.length === 2 && !name.some((part) => part.includes("@")) ? name.join("/") : null;
}

/**
 * The repository's name and branch, from the trusted repository that holds `folder`, and whether
 * git answered in time: false when it ran over `GIT_TIMEOUT` or the lookup failed.
 */
async function identity(
  deps: FlowDeps,
  folder: string,
): Promise<[string | null, string | null, boolean]> {
  const clock = deps.clock ?? monotonicClock;
  try {
    const held = usable(await repositoryBy(deps.agent)(folder));
    if (held === null) return [null, null, true];
    const read = await within(clock, GIT_TIMEOUT / 1000, (signal) =>
      Promise.all([
        runGit(held, ["config", "--get", "remote.origin.url"], signal),
        runGit(held, ["rev-parse", "--abbrev-ref", "HEAD"], signal),
      ]),
    );
    if (read === TIMED_OUT) return [null, null, false];
    const [url, head] = read;
    const branch = strip(head ?? "");
    return [
      url === null ? null : repositoryName(url),
      branch === "" || branch === "HEAD" ? null : branch,
      true,
    ];
  } catch (error) {
    logger.warning(`could not read a repository's name: ${errorName(error)}`);
    return [null, null, false];
  }
}

/**
 * The real paths the thread's session wrote, from the agent's record of its calls, found from the
 * thread's own folder, and whether the record could be read. Empty for a channel, a thread with no
 * session, an agent that keeps no such record (neither is a failure) or a session it has no record
 * of; a path that no longer exists is skipped. A record that fails or runs over `WRITES_BUDGET`, the
 * real-path pass over its paths included, gives no path and is not complete: the thread then carries no
 * label from it.
 */
async function writtenBy(
  deps: FlowDeps,
  place: Place,
  clock: Clock,
): Promise<{ readonly paths: ReadonlySet<string>; readonly complete: boolean }> {
  const { agent } = deps;
  if (!place.thread || place.session === null || agent.changedBy === undefined) {
    return { paths: new Set(), complete: true };
  }
  const { directory, session } = place;
  const { changedBy } = agent;
  let real: ReadonlySet<string> | null | typeof TIMED_OUT;
  try {
    // The read ignores the signal: one that runs over keeps going, and its set is cached for the next ask.
    real = await within(clock, WRITES_BUDGET, async () => {
      const paths = await changedBy.call(agent, directory, session);
      if (paths === null) return null;
      // The record names a file as the call wrote it, perhaps through a link; the listing is by real path.
      const found = await Promise.all([...paths].map((path) => realpath(path).catch(() => null)));
      return new Set(found.filter((path) => path !== null));
    });
  } catch (error) {
    logger.warning(`could not read what a session wrote: ${errorName(error)}`);
    return { paths: new Set(), complete: false };
  }
  if (real === TIMED_OUT) {
    logger.warning("reading what a session wrote ran over its time");
    return { paths: new Set(), complete: false };
  }
  return { paths: real ?? new Set(), complete: true };
}

/** `ChatInbound.panelFiles`: the folder `about` names, listed with sizes and changed labels. */
export function panelFiles(deps: FlowDeps) {
  return async (about: PanelAbout): Promise<FilesPanel | { readonly refusal: string }> => {
    const place = await placeOf(deps, about, true);
    if ("refusal" in place) return place;
    const { folder, startedAt } = place;
    const clock = deps.clock ?? monotonicClock;
    const lookup = repositoryBy(deps.agent);
    let repositories: Awaited<ReturnType<typeof repositoriesOf>> = [];
    let looked = true;
    try {
      repositories = await repositoriesOf(folder, lookup);
    } catch (error) {
      looked = false;
      logger.warning(`could not look for repositories: ${errorName(error)}`);
    }
    const [found, complete] = await folderFiles(folder, repositories, LISTING_BUDGET, { clock });
    const listed = found.toSorted(compareCodePoints);
    const cut = listed.length > PANEL_ENTRIES;
    // Only the git labels need the start: with a thread whose start is unknown none is given, since
    // its uncommitted files are not its own. What the session wrote is labelled whatever the start.
    const labelled = !place.thread || startedAt !== null;
    const real = await realpathLoose(folder);
    const [changes, { paths: written, complete: recorded }, [repository, branch, named]] =
      await Promise.all([
        labelled && repositories.length > 0
          ? changedAcross(
              folder,
              repositories,
              startedAt === null ? null : Math.floor(startedAt / 1000),
              { clock },
            )
          : { paths: [], committed: [], complete: true },
        writtenBy(deps, place, clock),
        identity(deps, folder),
      ]);
    const git = new Set(changes.paths);
    const committed = new Set(changes.committed);
    // The panel's answer is one file the chat takes up to its limit: past it the list stops.
    const limit = deps.chat.fileLimit;
    const head: Omit<FilesPanel, "partial" | "entries"> = {
      folder,
      repository,
      branch,
      scope: place.thread ? "thread" : "channel",
    };
    // The longer form of `partial` is counted, so a list that fits here fits whole.
    let bytes = Buffer.byteLength(JSON.stringify({ ...head, partial: false, entries: [] }));
    const deadline = clock.time() + LISTING_BUDGET;
    const entries: PanelFile[] = [];
    let measured = true;
    let fits = true;
    for (let at = 0; fits && at < Math.min(listed.length, PANEL_ENTRIES); at += MEASURED_AT_ONCE) {
      if (clock.time() >= deadline) {
        measured = false;
        break;
      }
      const batch = listed.slice(at, Math.min(at + MEASURED_AT_ONCE, PANEL_ENTRIES));
      const infos = await Promise.all(
        batch.map((path) => lstat(join(folder, path)).catch(() => null)),
      );
      for (const [index, path] of batch.entries()) {
        const info = infos[index];
        // A file removed since the listing, or a link, is no entry.
        if (!info?.isFile()) continue;
        // A thread's file is changed when its session wrote it (the agent's record of its calls) or,
        // in a repository git sees, when it was committed since the start. A channel's is the
        // uncommitted one. No time of a file counts: any process can write one.
        const seen = repositories.some((r) => relativeTo(r.root, join(real, path)) !== null);
        const changed =
          written.has(join(real, path)) ||
          (seen && git.has(path) && (startedAt === null || committed.has(path)));
        const entry = { path, size: info.size, changed };
        bytes += Buffer.byteLength(JSON.stringify(entry)) + (entries.length > 0 ? 1 : 0);
        if (limit !== undefined && bytes > limit) {
          fits = false;
          break;
        }
        entries.push(entry);
      }
    }
    return {
      ...head,
      partial:
        !complete ||
        cut ||
        !measured ||
        !fits ||
        !changes.complete ||
        !recorded ||
        !named ||
        !looked ||
        !place.read,
      entries,
    };
  };
}

/** `ChatInbound.panelOpen`: a file of the folder the panel lists, by the rule of `/open`. */
export function panelOpen(deps: FlowDeps) {
  return async (about: PanelAbout, path: string) => {
    const place = await placeOf(deps, about, false);
    if ("refusal" in place) return place;
    const limit = deps.chat.fileLimit;
    if (!deps.chat.capabilities.fileUpload || limit === undefined) {
      return { refusal: named(texts.OPEN_UNAVAILABLE, deps.names) };
    }
    // The record of the session's calls is found from the thread's own folder, not the one listed.
    const touched = place.thread ? touchedBy(deps, place.directory, place.session) : undefined;
    return readForOwner(
      place.folder,
      path,
      limit,
      (text) => deps.chat.code(text, "notice"),
      touched,
    );
  };
}

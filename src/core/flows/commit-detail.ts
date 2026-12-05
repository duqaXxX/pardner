/**
 * What git printed for one commit, as the card reads it (design of 2026-12-04, section 3): the head
 * (hash, parents, names, dates, message), the raw and numstat file lists (`-z`, each read apart) and
 * the patch, each read to its own byte cap. Names come from the `-z` output, never from the patch.
 * Only whole records are kept; a read that `readGit` killed at its cap counts as capped, however the
 * bytes it had decode.
 */
import type { GithubCommitDetail, GithubCommitFile } from "../../chat/seam.ts";

/** The reads' caps in bytes: the head (the message's own), the two file lists and the whole patch. */
export const HEAD_BYTES = 64 * 1024;
export const LIST_BYTES = 256 * 1024;
export const PATCH_BYTES = 512 * 1024;
/** The most bytes of one file's diff, and the most files an answer holds. */
const FILE_BYTES = 64 * 1024;
export const FILE_LIMIT = 300;

/** A run's output and whether `readGit` cut it at its cap. */
export interface Read {
  readonly text: string;
  readonly capped: boolean;
}

/** What the four runs gave: their output, or null for a run that failed. */
export interface CommitReads {
  readonly head: Read | null;
  readonly raw: Read | null;
  readonly numstat: Read | null;
  readonly patch: Read | null;
}

type Status = GithubCommitFile["status"];
interface Named {
  readonly status: Status;
  readonly path: string;
  readonly oldPath?: string;
}
interface Counted {
  readonly added: number;
  readonly removed: number;
  readonly binary: boolean;
}

/**
 * The message of a capped read, cut to `bytes` of the raw bytes git wrote. The text is the read
 * decoded, where each byte that is not UTF-8 became one U+FFFD of three bytes, so U+FFFD counts as
 * one byte here and the cut keeps what the cap allows. A read that ends inside the cap ends where
 * the kill split a character, which decoded to one U+FFFD: that one is dropped, never shown.
 */
function messageCap(text: string, bytes: number): string {
  let used = 0;
  for (let at = 0; at < text.length; ) {
    const point = text.codePointAt(at) as number;
    used += point === 0xfffd || point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (used > bytes) return text.slice(0, at);
    at += point > 0xffff ? 2 : 1;
  }
  return text.endsWith("\uFFFD") ? text.slice(0, -1) : text;
}

/** The pieces of a `-z` read, whole records only: the last piece is empty after a whole read and partial after a capped one. */
function tokens(read: string): string[] {
  const all = read.split("\0");
  all.pop();
  return all;
}

const STATUSES = new Set<string>(["A", "D", "M", "R", "T"]);

/** The raw records: `:<modes> <hashes> <status>` then one path, or two for a rename. */
function named(read: string): Named[] {
  const pieces = tokens(read);
  const found: Named[] = [];
  for (let at = 0; at < pieces.length; ) {
    const header = pieces[at] ?? "";
    if (!header.startsWith(":")) break;
    const letter = header.split(" ").at(-1)?.[0] ?? "M";
    const status = (STATUSES.has(letter) ? letter : "M") as Status;
    const paths = status === "R" ? 2 : 1;
    const names = pieces.slice(at + 1, at + 1 + paths);
    if (names.length < paths) break;
    found.push(
      status === "R"
        ? { status, oldPath: names[0] ?? "", path: names[1] ?? "" }
        : { status, path: names[0] ?? "" },
    );
    at += 1 + paths;
  }
  return found;
}

/** The numstat records: `<added>\t<removed>\t<path>`, or `<added>\t<removed>\t` then two paths for a rename. */
function counted(read: string): Counted[] {
  const pieces = tokens(read);
  const found: Counted[] = [];
  for (let at = 0; at < pieces.length; ) {
    const [added = "", removed = "", ...path] = (pieces[at] ?? "").split("\t");
    const rename = path.join("\t") === "";
    if (rename && at + 2 >= pieces.length) break;
    const binary = added === "-" && removed === "-";
    found.push({ added: Number(added) || 0, removed: Number(removed) || 0, binary });
    at += rename ? 3 : 1;
  }
  return found;
}

/** The text of a chunk from its first `@@` line, or "" when it has none. */
function hunksFrom(chunk: string): string {
  const start = chunk.startsWith("@@ ") ? 0 : chunk.indexOf("\n@@ ") + 1;
  return start === 0 && !chunk.startsWith("@@ ") ? "" : chunk.slice(start).replace(/\n$/, "");
}

/** `text` up to its last whole line that fits `bytes`; null when not even one line does. */
function wholeLines(text: string, bytes: number): string | null {
  const kept: string[] = [];
  let used = 0;
  for (const line of text.split("\n")) {
    used += Buffer.byteLength(line) + 1;
    if (used - 1 > bytes) break;
    kept.push(line);
  }
  return kept.length === 0 ? null : kept.join("\n");
}

interface Chunk {
  readonly text: string;
  readonly cut: boolean;
}

/**
 * The patch as one chunk per `diff --git ` line (a content line always begins with a sign or a
 * space). A capped read ends inside the last chunk: it loses its partial last line and is cut.
 */
function chunksOf(patch: string, cut: boolean): Chunk[] {
  const chunks = patch === "" ? [] : `\n${patch}`.split("\ndiff --git ").slice(1);
  return chunks.map((body, index) => {
    const last = cut && index === chunks.length - 1;
    const text = `diff --git ${body}`;
    return { text: last ? text.slice(0, text.lastIndexOf("\n") + 1) : text, cut: last };
  });
}

/** The files, the counts and the diffs of the reads, or null when they cannot be read as one commit. */
function filesOf(reads: CommitReads): { files: GithubCommitFile[]; filesCut: boolean } | null {
  const { raw, numstat, patch } = reads;
  if (raw === null || numstat === null || patch === null) return null;
  const rawCut = raw.capped;
  const numCut = numstat.capped;
  const names = named(raw.text);
  const counts = counted(numstat.text);
  // A capped read with no whole record gives nothing to show; two whole reads of unequal counts do not belong together.
  if ((rawCut && names.length === 0) || (numCut && counts.length === 0)) return null;
  if (!rawCut && !numCut && names.length !== counts.length) return null;
  const shown = Math.min(names.length, counts.length, FILE_LIMIT);
  const filesCut =
    rawCut || numCut || Math.max(names.length, counts.length) > FILE_LIMIT || shown < names.length;
  const chunks = chunksOf(patch.text, patch.capped);
  // A whole patch is used up by the entries: a different count means the reads are not of one commit.
  const implied = names.reduce((sum, name) => sum + (name.status === "T" ? 2 : 1), 0);
  if (!patch.capped && (rawCut ? chunks.length < implied : chunks.length !== implied)) return null;
  const files: GithubCommitFile[] = [];
  let next = 0;
  for (let index = 0; index < shown; index++) {
    const name = names[index] as Named;
    const count = counts[index] as Counted;
    // A typechange is two chunks: the removal, then the addition.
    const mine = chunks.slice(next, next + (name.status === "T" ? 2 : 1));
    next += name.status === "T" ? 2 : 1;
    let hunks: string | null = null;
    let cut = false;
    if (count.binary) {
      hunks = "";
    } else if (mine.length > 0) {
      hunks = mine
        .map((chunk) => hunksFrom(chunk.text))
        .filter((text) => text !== "")
        .join("\n");
      cut = mine.some((chunk) => chunk.cut);
      // A read that stopped before the file's first hunk shows nothing of it.
      if (hunks === "" && cut) hunks = null;
      if (hunks !== null && Buffer.byteLength(hunks) > FILE_BYTES) {
        hunks = wholeLines(hunks, FILE_BYTES);
        cut = true;
      }
    }
    if (hunks === null) cut = false;
    files.push({
      path: name.path,
      ...(name.oldPath === undefined ? {} : { oldPath: name.oldPath }),
      status: name.status,
      added: count.added,
      removed: count.removed,
      binary: count.binary,
      hunks,
      cut,
    });
  }
  return { files, filesCut };
}

/**
 * The commit `sha` from its reads, or null when they are not one whole commit: a head whose `%H`
 * differs or lacks a field, a failed run, or a file list that cannot be paired.
 */
export function commitDetail(sha: string, reads: CommitReads): GithubCommitDetail | null {
  if (reads.head === null) return null;
  const { text: head, capped: messageCut } = reads.head;
  // A header holds no NUL: its six fields split at the first six, and the message, last, can hold anything.
  const fields: string[] = [];
  let from = 0;
  for (let n = 0; n < 6; n++) {
    const at = head.indexOf("\0", from);
    if (at < 0) return null;
    fields.push(head.slice(from, at));
    from = at + 1;
  }
  const [hash, parents = "", author = "", authorDate = "", committer = "", committerDate = ""] =
    fields;
  if (hash !== sha) return null;
  const listed = filesOf(reads);
  if (listed === null) return null;
  return {
    sha,
    parents: parents.split(" ").filter((parent) => parent !== ""),
    author,
    authorDate,
    committer,
    committerDate,
    message: (messageCut ? messageCap(head.slice(from), HEAD_BYTES) : head.slice(from)).trimEnd(),
    messageCut,
    ...listed,
  };
}

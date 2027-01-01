/**
 * The commit card's rules: the bot's answer to a `commit` request, what each file's fold holds, the
 * words, and what the card keeps while it is open: a copy of the list it was opened from, the place in it, the commit read and the folds.
 * No DOM. Names, paths, messages and diffs are git's text, as another device gives it.
 */
import { shown } from "../../../../src/notification/marks.ts";
import { flag, list as listOf, type Of } from "../../../../src/protocol/shape.ts";
import { type DiffLine, gitLine } from "../../shared/rows/diff.ts";
import { listenerSet } from "../../shared/store.ts";
import type { Exchange, PanelPlace } from "../exchange/exchange.ts";
import { type CardNote, createCardReader, requestWords } from "./card-reader.ts";
import {
  counted,
  type GithubCommit,
  type GithubList,
  holding,
  type ListRepository,
  optional,
  parsed,
  repositoryPage,
  webRepository,
  whole,
  words,
} from "./list.ts";

const file = holding({
  path: words,
  /** The name before a rename. */
  oldPath: optional,
  /** `A`, `D`, `M`, `R` or `T`. */
  status: words,
  added: whole,
  removed: whole,
  binary: flag,
  /** The diff from its first `@@` line: empty for a file with none, `null` for one the bot's read of the patch did not reach. */
  hunks: optional,
  cut: flag,
});

const answer = holding({
  sha: words,
  parents: listOf(words, Number.MAX_SAFE_INTEGER),
  author: words,
  authorDate: words,
  committer: words,
  committerDate: words,
  message: words,
  messageCut: flag,
  files: listOf(file, Number.MAX_SAFE_INTEGER),
  filesCut: flag,
});

export type GithubCommitFile = Of<typeof file>;
export type GithubCommitDetail = Of<typeof answer>;

/** The commit from the blob's bytes; none for bytes of another shape. */
export function readCommit(bytes: Uint8Array): GithubCommitDetail | undefined {
  const value = parsed(bytes);
  return answer.is(value) ? value : undefined;
}

export const COMMIT_WORDS = {
  update: "Update the bot to read a commit here.",
  firstParent: "Changes against the first parent.",
  messageCut: "This message is cut.",
  fileCut: "This file's diff is cut.",
};

/**
 * `3 files changed, +12 -4`, over the files the answer holds. With the first files alone (`filesCut`) no total is true: `300+ files
 * changed` and no counts.
 */
export function summaryWords({ files, filesCut }: GithubCommitDetail): string {
  if (filesCut) return `${files.length}+ files changed`;
  if (files.length === 0) return "No files changed.";
  const added = files.reduce((sum, one) => sum + one.added, 0);
  const removed = files.reduce((sum, one) => sum + one.removed, 0);
  return `${counted(files.length, "file")} changed, +${added} -${removed}`;
}

/** The line under a list of files the bot cut: how many of them it sent. */
export const showingFiles = (count: number): string => `Showing the first ${count} files.`;

/** The committer's line is drawn only when the committer is not the author at the author's time. */
export const showsCommitter = (one: GithubCommitDetail): boolean =>
  one.committer !== one.author || one.committerDate !== one.authorDate;

/** `new` for a file, `old -> new` for a rename. */
export const fileTitle = ({ oldPath, path }: GithubCommitFile): string =>
  typeof oldPath === "string" ? `${shown(oldPath)} -> ${shown(path)}` : shown(path);

/** The most lines of one row of a diff, which is laid out as it comes into view. */
export const ROW_LINES = 200;

export type FileContent =
  | { readonly is: "sentence"; readonly words: string }
  | { readonly is: "diff"; readonly rows: readonly (readonly DiffLine[])[]; readonly cut: boolean };

/** What a file's fold holds: git's lines in rows, or the sentence for a file with no diff. */
export function fileContent({ binary, hunks, status, cut }: GithubCommitFile): FileContent {
  const sentence = (said: string): FileContent => ({ is: "sentence", words: said });
  if (binary) return sentence("Binary file, not shown.");
  if (typeof hunks !== "string") return sentence("Not shown: the diff is over 512 KiB.");
  if (hunks === "")
    return sentence(
      status === "A" || status === "D"
        ? "Empty file."
        : "No text changes (a rename or a mode change).",
    );
  // At "\n" alone: a line may end in "\r".
  const lines = hunks.split("\n").map(gitLine);
  const rows = [];
  for (let at = 0; at < lines.length; at += ROW_LINES) rows.push(lines.slice(at, at + ROW_LINES));
  return { is: "diff", rows, cut };
}

/** The commit's page on GitHub: from a repository's page and a hash alone, so that no other text enters the address. */
export function commitAddress(repository: string | undefined, sha: string): string | undefined {
  const page = repositoryPage(repository);
  return page !== undefined && /^[0-9a-f]+$/i.test(sha) ? `${page}/commit/${sha}` : undefined;
}

/** What the card draws of the commit it is on before the bot answers, and its place in the list. */
export interface CommitShot {
  readonly place: PanelPlace;
  readonly entry: GithubCommit;
  /** The first is 0. */
  readonly index: number;
  readonly count: number;
  readonly page: string | undefined;
  /** Opened with no list around it, so it has no place to say. */
  readonly alone?: true;
}

export interface CommitCard {
  /** What is open, the same object until something changes; none while the card is closed. */
  get(): CommitShot | undefined;
  subscribe(listener: () => void): () => void;
  /** Opens `commit` among the commits of `list`, which a later list never reorders; one the list does not hold opens nothing. */
  open(commit: GithubCommit, list: GithubList, place: PanelPlace): void;
  /** Opens `commit` of the repository `of` alone: a thread's Git view names one. */
  openAlone(commit: GithubCommit, of: ListRepository, place: PanelPlace): void;
  /** To the previous (-1) or the next (1) commit; the ends stay where they are. */
  move(step: -1 | 1): void;
  /** Turns the fold of file `file` over. */
  toggle(file: number): void;
  isOpen(file: number): boolean;
  readAgain(): void;
  /** The commit shown, once the bot answered for its hash. */
  detail(): GithubCommitDetail | undefined;
  note(): CardNote | undefined;
  close(): void;
}

/** The card of one pairing, over its exchange. */
export function createCommitCard(exchange: Pick<Exchange, "panel">): CommitCard {
  const { subscribe, tell: round } = listenerSet();
  let opened:
    | {
        commits: readonly GithubCommit[];
        repository: string | undefined;
        place: PanelPlace;
        alone?: true;
      }
    | undefined;
  let index = 0;
  /** The files whose fold the owner turned over since the commit was shown. */
  let turned = new Set<number>();
  let shot: CommitShot | undefined;

  function publish(): void {
    const entry = opened?.commits[index];
    shot =
      opened && entry
        ? {
            place: opened.place,
            entry,
            index,
            count: opened.commits.length,
            page: commitAddress(opened.repository, entry.sha),
            ...(opened.alone && { alone: true as const }),
          }
        : undefined;
    round();
  }

  const reader = createCardReader<GithubCommitDetail>(exchange, {
    word: "commit",
    words: requestWords("The commit could not be read."),
    read: readCommit,
    fields: (sha) => ({ sha }),
    // Any commit of the card's list is kept under its own hash, the one shown or not; another is never shown.
    keyOf: ({ sha }) => (opened?.commits.some((one) => one.sha === sha) ? sha : undefined),
    changed: publish,
  });

  function load(at: number): void {
    const entry = opened?.commits[at];
    if (!opened || !entry) return;
    index = at;
    turned = new Set();
    reader.show(opened.place, entry.sha);
  }

  function close(): void {
    if (!opened) return;
    opened = undefined;
    reader.leave();
    publish();
  }

  return {
    get: () => shot,
    subscribe,
    open(commit, list, place) {
      const { commits } = list;
      const at = commits.indexOf(commit);
      if (at < 0) return;
      close();
      opened = { commits, repository: webRepository(list), place };
      load(at);
    },
    openAlone(commit, of, place) {
      close();
      opened = { commits: [commit], repository: webRepository(of), place, alone: true };
      load(0);
    },
    move: (step) => load(index + step),
    toggle(at) {
      if (!opened) return;
      if (!turned.delete(at)) turned.add(at);
      publish();
    },
    // One file starts open, more start folded.
    isOpen: (at) => (reader.detail()?.files.length === 1) !== turned.has(at),
    readAgain: reader.readAgain,
    detail: reader.detail,
    note: reader.note,
    close,
  };
}

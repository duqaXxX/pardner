/**
 * The words and limits of a content that the table (`table.ts`) shares with what writes or reads one outside the
 * package. The seams import no file of the protocol, so their `TaskStatus` and `StepKind` say a line's words again.
 */

/** The panels a `control` asks for; a bot says in its profile which it serves. */
export const PANELS = [
  "files",
  "agent",
  "github",
  "issue-templates",
  "issue",
  "commit",
  "github-item",
  "updates",
  "update",
  "usage",
  "word",
  "card",
] as const;
export type Panel = (typeof PANELS)[number];

/** How far a line's call has come. */
export const LINE_STATUSES = ["pending", "in_progress", "complete", "error"] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];

/** The kinds of step a line can be (#608). */
export const LINE_KINDS = ["shell", "read", "write", "skill", "agent", "message"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/** The longest `run` of a line: what the window's request takes (`app/host-interface.ts`). */
export const RUN_LIMIT = 256;

/** A guess at the next prompt is cut to this many characters, whole code points (E1 3.2): the measured ones are three to five words. */
export const NEXT_LIMIT = 2000;

/** The latest moment a reader of the app's pages takes, before the year 10000, in milliseconds since the epoch: no value drawn later overflows. */
export const LAST_MOMENT = 253_402_300_800_000;

/** The longest `about.repository` a panel request may name: a folder's name. */
export const REPOSITORY_LIMIT = 255;

/** Where the owner says a thread's work stands (thread state design 1); a thread with no state written is `active`. */
export const WORK_STATES = ["active", "verify", "publish", "done"] as const;
export type WorkState = (typeof WORK_STATES)[number];

/** The most code points of a thread's note. */
export const MAX_NOTE = 500;

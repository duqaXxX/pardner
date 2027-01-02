/**
 * The phone's unsent drafts on its disk (iPhone app design, M10): iOS ends a suspended app when it
 * needs the memory, and a draft held in memory alone would be lost in normal use. One file beside the
 * settings, written by the main half alone after each change of a draft and removed when there is no
 * draft. It is unreadable while the phone is locked and left out of the backup. It also holds the text of a
 * message with files until the relay holds it, flagged as one whose files a new start has lost.
 */
import { list } from "../../src/protocol/shape.ts";
import { REQUESTS } from "../host-interface.ts";
import { sameValue } from "../same-value.ts";
import { fromJson, utf8Encode } from "../utf8.ts";
import type { Drafts, SavedDraft } from "./composer-drafts.ts";
import type { MainHost } from "./host.ts";

/**
 * A place, a text and a label as `saved()` gives them: the first and the last as `composer:set` takes them. The text may be longer
 * than a field takes, since a message held for a set-up is joined to what was typed meanwhile, and empty where files were lost.
 */
function isDraft(value: unknown): value is SavedDraft {
  if (typeof value !== "object" || value === null || !("place" in value) || !("text" in value))
    return false;
  // The flag is none of `composer:set`'s, whose shape the rest is held to.
  const { unsent, ...rest } = value as { unsent?: unknown; text: unknown };
  if (unsent !== undefined && unsent !== true) return false;
  if (typeof rest.text !== "string" || (rest.text === "" && !unsent)) return false;
  return REQUESTS["composer:set"].arg.is({ ...rest, text: "", generation: 0 });
}

const draftsFile = list({ is: isDraft }, Number.MAX_SAFE_INTEGER);

/** The phone's drafts file over `disk`: `drafts` is asked for the store when the file is read or written. */
export function createDraftsFile(deps: {
  disk: MainHost["disk"];
  path: string;
  drafts(): Pick<Drafts, "saved" | "load">;
}) {
  const { disk, path } = deps;
  // Until the file is read, or known to be none of the app's, it is not written: a write would lose what it holds.
  let unread = true;
  /** The person is being removed: nothing is read or written from here on. */
  let ended = false;
  /** The drafts the file holds, none for no file; undefined when that is not known. */
  let held: readonly SavedDraft[] | undefined;

  const remove = () => {
    // A write the app was ended in leaves its temporary (`writeAtomic`), which holds drafts too.
    const failed = [path, `${path}.tmp`].map((one) => disk.remove(one).is).includes("failed");
    held = failed ? undefined : [];
  };

  /** Writes what the drafts now are, when that is not what the file holds. */
  function save(): void {
    if (unread || ended) return;
    const drafts = deps.drafts().saved();
    if (sameValue(drafts, held)) return;
    if (drafts.length === 0) {
      remove();
      return;
    }
    const wrote = disk.writeAtomic(path, utf8Encode(JSON.stringify(drafts)), {
      durable: false,
      protection: "complete",
      excludeFromBackup: true,
    });
    if (wrote.is !== "failed") {
      held = drafts;
      return;
    }
    // A draft the file holds and memory no longer has could come back after it was sent: then no file is better.
    const stale = held?.some((old) => !drafts.some((one) => sameValue(one, old))) ?? true;
    if (stale) remove();
  }

  /** Reads the file once it can be read. */
  function open(): void {
    if (!unread || ended) return;
    const got = disk.read(path);
    // A locked phone, or a disk that fails now: read again at the next `readable`.
    if (got.is === "protected" || got.is === "failed") return;
    const drafts = got.is === "ok" ? fromJson(got.bytes, draftsFile) : [];
    if (drafts === undefined) remove();
    else {
      held = drafts;
      deps.drafts().load(drafts);
    }
    unread = false;
    // What a write the app was ended in left (`writeAtomic`): no write may come to replace it.
    disk.remove(`${path}.tmp`);
    save();
  }

  return {
    open,
    save,
    /** For a removal (persons design, P8): a read would put the drafts back in memory, and a write on the disk. */
    end(): void {
      ended = true;
    },
    /** Protected data is readable, or the app became active: a file not read yet is, and one not written is. */
    readable(): void {
      open();
      save();
    },
    /** The pairing ended: a file not read yet goes with it, as the drafts in memory did, and a temporary a write left. */
    forget(): void {
      remove();
      unread = false;
    },
  };
}

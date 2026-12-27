/**
 * The end of the checks of a thread's own change requests (code host design 6.1): which of them ends now, over what the app has
 * seen of them since it started. A request is told when its checks are there with none pending, on a head seen with checks pending
 * or with none yet, while the thread does not run and has said nothing since they ended: once for each head, whichever threads hold
 * it, and once more when a head seen as passed is read as failed, unless that failure ended before the pass told.
 */
import type { DoneItem, DoneRepository } from "../../../../src/protocol/work-done.ts";
import { checksFailed, isOwnChange } from "../../panels/git/content.ts";
import { type Thread, threadState } from "../../shared/reading/thread.ts";

type Outcome = "passed" | "failed";

/** A head of a request as a thread last showed it: `outcome` once its checks were there with none pending, told or not. */
interface Head {
  readonly head: string;
  readonly outcome?: Outcome;
}

/** What was told of a head: the outcome, and when those checks ended, where the host said it. */
interface Told {
  readonly outcome: Outcome;
  readonly endedAt?: number | undefined;
}

/** What the app has seen of checks, in memory only. */
export interface ChecksSeen {
  /** By thread and request, a space between them. */
  readonly heads: ReadonlyMap<string, Head>;
  /** The requests and heads told, with what was last told of each. */
  readonly told: ReadonlyMap<string, Told>;
}

export const NOTHING_SEEN: ChecksSeen = { heads: new Map(), told: new Map() };

/** A copy of what was seen that `endedChecks` writes. */
export const copySeen = ({ heads, told }: ChecksSeen) => ({
  heads: new Map(heads),
  told: new Map(told),
});

/** Forgets what was seen in the threads not among `there`: one read again tells nothing, as at the app's start. `told` stays. */
export function forgetGone(seen: ReturnType<typeof copySeen>, there: ReadonlySet<string>): void {
  for (const key of seen.heads.keys())
    if (!there.has(key.slice(0, key.indexOf(" ")))) seen.heads.delete(key);
}

export interface EndedChecks {
  readonly repository: DoneRepository;
  readonly item: DoneItem & { readonly checks: NonNullable<DoneItem["checks"]> };
}

/** The requests of `thread`, named `holder`, whose checks end with this reading of it; `seen` is written as it is read. */
export function endedChecks(
  thread: Thread,
  holder: string,
  seen: ReturnType<typeof copySeen>,
): EndedChecks[] {
  const ended: EndedChecks[] = [];
  for (const repository of thread.done?.repositories ?? []) {
    for (const item of repository.items) {
      const { number, state, head, url, checks } = item;
      if (!isOwnChange(item) || head === undefined) continue;
      // One request whichever bot or clone names it: by its address, else by its place.
      const request = url || `${repository.domain}/${repository.name}#${number}`;
      const key = `${holder} ${request}`;
      // Unlike the dot of `content.ts`, which is of open requests alone, a merged one is told: under auto-merge the merge comes
      // as its checks pass. One closed without a merge was closed on purpose, and is forgotten: reopened, it tells nothing of
      // checks that ended meanwhile.
      if (state === "closed") {
        seen.heads.delete(key);
        continue;
      }
      const was = seen.heads.get(key);
      const same = was?.head === head;
      if (!checks?.all || checks.pending > 0) {
        // No checks after their end on one head: the host kept them back, which says nothing of new ones.
        if (checks?.all || !(same && was.outcome)) seen.heads.set(key, { head });
        continue;
      }
      // A head seen as failed stays so until its checks run again: a pass or a failure read straight after says nothing.
      if (same && was.outcome === "failed") continue;
      const outcome: Outcome = checksFailed(checks) ? "failed" : "passed";
      seen.heads.set(key, { head, outcome });
      if (!same || was.outcome === outcome) continue;
      const once = `${request} ${head}`;
      // A failure told is the last word on a head; a pass is told once.
      const told = seen.told.get(once);
      if (told?.outcome === "failed" || told?.outcome === outcome) continue;
      // A second holder may show an older failure after a newer pass was told.
      const older =
        checks.endedAt !== undefined &&
        told?.endedAt !== undefined &&
        checks.endedAt < told.endedAt;
      if (older) continue;
      // Ended while the session runs, or before its last words, it is the session's to say: nothing is told later either.
      const spoken =
        checks.endedAt !== undefined &&
        thread.answeredAt !== undefined &&
        checks.endedAt <= thread.answeredAt;
      if (spoken || threadState(thread) === "running") continue;
      seen.told.set(once, { outcome, endedAt: checks.endedAt });
      ended.push({ repository, item: { ...item, checks } });
    }
  }
  return ended;
}

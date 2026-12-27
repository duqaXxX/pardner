/** The step a thread's session runs now, as the desktop's status row says it (#618, decision 15). */
import { shown } from "../../../src/notification/marks.ts";
import { oneLine } from "../../../src/notification/request-detail.ts";
import { runningLine, runningTurnStart } from "../requests/board/rows.ts";
import { lastPart } from "../shared/files/rules.ts";
import type { LineFields } from "../shared/reading/message.ts";
import type { Thread } from "../shared/reading/thread.ts";
import { headText, lineForm, shownTitle } from "../shared/rows/line.ts";

/** The words for the kinds of step the row names by what they do to a file; any other step keeps the thread's own head. */
const FILE_WORDS: Partial<Record<NonNullable<LineFields["kind"]>, string>> = {
  read: "Reading",
  write: "Writing",
};

/** `Reading x`, `Writing x`: a step named by what it does to a file; none for another kind, or with no file to name. */
function fileWords(kind: LineFields["kind"], path: string): string | undefined {
  const verb = kind === undefined ? undefined : FILE_WORDS[kind];
  const file = lastPart(path);
  return verb !== undefined && file !== "" ? `${verb} ${shown(file)}` : undefined;
}

function stepWords(fields: LineFields): string {
  return (
    fileWords(fields.kind, fields.path ?? "") ??
    oneLine(headText(shownTitle(fields, lineForm(fields), undefined)))
  );
}

/**
 * The newest call that runs and is no task's line (the list counts those), with its words and the time it counts from: the start the
 * bot wrote, which a command has, else its message's. A call a reply holds until it ends, as an edit is, draws no line meanwhile: the
 * file the bot's state says the thread writes is the step unless a running line is newer, and one older than the turn that runs is
 * left over, unless the bot works on the thread aside: that work has no prompt, and one sent meanwhile is dated after its calls. None
 * with no such call and no such file: the row then says the turn's words and counts from the turn's start.
 */
export function currentStep(thread: Thread): { words: string; since: number } | undefined {
  const line = runningLine(thread, (open) => !open.fields.task);
  const running = line && { line, since: line.fields.startedAt ?? line.time };
  const { step } = thread;
  if (step && !(running && running.since > step.at)) {
    const words = fileWords("write", step.path);
    const current = thread.aside || step.at >= (runningTurnStart(thread) ?? step.at);
    if (words && current) return { words, since: step.at };
  }
  return running && { words: stepWords(running.line.fields), since: running.since };
}

/** What a task's end says in the thread, its line and its card, and how a reply writes it. */
import type { EndedReport, NoticeStep, TurnRenderer } from "../reply/renderer.ts";

/** A card of the daemon's under an end line: a subagent's words, closed under `title`. */
export interface EndCard {
  readonly id: string;
  /** The task the agent was given: what a chat draws the card by. */
  readonly agent: string | null;
  /** The agent's type, the generic word when it names none. */
  readonly agentType: string;
  readonly title: string;
  readonly body: string;
  /** Set for an end whose report is its one row: what a reply that draws steps writes instead. */
  readonly ended?: EndedReport;
}

/** A task's end as the thread says it: its line, and the card of its words when it has one. */
export interface EndLine {
  /** Empty for an end that is its card alone. */
  readonly text: string;
  readonly card: EndCard | null;
  /** What a reply that draws steps writes in place of `text`; null when `text` is empty. */
  readonly step: NoticeStep | null;
  /**
   * What the end says when it has no words because the line of the task, closed in `in`, says it
   * (a command's `Done`): a report that lands in another reply puts the words back (`inReply`).
   */
  readonly said?: { readonly line: EndLine; readonly in: TurnRenderer };
}

/**
 * Writes `ends` into `renderer`, a subagent's card right under its own end. A reply that draws
 * steps gets one per end; any other each run of lines as one text, `first` for the first run (an
 * opening) and a line for the next.
 */
export async function writeEnds(
  renderer: TurnRenderer,
  ends: readonly EndLine[],
  first: (text: string) => Promise<void>,
): Promise<void> {
  let run: string[] = [];
  let write = first;
  const flush = async (): Promise<void> => {
    if (run.length === 0) return;
    await write(run.join("\n"));
    write = (text) => renderer.feedLine(text);
    run = [];
  };
  for (const end of ends) {
    const ended = renderer.drawsSteps ? end.card?.ended : undefined;
    if (end.text !== "" && ended === undefined) {
      if (renderer.drawsSteps && end.step !== null) await renderer.feedStep(end.step);
      else run.push(end.text);
    }
    if (end.card === null) continue;
    await flush();
    await renderer.feedCard(
      end.card.id,
      ended?.title ?? end.card.title,
      end.card.body,
      end.card.agent,
      end.card.agentType,
      ended,
    );
  }
  await flush();
}

/** End lines where the turn is, each subagent's card under its own line. */
export async function writeEndLines(
  renderer: TurnRenderer,
  ends: readonly EndLine[],
): Promise<void> {
  await writeEnds(renderer, ends, (text) => renderer.feedLine(text));
}

/** A command's end as its line, closed in `holder`, says it: no words of its own (`said`). */
export function saidByLine(line: EndLine, holder: TurnRenderer): EndLine {
  return { text: "", card: null, step: null, said: { line, in: holder } };
}

/**
 * `line` as `renderer`, the reply a report lands in, says it: the words a command's line said in
 * the reply that holds it are put back when the report lands in another one, where that line is
 * out of sight (#186).
 */
export function inReply(line: EndLine, renderer: TurnRenderer | null): EndLine {
  const { said } = line;
  return said === undefined || said.in === renderer ? line : { ...said.line, card: line.card };
}

/**
 * The question that holds the owner's message: the same-folder hold and the confirmation of a
 * shell command.
 * It is shown through the chat seam, waits on a `Holds` entry that only the owner's answer, a
 * `/stop` or a drain settles, and ends with the message sent or not.
 */
import {
  ChatError,
  type HoldRequest,
  type MessageId,
  type ShellRequest,
  type TerminalRequest,
  type ThreadRef,
} from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import type { HoldAnswer, HoldKind } from "../hold.ts";
import { SenderRemoved } from "../sessions/errors.ts";
import type { ThreadSession } from "../sessions/session.ts";
import type { RequestKind } from "../state.ts";
import * as texts from "../texts.ts";
import { named } from "../texts.ts";
import { rootGone } from "./gone.ts";
import { type FlowDeps, isCancelled, logger, type Resumption, type Talk } from "./talk.ts";

/** The question to put: what to show. */
export interface Question {
  /** Which answer settles it; stored beside the message for the crash repair (`recorded`). */
  readonly kind: HoldKind;
  /** The request, given the id only its answer carries. */
  readonly request: (requestId: string) => HoldRequest | ShellRequest | TerminalRequest;
  /**
   * The line the question becomes once answered, sent or not, in place of being removed: an
   * edit, which notifies nobody. The owner is then not told `Not sent.` apart. A question a
   * `/stop` or a drain removed is not rewritten.
   */
  readonly ends?: { readonly sent: string; readonly cancelled: string };
  /** The request in one line. */
  readonly title: string;
  /** The owner's message the question holds, whose turn it is of. */
  readonly prompt?: MessageId | undefined;
  /**
   * The prompt's ticket: aborted before the hold opens, the question is not asked and `Not sent.`
   * is told here. An abort after that reaches the hold through `session.stop()`.
   */
  readonly signal?: AbortSignal;
  /** Set when the question holds a restart's prompt, not a message of the owner's. */
  readonly resumption?: Resumption | undefined;
}

/**
 * Put a question that holds the owner's message and wait for the answer: whatever the owner
 * answered, or null when it was cancelled (`/stop`, a drain) or never shown (`Not sent.` or the
 * unposted notice, told already; `Not sent.` never for a restart's prompt). A `/stop` or drain that lands after the answer cancels it
 * (`Pending.cancelled`: nothing is sent, the message is removed, `Not sent.`).
 */
export async function askOwner(
  deps: FlowDeps,
  talk: Talk,
  ref: ThreadRef,
  session: ThreadSession,
  question: Question,
): Promise<HoldAnswer | null> {
  const { sessions, holds, state } = deps;
  // (sync) The check and the hold it guards: a drain cancels every hold open when it starts
  // and never one opened after, so nothing is awaited between the two.
  if (talk.stopped) return null;
  if (question.signal?.aborted) {
    await talk.notSent(ref, question.resumption);
    return null;
  }
  if (sessions.draining) {
    // a restart could have started during an await before this
    await talk.refuseRestarting(ref, undefined, question.resumption);
    return null;
  }
  // The thread's first message is gone and `rootGone` is forgetting it: no form, no post.
  if (sessions.gone(ref.channel, ref.thread)) {
    logger.info(`asked nothing in ${ref.channel}/${ref.thread}: its thread is being forgotten`);
    return null;
  }
  const [holdId, pending] = holds.open(ref.channel, ref.thread, question.kind);
  let shownAt: MessageId;
  try {
    shownAt = await talk
      .thread(ref)
      .ask(holdId, question.request(holdId), question.title, question.prompt);
  } catch (error) {
    if (isCancelled(error)) throw error;
    if (error instanceof ChatError && error.failure === "gone") {
      // The chat has no first message to put the form under (#221): nothing is posted, and the
      // entry `sessions.open` wrote goes now, as it would at the event that tells the same.
      holds.discard(holdId);
      logger.info(`could not ask in ${ref.channel}/${ref.thread}: its first message is gone`);
      await rootGone(deps, talk)(ref);
      return null;
    }
    // Nobody can answer a question that was never shown: fail closed, as an unpostable
    // approval does, rather than send into a folder another session is using.
    logger.error(`could not post a hold in ${ref.channel}/${ref.thread}: ${errorName(error)}`);
    holds.discard(holdId);
    // A restart's prompt is no message the owner could send again.
    if (question.resumption) await talk.tell(ref, texts.NOT_RESUMED, { stays: true });
    else await talk.tell(ref, named(texts.HOLD_UNPOSTED, deps.names));
    return null;
  }
  // False when the answer came before `ask` returned (a fast answer, `/stop`, a drain): nobody
  // knew the message then, so it is still ours to settle or remove, and `holdStart`/`holdEnd`
  // (and the waiting status they hold) never run for it.
  const waiting = holds.posted(holdId, shownAt);
  if (waiting) {
    // Crash repair: a hold question is a request like an approval. Best-effort:
    // outside the try/finally below on purpose, so a failed write here can never skip
    // `holdStart`/`holdEnd` and leave the hold itself undiscarded; the message is already
    // live either way, so a failure is logged loudly.
    try {
      state.addRequest(ref.channel, ref.thread, shownAt, recorded(question));
    } catch (error) {
      logger.error(
        `posted a hold in ${ref.channel}/${ref.thread} that state.json could not record: ${errorName(error)}`,
      );
    }
  }
  let answer: HoldAnswer | null = null;
  let sent = false;
  // A removed sender's question goes with their prompt; `/stop` and a drain cancel the hold themselves.
  const senderRemoved = () => question.signal?.reason instanceof SenderRemoved;
  const removed = () => {
    if (senderRemoved()) holds.cancel(ref.channel, ref.thread, { only: holdId });
  };
  question.signal?.addEventListener("abort", removed);
  removed(); // the removal that came while the question was being posted
  try {
    if (waiting) session.holdStart();
    answer = await pending.answer;
    if (pending.cancelled) answer = null;
    else if (answer === null && question.resumption) question.resumption.refused = true;
    // once, though a cancelled hold is also a null answer: a `/stop` removed its question itself
    if (answer === null && (!waiting || senderRemoved())) await talk.removeRequest(ref, shownAt);
    sent = answer !== null;
  } finally {
    question.signal?.removeEventListener("abort", removed);
    if (waiting) await session.holdEnd({ continued: sent, gone: pending.gone });
    holds.discard(holdId); // catches a cancelled wait, and ends an answered hold
  }
  if (question.ends !== undefined && !pending.cancelled) {
    // A restart's prompt has no message the line could call not sent: the question goes instead.
    if (!sent && question.resumption) await talk.removeRequest(ref, shownAt);
    else {
      const line = sent ? question.ends.sent : question.ends.cancelled;
      await endQuestion(deps, talk, ref, shownAt, line);
    }
    return answer;
  }
  // A thread whose first message is gone is told nothing (`Holds.cancel`'s `gone`).
  if (answer === null && !pending.gone) await talk.notSent(ref, question.resumption);
  return answer;
}

/** The kind `state.json` records for a question: a terminal's question is withdrawn like a hold. */
function recorded(question: Question): RequestKind {
  return question.kind === "terminal" ? "hold" : question.kind;
}

/** Rewrite an answered question into `line` and forget it for the crash repair; never throws. */
async function endQuestion(
  deps: FlowDeps,
  talk: Talk,
  ref: ThreadRef,
  shownAt: MessageId,
  line: string,
): Promise<void> {
  if (talk.stopped) return;
  try {
    await talk.thread(ref).rewrite(shownAt, line);
  } catch (error) {
    if (isCancelled(error)) throw error;
    logger.warning(`could not rewrite an answered question in ${ref.channel}: ${errorName(error)}`);
  }
  try {
    deps.state.removeRequest(ref.channel, ref.thread, shownAt);
  } catch (error) {
    logger.warning(
      `could not clear an answered question from state.json in ${ref.channel}: ${errorName(error)}`,
    );
  }
}

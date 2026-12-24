/**
 * The agent's permission requests and questions waiting for the owner. This is the bookkeeping
 * that belongs to no chat provider: which request is pending, who may resolve it, and what the
 * answer is. A provider draws the request and reports what the owner chose.
 *
 * Kept in memory only: a request never outlives the process. The wait is a promise the agent
 * side holds (`Pending.decision`), settled by `resolve` or `denyAll` and by nothing else.
 */
import { randomBytes } from "node:crypto";
import type { PermissionAnswer, Question, QuestionAnswer } from "../agent/seam.ts";
import type { MessageId, ThreadChat } from "../chat/seam.ts";
import { getLogger } from "../log.ts";
import { errorName } from "../values.ts";
import { DENY_MESSAGE, SKIP_MESSAGE } from "./texts.ts";

export const logger = getLogger("pardner.core.requests");

/** What the owner chose, before it is turned into the answer the agent takes. */
export type Outcome =
  | { readonly kind: "approve" }
  | { readonly kind: "deny" }
  | {
      readonly kind: "answer";
      readonly answers: Readonly<Record<string, string | readonly string[]>>;
      readonly notes: Readonly<Record<string, string>>;
    };

export const APPROVE: Outcome = { kind: "approve" };
export const DENY: Outcome = { kind: "deny" };

/** The agent's answer to a request: a permission's for a tool, a question's for a question. */
export type Decision = PermissionAnswer | QuestionAnswer;

/**
 * The answer the agent takes for what the owner chose. A refusal is a dismissal when the request
 * was a question (`questions` is not null), so Claude is told the form was skipped, not denied.
 */
export function toAnswer(outcome: Outcome, questions: readonly Question[] | null): Decision {
  switch (outcome.kind) {
    case "answer":
      return { answered: true, answers: outcome.answers, notes: outcome.notes };
    case "approve":
      return { allow: true };
    case "deny":
      return questions !== null && questions.length > 0
        ? { answered: false, message: SKIP_MESSAGE }
        : { allow: false, message: DENY_MESSAGE };
  }
}

/**
 * A question's answer as Claude Code takes it: the labels of the options picked and the text
 * typed under Other, which is the answer itself (tools reference); null when there is neither.
 * `picked` are indexes into `question.options`; one that names no option throws, since the
 * form only offers the options the question has.
 */
export function answerOf(
  question: Question,
  picked: readonly number[],
  typed: string | undefined,
): string | string[] | null {
  let labels = picked.map((index) => {
    const option = question.options[index];
    if (option === undefined) throw new RangeError(`no option ${index} in the question`);
    return option.label;
  });
  if (typed) labels = question.multiSelect ? [...labels, typed] : [typed];
  if (labels.length === 0) return null;
  return question.multiSelect ? labels : (labels[0] as string);
}

/**
 * Writes the owner's answers on the request that asked, which then has nothing left to press, and
 * `forget`s it for the crash repair. A chat that refuses gets it removed (`remove`): it must not
 * keep controls that no longer work. `where` names the thread in the log.
 */
export async function keepAnswersOn(
  thread: Pick<ThreadChat, "keepAnswers">,
  message: MessageId,
  questions: readonly Question[],
  answers: Readonly<Record<string, string | readonly string[]>>,
  request: {
    readonly remove: () => Promise<void>;
    readonly forget: () => void;
    readonly where: string;
  },
): Promise<void> {
  try {
    await thread.keepAnswers(message, questions, answers);
  } catch (error) {
    logger.warning(`could not record an answer in ${request.where}: ${errorName(error)}`);
    await request.remove();
    return;
  }
  // Outside the try above: a failed write here must never remove a message just rewritten.
  try {
    request.forget();
  } catch (error) {
    logger.warning(
      `could not clear an answered request from state.json in ${request.where}: ${errorName(error)}`,
    );
  }
}

/** One request waiting for the owner. */
export interface Pending {
  readonly channelId: string;
  readonly threadId: string;
  readonly title: string;
  /** The questions of a question request, or null for a permission request. */
  readonly questions: readonly Question[] | null;
  /** Settles once, with the answer the agent takes. */
  readonly decision: Promise<Decision>;
  /** Whether `decision` is settled. */
  decided: boolean;
  /** The owner refused it: a stop, a close and an agent that gives it up refuse it too, as no one's word. */
  refused: boolean;
  /** The message that shows the request, once it is known. */
  messageId: string | null;
}

interface Entry {
  readonly pending: Pending;
  readonly settle: (decision: Decision) => void;
}

/** Requests waiting for the owner, by an id that only the posted buttons carry. */
export class Approvals {
  private readonly entries = new Map<string, Entry>();
  /** Starts waiting for `title`'s request; `questions` makes it a question. */
  open(
    channelId: string,
    threadId: string,
    title: string,
    questions: readonly Question[] | null = null,
  ): [approvalId: string, pending: Pending] {
    const approvalId = randomBytes(16).toString("base64url");
    let settle: (decision: Decision) => void = () => {};
    const decision = new Promise<Decision>((resolve) => {
      settle = resolve;
    });
    const pending: Pending = {
      channelId,
      threadId,
      title,
      questions,
      decision,
      decided: false,
      refused: false,
      messageId: null,
    };
    this.entries.set(approvalId, { pending, settle });
    return [approvalId, pending];
  }

  get(approvalId: string): Pending | null {
    return this.entries.get(approvalId)?.pending ?? null;
  }

  /**
   * The questions of the request `approvalId`, read from the thread it was posted in; null when
   * the request is gone, belongs to another thread or has no questions.
   */
  questions(approvalId: string, channelId: string, threadId: string): readonly Question[] | null {
    const pending = this.get(approvalId);
    if (
      pending === null ||
      pending.channelId !== channelId ||
      pending.threadId !== threadId ||
      pending.questions === null ||
      pending.questions.length === 0
    ) {
      return null;
    }
    return pending.questions;
  }

  /** Resolve once, and only from the channel and thread the request was posted in. */
  resolve(
    approvalId: string,
    channelId: string,
    threadId: string,
    outcome: Outcome,
  ): Pending | null {
    const entry = this.entries.get(approvalId);
    if (
      entry === undefined ||
      entry.pending.channelId !== channelId ||
      entry.pending.threadId !== threadId ||
      entry.pending.decided
    ) {
      return null;
    }
    entry.pending.refused = outcome.kind === "deny";
    this.decide(approvalId, entry, outcome);
    return entry.pending;
  }

  /**
   * Refuses the one request `approvalId` still open, for an agent that no longer waits for its
   * answer; null when it was answered or removed already.
   */
  giveUp(approvalId: string): Pending | null {
    const entry = this.entries.get(approvalId);
    if (entry === undefined || entry.pending.decided) return null;
    this.decide(approvalId, entry, DENY);
    return entry.pending;
  }

  /** Denies every request still open in this thread, and returns them. */
  denyAll(channelId: string, threadId: string): Pending[] {
    const denied: Pending[] = [];
    for (const [approvalId, entry] of [...this.entries]) {
      const { pending } = entry;
      if (pending.channelId === channelId && pending.threadId === threadId && !pending.decided) {
        this.decide(approvalId, entry, DENY);
        denied.push(pending);
      }
    }
    return denied;
  }

  /**
   * A read-only snapshot of this thread's open requests, for a caller that needs to know which
   * messages are still live without resolving them: `ThreadSession.close` captures these before
   * cancelling its reader, since `denyAll`'s own list is empty by the time close reaches it.
   */
  pendingIn(channelId: string, threadId: string): Pending[] {
    return [...this.entries.values()]
      .map((entry) => entry.pending)
      .filter((pending) => pending.channelId === channelId && pending.threadId === threadId);
  }

  /**
   * Record the message that shows a request, so it can be removed once decided; false when the
   * request was decided before its message was known (`/stop` while posting).
   */
  posted(approvalId: string, messageId: string): boolean {
    const entry = this.entries.get(approvalId);
    if (entry === undefined) return false;
    entry.pending.messageId = messageId;
    return true;
  }

  discard(approvalId: string): void {
    this.entries.delete(approvalId);
  }

  private decide(approvalId: string, entry: Entry, outcome: Outcome): void {
    entry.pending.decided = true;
    entry.settle(toAnswer(outcome, entry.pending.questions));
    this.entries.delete(approvalId);
  }
}

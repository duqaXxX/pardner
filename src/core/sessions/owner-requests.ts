/**
 * The requests to the owner in one thread: the tool approvals, the agent's questions and the
 * plans it asks him to approve, each from the agent's call of the handler to its answer, and the
 * hold that asks him whether to send a prompt, which waits on him as they do.
 *
 * For one session it holds which requests are open, the handlers in flight and the calls whose
 * start the reader read and whose end it did not, and it alone writes these: the session tells it
 * what happened and asks it what is open. The requests themselves are in `Approvals`, which the
 * flows share, and the mode an approved plan goes on in is the permission modes' to say (`planAnswer`).
 */
import type {
  PermissionRequest,
  Question,
  QuestionRequest,
  SessionEvent,
} from "../../agent/seam.ts";
import type { MessageId, SessionStatus } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import { taskTitle } from "../reply/call-line.ts";
import type { TurnRenderer } from "../reply/renderer.ts";
import { DENY, type Decision, forgetRemoved, keepAnswersOn, toAnswer } from "../requests.ts";
import * as texts from "../texts.ts";
import { HOLD_MARKER } from "./constants.ts";
import { logger, type Place } from "./place.ts";
import type { Event } from "./tasks.ts";

/** What the requests need back of their session. */
export interface RequestsHost {
  readonly closedFlag: () => boolean;
  readonly cutProcessEnded: () => Event | null;
  readonly interrupting: () => boolean;
  readonly activeRenderer: () => TurnRenderer | undefined;
  readonly planning: () => boolean;
  readonly bypassAfterPlan: () => boolean;
  /** The plan switch's count, read as a plan's card is answered. */
  readonly chosenPlan: () => number;
  /** The mode an approved plan goes on in; null refuses a request the agent gave up. */
  readonly planAnswer: (
    decision: Decision,
    chosenPlan: number,
    signal: AbortSignal,
  ) => Promise<Decision | null>;
  readonly react: (state: SessionStatus) => void;
  readonly reactWaitingOrWorking: () => void;
  readonly idleTimerCheck: () => void;
}

/** `title` with no words at its end that announce bypass: only `askOwner` puts them there. */
function withoutBypassWords(title: string): string {
  let bare = title;
  while (bare.endsWith(texts.PLAN_THEN_BYPASS))
    bare = bare.slice(0, -texts.PLAN_THEN_BYPASS.length);
  return bare;
}

export class OwnerRequests {
  private readonly place: Place;
  private readonly host: RequestsHost;
  /** The open requests to approve a plan (by approval id): `/bypass-permissions on` waits for them. */
  private readonly plansAsked = new Set<string>();
  // Approval ids open right now, waiting on the owner's decision (`waitingForOwner`); a hold
  // adds `HOLD_MARKER` here too.
  private readonly waiting = new Set<string>();
  // The request handlers in flight (`askOwner`). A close resolves them and waits for each:
  // none may write the root's status after the close has settled it.
  private readonly asking = new Set<Promise<unknown>>();
  // The calls `read` has dispatched the start of and not the end of, and the requests waiting for
  // a call's start (`askOwner`): the agent names a call in a request only once its start is on
  // `events` (the seam's contract), so a request shows after the call's line.
  private readonly callsInFlight = new Set<string>();
  private readonly callWaiters = new Map<string, Array<() => void>>();
  // The calls a request is open for, which the renderer draws `pending` (`askOwner`).
  private readonly callsAsked = new Set<string>();

  constructor(place: Place, host: RequestsHost) {
    this.place = place;
    this.host = host;
  }

  /** An approval or a question is open in this thread, waiting on the owner's answer. */
  get waitingForOwner(): boolean {
    return this.waiting.size > 0;
  }

  /** `waitingForOwner` with the hold left out: an approval or a question of the agent's is open. */
  get openBesidesHold(): boolean {
    return [...this.waiting].some((marker) => marker !== HOLD_MARKER);
  }

  /** How many wait on the owner, the hold included. */
  get open(): number {
    return this.waiting.size;
  }

  /** A plan waits for the owner's approval. */
  get planOpen(): boolean {
    return this.plansAsked.size > 0;
  }

  /** A request is open for the call, whose line then reads `pending`. */
  asked(callId: string): boolean {
    return this.callsAsked.has(callId);
  }

  /** The thread's "send anyway?" question waits on the owner, as an approval does. */
  hold(): void {
    this.waiting.add(HOLD_MARKER);
  }

  /** The hold is over. */
  release(): void {
    this.waiting.delete(HOLD_MARKER);
  }

  /** A new reader follows a process: it has read no call's start yet. */
  readerStarted(): void {
    this.callsInFlight.clear();
  }

  /**
   * The reader ended with its process: no call's start is read any more. The requests still
   * waiting for one are the caller's to deny (`settleRequests`).
   */
  readerEnded(): void {
    this.callsInFlight.clear();
    this.callWaiters.clear();
  }

  /**
   * Deny this thread's open requests, waiting for no handler, and give their messages for the
   * caller to remove with `deleteRequest`, one after the other. With none open the caller goes on
   * in the same stretch. The loop is the caller's: behind an async step of its own, what follows it
   * would come one microtask later.
   */
  denyAll(): Array<MessageId | null> {
    const denied = this.place.deps.approvals.denyAll(this.place.channelId, this.place.threadId);
    return denied.map((pending) => pending.messageId);
  }

  /** The messages of this thread's open requests, read before anything settles them. */
  requestMessages(): Array<MessageId | null> {
    return this.place.deps.approvals
      .pendingIn(this.place.channelId, this.place.threadId)
      .map((pending) => pending.messageId);
  }

  /**
   * Deny this thread's open requests and withdraw their messages (`messages`, a snapshot
   * `requestMessages` took earlier: a handler that ends first has left `Approvals` by then, and
   * its message must go either way).
   */
  async settleRequests(messages: readonly (MessageId | null)[]): Promise<void> {
    this.place.deps.approvals.denyAll(this.place.channelId, this.place.threadId);
    // The denial above resolves each handler of a request, and each is awaited to its end.
    await Promise.allSettled([...this.asking]);
    for (const messageId of messages) await this.deleteRequest(messageId);
  }

  /** A request handler in flight, tracked so that a close can wait for it. */
  answering(request: PermissionRequest | QuestionRequest, signal: AbortSignal): Promise<Decision> {
    const answer = this.askOwner(request, signal);
    this.asking.add(answer);
    const forget = () => this.asking.delete(answer);
    answer.then(forget, forget);
    return answer;
  }

  /** Records a call's start or end `read` has dispatched, and lets the requests waiting for the start go on. */
  noteCall(event: SessionEvent): void {
    if (event.type === "call_ended") this.callsInFlight.delete(event.callId);
    if (event.type !== "call_started") return;
    this.callsInFlight.add(event.callId);
    for (const wake of this.callWaiters.get(event.callId) ?? []) wake();
    this.callWaiters.delete(event.callId);
  }

  /** Resolves once `read` has dispatched the start of `callId`; `forget` drops the wait. */
  private callStarted(callId: string): { promise: Promise<void>; forget: () => void } {
    let wake: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      wake = resolve;
    });
    this.callWaiters.set(callId, [...(this.callWaiters.get(callId) ?? []), wake]);
    // A request settled before the call's start takes its waiter back.
    const forget = () => {
      const left = (this.callWaiters.get(callId) ?? []).filter((one) => one !== wake);
      if (left.length === 0) this.callWaiters.delete(callId);
      else this.callWaiters.set(callId, left);
    };
    return { promise, forget };
  }

  /**
   * A request of the agent's, put to the owner: a tool's permission, or its questions. Resolves
   * with what the owner chose, for as long as that takes; with a refusal when the chat could
   * not show the request, since nobody can answer one that was never shown. `signal` is the
   * agent's: aborted, the request is refused and its message withdrawn; aborted before the
   * request arrives, nothing is posted. Nothing is posted either for a request that arrives once
   * the session is closing: it is refused at once.
   */
  private async askOwner(
    request: PermissionRequest | QuestionRequest,
    signal: AbortSignal,
  ): Promise<Decision> {
    const questions = request.type === "question" ? request.questions : null;
    if (signal.aborted) return toAnswer(DENY, questions);
    // A session that is closing has denied its open requests (`close`), and the agent can ask
    // again on that denial while the close still waits for the first handler: this one would be
    // shown in a thread whose session is going away, and nothing would ever settle it. It gets
    // the answer the others got. A session cut for a restart answers once its process is gone.
    if (this.host.closedFlag()) {
      await this.host.cutProcessEnded()?.wait();
      return toAnswer(DENY, questions);
    }
    // The words that announce bypass are the bot's alone: an app reads them at the end of the title, and
    // a title holds what the agent wrote, a command's trailing comment included.
    const heading =
      withoutBypassWords(request.title ?? "") ||
      withoutBypassWords(
        request.type === "question"
          ? request.toolName
          : taskTitle(request.toolName, request.input, request.verb),
      );
    // A plan whose approval puts bypass in force says so where the owner reads it first: the card's
    // title, which a notification of the card shows too. As it stands now: a word after it is not told.
    const title =
      this.isPlanRequest(request) && this.host.planning() && this.host.bypassAfterPlan()
        ? `${heading}${texts.PLAN_THEN_BYPASS}`
        : heading;
    const [approvalId, pending] = this.place.deps.approvals.open(
      this.place.channelId,
      this.place.threadId,
      title,
      questions,
    );
    this.waiting.add(approvalId);
    if (this.isPlanRequest(request)) this.plansAsked.add(approvalId);
    this.host.idleTimerCheck(); // an open approval or question holds the session
    this.host.react("waiting");
    const callId = request.callId;
    // Synchronously with the check of `callsInFlight` below: a line drawn from here on is `pending`.
    if (callId !== null) this.callsAsked.add(callId);
    // Set only when the agent's abort settled a request still open, so an abort after the answer
    // changes nothing.
    let givenUp = false;
    let withdrawn = false;
    const giveUp = () => {
      givenUp = this.place.deps.approvals.giveUp(approvalId) !== null;
    };
    signal.addEventListener("abort", giveUp, { once: true });
    let messageId: MessageId;
    let decision: Decision;
    // The reply the call's line is in, which marks it waiting and, once allowed, running.
    let marked: TurnRenderer | null = null;
    try {
      if (callId !== null) {
        // The request comes after its call's line, never above it: the call's start is read first
        // unless the request is settled without the owner (a close, the agent's abort).
        if (!this.callsInFlight.has(callId)) {
          const started = this.callStarted(callId);
          await Promise.race([started.promise, pending.decision]);
          started.forget();
        }
        if (pending.decided) return await pending.decision;
        marked = this.host.activeRenderer() ?? null;
        await marked?.hold(callId).catch((error: unknown) => {
          logger.error(`could not mark a call waiting in ${this.place.where}: ${errorName(error)}`);
        });
      }
      try {
        messageId = await this.place.thread.ask(
          approvalId,
          request.type === "permission"
            ? {
                ...request,
                plan: this.place.previews.plan(request.toolName, request.input),
                subject: this.place.previews.subject(request.toolName, request.input),
              }
            : request,
          title,
        );
      } catch (error) {
        // Nobody can answer a request that was never shown: deny it, and say why.
        logger.error(
          `could not post an approval request in ${this.place.where}: ${errorName(error)}`,
        );
        return questions === null
          ? { allow: false, message: texts.named(texts.APPROVAL_UNPOSTED, this.place.names) }
          : { answered: false, message: texts.named(texts.APPROVAL_UNPOSTED, this.place.names) };
      }
      logger.info(
        `posted ${questions === null ? "an approval" : "a question"} request in ` +
          `${this.place.where}: message ${messageId}`,
      );
      if (this.place.deps.approvals.posted(approvalId, messageId)) {
        // Crash repair: still carrying buttons, until it is answered. Best-effort:
        // the message is already live either way, so a failed write here is logged loudly
        // rather than left silently unrecorded.
        try {
          this.place.deps.state.addRequest(
            this.place.channelId,
            this.place.threadId,
            messageId,
            questions === null ? "approval" : "question",
          );
        } catch (error) {
          logger.error(
            `posted a request in ${this.place.where} that state.json could not record: ${errorName(error)}`,
          );
        }
      } else {
        withdrawn = true;
        await this.deleteRequest(messageId); // decided while it was posted
      }
      const answered = await pending.decision;
      // (sync) With the answer: the card is no longer open to a word, and the plan switch as it
      // stands is what the answer was given to.
      this.plansAsked.delete(approvalId);
      const chosenPlan = this.host.chosenPlan();
      if (callId !== null && pending.refused) marked?.deny(callId);
      // The line runs from the owner's word, before the agent has it and runs the call.
      if (callId !== null && "allow" in answered && answered.allow) {
        await marked?.release(callId).catch((error: unknown) => {
          logger.error(`could not mark a call running in ${this.place.where}: ${errorName(error)}`);
        });
      }
      decision = answered;
      // Last: nothing is waited for between the plan's mode and the handler's return.
      if (this.isPlanRequest(request)) {
        const planned = await this.host.planAnswer(answered, chosenPlan, signal);
        decision = planned ?? toAnswer(DENY, null);
      }
    } finally {
      if (callId !== null) this.callsAsked.delete(callId);
      signal.removeEventListener("abort", giveUp);
      this.place.deps.approvals.discard(approvalId);
      this.waiting.delete(approvalId);
      this.plansAsked.delete(approvalId);
      this.host.idleTimerCheck(); // may (re)start the idle-close timer
      if (!this.host.interrupting()) this.host.reactWaitingOrWorking();
    }
    // After the bookkeeping above, so a turn that ends during the chat round trip finds the
    // request gone and the root free to settle on done.
    if (givenUp && !withdrawn) await this.deleteRequest(messageId);
    if (questions !== null && "answered" in decision && decision.answered) {
      await this.keepAnswers(request.callId, messageId, questions, decision.answers);
    }
    return decision;
  }

  /** Whether `request` asks to approve a plan, by the tool the agent declares for it. */
  private isPlanRequest(request: PermissionRequest | QuestionRequest): boolean {
    const planTool = this.place.deps.agent.tools.plan?.tool;
    return request.type === "permission" && request.toolName === planTool;
  }

  /**
   * Where an answered question's answers stay. In the reply, under the line of the call, where
   * the question was asked: the request has done its job and goes. When the reply
   * has no line of its own for that call, in the request itself, rewritten with nothing left to
   * press, so the answers are never lost. The permission request names its call (measured on
   * Claude Code 2.1.286, 2026-10-03).
   */
  private async keepAnswers(
    callId: string | null,
    messageId: MessageId,
    questions: readonly Question[],
    answers: Readonly<Record<string, string | readonly string[]>>,
  ): Promise<void> {
    if (callId !== null && this.host.activeRenderer()?.answered(callId, questions, answers)) {
      await this.deleteRequest(messageId);
      return;
    }
    await keepAnswersOn(this.place.thread, messageId, questions, answers, {
      remove: () => this.deleteRequest(messageId),
      // Crash repair: it carries no buttons now, so it leaves the tracked list.
      forget: () => this.forget(messageId),
      where: this.place.where,
    });
  }

  /** Remove a decided request: the tool's line in the reply records what happened. */
  async deleteRequest(messageId: MessageId | null): Promise<void> {
    if (messageId === null) return;
    forgetRemoved(await this.place.thread.withdraw(messageId), {
      forget: () => this.forget(messageId),
      where: this.place.where,
    });
  }

  private forget(messageId: MessageId): void {
    this.place.deps.state.removeRequest(this.place.channelId, this.place.threadId, messageId);
  }
}

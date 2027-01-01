/**
 * The core's side of the chat seam's inbound half: what a provider calls when the owner did
 * something. Each member hands the call to the flow that decides what follows.
 */
import type {
  ChatInbound,
  Gone,
  InboundMessage,
  ListPick,
  MessageId,
  OwnerAnswer,
  PanelAbout,
  RemovalStop,
  RestartChoice,
  ThreadRef,
  ThreadSettings,
} from "../../chat/seam.ts";

/** The flows a call is handed to; a test may leave out those it does not reach. */
export interface Flows {
  readonly message?: (message: InboundMessage) => Promise<void>;
  readonly answer?: (
    ref: ThreadRef,
    requestId: string,
    answer: OwnerAnswer,
    message: MessageId | null,
  ) => Promise<boolean>;
  readonly picked?: (pick: ListPick) => Promise<void>;
  readonly unbound?: (channel: string) => Promise<void>;
  readonly rootGone?: (ref: ThreadRef) => Promise<void>;
  readonly deleted?: (gone: Gone) => Promise<void>;
  readonly planLost?: NonNullable<ChatInbound["planLost"]>;
  readonly caughtUp?: NonNullable<ChatInbound["caughtUp"]>;
  readonly stop?: (ref: ThreadRef) => Promise<boolean>;
  readonly removed?: NonNullable<ChatInbound["removed"]>;
  readonly openFile?: NonNullable<ChatInbound["openFile"]>;
  readonly panelFiles?: NonNullable<ChatInbound["panelFiles"]>;
  readonly panelAgent?: NonNullable<ChatInbound["panelAgent"]>;
  readonly panelOpen?: NonNullable<ChatInbound["panelOpen"]>;
  readonly panelGithub?: NonNullable<ChatInbound["panelGithub"]>;
  readonly panelIssueTemplates?: NonNullable<ChatInbound["panelIssueTemplates"]>;
  readonly panelIssue?: NonNullable<ChatInbound["panelIssue"]>;
  readonly panelCommit?: NonNullable<ChatInbound["panelCommit"]>;
  readonly panelGithubItem?: NonNullable<ChatInbound["panelGithubItem"]>;
  readonly panelUpdates?: NonNullable<ChatInbound["panelUpdates"]>;
  readonly panelUpdate?: NonNullable<ChatInbound["panelUpdate"]>;
  readonly panelUsage?: NonNullable<ChatInbound["panelUsage"]>;
  readonly set?: NonNullable<ChatInbound["set"]>;
  readonly panelWord?: NonNullable<ChatInbound["panelWord"]>;
}

export class Inbound implements ChatInbound {
  readonly #flows: Flows;

  constructor(flows: Flows = {}) {
    this.#flows = flows;
  }

  message(message: InboundMessage): Promise<void> {
    return this.#flow("message")(message);
  }

  answer(
    ref: ThreadRef,
    requestId: string,
    answer: OwnerAnswer,
    message: MessageId | null,
  ): Promise<boolean> {
    return this.#flow("answer")(ref, requestId, answer, message);
  }

  picked(pick: ListPick): Promise<void> {
    return this.#flow("picked")(pick);
  }

  unbound(channel: string): Promise<void> {
    return this.#flow("unbound")(channel);
  }

  rootGone(ref: ThreadRef): Promise<void> {
    return this.#flow("rootGone")(ref);
  }

  deleted(gone: Gone): Promise<void> {
    return this.#flow("deleted")(gone);
  }

  planLost(ref: ThreadRef, settings: ThreadSettings): Promise<void> {
    return this.#flow("planLost")(ref, settings);
  }

  caughtUp(): Promise<readonly MessageId[]> {
    return this.#flow("caughtUp")();
  }

  stop(ref: ThreadRef): Promise<boolean> {
    return this.#flow("stop")(ref);
  }

  removed(origins: ReadonlySet<string>): readonly RemovalStop[] {
    return this.#flow("removed")(origins);
  }

  openFile(ref: ThreadRef, path: string): ReturnType<NonNullable<ChatInbound["openFile"]>> {
    return this.#flow("openFile")(ref, path);
  }

  panelFiles(about: PanelAbout): ReturnType<NonNullable<ChatInbound["panelFiles"]>> {
    return this.#flow("panelFiles")(about);
  }

  panelAgent(
    ...args: Parameters<NonNullable<ChatInbound["panelAgent"]>>
  ): ReturnType<NonNullable<ChatInbound["panelAgent"]>> {
    return this.#flow("panelAgent")(...args);
  }

  panelOpen(about: PanelAbout, path: string): ReturnType<NonNullable<ChatInbound["panelOpen"]>> {
    return this.#flow("panelOpen")(about, path);
  }

  panelGithub(about: PanelAbout): ReturnType<NonNullable<ChatInbound["panelGithub"]>> {
    return this.#flow("panelGithub")(about);
  }

  panelIssueTemplates(
    about: PanelAbout,
  ): ReturnType<NonNullable<ChatInbound["panelIssueTemplates"]>> {
    return this.#flow("panelIssueTemplates")(about);
  }

  panelIssue(
    about: PanelAbout,
    issue: Parameters<NonNullable<ChatInbound["panelIssue"]>>[1],
    signal?: AbortSignal,
  ): ReturnType<NonNullable<ChatInbound["panelIssue"]>> {
    return this.#flow("panelIssue")(about, issue, signal);
  }

  panelCommit(about: PanelAbout, sha: string): ReturnType<NonNullable<ChatInbound["panelCommit"]>> {
    return this.#flow("panelCommit")(about, sha);
  }

  panelGithubItem(
    about: PanelAbout,
    item: "issue" | "pull",
    number: number,
  ): ReturnType<NonNullable<ChatInbound["panelGithubItem"]>> {
    return this.#flow("panelGithubItem")(about, item, number);
  }

  panelUpdates(): ReturnType<NonNullable<ChatInbound["panelUpdates"]>> {
    return this.#flow("panelUpdates")();
  }

  panelUpdate(
    expect: string | null,
    restart?: RestartChoice,
    signal?: AbortSignal,
  ): ReturnType<NonNullable<ChatInbound["panelUpdate"]>> {
    return this.#flow("panelUpdate")(expect, restart, signal);
  }

  set(
    place: Parameters<NonNullable<ChatInbound["set"]>>[0],
    values: Parameters<NonNullable<ChatInbound["set"]>>[1],
    signal?: AbortSignal,
  ): ReturnType<NonNullable<ChatInbound["set"]>> {
    return this.#flow("set")(place, values, signal);
  }

  panelUsage(): ReturnType<NonNullable<ChatInbound["panelUsage"]>> {
    return this.#flow("panelUsage")();
  }

  panelWord(
    about: PanelAbout,
    line: string,
    signal?: AbortSignal,
  ): ReturnType<NonNullable<ChatInbound["panelWord"]>> {
    return this.#flow("panelWord")(about, line, signal);
  }

  #flow<Name extends keyof Flows>(name: Name): NonNullable<Flows[Name]> {
    const flow = this.#flows[name];
    if (flow === undefined) throw new Error(`the core has no flow for ${name}`);
    return flow as NonNullable<Flows[Name]>;
  }
}

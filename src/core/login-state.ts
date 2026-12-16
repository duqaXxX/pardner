/**
 * Whether the agent holds a valid login, for the chat that shows it (login-expired warning design,
 * M1 and M3). One object per bot, shared by the sessions, the model watch and the usage cache: a
 * session's own field would not see what another session learned. It is set by the two signs of a
 * missing login (the agent's read says `signedOut`, or a request fails to authenticate) and
 * cleared by a usage read that names an account: that read runs on a process of its own, which
 * starts on the login of the moment. A session start that names an account clears nothing while the
 * state is set: a login that died can still name it (`reported`). The same read hands the chat the
 * date the login ends on (`usageRead`), signed out or not, for the notice before it ends.
 */
import type { AgentAccount } from "../agent/seam.ts";
import type { ChatProvider } from "../chat/seam.ts";
import type { UsageCache } from "./turn-end.ts";

export class LoginState {
  readonly #chat: Pick<ChatProvider, "agentAccount" | "agentLogin" | "agentLoginEnds">;
  readonly #usage: () => UsageCache | null;
  #signedOut = false;
  // When the usage was last read as the state was set: a read at that time is no news (a cost noted
  // on the old read calls the cache's `changed` too).
  #readAt: number | null = null;
  // The read whose login end was handed to the chat last, whatever the state was.
  #handedAt: number | null = null;

  constructor(
    chat: Pick<ChatProvider, "agentAccount" | "agentLogin" | "agentLoginEnds">,
    usage: () => UsageCache | null,
  ) {
    this.#chat = chat;
    this.#usage = usage;
  }

  /**
   * The agent's read of itself, at a session start or in the model watch's report: the account,
   * then the login mark. No `await` may come between the two calls: the chat's profile writer
   * decides once per tick and must see both.
   */
  reported(read: { readonly account: AgentAccount | null; readonly signedOut?: true }): void {
    // While the state is set, a read that does not say `signedOut` is no news: a login that died
    // can still name its account, and only the usage read (`usageRead`) says the login works again.
    if (!this.#signedOut || read.signedOut) this.#chat.agentAccount?.(read.account);
    if (read.signedOut) this.#set();
  }

  /** A request of a turn failed to authenticate: a process that outlived its login. */
  authenticationFailed(): void {
    this.#set();
  }

  /** A turn failed: while the state is set, the cache is invalidated, so the next read is on a new process: usually the next turn's start, never this turn's end after a failure to authenticate. */
  turnFailed(): void {
    if (this.#signedOut) this.#usage()?.invalidate();
  }

  /**
   * The usage cache read: a read newer than the state that names an account ends it. A limit is
   * not asked of the read: the `/usage` text changes between releases and a parse that finds none
   * would keep the warning after a new login. The chat is told the account once, never `null`,
   * which would clear nothing it should. Every newer read also hands the chat the login's end date
   * with the account's name, once per read.
   */
  usageRead(): void {
    const usage = this.#usage();
    const read = usage?.current ?? null;
    const account = read?.account ?? null;
    if (this.#signedOut && account !== null && usage?.readAt !== this.#readAt) {
      this.#signedOut = false;
      this.#chat.agentAccount?.(account);
    }
    // The login's end goes on with every read, signed out or not, right after the account call
    // above with no `await` between them: the writer decides once per tick.
    const readAt = usage?.readAt ?? null;
    if (read === null || readAt === null || readAt === this.#handedAt) return;
    this.#handedAt = readAt;
    this.#chat.agentLoginEnds?.(account?.name ?? null, read.loginEndsAt);
  }

  #set(): void {
    this.#signedOut = true;
    this.#readAt = this.#usage()?.readAt ?? null;
    this.#chat.agentLogin?.("signedOut");
  }
}

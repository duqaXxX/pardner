/** Where a composer sends from: a channel's, a thread's, and a panel's new thread, one for each bot, which keeps a draft apart. */
export interface Place {
  readonly channel: string;
  /** The key of the thread this composer answers in; none for the channel's. */
  readonly thread?: string;
  readonly panel?: boolean;
  /** The bot a panel's new thread is for. */
  readonly bot?: string;
}

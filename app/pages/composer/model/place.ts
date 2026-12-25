/** Where a composer sends from: a channel's, a thread's, and the Files panel's own, which keeps a draft apart. */
export interface Place {
  readonly channel: string;
  /** The key of the thread this composer answers in; none for the channel's. */
  readonly thread?: string;
  readonly panel?: boolean;
}

/** Where a composer sends from, as Swift's `Composers.Place`: a channel's, a thread's, and the Files panel's own, which keeps a draft apart. */
export interface Place {
  readonly channel: string;
  /** The key of the thread this composer answers in; none for the channel's. */
  readonly thread?: string;
  readonly panel?: boolean;
}

/** One string for a place, to key a draft or a window by. */
export const placeKey = ({ channel, thread, panel }: Place): string =>
  `${channel}/${thread ?? ""}${panel ? "/panel" : ""}`;

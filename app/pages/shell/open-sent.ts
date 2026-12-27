/**
 * The thread a mention opens comes up by itself (open sent thread design): one wait, from the send until the reading holds the thread.
 * What the person does with the column or the channel meanwhile ends it.
 */
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { isWord } from "../shared/reading/thread.ts";
import type { threadChoice } from "./state.ts";

export interface OpenSentDeps {
  reading: Pick<ReadingStore, "subscribe" | "snapshot">;
  thread: Pick<ReturnType<typeof threadChoice>, "subscribe" | "choose">;
}

/** The one wait for the thread of a send: told the sends, what the column draws and the channel on screen. */
export function createOpenSent({ reading, thread }: OpenSentDeps) {
  let shown: Hex | undefined;
  // What is drawn, not what was asked for: a panel no longer offered stays asked for while the column is closed.
  let paneled = false;
  let wait: { readonly channel: Hex; name?: string } | undefined;
  let offs: (() => void)[] = [];
  const end = () => {
    wait = undefined;
    for (const off of offs) off();
    offs = [];
  };
  const look = () => {
    if (wait?.name === undefined) return;
    const { channel, name } = wait;
    const held = reading.snapshot().reading.channels.get(channel);
    const root = held?.messages.find((message) => message.name === name)?.key;
    const opened = root === undefined ? undefined : held?.threads.get(root);
    if (!opened || isWord(opened)) return;
    // Ended first: the choice made here is not the person's.
    end();
    thread.choose({ channel, root: opened.key });
  };
  return {
    /** A send starts in `channel`; what it gives back takes the message's name, or nothing for a send that failed. */
    sending(channel: Hex) {
      // Another channel's send, or a panel the person has open: a wait already held stays.
      if (channel !== shown || paneled) return () => {};
      end();
      const mine: NonNullable<typeof wait> = { channel };
      wait = mine;
      offs = [thread.subscribe(end), reading.subscribe(look)];
      return (name: string | undefined) => {
        if (wait !== mine) return;
        if (name === undefined) return end();
        mine.name = name;
        look();
      };
    },
    /** The channel on screen, none on the sessions board and on `Repositories`. */
    screen(channel: Hex | undefined) {
      if (channel === shown) return;
      shown = channel;
      end();
    },
    /** Whether the column draws the Files panel. */
    panel(drawn: boolean) {
      paneled = drawn;
    },
    /** The person used the column, or the pairing ended. */
    cancel: end,
  };
}

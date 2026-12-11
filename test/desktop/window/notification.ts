/**
 * The notification maker of a test run: it keeps what it is asked, and a scenario emits what macOS would. Nothing reaches
 * macOS, so a run shows no notification and asks for no permission.
 */
import { EventEmitter } from "node:events";
import type { NotificationMaker, PostedOptions } from "../../../desktop/main/os/notifications.ts";

export class FakeNotification extends EventEmitter {
  readonly id: string;
  readonly options: PostedOptions;
  closed = false;

  constructor(options: PostedOptions) {
    super();
    this.id = options.id;
    this.options = options;
    // The object's number among those of the run, which the log names it by.
    this.number = made.push(this);
  }
  readonly number: number;
  show() {
    log.push(`show ${this.number}`);
    if (fake.shows) setImmediate(() => this.emit("show"));
  }
  /** As Electron's: `close` is emitted at once. */
  close() {
    log.push(`close ${this.number}`);
    this.closed = true;
    this.emit("close");
  }
}

/** The objects made in this run, in order, and what was asked of them and of the maker. */
export const made: FakeNotification[] = [];
export const log: string[] = [];
export const fake = {
  /** Whether `show` is followed by its `show` event, or a scenario emits what follows. */
  shows: true,
  /** Ends the wait of a history that is held. */
  release: () => {},
};

/** What `getHistory` finds at the run's start: the ids of delivered notifications. */
export interface Seed {
  history?: string[];
  /** The history waits for `fake.release()`. */
  held?: boolean;
  /** The history is refused. */
  fails?: boolean;
}

export function fakeNotifications(seed: Seed = {}): NotificationMaker {
  return {
    make: (options) => new FakeNotification(options),
    async history() {
      log.push("history");
      if (seed.fails) throw new Error("no history");
      if (seed.held)
        await new Promise<void>((resolve) => {
          fake.release = resolve;
        });
      return (seed.history ?? []).map((id) => new FakeNotification({ id }));
    },
    remove: (ids) => void log.push(`remove ${ids.join(" ")}`),
  };
}

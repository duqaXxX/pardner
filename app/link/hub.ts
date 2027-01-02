/**
 * The link's one way to its pages (P1 design 2.8, 3.2): the driver's events and the controllers'
 * states become the `event` messages of the wire, in the order given, and a copy is kept of what the
 * main process does not keep (`EVENT_STATE`: the channels and the reading, which carry message
 * text), so that `link:sync` can say it again to one window.
 */
import type { Events, Json } from "../host-interface.ts";
import type { LINK_EVENTS, ToMain } from "../link-wire.ts";
import { ChannelsBoard } from "./channels-state.ts";
import type { RelayEvent } from "./connection.ts";
import { ReplayLog } from "./replay-log.ts";

type LinkEvent = (typeof LINK_EVENTS)[number];

export class Hub {
  readonly #post: (message: ToMain) => void;
  readonly #replay = new ReplayLog();
  #channels = new ChannelsBoard().state;

  constructor(post: (message: ToMain) => void) {
    this.#post = post;
  }

  /** Says one event to every window that hears it. */
  publish<E extends LinkEvent>(event: E, payload: Events[E]): void {
    if (event === "link:channels") this.#channels = payload as Events["link:channels"];
    else if (event === "link:reading") this.#replay.take(payload as Events["link:reading"]);
    this.#post({ is: "event", event, payload });
  }

  /** What a new process says first: the pages may hold what a link that ended told them. */
  start(): void {
    this.publish("link:channels", this.#channels);
    this.reset();
  }

  /**
   * Drops what the pages read: before each new connection, which tells all again, from the device's copy or as the relay gives it
   * (the replay log holds one message per position between resets), and at an erase.
   */
  reset(): void {
    this.publish("link:reading", { is: "reset" });
  }

  /** One event of the running connection: what of it a page reads, whole. The rest is the controllers'. */
  heard(event: RelayEvent): void {
    switch (event.do) {
      case "delivered":
        this.publish("link:reading", { is: "delivered", views: event.views as unknown as Json[] });
        break;
      case "profile":
      case "usage":
      case "names":
      case "arrangement":
      case "profile-write":
      case "page":
      case "dropped":
      case "coming":
        this.publish("link:reading", { is: event.do, value: event as unknown as Json });
        break;
      case "found":
        this.publish("link:reading", { is: "found", value: event });
        break;
      case "loaded":
        this.publish("link:reading", { is: "loaded", value: event as unknown as Json });
        break;
      case "settled":
      case "states":
      case "unreached":
      case "reached":
        this.publish("link:reading", { is: event.do });
        break;
    }
  }

  /**
   * `link:sync`: the channels, then a `reset` and the log, to `window` alone. In one turn, so that no
   * live event falls between them.
   */
  sync(window: number): undefined {
    this.#post({ is: "event", event: "link:channels", payload: this.#channels, to: window });
    for (const payload of this.#replay.replay())
      this.#post({ is: "event", event: "link:reading", payload, to: window });
  }
}

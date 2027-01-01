/**
 * The card of a typed setting (messages design 9): the `set` is sent as a control, and the card reads its answer from the channel
 * under the name the send gave it, or says why there is none. It holds what a word's card holds, so one part draws both.
 */
import type { ArgOf, ChannelsState, Device, HostApi } from "../../../host-interface.ts";
import {
  BOT_WORDS,
  botSaid,
  controlOutcome,
  type PanelState,
} from "../../panels/exchange/exchange.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { notSaved } from "../../shared/sentences.ts";
import { held } from "../../shared/store.ts";
import { failureLine, SENT_THREW } from "./failure.ts";

export interface SetCardDeps {
  readonly host: Pick<HostApi, "send" | "acknowledgeUndelivered">;
  readonly message: Extract<ArgOf<"channels:send">["message"], { is: "control" }>;
  world(): { readonly reading: ReadingState; readonly channels?: ChannelsState | undefined };
  /** The bot as the card names it. */
  botName(): string;
  readonly device?: Device | undefined;
  /** The `set` could not be queued: the composer takes its line back. */
  unsent(): void;
}

/** Sends `message` and holds what came of it; `read` looks again, at each change of the world. */
export function createSetCard({ host, message, world, botName, device, unsent }: SetCardDeps) {
  const state = held<PanelState<string>>({ step: "sending", refused: false });
  const failed = (sentence: string) => state.put({ step: "failed", sentence });
  const { channel } = message;
  let name: string | undefined;

  function read() {
    if (name === undefined || state.get().step !== "waiting") return;
    const came = controlOutcome(world(), channel, name);
    if (!came) return;
    if ("body" in came) {
      const said = botSaid(came, botName());
      if (came.body.is === "control-answer" && said !== undefined)
        return state.put({ step: "done", value: said });
      return failed(said ?? BOT_WORDS.unreadable);
    }
    failed(notSaved(came.code, device));
    // The card says it: no row above the composer says it again.
    void host.acknowledgeUndelivered({ channel, names: [name] }).catch(() => {});
  }

  const notQueued = (sentence: string) => {
    failed(sentence);
    unsent();
  };
  host.send({ message }).then(
    (sent) => {
      const line = failureLine(sent, device);
      if (line !== undefined) return notQueued(line);
      if (sent.is === "queued") name = sent.name;
      state.put({ step: "waiting" });
      read();
    },
    () => notQueued(SENT_THREW),
  );

  return { subscribe: state.subscribe, snapshot: state.get, read };
}

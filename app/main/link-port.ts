/**
 * The phone's link context as the `LinkProcess` the client forks (`MainHost.forkLink`): its wire is
 * the messages of `../link-wire.ts` as text (`../codec.ts`).
 */
import { decode, encode } from "../codec.ts";
import type { MainHost } from "./host.ts";
import type { LinkProcess } from "./link-client.ts";

/** The client's `fork` over `forkLink`, which calls nothing back before it returns. */
export const textLink = (forkLink: MainHost["forkLink"]) => (): LinkProcess => {
  let heard: (message: unknown) => void = () => {};
  let exited: (code: number) => void = () => {};
  const context = forkLink({
    message(text) {
      let message: unknown;
      try {
        message = decode(text);
      } catch {
        return; // not the codec's: no message of the wire
      }
      heard(message);
    },
    exit: () => exited(1),
  });
  const on = (event: "message" | "exit" | "error", listener: (value: unknown) => void) => {
    if (event === "message") heard = listener;
    else if (event === "exit") exited = listener;
  };
  return {
    postMessage: (message) => context.post(encode(message)),
    // A context that fails is an exit: there is no `error` of its own.
    on: on as LinkProcess["on"],
    kill() {
      context.kill();
      return true;
    },
  };
};

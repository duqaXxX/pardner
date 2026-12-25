/**
 * A thread's window's host as the shared components see it (#696): what they name and the window's kind does not list is refused
 * here, as the main process refuses it. A thread's composer makes no first mention and draws no panel's item, so it ticks and
 * addresses none and asks no set-up or start, and the window deletes no channel.
 */
import type { HostOf } from "../../host-interface.ts";
import { refusals } from "../shared/refusals.ts";

/** `host` with a refusal for each call of the shared parts that a thread's window may not make. */
export function threadHost(host: HostOf<"thread">) {
  return {
    ...host,
    ...refusals("thread", "a thread's window", [
      "tickDraft",
      "addressDraft",
      "askSetup",
      "askStart",
      "deleteChannel",
    ]),
  };
}

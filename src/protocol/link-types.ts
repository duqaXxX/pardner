/**
 * What `Link` and its driver say to each other (step 6.3 design, 4): the effects the driver performs
 * and the states the link shows. Kept apart from `link.ts`, which re-exports them.
 */
import type { LoggedEntry } from "./device-log.ts";
import type { Bytes } from "./platform.ts";
import type { Out } from "./reading.ts";

/** What the driver stores before it performs the next effect. Each write also holds the Reading's `kept`, all that `kept` asks for: the driver takes what is new of it at once (`StoreWrites`), and the reading takes nothing until `persisted`. */
export type Persist = { incarnation: Bytes } | { kept: true } | { putBack: true } | { fault: true };

/** How a recovery connection ended (recovery design 2.3): the verified log of a reading connection, the relay's answer to the reset, its refusal, a log it made up, or a log that does not extend the one this device read before. */
export type RecoveryOutcome =
  | { log: readonly LoggedEntry[] }
  | { code: number }
  | { refused: number }
  | { fault: string }
  | { behind: true };

/** What the driver performs, in the order returned: a `wake` replaces the timer, a `persist` is finished first. */
export type Effect =
  | { do: "dial"; conn: number; purpose: "active" | "upload" | "recover" }
  | { do: "send"; conn: number; bytes: Bytes; paced?: true } // `paced`: a chunk of a put, whose write the driver reports with `written`
  | { do: "relay-proof"; conn: number; holds: boolean } // the relay's `hello` (keys design 6): it proved the pinned key over `conn`, or did not and nothing is sent, a `close` following
  | { do: "close"; conn: number; why?: string; refused?: number } // `why`: the error or the deadline that made the link close it; `refused`: the reason of the `refused` that ended a give-back, for the driver to word
  | { do: "wake"; at: number } // the one timer: it replaces any earlier wake
  | { do: "persist"; what: Persist }
  | { do: "deliver"; out: Out }
  | { do: "invite-is"; hashed: Bytes; box: Bytes | undefined } // a knock on the open text left its box, or without one its device connected (entry design 4)
  | { do: "enrolled" } // the first `served` of a link given an `enrol`: entry 0 was placed, the app stops passing the secret
  | { do: "enrol-refused" } // refusal 2 on a connection that carried `enrol`: the link dropped it, `enrol` hands it a retyped one
  | { do: "recovery"; outcome: RecoveryOutcome } // a recovery connection ended with an answer; the link then stops (the log of a reading, a refusal 2 or 3, a fault, a log behind the floor), marks put-back (6), or tries `prove-active` again (a reset's result, or a refusal 5 after `ask`)
  | { do: "silent"; silent: boolean } // the relay is marked as not reporting its version, or the mark is cleared (relay version design 7); told when the value changes
  | { do: "recovered" } // the first `served` of a link given a `recover` reset: the reset is in the log, the link is an ordinary one
  | { do: "blob"; request: number; size: number; offset: number; chunk: Bytes } // a frame of a get, in order; the get's `answer` (code 0) follows its last
  | { do: "answer"; request: number; code: number | "unanswered" };

/** Where the connection is, `unstarted` before `start`; the three steps of an upload connection all show as `uploading`. */
export type LinkState =
  | "unstarted"
  | "waiting"
  | "dialing"
  | "hello"
  | "proving"
  | "reading"
  | "rest"
  | "uploading"
  | "recovering"
  | "put-back"
  | "fault"
  | "stopped";

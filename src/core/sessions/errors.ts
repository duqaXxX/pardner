/** Why a session cannot start, or stopped under whoever was using it. */
import * as texts from "../texts.ts";

/** The channel's directory cannot be used; `message` tells the owner what to do. */
export class DirectoryUnavailable extends Error {
  readonly directory: string;

  constructor(directory: string, message: string) {
    super(message);
    this.name = "DirectoryUnavailable";
    this.directory = directory;
  }
}

/** `code` writes the folder as the chat's code span (`ChatProvider.code`): the message is built with no chat in reach. */
export class DirectoryMissing extends DirectoryUnavailable {
  constructor(directory: string, code: (text: string) => string) {
    super(directory, texts.fill(texts.DIRECTORY_MISSING, { directory: code(directory) }));
    this.name = "DirectoryMissing";
  }
}

/**
 * The owner has not trusted the folder in the agent: a session would run its hooks and apply
 * its settings with no trust dialog.
 */
export class DirectoryUntrusted extends DirectoryUnavailable {
  constructor(directory: string, names: texts.Names, code: (text: string) => string) {
    super(
      directory,
      texts.fill(texts.named(texts.DIRECTORY_UNTRUSTED, names), { directory: code(directory) }),
    );
    this.name = "DirectoryUntrusted";
  }
}

/**
 * macOS privacy protection (TCC) denies the daemon a folder such as ~/Documents: a process
 * started by launchd does not inherit the Terminal's permission, and the CLI fails to start.
 */
export class DirectoryUnreadable extends DirectoryUnavailable {
  constructor(directory: string, code: (text: string) => string) {
    super(directory, texts.fill(texts.DIRECTORY_UNREADABLE, { directory: code(directory) }));
    this.name = "DirectoryUnreadable";
  }
}

/**
 * The session closed (the daemon stopping, or the idle close, most likely) while something was
 * using it: a daemon word (`/status`, `/bypass-permissions`), or `submit` queuing an owner's prompt (the
 * caller retries once, against a freshly looked-up session).
 */
export class SessionClosed extends Error {
  constructor() {
    super(texts.SESSION_CLOSED);
    this.name = "SessionClosed";
  }
}

/**
 * A thread's stored session id could not be resumed: its entry was removed, and the thread
 * needs a new top-level message to start again.
 */
export class SessionGone extends Error {
  constructor(names: texts.Names, options?: ErrorOptions) {
    super(texts.named(texts.SESSION_GONE, names), options);
    this.name = "SessionGone";
  }
}

/**
 * `/bypass-permissions` was asked of an agent with no mode that skips permission requests: nothing was
 * switched or stored.
 */
export class BypassUnavailable extends Error {
  constructor() {
    super("the agent has no bypass mode");
    this.name = "BypassUnavailable";
  }
}

/**
 * `/plan` was asked of an agent with no plan mode: nothing was switched.
 */
export class PlanUnavailable extends Error {
  constructor() {
    super("the agent has no plan mode");
    this.name = "PlanUnavailable";
  }
}

/**
 * The process `/plan on` was sent to went away before it answered, and the session goes on: plan
 * was not switched on.
 */
export class PlanNotSet extends Error {
  constructor() {
    super("the agent's process ended before plan mode was set");
    this.name = "PlanNotSet";
  }
}

/**
 * A `/plan` or `/bypass-permissions` word came between the plan's approval and the mode the agent said it set:
 * refused, nothing changed.
 */
export class PlanJustApproved extends Error {
  constructor() {
    super("the plan was just approved");
    this.name = "PlanJustApproved";
  }
}

/** `/bypass-permissions on` while a request to approve a plan waits: refused, nothing changed. */
export class BypassWaitsForPlan extends Error {
  constructor() {
    super("a plan waits for its approval");
    this.name = "BypassWaitsForPlan";
  }
}

/**
 * An install is replacing pardner's own copy: no agent process starts until it ends,
 * since a new one would run the new copy's agent under the old code, or a half-written copy. A
 * session already connected is not touched.
 */
export class StartsBlocked extends Error {
  constructor() {
    super(texts.RESTARTING);
    this.name = "StartsBlocked";
  }
}

/**
 * The reason a prompt's ticket aborts with when the owner stops it before it reached the agent.
 * Never `Cancelled`, which means the daemon stops and is rethrown by the flows.
 */
export class StoppedByOwner extends Error {
  constructor() {
    super("stopped by the owner");
    this.name = "StoppedByOwner";
  }
}

/** As `StoppedByOwner`, for the prompt of a sender who was removed (#771): its question goes with it. */
export class SenderRemoved extends StoppedByOwner {}

/**
 * The core's port: everything of the core a chat provider may import. A provider imports this
 * file, the two seams and the files any layer may import, and nothing else of the core.
 *
 * It holds what a provider is built with (`ChatContext`, `ChatEntry`) and the core's values a
 * provider's own code works with, exported again from where they are defined.
 */
import type { ImageLimits } from "../agent/seam.ts";
import type { ChatProvider } from "../chat/seam.ts";
import type { Clock } from "../clock.ts";
import type { ModuleSetup, ModuleWords } from "../module-setup.ts";
import type { Instance } from "./instance.ts";

/** What a chat provider is built with. */
export interface ChatContext {
  /** The module's own variables as the owner's file gives them; one not set is absent. */
  readonly variables: Readonly<Record<string, string>>;
  /** The folder the owner allowed sessions under. */
  readonly allowedRoot: string;
  /** The names of the code hosts, for the sentences about their lists: one name, or several joined by "or". */
  readonly hosts: string;
  /**
   * The folder for the files the chat saves while it runs, the instance's own
   * (`core/instance.ts`). The chat checks it is private and prunes what it leaves there.
   */
  readonly scratchDir: string;
  /** The instance's configuration directory, locked by the daemon; a module that keeps files there refuses to build without it. */
  readonly configDir?: string;
  /** Wall time, for what is dated. */
  readonly clock: Clock;
  /** Seconds that only move forward, for what is paced. */
  readonly steady: Clock;
  /** The instance's name, absent for the default instance (`core/instance.ts`). */
  readonly instance?: string;
  /** `AgentWords.brand` of the agent the daemon runs: names the chat's bot may not carry (invariant 6). */
  readonly brand?: readonly string[];
  /**
   * What the agent reads as images (`Capabilities.images`), undefined for one that reads none:
   * the chat then refuses every image. A required key, so that a daemon that forgot it would not
   * compile.
   */
  readonly images: ImageLimits | undefined;
}

/** One chat the daemon can be driven from, as the registry holds it. */
export interface ChatEntry {
  /** The name `state.json` records the chat by: a file written for another name is refused. */
  readonly name: string;
  /** The variables the module reads; the daemon does not start without the `required` ones. */
  readonly required: readonly string[];
  readonly optional: readonly string[];
  /**
   * The heading of the module's section of `docs/limits.md` (`Limits of ...`): the page holds
   * one such section per chat module, and a test reads each from here.
   */
  readonly limitsHeading: string;
  /**
   * What only this chat has: its libraries, its API's names and its own terms. Required: a module
   * that has none declares empty lists. `test/vocabulary.test.ts` fails on each outside the module.
   */
  readonly words: ModuleWords;
  /**
   * Builds the provider and learns who it is in the chat. Rejects with `ConfigError` when a
   * variable holds what the chat refuses.
   */
  build(context: ChatContext): Promise<ChatProvider>;
  /**
   * What `pardner setup` asks the owner to write the module's variables into `.env`. Absent, the
   * module offers no setup and the owner writes the file by hand; no substitute is invented.
   */
  setup?(instance: Instance, brand?: readonly string[]): ModuleSetup;
}

// ---- the core's values a provider's own code works with

export { ConfigError } from "./config.ts";
export * as texts from "./texts.ts";
export { fill } from "./texts.ts";
export { formatWorkDuration, turnEndFields, valueWithDetail } from "./turn-end.ts";
export type { Instance };

// What a test gives the sidebar's test page, as plain values: in a file of its own, so that a test in Node reads the types without the page.
import type { ChannelsState, Events } from "../../../../app/host-interface.ts";
import type { Section } from "../../../../app/pages/shared/reading/sidebar-types.ts";

/** What a test gives of the reading model: ids, names and sections as strings, a picture as its bytes. */
export interface Data {
  /** Each held channel and its waiting count. */
  channels?: [string, number][];
  names?: [string, string][];
  sections?: Section[];
  current?: boolean;
  behind?: boolean;
  personName?: string;
  personIcon?: number[];
}

/** What a test gives of the shell's state. */
export interface Shell {
  ready?: boolean;
  /** `connected` when not given. */
  light?: Events["link:light"];
  chosen?: string;
  /** The channel the person put on screen. */
  picked?: string;
  /** The channels with a reply not read. */
  unread?: string[];
  /** The sections drawn closed, every other one open: what most tests need. */
  folded?: string[];
  /** The sections open, as the shell holds them, in place of `folded`: a section not named is closed. */
  open?: string[];
  channels?: Pick<ChannelsState, "creating" | "refusal" | "undelivered">;
  width?: number;
  board?: boolean;
  foot?: boolean;
  /** The app's version at the foot, and whether some part has an update. */
  version?: { app?: string; update: boolean };
  mounted?: boolean;
}

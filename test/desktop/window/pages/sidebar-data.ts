// What a test gives the sidebar's test page, as plain values: in a file of its own, so that a test in Node reads the types without the page.
import type { ChannelsState } from "../../../../desktop/host-interface.ts";
import type { Section } from "../../../../desktop/pages/shared/reading/sidebar-types.ts";
import type { Light } from "../../../../desktop/pages/sidebar/model/light.ts";

/** What a test gives of the reading model: ids, names and sections as strings, a picture as its bytes. */
export interface Data {
  /** Each held channel and its waiting count. */
  channels?: [string, number][];
  names?: [string, string][];
  sections?: Section[];
  current?: boolean;
  behind?: boolean;
  notApplied?: boolean;
  personName?: string;
  personIcon?: number[];
}

/** What a test gives of the shell's state. */
export interface Shell {
  light?: Light;
  ready?: boolean;
  chosen?: string;
  folded?: string[];
  channels?: Pick<ChannelsState, "creating" | "refusal" | "faulted">;
  width?: number;
  board?: boolean;
  foot?: boolean;
  /** The app's version at the foot, and whether some part has an update. */
  version?: { app?: string; update: boolean };
  /** The warning beside the light's word. */
  warning?: string;
  mounted?: boolean;
}

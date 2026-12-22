import type { Content } from "../../host-interface.ts";

/** What the form window is opened with. */
export type Form = Extract<Content, { kind: "form" }>["form"];

/**
 * What both apps read off an open form, a window on the Mac and a screen on the phone, to answer
 * the composer's flows.
 */
import type { Content } from "../host-interface.ts";

export type Form = Extract<Content, { kind: "form" }>["form"];

/**
 * Whether `form` is a set-up of `bot` in `channel` that is setting it up: a mention of the bot is told so. One opened from the
 * channel's settings is one, though it holds no message; one that only changes a bot is not.
 */
export const settingUp = (form: Form, channel: string, bot: string): boolean =>
  form.is === "setup" && form.mode !== "change" && form.channel === channel && form.bot === bot;

/** Whether `form` is the first set-up of `bot` in `channel`, the one whose composer's message is held. */
export const holdsAMessage = (form: Form, channel: string, bot: string): boolean =>
  form.is === "setup" && form.mode === "first" && form.channel === channel && form.bot === bot;

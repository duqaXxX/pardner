/**
 * What a form stands in, which the page that draws it gives: a form's window (`main.tsx`), the issue window, or a screen
 * of the phone's one page. A form drawn by more than one of them (a set-up, a new thread's start, a channel's settings)
 * asks through this alone and holds no host of its own. Rename, New channel and Edit bot are drawn in the form window
 * only, on the Mac, and ask its host (`host.ts`).
 */
import { createContext, useContext } from "react";
import type { Device, HostApi } from "../../host-interface.ts";
import type { SetupDoor } from "../requests/setup/run.ts";

/**
 * What every form stands in (`form-window.tsx`): how it is left, and in a window of its own, how that window takes the
 * page's height. A screen has its own size and gives no `fitWindow`.
 */
export type FormFrame = Pick<HostApi, "closeWindow"> & Partial<Pick<HostApi, "fitWindow">>;

export const FormFrame = createContext<FormFrame | undefined>(undefined);

/** What a form that asks a bot stands in, beside its frame. */
export interface FormScreen {
  /** What a form asks of the host; `closeWindow` leaves the form. */
  readonly host: Pick<
    HostApi,
    "send" | "setupStep" | "sendStart" | "openWindow" | "closeWindow" | "acknowledgeUndelivered"
  >;
  /** The page's reading as a form reads it. */
  openWorld(): SetupDoor["world"];
  /** The device the form is on, which its words name; a window's is a Mac, whose form also gives its first field the focus. */
  readonly device: Device;
}

export const FormScreen = createContext<FormScreen | undefined>(undefined);

/** The frame of the form that calls it; a form drawn with none throws. */
export function useFormFrame(): FormFrame {
  const frame = useContext(FormFrame);
  if (frame === undefined) throw new Error("no FormFrame is given above this form");
  return frame;
}

/** The screen of the form that calls it, one that asks a bot; a form drawn with none throws. */
export function useFormScreen(): FormScreen {
  const screen = useContext(FormScreen);
  if (screen === undefined) throw new Error("no FormScreen is given above this form");
  return screen;
}

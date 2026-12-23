/**
 * What a form stands in when it is no window of its own: a phone draws the desktop's forms as screens of
 * its one page, and gives them its own host and its own reading.
 */
import { createContext, useContext } from "react";
import type { Device, HostApi } from "../../host-interface.ts";
import type { SetupDoor } from "../requests/setup/run.ts";
import { host } from "./host.ts";

export interface FormScreen {
  /** What a form asks of the host; `closeWindow` leaves the screen. */
  readonly host: Pick<HostApi, "send" | "setupStep" | "sendStart" | "openWindow" | "closeWindow">;
  /** The page's reading as a form reads it. */
  openWorld(): SetupDoor["world"];
  /** The device the screen is on, which the words of a form name; a window's is a Mac. */
  readonly device: Device;
}

/** The screen a form is drawn in; none in a window, which is its own host, takes the page's height and gives its first field the focus. */
export const FormScreen = createContext<FormScreen | undefined>(undefined);

/** What a form asks its acts of: the screen it is drawn in, else its window's host. */
export const useDoor = () => useContext(FormScreen)?.host ?? host;

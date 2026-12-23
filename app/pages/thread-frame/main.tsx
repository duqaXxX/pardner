/**
 * The page of a thread window's host (#571), which `app://thread-frame/` serves: the strip of the window's tabs (`strip.tsx`). The window
 * shows one thread's view over the whole of it while it holds one tab, and the strip stays hidden under that.
 */
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { startStrip } from "./state.ts";
import { Strip } from "./strip.tsx";

declare const window: { host: HostApi };
const { host } = window;

// The list listens before anything is drawn: the main process sends it once, when the page has loaded. The appearance needs no setting:
// the app's `prefers-color-scheme` follows it, and the page asks for no prefs.
const strip = startStrip(host);
const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
createRoot(root).render(<Strip host={host} store={strip} />);

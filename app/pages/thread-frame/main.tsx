/**
 * The page of a thread window's host (#571), which `app://thread-frame/` serves: the strip of the window's tabs (`strip.tsx`). The window
 * shows one thread's view over the whole of it while it holds one tab, and the strip stays hidden under that.
 */
import { hostOf } from "../shared/host.ts";
import { pageRoot } from "../shared/page.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { startStrip } from "./state.ts";
import { Strip } from "./strip.tsx";

const host = hostOf<"thread-frame">();

// The list listens before anything is drawn: the main process sends it once, when the page has loaded. The appearance needs no setting:
// the app's `prefers-color-scheme` follows it, and the page asks for no prefs.
const strip = startStrip(host);
pageRoot().render(<Strip host={host} store={strip} />);

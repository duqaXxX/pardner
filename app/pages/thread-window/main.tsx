/**
 * A thread's own window (#115), which `app://thread/` serves: the thread panel of the thread it was opened with (`app.tsx`).
 */
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import { followEditMenu } from "../composer/view/edit-menu.ts";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { ThreadWindow } from "./app.tsx";
import { startThreadWindow } from "./state.ts";

declare const window: { host: HostApi };
const { host } = window;

// The app's appearance. The answer and the events come in the order the main process sends them.
host.onPrefs(showAppearance);
void host.prefs().then(showAppearance);
followEditMenu(host);

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
// The stores listen before anything is drawn: the host's state events come once.
const shell = startThreadWindow(host);
createRoot(root).render(<ThreadWindow shell={shell} />);

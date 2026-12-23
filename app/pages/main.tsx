import { createRoot } from "react-dom/client";
import type { HostApi } from "../host-interface.ts";
import { followEditMenu } from "./composer/view/edit-menu.ts";
import { showAppearance } from "./shared/theme.ts";
import { App } from "./shell/app.tsx";
import { startShell } from "./shell/state.ts";
import "./shared/tokens.css";
import "./shared/fonts.css";
import "./shared/base.css";

declare const window: { host: HostApi };

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
// The shell listens before anything is drawn: the host's state events come once.
const shell = startShell(window.host, showAppearance);
followEditMenu(window.host);
createRoot(root).render(<App shell={shell} />);

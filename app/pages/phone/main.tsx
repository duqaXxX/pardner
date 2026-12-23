/** The phone's page: the stores start before anything is drawn, then the screens. */
import { createRoot } from "react-dom/client";
import type { HostApi } from "../../host-interface.ts";
import "../shared/tokens.css";
import "../shared/base.css";
import "./fonts.css";
import { App } from "./app.tsx";
import { followKeyboard } from "./keyboard.ts";
import { startPhone } from "./state.ts";
import "./phone.css";

declare const window: Window & { host: HostApi };

const phone = startPhone(window.host);
if (window.visualViewport) {
  followKeyboard(window.visualViewport, document.documentElement, () => window.innerHeight);
}
createRoot(document.getElementById("root") as HTMLElement).render(<App phone={phone} />);

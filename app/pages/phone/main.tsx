/** The phone's page: the stores start before anything is drawn, then the screens. */
import { hostOf } from "../shared/host.ts";
import { TextHost } from "../shared/markdown/host.ts";
import { pageRoot } from "../shared/page.ts";
import "../shared/tokens.css";
import "../shared/base.css";
import "./fonts.css";
import { App } from "./app.tsx";
import { followKeyboard } from "./keyboard.ts";
import { startPhone } from "./state.ts";
import "./phone.css";

const phone = startPhone(hostOf<"phone">());
if (window.visualViewport) {
  followKeyboard(window.visualViewport, document.documentElement, () => window.innerHeight);
}
pageRoot().render(
  <TextHost value={phone.host}>
    <App phone={phone} />
  </TextHost>,
);

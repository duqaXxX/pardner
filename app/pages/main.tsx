import { followEditMenu } from "./composer/view/edit-menu.ts";
import { hostOf } from "./shared/host.ts";
import { TextHost, withTables } from "./shared/markdown/host.ts";
import { pageRoot } from "./shared/page.ts";
import { showAppearance } from "./shared/theme.ts";
import { App } from "./shell/app.tsx";
import { startShell } from "./shell/state.ts";
import "./shared/tokens.css";
import "./shared/fonts.css";
import "./shared/base.css";

const host = hostOf<"main">();
const root = pageRoot();
// The shell listens before anything is drawn: the host's state events come once.
const shell = startShell(host, showAppearance);
followEditMenu(host);
const texts = withTables(host);
root.render(
  <TextHost value={texts}>
    <App shell={shell} />
  </TextHost>,
);

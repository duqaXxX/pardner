/**
 * A thread's own window (#115), which `app://thread/` serves: the thread panel of the thread it was opened with (`app.tsx`).
 */
import { followEditMenu } from "../composer/view/edit-menu.ts";
import { hostOf } from "../shared/host.ts";
import { TextHost, withTables } from "../shared/markdown/host.ts";
import { pageRoot } from "../shared/page.ts";
import { followPrefs } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { ThreadWindow } from "./app.tsx";
import { startThreadWindow } from "./state.ts";

const host = hostOf<"thread">();

// The app's appearance. The answer and the events come in the order the main process sends them.
followPrefs(host);
followEditMenu(host);

const root = pageRoot();
// The stores listen before anything is drawn: the host's state events come once.
const shell = startThreadWindow(host);
const texts = withTables(host);
root.render(
  <TextHost value={texts}>
    <ThreadWindow shell={shell} />
  </TextHost>,
);

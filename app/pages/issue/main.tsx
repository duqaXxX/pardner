/**
 * The New issue window's page. It works on its own: its reading, which the router gives the Panels
 * channel's messages alone, its link state, and an exchange that asks through the Panels channel the main window resolved and named in the
 * content. A window opened with no issue to write closes.
 */
import { createRoot } from "react-dom/client";
import type { HostApi, Prefs } from "../../host-interface.ts";
import { linkStore } from "../composer/view/hooks.ts";
import { createExchange } from "../panels/exchange/exchange.ts";
import { createIssueForm } from "../panels/issue/form.ts";
import { IssueWindow } from "../panels/issue/window.tsx";
import { personName } from "../shared/reading/reading.ts";
import { startReading } from "../shared/reading/store.ts";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/base.css";

declare const window: { host: HostApi };
const { host } = window;

// The `GitHub panel` setting, on until the prefs say otherwise.
let githubPanel = true;
const takePrefs = (prefs: Prefs) => {
  githubPanel = prefs.githubPanel;
  showAppearance(prefs);
};
// The answer and the events come in the order the main process sends them.
host.onPrefs(takePrefs);
void host.prefs().then(takePrefs);

// Heard before the first draw: the link tells the devices once, when the page has loaded.
const link = linkStore(host);
const reading = startReading(host, { messages: true, pages: false });

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
void host.windowContent().then((content) => {
  if (content?.kind !== "issue") return void host.closeWindow();
  const { channel, bot, about, repository } = content;
  const exchange = createExchange({
    host,
    reading,
    link,
    githubPanel: () => githubPanel,
    gate: {
      target: async () => ({ is: "channel", channel }),
      // A link that cannot answer is a no.
      allows: async (asked) =>
        asked === channel && (await host.aloneIn({ channel }).catch(() => false)),
    },
  });
  const form = createIssueForm({
    exchange,
    place: {
      channel: about.channel,
      ...(about.thread !== undefined && { thread: about.thread }),
      bot,
      ...(about.repository !== undefined && { repository: about.repository }),
    },
    person: () => personName(reading.snapshot().reading.names),
    githubPanel: () => githubPanel,
  });
  createRoot(root).render(
    <IssueWindow form={form} reading={reading} bot={bot} repository={repository} />,
  );
  // The link says again what it told before this window was there; one that cannot answer leaves what it says from now on.
  void host.sync().catch(() => {});
});

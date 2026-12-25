/**
 * The New issue window's page. It works on its own: its reading, which the router gives the Panels
 * channel's messages alone, its link state, and an exchange that asks through the Panels channel the main window resolved and named in the
 * content. A window opened with no issue to write closes.
 */
import type { Prefs } from "../../host-interface.ts";
import { linkStore } from "../composer/view/hooks.ts";
import { FormFrame } from "../form/frame.ts";
import { createExchange } from "../panels/exchange/exchange.ts";
import { givenChannel } from "../panels/exchange/panels-channel.ts";
import { createIssueForm } from "../panels/issue/form.ts";
import { IssueWindow } from "../panels/issue/window.tsx";
import { closeWindow, hostOf } from "../shared/host.ts";
import { pageRoot } from "../shared/page.ts";
import { hearPrefs } from "../shared/prefs.ts";
import { personName } from "../shared/reading/reading.ts";
import { startReading } from "../shared/reading/store.ts";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";

const host = hostOf<"issue">();

// The `GitHub panel` setting, on until the prefs say otherwise.
let githubPanel = true;
const takePrefs = (prefs: Prefs) => {
  githubPanel = prefs.githubPanel;
  showAppearance(prefs);
};
// The answer and the events come in the order the main process sends them.
hearPrefs(host, takePrefs);

// Heard before the first draw: the link tells the devices once, when the page has loaded.
const link = linkStore(host);
const reading = startReading(host, { messages: true });

const root = pageRoot();
void host.windowContent().then((content) => {
  if (content?.kind !== "issue") return closeWindow(host);
  const { channel, bot, about, repository } = content;
  const exchange = createExchange({
    host,
    reading,
    link,
    githubPanel: () => githubPanel,
    gate: givenChannel(host, channel),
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
  root.render(
    <FormFrame value={host}>
      <IssueWindow host={host} form={form} reading={reading} bot={bot} repository={repository} />
    </FormFrame>,
  );
  // The link says again what it told before this window was there; one that cannot answer leaves what it says from now on.
  void host.sync().catch(() => {});
});

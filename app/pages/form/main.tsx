/**
 * The form window's page (P3, unit S4): it asks what the window was opened with and draws that form. A window
 * with nothing to draw closes.
 */
import type { ReactNode } from "react";
import { pageRoot } from "../shared/page.ts";
import { followPrefs } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { BotSetup } from "../requests/setup/form.tsx";
import { NewThread } from "../requests/start/form.tsx";
import { EditBot } from "../settings/bot-form.tsx";
import { ChannelSettings } from "../settings/channel-panel.tsx";
import { closeWindow } from "../shared/host.ts";
import { FormFrame, FormScreen } from "./frame.ts";
import { host } from "./host.ts";
import { NewChannel } from "./new-channel.tsx";
import { Rename } from "./rename.tsx";
import type { Form } from "./types.ts";
import { followWorld, openWorld } from "./world.ts";

/** The forms this window shows, by `content.form.is`: a part that builds one adds its line. */
const FORMS: { [Is in Form["is"]]?: (form: Extract<Form, { is: Is }>) => ReactNode } = {
  create: () => <NewChannel />,
  rename: (form) => <Rename form={form} />,
  setup: (form) => <BotSetup form={form} />,
  "edit-bot": (form) => <EditBot form={form} />,
  settings: (form) => <ChannelSettings form={form} />,
  start: (form) => <NewThread form={form} />,
};

/** What this window's forms stand in: the window itself is the frame, and its host is the one they ask. */
const inWindow: FormScreen = { host, openWorld, device: "Mac" };

// Before anything is drawn: what a set-up reads of the link is told once, when the page has loaded.
followWorld();
// The app's appearance. The answer and the events come in the order the main process sends them.
followPrefs(host);

const root = pageRoot();
void host.windowContent().then((content) => {
  const form = content?.kind === "form" ? content.form : undefined;
  const draw = form && (FORMS[form.is] as ((form: Form) => ReactNode) | undefined);
  if (form && draw)
    root.render(
      <FormFrame value={host}>
        <FormScreen value={inWindow}>{draw(form)}</FormScreen>
      </FormFrame>,
    );
  else closeWindow(host);
});

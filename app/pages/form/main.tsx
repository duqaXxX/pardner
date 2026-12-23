/**
 * The form window's page (P3, unit S4): it asks what the window was opened with and draws that form. A window
 * with nothing to draw closes.
 */
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { showAppearance } from "../shared/theme.ts";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { BotSetup } from "../requests/setup/form.tsx";
import { followWorld } from "../requests/setup/world.ts";
import { NewThread } from "../requests/start/form.tsx";
import { EditBot } from "../settings/bot-form.tsx";
import { ChannelSettings } from "../settings/channel-panel.tsx";
import { host } from "./host.ts";
import { NewChannel } from "./new-channel.tsx";
import { Rename } from "./rename.tsx";
import type { Form } from "./types.ts";

/** The forms this window shows, by `content.form.is`: a part that builds one adds its line. */
const FORMS: { [Is in Form["is"]]?: (form: Extract<Form, { is: Is }>) => ReactNode } = {
  create: () => <NewChannel />,
  rename: (form) => <Rename form={form} />,
  setup: (form) => <BotSetup form={form} />,
  "edit-bot": (form) => <EditBot form={form} />,
  settings: (form) => <ChannelSettings form={form} />,
  start: (form) => <NewThread form={form} />,
};

// Before anything is drawn: what a set-up reads of the link is told once, when the page has loaded.
followWorld();
// The app's appearance. The answer and the events come in the order the main process sends them.
host.onPrefs(showAppearance);
void host.prefs().then(showAppearance);

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
void host.windowContent().then((content) => {
  const form = content?.kind === "form" ? content.form : undefined;
  const draw = form && (FORMS[form.is] as ((form: Form) => ReactNode) | undefined);
  if (form && draw) createRoot(root).render(draw(form));
  else void host.closeWindow();
});

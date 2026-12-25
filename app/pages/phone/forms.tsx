/**
 * The desktop's forms as screens of the phone (iPhone app screens, choice 2): a bot's set-up and a
 * channel's settings are pushed screens, a new thread's settings a sheet over the message's screen. Each form
 * is the desktop's own, given a frame that leaves the screen and the phone's host and reading (`form/frame.ts`).
 */
import { type ReactNode, useMemo } from "react";
import { FormFrame, FormScreen } from "../form/frame.ts";
import { BotSetup } from "../requests/setup/form.tsx";
import { NewThread } from "../requests/start/form.tsx";
import { ChannelSettings } from "../settings/channel-panel.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import type { FollowedForm, View } from "./nav.ts";
import { BackButton, onGround } from "./parts.tsx";
import type { Phone } from "./state.ts";

/** What the form of the screen `view` stands in: leaving takes that screen alone, never one that took its place. */
function Framed({ phone, view, children }: { phone: Phone; view: View; children: ReactNode }) {
  const { frame, screen } = useMemo(() => {
    const leave = () => phone.drop((one) => one === view);
    const closeWindow = async () => {
      leave();
      return undefined;
    };
    const screen: FormScreen = {
      host: {
        ...phone.host,
        closeWindow,
        // `sent`: the thread is already under the sheet, which the main half closed (D11).
        async sendStart(asked) {
          const answer = await phone.host.sendStart(asked);
          if (answer.is === "sent") leave();
          return answer;
        },
      },
      openWorld: phone.openWorld,
      device: "iPhone",
    };
    return { frame: { closeWindow }, screen };
  }, [phone, view]);
  return (
    <FormFrame value={frame}>
      <FormScreen value={screen}>{children}</FormScreen>
    </FormFrame>
  );
}

/** A form over its Back, which the form's title stands beside. */
function Pushed({ phone, children }: { phone: Phone; children: ReactNode }) {
  return (
    <>
      <BackButton className="phone-form-back" onBack={phone.back} />
      <div className="phone-form scroll">{children}</div>
    </>
  );
}

/** A channel's settings, the desktop's window on a pushed screen. */
export function SettingsScreen({ phone, view }: { phone: Phone; view: View & { channel: Hex } }) {
  const form = useMemo(() => ({ is: "settings", channel: view.channel }) as const, [view]);
  return (
    <Framed phone={phone} view={view}>
      <Pushed phone={phone}>
        <ChannelSettings form={form} />
      </Pushed>
    </Framed>
  );
}

/** A form the main half follows: a bot's set-up on a pushed screen, a new thread's settings on a sheet. */
export function FormScreenOf({
  phone,
  view,
}: {
  phone: Phone;
  view: View & { form: FollowedForm };
}) {
  const { form } = view;
  return (
    <Framed phone={phone} view={view}>
      {form.is === "setup" ? (
        <Pushed phone={phone}>
          <BotSetup form={form} />
        </Pushed>
      ) : (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the form's own Escape closes the sheet
        // biome-ignore lint/a11y/noStaticElementInteractions: the ground around the sheet
        <div className="phone-ground" onClick={onGround(phone.back)}>
          <div className="phone-sheet-box phone-start scroll">
            <NewThread form={form} />
          </div>
        </div>
      )}
    </Framed>
  );
}

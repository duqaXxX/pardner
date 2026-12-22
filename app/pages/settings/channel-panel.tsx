/**
 * The `Channel Settings…` window: the bots set up in a channel, a card each, and the bots that are not, a row each, in the form window. It
 * asks the bot nothing: `Change…` and `Set up…` open the bot's set-up window, which takes this one's place. What a card says is `botCards`
 * and what is offered is `botsToSetUp`.
 */
import { useState, useSyncExternalStore } from "react";
import { FormWindow } from "../form/form-window.tsx";
import { host } from "../form/host.ts";
import type { Form } from "../form/types.ts";
import { openWorld } from "../requests/setup/world.ts";
import { Avatar } from "../shared/avatar.tsx";
import { Button } from "../shared/components/button.tsx";
import { bareChannelName, botPictures } from "../shared/reading/naming.ts";
import { OPEN_THREADS_NOTE } from "../shared/reading/session-settings.ts";
import { FactValues } from "../shared/usage/fact-values.tsx";
import { botCards, botsToSetUp, EMPTY_LINE, FOOTER, OFFERED_LINE } from "./channel-model.ts";
import "./channel-panel.css";

export function ChannelSettings({ form }: { form: Extract<Form, { is: "settings" }> }) {
  // The set-up window's reading, with the messages: a bot's folder is in its states and its answers.
  const [world] = useState(openWorld);
  const seen = useSyncExternalStore(world.subscribe, world.get);
  const cards = botCards(seen, form.channel);
  const offers = botsToSetUp(seen, form.channel);
  return (
    <FormWindow
      className="pd-channel-panel"
      windowTitle="Channel Settings"
      title="Channel Settings"
    >
      <p className="pd-channel-name">
        #<bdi>{bareChannelName(form.channel, seen.reading)}</bdi>
      </p>
      <div className="pd-channel-bots">
        {cards.length > 0 && <h2>Bots in this channel</h2>}
        {cards.map((card) => (
          <section key={card.bot} className="pd-channel-card" aria-label={card.shownName}>
            <header>
              <Avatar
                name={card.name}
                pictures={botPictures(card.bot, seen.reading)}
                bot
                size={26}
              />
              <span className="pd-channel-who">
                <bdi>{card.shownName}</bdi>
              </span>
              <Button
                aria-label={`Change ${card.shownName}`}
                disabled={!card.canChange}
                onClick={() =>
                  void host.openWindow({
                    content: {
                      kind: "form",
                      form: { is: "setup", channel: form.channel, bot: card.bot, mode: "change" },
                    },
                  })
                }
              >
                Change…
              </Button>
            </header>
            <dl>
              <dt>Folder</dt>
              <dd className="pd-channel-value pd-channel-folder">
                <bdi dir="ltr">{card.folder}</bdi>
              </dd>
              <dt>New threads</dt>
              <dd className="pd-channel-value">
                {card.facts.length === 0 ? card.starts : <FactValues values={card.facts} />}
              </dd>
              {card.state !== undefined && <dd className="pd-channel-state">{card.state}</dd>}
            </dl>
          </section>
        ))}
        {cards.length > 0 && <p className="pd-channel-open">{OPEN_THREADS_NOTE}</p>}
        {offers.length > 0 && (
          <>
            <h2>Not set up here</h2>
            {offers.map((offer) => (
              <section key={offer.bot} className="pd-channel-offer" aria-label={offer.shownName}>
                <Avatar
                  name={offer.name}
                  pictures={botPictures(offer.bot, seen.reading)}
                  bot
                  size={26}
                />
                <span className="pd-channel-who">
                  <bdi>{offer.shownName}</bdi>
                </span>
                <Button
                  aria-label={`Set up ${offer.shownName}`}
                  disabled={!offer.canSetUp}
                  onClick={() =>
                    void host.openWindow({
                      content: {
                        kind: "form",
                        form: {
                          is: "setup",
                          channel: form.channel,
                          bot: offer.bot,
                          mode: "settings",
                        },
                      },
                    })
                  }
                >
                  Set up…
                </Button>
              </section>
            ))}
          </>
        )}
        <p className="pd-channel-foot">
          {cards.length > 0 ? FOOTER : offers.length > 0 ? OFFERED_LINE : EMPTY_LINE}
        </p>
      </div>
    </FormWindow>
  );
}

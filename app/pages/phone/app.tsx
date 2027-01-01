/**
 * The phone's one page (iPhone app design M6): the pairing screens until it is paired, then a stack of
 * screens over the channel list. The screens under the one shown stay as they were left.
 */
import { useState, useSyncExternalStore } from "react";
import { PairingScreens } from "../pairing/screens/pairing.tsx";
import { FailureAlert, notRemoved, usePersonActions } from "../persons/menu.tsx";
import { DeletionAlerts } from "../shared/deletion/alerts.tsx";
import { createDeletions, type Deletions } from "../shared/deletion/deletions.ts";
import type { History } from "../shared/reading/history.ts";
import { isListed } from "../shared/reading/store.ts";
import { NotDeleted, useNotDeleted } from "../shared/rows/not-deleted.ts";
import { StartCover, useOnce } from "../shell/cover.tsx";
import { ChannelScreen } from "./channel.tsx";
import { FormScreenOf, SettingsScreen } from "./forms.tsx";
import { ChannelList } from "./list.tsx";
import { type View, viewKey } from "./nav.ts";
import { PhonePersons } from "./persons.tsx";
import { SessionsScreen } from "./sessions.tsx";
import type { Phone } from "./state.ts";
import { ThreadScreen } from "./thread.tsx";

function Screen({ phone, view, deletions }: { phone: Phone; view: View; deletions: Deletions }) {
  switch (view.is) {
    case "sessions":
      return <SessionsScreen phone={phone} />;
    case "channel":
      return <ChannelScreen phone={phone} channel={view.channel} />;
    case "thread":
      return (
        <ThreadScreen phone={phone} channel={view.channel} root={view.root} deletions={deletions} />
      );
    case "settings":
      return <SettingsScreen phone={phone} view={view} />;
    case "form":
      return <FormScreenOf phone={phone} view={view} />;
  }
}

/** The channel list with the stack of screens over it, for as long as the pairing lasts. */
function Screens({
  phone,
  stack,
  uncovered,
  actions,
}: {
  phone: Phone;
  stack: readonly View[];
  uncovered: boolean;
  actions: ReturnType<typeof usePersonActions>;
}) {
  // The one deletion model of a pairing: a question or a failure of one is never shown in the next.
  const [deletions] = useState(() =>
    createDeletions({
      host: phone.host,
      loadThread: (phone.reading.pages as History).loadThread,
    }),
  );
  return (
    <>
      {[undefined, ...stack].map((view, at) => (
        <main
          key={view ? `${at}/${viewKey(view)}` : "list"}
          className="phone-screen"
          data-screen={view ? view.is : "list"}
          data-form={view?.is === "form" ? view.form.is : undefined}
          inert={!uncovered || at < stack.length}
        >
          {view ? (
            <Screen phone={phone} view={view} deletions={deletions} />
          ) : (
            <ChannelList phone={phone} actions={actions} />
          )}
        </main>
      ))}
      <DeletionAlerts deletions={deletions} device="iPhone" />
    </>
  );
}

/**
 * The page: the pairing screens until it is paired, then the channel list with the stack of screens over it. The start cover
 * stands from the launch until the list is read.
 */
export function App({ phone }: { phone: Phone }) {
  const { paired, stack } = useSyncExternalStore(phone.nav.subscribe, phone.nav.get);
  const read = useSyncExternalStore(phone.reading.subscribe, () => {
    const { reading, history } = phone.reading.snapshot();
    return isListed(history, reading);
  });
  // Until the link first says where it stands, a paired phone and an unpaired one look the same: the cover, not the pairing's
  // `Starting…`. A link that starts again later keeps the screens up, and what is typed in them.
  const started = useSyncExternalStore(
    phone.link.subscribe,
    () => phone.link.get().phase.is !== "starting",
  );
  const launched = useOnce(started);
  const uncovered = useOnce(paired && read);
  const persons = useSyncExternalStore(phone.persons.subscribe, phone.persons.get);
  const unremoved = useSyncExternalStore(phone.unremoved.subscribe, phone.unremoved.get);
  const undelivered = useSyncExternalStore(
    phone.link.subscribe,
    () => phone.link.get().channels?.undelivered,
  );
  const refusedDeletions = useNotDeleted(undelivered, "iPhone");
  // Held here, so that the alert of one that fails stands outside the screens, whichever is on top when it comes.
  const actions = usePersonActions(phone.host);
  // The pairing screens' phone form takes `Scan QR code` on the first screen and the device's own name.
  return (
    <NotDeleted.Provider value={refusedDeletions}>
      {!paired && launched ? (
        <PairingScreens
          host={phone.host}
          link={phone.link}
          device="iPhone"
          head={<PhonePersons rows={persons} host={phone.host} />}
        />
      ) : (
        <>
          {paired && (
            <Screens phone={phone} stack={stack} uncovered={uncovered} actions={actions} />
          )}
          <StartCover done={uncovered} />
        </>
      )}
      {actions.alert}
      <FailureAlert
        failure={unremoved === undefined ? undefined : notRemoved(unremoved)}
        onClose={() => phone.unremoved.put(undefined)}
      />
    </NotDeleted.Provider>
  );
}

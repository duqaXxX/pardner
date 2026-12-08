/**
 * The main window (P3, unit S5): nothing until this Mac is paired, then the start cover over the frame with the sidebar, the other-key
 * bar and the empty window. The parts that come later each take one import and one slot here: the conversation and its header (P4), the
 * thread panel (P5), the sessions board (P6), the pairing's screens in the gate (P9).
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Frame } from "../frame.tsx";
import { EmptyWindow } from "../sidebar/empty.tsx";
import { asksPairAgain } from "../sidebar/model/light.ts";
import { shownChannel } from "../sidebar/model/selection.ts";
import { creatingLine } from "../sidebar/model/tree.ts";
import { Sidebar } from "../sidebar/sidebar.tsx";
import { useChoice } from "./choice.ts";
import { StartCover } from "./cover.tsx";
import { OtherKeyBar } from "./other-key.tsx";
import type { Shell } from "./state.ts";
import "./shell.css";

export function App({ shell }: { shell: Shell }) {
  const { host, layout, source, pages } = shell;
  const link = useSyncExternalStore(shell.link.subscribe, shell.link.get);
  const { folded, columns } = useSyncExternalStore(layout.subscribe, layout.get);
  const side = useSyncExternalStore(source.subscribe, source.get);
  const [choice, choose] = useChoice(side, link.target);
  const shown = shownChannel(choice, side.channels);
  // A link whose process starts again says `starting`: a paired window stays as it is, with its light amber (plan 9).
  const [paired, setPaired] = useState(false);
  if (link.phase.is !== "starting" && paired !== (link.phase.is === "paired")) setPaired(!paired);

  useEffect(() => {
    if (paired) pages?.show(shown);
  }, [pages, paired, shown]);

  // The cover goes once, and never comes back in this page's life: not at a reconnection, not at another pairing.
  const [uncovered, setUncovered] = useState(false);
  if (paired && side.startEnded && !uncovered) setUncovered(true);

  // The pairing's screens are P9's: until then a Mac that is not paired shows its window empty.
  if (!paired) return <div className="pd-gate" data-phase={link.phase.is} />;

  const rows = link.devices?.rows ?? [];
  const ready = rows.length > 0;
  return (
    <>
      <div className="pd-window" inert={!uncovered}>
        {asksPairAgain(link.light, link.reachable) && (
          <OtherKeyBar onPairAgain={() => void host.pairAgain().catch(() => {})} />
        )}
        <Frame
          columns={columns}
          onSize={layout.size}
          onSized={layout.settle}
          // The channel's header stands over a channel only; its content is a later part's.
          // biome-ignore lint/complexity/noUselessFragments: an empty header is still a header
          header={shown === undefined ? undefined : <></>}
          sidebar={
            <Sidebar
              source={source}
              host={host}
              light={link.light}
              ready={ready}
              {...(link.channels && { channels: link.channels })}
              folded={folded}
              onFold={layout.fold}
              {...(shown !== undefined && { chosen: shown })}
              onChoose={choose}
              // `Delete Channel…` opens the deletion's alert, which is P4's: until then it does nothing.
              onDelete={() => {}}
            />
          }
        >
          {shown === undefined && (
            <EmptyWindow
              ready={ready}
              hasBot={rows.some((row) => row.kind === "bot" && row.active)}
              creating={creatingLine(link.channels?.creating, side.channels) !== undefined}
            />
          )}
        </Frame>
      </div>
      <StartCover done={uncovered} />
    </>
  );
}

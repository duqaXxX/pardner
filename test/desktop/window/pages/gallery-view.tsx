import { Fragment, useState } from "react";
import { Button } from "../../../../desktop/pages/shared/components/button.tsx";
import { Dialog } from "../../../../desktop/pages/shared/components/dialog.tsx";
import { Menu, type MenuItem } from "../../../../desktop/pages/shared/components/menu.tsx";
import { Badge, Pill } from "../../../../desktop/pages/shared/components/pill.tsx";
import { Row } from "../../../../desktop/pages/shared/components/row.tsx";
import { Tooltip } from "../../../../desktop/pages/shared/components/tooltip.tsx";
import "./gallery-view.css";

/** The entries every menu of the gallery has: one that chooses, one that cannot, one that destroys. */
const ITEMS = (say: (event: string) => () => void): MenuItem[] => [
  { label: "Rename", onSelect: say("rename") },
  { label: "Archive", onSelect: say("archive"), disabled: true },
  { label: "Delete", onSelect: say("delete"), destructive: true },
];

/**
 * One screen that shows every shared component in every state, for the page tests: the app's own
 * pages do not import it. Each reports what it did to `#log`. `hostile` is a list of untrusted texts,
 * each of which becomes a label of every component in the last section.
 */
export function Gallery({ hostile = [] }: { hostile?: readonly string[] }) {
  const [log, setLog] = useState<string[]>([]);
  const say = (event: string) => () => setLog((before) => [...before, event]);
  const [shown, setShown] = useState<"form" | "alert" | "hostile" | "gone">();
  const [name, setName] = useState("");
  // The owner of a dialog that goes away while it is open (a route changes under it).
  const [dropped, setDropped] = useState(false);
  const answer = (event: string) => () => {
    say(event)();
    setShown(undefined);
  };
  return (
    <main className="pd-gallery">
      <h1 id="title">Components</h1>
      <section>
        <Button id="b-plain" onClick={say("b-plain")}>
          Plain
        </Button>
        <Button id="b-plain-off" disabled onClick={say("b-plain-off")}>
          Plain off
        </Button>
        <Button id="b-icon" kind="icon" aria-label="Close the panel" onClick={say("b-icon")}>
          ×
        </Button>
        <Button
          id="b-icon-off"
          kind="icon"
          aria-label="Close, off"
          disabled
          onClick={say("b-icon-off")}
        >
          ×
        </Button>
        <Button id="b-prominent" kind="prominent" onClick={say("b-prominent")}>
          Save
        </Button>
        <Button id="b-prominent-off" kind="prominent" disabled onClick={say("b-prominent-off")}>
          Save, off
        </Button>
      </section>
      <section>
        <Pill tone="good">Merged</Pill>
        <Pill tone="bad">Failing</Pill>
        <Pill tone="waiting">Waiting</Pill>
        <Pill tone="neutral">Draft</Pill>
        <Pill tone="good" spoken="Checks passed">
          12/12
        </Pill>
        <Badge count={3} />
      </section>
      <section className="side">
        <Row id="row-rest" name="general" onChoose={say("row-rest")} />
        <Row id="row-chosen" name="releases" chosen onChoose={say("row-chosen")} />
        <Row id="row-count" name="design" waiting={3} onChoose={say("row-count")} />
        <Row
          id="row-action"
          name="support"
          waiting={12}
          onChoose={say("row-action")}
          action={<Menu id="row-menu" label="Channel actions" items={ITEMS(say)} />}
        />
        <Row
          id="row-long"
          name={"a-channel-name-too-long-for-the-sidebar-to-show-whole".repeat(2)}
          waiting={5}
          onChoose={say("row-long")}
        />
        <Row id="row-zero" name="quiet" waiting={0} onChoose={say("row-zero")} />
      </section>
      <section>
        <Tooltip text="Opens the thread">
          <Button id="tip-target" onClick={say("tip-target")}>
            Tooltip
          </Button>
        </Tooltip>
        <Tooltip text="Shows after five seconds" delay={5000}>
          <Button id="tip-slow">Slow tooltip</Button>
        </Tooltip>
        <Tooltip text="Shows after 50 ms" delay={50}>
          <Button id="tip-fast" kind="icon" aria-label="Settings…">
            ⚙
          </Button>
        </Tooltip>
      </section>
      <section className="end">
        <Menu id="menu-main" label="More actions" items={ITEMS(say)} />
        <Menu id="menu-empty" label="Nothing here" items={[]} />
        <Button id="after-menu" onClick={say("after-menu")}>
          After the menu
        </Button>
      </section>
      <section>
        <Button id="dlg-open" onClick={() => setShown("form")}>
          Rename
        </Button>
        <Button id="alert-open" onClick={() => setShown("alert")}>
          Delete
        </Button>
        <Button id="gone-open" onClick={() => setShown("gone")}>
          Route away
        </Button>
      </section>
      <Dialog
        open={shown === "form"}
        title="Channel name"
        confirmLabel="Save"
        confirmDisabled={name.trim() === ""}
        onConfirm={answer(`save:${name}`)}
        onCancel={answer("cancel:form")}
      >
        <input
          id="dlg-field"
          aria-label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Tooltip text="Lowercase letters and digits">
          <Button id="dlg-help" kind="icon" aria-label="Help">
            ?
          </Button>
        </Tooltip>
      </Dialog>
      <Dialog
        open={shown === "alert"}
        role="alertdialog"
        destructive
        title="Delete the channel?"
        confirmLabel="Delete"
        onConfirm={answer("delete")}
        onCancel={answer("cancel:alert")}
      >
        Its messages are removed from every device.
      </Dialog>
      <section className="end">
        <Menu
          id="hostile-menu"
          label={hostile[0] ?? "Actions"}
          items={hostile.map((text) => ({ label: text, onSelect: say(text) }))}
        />
        <Button id="hostile-open" onClick={() => setShown("hostile")}>
          Hostile dialog
        </Button>
      </section>
      <section id="hostile">
        {hostile.map((text) => (
          <Fragment key={text}>
            <Button onClick={say(text)}>{text}</Button>
            <Pill tone="waiting" spoken={text}>
              {text}
            </Pill>
            <Tooltip text={text}>
              <Button kind="icon" aria-label={text}>
                ?
              </Button>
            </Tooltip>
            <div className="side">
              <Row name={text} onChoose={say(text)} />
            </div>
          </Fragment>
        ))}
      </section>
      <Dialog
        open={shown === "hostile"}
        title={hostile[1] ?? "Title"}
        confirmLabel={hostile[2] ?? "OK"}
        cancelLabel={hostile[3] ?? "Cancel"}
        onConfirm={answer("hostile:confirm")}
        onCancel={answer("hostile:cancel")}
      >
        {hostile.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </Dialog>
      {!dropped && (
        <Dialog
          open={shown === "gone"}
          title="Route away"
          confirmLabel="Go"
          onConfirm={() => {
            say("gone")();
            setDropped(true); // the dialog is unmounted while `open` is still true
          }}
          onCancel={answer("cancel:gone")}
        >
          <a id="gone-link" href="#top">
            Read the guide
          </a>
          <select id="gone-select" aria-label="Pick">
            <option>One</option>
          </select>
          <input id="gone-check" type="checkbox" aria-label="Agree" />
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a focusable element that is no control is the case under test */}
          <div id="gone-tab" tabIndex={0}>
            Focusable text
          </div>
        </Dialog>
      )}
      <output id="log">{log.join(",")}</output>
    </main>
  );
}

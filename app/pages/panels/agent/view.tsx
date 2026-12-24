/**
 * An agent's view (#617), which stands in the place of its thread's rows: the head's title with the way back and its data line; the
 * transcript, the prompt, the steps and texts as a thread draws them and the report; and what copies the report and, where the
 * device saves files, saves the transcript. The desktop's thread panel and the phone's thread screen both draw it (`useAgentStack`).
 * Every name and text is another device's: it reaches the page as React children and attribute values.
 */
import {
  type KeyboardEventHandler,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Attention, HostApi } from "../../../host-interface.ts";
import type { LinkStore } from "../../composer/view/hooks.ts";
import { attentionOf } from "../../requests/board/board.ts";
import type { ReadMarks } from "../../requests/board/read-marks.ts";
import { holdSelection } from "../../shared/column/selection.ts";
import { Button } from "../../shared/components/button.tsx";
import { Dialog } from "../../shared/components/dialog.tsx";
import { Dot } from "../../shared/components/dot.tsx";
import { useOpened } from "../../shared/markdown/fold.ts";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { Markdown } from "../../shared/markdown/view.tsx";
import { type Hex, refKey } from "../../shared/reading/ids.ts";
import { botName, threadTitle } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { type LineState, lineState, type Thread } from "../../shared/reading/thread.ts";
import { Chevron, LineRow, StepRow, useNow } from "../../shared/rows/call.tsx";
import { Prose } from "../../shared/rows/detail.tsx";
import { callKeys } from "../../shared/rows/line.ts";
import { AnswerSegment } from "../../shared/rows/message.tsx";
import { buildRows, isStepOpen, stepElementId, toggleStep } from "../../shared/rows/thread-rows.ts";
import { createExchange, type ExchangeDeps, waitingWords } from "../exchange/exchange.ts";
import type { PanelsGate } from "../exchange/panels-channel.ts";
import { type AgentContent, agentViewOf, type OpenAgent } from "./content.ts";
import { type AgentModel, createAgentModel } from "./model.ts";
import { detailsOf, savedName, transcriptMarkdown, transcriptOf } from "./transcript.ts";
import "../../shared/column/column.css";
import "../../shared/components/spinner.css";
import "./view.css";

/** What a thread's panel, or the phone's thread screen, needs to show an agent in its place. */
export interface Agents {
  /** A device that saves no file (the phone) has no `savePanel`: the view then offers no `Save transcript`. */
  readonly host: ExchangeDeps["host"] &
    Pick<HostApi, "writeClipboard"> &
    Partial<Pick<HostApi, "savePanel">>;
  readonly link: LinkStore;
  /** Where the requests go: the Panels channel. */
  readonly gate: PanelsGate;
  readonly marks: Pick<ReadMarks, "subscribe" | "isUnread">;
  /**
   * The model is not stopped as the page hides: on the phone, whose app is suspended and comes back, and where a `pagehide` there
   * would stop it for good. A window that closes runs no React cleanup, so the desktop's is.
   */
  readonly keptOnPageHide?: true;
}

/** The drawn lines of the prompt, of a later instruction and of an earlier run's report that show before `Show more`. */
const PROMPT_LINES = 3;

/** How a step stands in a view that hears of its run no more: as it was last read, with no clock and no spinner. */
const AS_READ: LineState = { is: "written" };

/** The values the head's data line says, in its order; every other one stands under `Details`. */
const ON_THE_LINE = ["Status", "Model", "Effort", "Duration", "Tokens", "Calls"];

/**
 * The model of the agent on top, made with its own exchange as its view is reached and stopped, its requests deleted, as it is left.
 * Undefined until it is made. With `live` false it asks nothing.
 */
export function useAgentModel(
  content: AgentContent | undefined,
  agents: Agents | undefined,
  reading: ReadingStore,
  live: boolean,
): AgentModel | undefined {
  const [made, setMade] = useState<{ content: AgentContent; model: AgentModel }>();
  useLayoutEffect(() => {
    if (!content || !agents) return;
    const { host, link, gate } = agents;
    const exchange = createExchange({
      host,
      reading,
      link,
      gate,
      githubPanel: () => false,
      deletes: "at-close",
    });
    const model = createAgentModel({ content, exchange, reading, link });
    const leave = () => {
      model.stop();
      exchange.purge();
      exchange.stop();
    };
    // Also as the page goes, which unmounts nothing.
    if (!agents.keptOnPageHide) addEventListener("pagehide", leave);
    setMade({ content, model });
    return () => {
      removeEventListener("pagehide", leave);
      leave();
    };
  }, [content, agents, reading]);
  const model = made && made.content === content ? made.model : undefined;
  useLayoutEffect(() => model?.live(live), [model, live]);
  return model;
}

/**
 * The agents shown in the place of the thread `thread` of `channel`, each over the one that launched it, none being the thread; one
 * model exists, for the one on top (`useAgentModel`).
 */
export function useAgentStack({
  agents,
  reading,
  channel,
  thread,
  live = true,
}: {
  agents: Agents | undefined;
  reading: ReadingStore;
  channel: Hex;
  thread: string;
  /** False while the thread is not on screen: the agent on top then asks its bot nothing. */
  live?: boolean;
}) {
  const [stack, setStack] = useState<readonly AgentContent[]>([]);
  const top = stack.at(-1);
  const model = useAgentModel(top, agents, reading, live);
  // The thread's rows are memoised: one function for the thread's life.
  const open: OpenAgent = useCallback(
    (line) => {
      const held = reading.snapshot().reading.channels.get(channel)?.threads.get(thread);
      const from = {
        bot: line.ref.device,
        about: { channel, thread },
        ...(held && { threadTitle: threadTitle(held) }),
      };
      setStack([agentViewOf(line.fields, from)]);
    },
    [reading, channel, thread],
  );
  return {
    top,
    model,
    /** One for each agent reached: a view's open steps, its `Details` and its focus are its own. */
    level: top && `${stack.length} ${top.run}`,
    /** Shows the agent of a step of the thread. */
    open,
    /** Shows an agent of the one on top, over it. */
    push: (content: AgentContent) => setStack((now) => [...now, content]),
    /** Returns to what launched the one on top. */
    back: () => setStack((now) => now.slice(0, -1)),
    /** Returns to the thread. */
    clear: () => setStack([]),
  };
}

/** `attentionOf` the thread the agent ran in, which is not on screen while the view is. */
function useAttention(
  reading: ReadingStore,
  marks: Agents["marks"],
  { channel, thread }: AgentContent["about"],
): Attention | undefined {
  const subscribe = useCallback(
    (listener: () => void) => {
      const off = [reading.subscribe(listener), marks.subscribe(listener)];
      return () => {
        for (const unsubscribe of off) unsubscribe();
      };
    },
    [reading, marks],
  );
  return useSyncExternalStore(subscribe, () => {
    const { reading: state } = reading.snapshot();
    const held = state.channels.get(channel)?.threads.get(thread);
    return held && attentionOf(state, channel, held, marks);
  });
}

/** The agent's type and task, as the view's title and the saved file say them. */
const named = (content: AgentContent) => ({
  name: shownInProse(content.agentType ?? "Agent"),
  task: shownInProse(content.task),
});

/** Whether the thread an agent ran in holds a reply not read: what marks the way back from the view. */
export const useReplyUnread = (
  reading: ReadingStore,
  marks: Agents["marks"],
  about: AgentContent["about"],
): boolean => useAttention(reading, marks, about) === "unread";

/** The agent's type and task, as the view's title says them. */
export function AgentName({ content }: { content: AgentContent }) {
  const { name, task } = named(content);
  return (
    <>
      <bdi>{name}</bdi> {"\u00b7"} <bdi>{task}</bdi>
    </>
  );
}

/** The head's title while an agent is shown: the way back, marked when the thread holds a reply not read, and the agent. */
export function AgentTitle({
  content,
  reading,
  marks,
  onBack,
  onKeyDown,
}: {
  content: AgentContent;
  reading: ReadingStore;
  marks: Agents["marks"];
  onBack: () => void;
  onKeyDown: KeyboardEventHandler;
}) {
  const unread = useReplyUnread(reading, marks, content.about);
  const back = useRef<HTMLButtonElement>(null);
  // The keys are the view's as it opens, and again at each agent it reaches.
  useLayoutEffect(() => back.current?.focus(), []);
  const { name, task } = named(content);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it takes Escape from what holds the focus inside it
    <div className="pd-agent-title" tabIndex={-1} onKeyDown={onKeyDown}>
      <Button kind="icon" ref={back} aria-label="Back" title="Back" onClick={onBack}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M10 3 5 8l5 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {unread && <Dot />}
      </Button>
      <h2 className="pd-thread-title" title={`${name} \u00b7 ${task}`}>
        <AgentName content={content} />
      </h2>
    </div>
  );
}

/** The head's data line and `Details`. The run's clock is here, so that a tick draws them alone and not the transcript. */
export function AgentData({
  content,
  model,
  onKeyDown,
}: {
  content: AgentContent;
  model: AgentModel;
  /** Takes Escape, where there is a key to press. */
  onKeyDown?: KeyboardEventHandler;
}) {
  const { facts, following } = useSyncExternalStore(model.subscribe, model.snapshot);
  const now = useNow(following && facts !== undefined && !facts.ended);
  const [open, setOpen] = useState(false);
  const rows = detailsOf(content, facts, now, {}, following);
  const line = ON_THE_LINE.flatMap((label) => rows.filter((row) => row.label === label));
  const rest = rows.filter((row) => !ON_THE_LINE.includes(row.label));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it takes Escape from what holds the focus inside it
    <div className="pd-agent-facts" tabIndex={-1} onKeyDown={onKeyDown}>
      {line.map(({ label, value }) => (
        <span key={label} data-bad={value === "Stopped" || value === "Failed" || undefined}>
          {label === "Tokens"
            ? `${value} tokens`
            : label === "Calls"
              ? `${value} ${value === "1" ? "call" : "calls"}`
              : value}
          {value === "Running" && <span className="pd-spinner" aria-hidden="true" />}
        </span>
      ))}
      {rest.length > 0 && (
        <>
          <button
            type="button"
            className="pd-agent-more"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            Details
            <Chevron />
          </button>
          {open && (
            <dl className="pd-agent-details">
              {rest.map(({ label, value, title }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd title={title}>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </div>
  );
}

/** A stretch of the run's steps and texts, as a thread's rows draw them; a step with no result of a followed run spins. */
function Steps({
  thread,
  folder,
  following,
  onOpenAgent,
}: {
  thread: Thread;
  folder: string | undefined;
  following: boolean;
  onOpenAgent: OpenAgent;
}) {
  const blocks = useOpened(callKeys(thread.items));
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  const ids = useId();
  const rows = buildRows(
    thread,
    () => false,
    (key) => blocks.has(key),
    false,
    folds,
  );
  const call = (line: Parameters<OpenAgent>[0], folded?: true) => (
    <LineRow
      line={line}
      state={following ? lineState(thread, line) : AS_READ}
      folder={folder}
      spins
      open={isStepOpen(line, folds)}
      onToggle={() => setFolds((now) => toggleStep(line, now, folded))}
      // An agent of its own whose run the record does not name is a plain step: there is nothing to ask about.
      {...(line.fields.run !== undefined && { onOpenAgent })}
    />
  );
  return (
    <div className="pd-agent-steps">
      {rows.map(({ id, content }) => (
        <div
          key={id}
          id={stepElementId(ids, content)}
          className="pd-agent-row"
          {...(content.is === "segment" && { "data-answer": refKey(content.answer.ref) })}
        >
          {content.is === "segment" ? (
            <AnswerSegment answer={content.answer} />
          ) : (
            (content.is === "line" || content.is === "fold" || content.is === "body") && (
              <StepRow
                content={content}
                folds={folds}
                setFolds={setFolds}
                ids={ids}
                call={call}
                noEndSteps
              />
            )
          )}
        </div>
      ))}
    </div>
  );
}

/** The view itself, under the head: the transcript, the bar of a session that waits for the owner, and the actions. */
export function AgentBody({
  content,
  model,
  reading,
  agents,
  onOpenAgent,
  onThread,
  onKeyDown,
}: {
  content: AgentContent;
  model: AgentModel;
  reading: ReadingStore;
  agents: Agents;
  /** Shows the view of an agent of this one. */
  onOpenAgent: (content: AgentContent) => void;
  /** Returns to the thread. */
  onThread: () => void;
  onKeyDown?: KeyboardEventHandler;
}) {
  const { host, marks } = agents;
  const { entries, facts, sentence, following } = useSyncExternalStore(
    model.subscribe,
    model.snapshot,
  );
  const bot = useSyncExternalStore(reading.subscribe, () =>
    shownInProse(botName(content.bot, reading.snapshot().reading)),
  );
  const waits = useAttention(reading, marks, content.about) === "waiting";
  const [alert, setAlert] = useState<string>();
  const column = useRef<HTMLDivElement>(null);
  // One text at a time is selectable, as in a thread's list.
  useEffect(() => holdSelection(column.current as HTMLElement), []);

  const transcript = transcriptOf(entries, facts, content.bot, content.run);
  const { prompt, parts, report } = transcript;
  const open: OpenAgent = (line) =>
    onOpenAgent(agentViewOf(line.fields, { ...content, bot: line.ref.device }, true));

  const copy = () =>
    void host
      .writeClipboard({ text: shownInProse(report ?? "") })
      .catch(() => setAlert("The report could not be copied."));
  const save = async () => {
    const { name, task } = named(content);
    const thread = content.threadTitle && ` in "${shownInProse(content.threadTitle)}"`;
    const markdown = transcriptMarkdown({
      name,
      subtitle: `Agent of ${bot}${thread ?? ""} \u00b7 ${task}`,
      details: detailsOf(content, facts, Date.now(), {}, following),
      transcript,
      folder: facts?.folder,
    });
    try {
      await host.savePanel?.({
        name: savedName(content.agentType ?? "Agent", content.task),
        bytes: new TextEncoder().encode(markdown),
      });
    } catch {
      setAlert("The file could not be saved.");
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it takes Escape from what holds the focus inside it
    <div className="pd-agent-body" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="pd-agent-transcript pd-list scroll" ref={column}>
        {prompt !== undefined && (
          <section>
            <h2>Prompt</h2>
            <div className="pd-agent-box">
              <Prose text={prompt} blockKey={`agent prompt ${content.run}`} lines={PROMPT_LINES} />
            </div>
          </section>
        )}
        {parts.length > 0 && (
          <section>
            <h2>Transcript</h2>
            {parts.map((part) =>
              part.is === "instruction" ? (
                <div className="pd-agent-box" key={part.key}>
                  <div className="pd-agent-label">Instruction</div>
                  <Prose text={part.text} blockKey={part.key} lines={PROMPT_LINES} />
                </div>
              ) : part.is === "report" ? (
                <div className="pd-agent-box" key={part.key}>
                  {part.labelled && <div className="pd-agent-label">Report</div>}
                  <Prose text={part.text} blockKey={part.key} lines={PROMPT_LINES} />
                </div>
              ) : (
                <Steps
                  key={part.thread.items[0]?.position}
                  thread={part.thread}
                  folder={facts?.folder}
                  following={following}
                  onOpenAgent={open}
                />
              ),
            )}
          </section>
        )}
        {sentence !== undefined ? (
          <p className="pd-agent-note" role="status">
            {sentence}
          </p>
        ) : (
          facts === undefined && (
            <p className="pd-agent-note" role="status">
              {waitingWords(bot)}
            </p>
          )
        )}
        {facts && (report !== undefined || (!facts.ended && sentence === undefined)) && (
          <section>
            <h2>Report</h2>
            {report === undefined ? (
              <p className="pd-agent-note">Comes when the agent finishes.</p>
            ) : (
              <div className="pd-agent-box pd-agent-report pd-msg-body">
                <Markdown text={report} foldKey={`agent report ${content.run}`} />
              </div>
            )}
          </section>
        )}
      </div>
      {waits && (
        <div className="pd-agent-wait" role="status">
          <span>The session is waiting for you in the thread.</span>
          <Button onClick={onThread}>Go to thread</Button>
        </div>
      )}
      {facts && (report !== undefined || host.savePanel) && (
        <footer className="pd-agent-bar">
          {report !== undefined && <Button onClick={copy}>Copy report</Button>}
          {host.savePanel && <Button onClick={() => void save()}>{"Save transcript\u2026"}</Button>}
        </footer>
      )}
      {alert !== undefined && (
        <Dialog
          open
          role="alertdialog"
          title={alert}
          confirmLabel="OK"
          cancelLabel={null}
          onConfirm={() => setAlert(undefined)}
          onCancel={() => setAlert(undefined)}
        >
          {null}
        </Dialog>
      )}
    </div>
  );
}

/**
 * The New issue form: a title and a text, or a template's fields, sent as a hidden request through the
 * Panels channel, and the answer that says the issue's number and address or why not. One for a window, over the window's own exchange: its
 * requests and what they read live in memory alone, so a page that reloads starts with nothing sent.
 */
import { MAX_BODY } from "../../../composer-rules.ts";
import {
  type Exchange,
  isWaiting,
  type PanelPlace,
  type PanelWords,
  samePlace,
} from "../exchange/exchange.ts";
import {
  type IssueAnswers,
  type IssueOpened,
  type IssueTemplate,
  type IssueTemplates,
  isComplete,
  NO_ANSWERS,
  offers,
  readOpened,
  readTemplates,
  startAnswers,
  wireOf,
} from "./templates.ts";

export const ISSUE_WORDS = {
  unreadable:
    "The bot's answer could not be read. Check the repository before creating the issue again.",
  notSent: "The request could not be sent. Check the repository before creating the issue again.",
  tooLong: "The text is too long to send. Shorten it and try again.",
  /** The bot is too old to create an issue: nothing was sent. */
  update: "Update the bot to create issues from here.",
  /** A template was chosen, then the bot stopped serving them: nothing was sent, since the bot would make a blank issue of it. */
  templatesGone: "The bot no longer reads templates. Choose Blank issue or update the bot.",
  /** The GitHub panel's setting went off while the window was open: nothing was sent. */
  off: "The GitHub panel is turned off in Settings. Turn it on to create issues.",
} as const;

export const ISSUE_PANEL_WORDS: PanelWords = {
  unreadable: ISSUE_WORDS.unreadable,
  notSent: ISSUE_WORDS.notSent,
  restarted: (bot) =>
    `${bot} restarted before it answered. The issue may exist: check the repository before creating it again.`,
  notRead: (bot) => `${bot} could not read the request. Try again.`,
};

/** The words of the link to the issue made. */
export const openedWords = (number: number): string => `Opened issue #${number}`;

/** What the window shows under the fields: nothing, the wait, why nothing came of Create (the text stays), or the issue. */
export type Phase =
  | { readonly is: "editing" | "waiting" }
  | { readonly is: "refused"; readonly sentence: string }
  | ({ readonly is: "opened" } & IssueOpened);

/** What the window shows before the owner writes: it waits for the templates, offers them, or is the plain form. */
export type Step = "loading" | "choosing" | "writing";

export type Selection =
  | { readonly is: "blank" }
  | { readonly is: "template"; readonly template: IssueTemplate };

export interface IssueView {
  readonly title: string;
  readonly text: string;
  readonly answers: IssueAnswers;
  readonly selection?: Selection;
  readonly phase: Phase;
  readonly step: Step;
  /** The templates read, which the chooser lists. */
  readonly templates?: IssueTemplates;
  /** The form template chosen, whose fields stand in for the text. */
  readonly chosenForm?: IssueTemplate;
  readonly canCreate: boolean;
  readonly canChooseAgain: boolean;
}

export interface IssueForm {
  get(): IssueView;
  subscribe(listener: () => void): () => void;
  setTitle(title: string): void;
  setText(text: string): void;
  setAnswers(answers: IssueAnswers): void;
  choose(template: IssueTemplate): void;
  chooseBlank(): void;
  chooseAgain(): void;
  /** Sends the request, once: nothing more is sent while it waits or once the issue is opened. */
  create(): void;
}

interface Draft {
  readonly title: string;
  readonly text: string;
  readonly answers: IssueAnswers;
  readonly selection?: Selection | undefined;
  /** Why Create asked nothing, shown until the next press. */
  readonly notice?: string | undefined;
  /** A request of this form was started, so that its answer or its sentence is the form's to show. */
  readonly started: boolean;
}

/** The form for `place` (a channel and its bot), which asks for the templates at once. */
export function createIssueForm({
  exchange,
  place,
  person,
  githubPanel,
}: {
  exchange: Pick<Exchange, "panel">;
  place: PanelPlace;
  /** The owner's person name, which the issue's last line names. */
  person: () => string | undefined;
  githubPanel: () => boolean;
}): IssueForm {
  const issue = exchange.panel<IssueOpened>({
    word: "issue",
    words: ISSUE_PANEL_WORDS,
    read: readOpened,
  });
  const templates = exchange.panel<IssueTemplates>({
    word: "issue-templates",
    words: ISSUE_PANEL_WORDS,
    read: readTemplates,
  });
  const listeners = new Set<() => void>();
  let draft: Draft = { title: "", text: "", answers: NO_ANSWERS, started: false };
  let view: IssueView;

  function phase(): Phase {
    if (draft.notice !== undefined) return { is: "refused", sentence: draft.notice };
    const state = issue.snapshot();
    if (isWaiting(state)) return { is: "waiting" };
    if (!draft.started) return { is: "editing" };
    if (state.value) return { is: "opened", ...state.value };
    return state.sentence === undefined
      ? { is: "editing" }
      : { is: "refused", sentence: state.sentence };
  }

  let shown: Step = "loading";
  /**
   * A bot whose profile is not read yet is waited for: the window's reading starts empty. One forgotten at a reconnection leaves what is
   * on screen.
   */
  function step(): Step {
    const listing = templates.snapshot();
    if (draft.selection !== undefined || listing.served === false) shown = "writing";
    else if (listing.served !== undefined)
      shown = isWaiting(listing)
        ? "loading"
        : listing.value && offers(listing.value)
          ? "choosing"
          : "writing";
    return shown;
  }

  function make(): IssueView {
    const { selection } = draft;
    const now = phase();
    const at = step();
    const chosenForm =
      selection?.is === "template" && selection.template.kind === "form"
        ? selection.template
        : undefined;
    const settled = now.is !== "waiting" && now.is !== "opened";
    const list = templates.snapshot().value;
    return {
      title: draft.title,
      text: draft.text,
      answers: draft.answers,
      ...(selection && { selection }),
      phase: now,
      step: at,
      ...(list && { templates: list }),
      ...(chosenForm && { chosenForm }),
      canCreate:
        settled &&
        at === "writing" &&
        draft.title.trim() !== "" &&
        (chosenForm === undefined || isComplete(draft.answers, chosenForm)),
      canChooseAgain: selection !== undefined && list !== undefined && offers(list) && settled,
    };
  }

  const tell = () => {
    view = make();
    for (const listener of [...listeners]) listener();
  };
  const put = (change: Partial<Draft>) => {
    draft = { ...draft, ...change };
    tell();
  };

  // The bot's profile may come after the window opens: the templates are asked once it says it serves them.
  let served = templates.snapshot().served;
  templates.subscribe(() => {
    const now = templates.snapshot().served;
    if (now !== served) {
      served = now;
      templates.follow(place);
    }
    tell();
  });
  issue.subscribe(tell);
  issue.use(place);
  templates.follow(place);
  view = make();

  /** The request's own fields: from a template its file and `oid`; for a form the bot builds the body from `answers`, so the text is empty. */
  function fields() {
    const { title, text, answers, selection } = draft;
    const by = person();
    const template = selection?.is === "template" ? selection.template : undefined;
    return {
      title: title.trim(),
      body: text,
      ...(by && { by }),
      ...(template && { template: { file: template.file, oid: template.oid } }),
      ...(template?.kind === "form" && { body: "", answers: wireOf(answers, template) }),
    };
  }

  const choosing = () => view.step === "choosing";

  return {
    get: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    setTitle: (title) => put({ title }),
    setText: (text) => put({ text }),
    setAnswers: (answers) => put({ answers }),
    choose(template) {
      if (!choosing() || template.locked !== undefined) return;
      put({
        selection: { is: "template", template },
        title: template.title ?? "",
        text: template.body ?? "",
        answers: startAnswers(template),
        started: false,
      });
    },
    chooseBlank() {
      if (!choosing() || view.templates?.blank.allowed !== true) return;
      put({ selection: { is: "blank" }, title: "", text: "", answers: NO_ANSWERS, started: false });
    },
    chooseAgain() {
      if (view.canChooseAgain) put({ selection: undefined, started: false, notice: undefined });
    },
    create() {
      if (!view.canCreate || !samePlace(issue.snapshot().place, place)) return;
      if (draft.selection?.is === "template" && templates.snapshot().served !== true)
        return put({ notice: ISSUE_WORDS.templatesGone });
      const own = fields();
      // The content the link writes (`writers.ts`), measured as the frame takes it.
      const { channel, thread, repository } = place;
      const about = {
        channel,
        ...(thread !== undefined && { thread }),
        ...(repository !== undefined && { repository }),
      };
      const content = { ...own, about, open: true, panel: "issue", text: "/issue" };
      if (new TextEncoder().encode(JSON.stringify(content)).length > MAX_BODY)
        return put({ notice: ISSUE_WORDS.tooLong });
      draft = { ...draft, notice: undefined };
      issue.refresh(own);
      if (!isWaiting(issue.snapshot())) {
        // Nothing was asked: the form says why instead of waiting for an answer that cannot come.
        const notice = !githubPanel()
          ? ISSUE_WORDS.off
          : issue.snapshot().served === false
            ? ISSUE_WORDS.update
            : ISSUE_WORDS.notSent;
        return put({ notice });
      }
      put({ started: true });
    },
  };
}

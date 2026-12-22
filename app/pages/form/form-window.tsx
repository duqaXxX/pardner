/**
 * What every form of this window is: a title, its fields, the last answer's sentence and, in a form that has
 * one, the button, which Return presses. The window takes the page's height, and Escape closes it.
 */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "../shared/components/button.tsx";
import { host } from "./host.ts";
import { FAILED } from "./sentences.ts";
import "./form.css";

/** The heights `window:fit` takes. */
const LEAST = 100;
const MOST = 4000;

const close = () => void host.closeWindow();

/**
 * One act of a form at a time. `act` answers with the sentence of what went wrong, or nothing when it is
 * done: the window then closes, and no other act is taken.
 */
export function useAct() {
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const run = (act: () => Promise<string | undefined>) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setProblem(undefined);
    void act()
      .catch(() => FAILED)
      .then((sentence) => {
        if (sentence === undefined) return close();
        busy.current = false;
        setWorking(false);
        setProblem(sentence);
      });
  };
  return { working, problem, run, say: setProblem };
}

function useFit(page: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = page.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      // A window the system no longer has takes no size.
      void host.fitWindow({ height: Math.min(MOST, Math.max(LEAST, height)) }).catch(() => {});
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [page]);
}

/**
 * A form's whole window: its title, `children` as the fields, `problem` and the button, if any, that calls `onSubmit`. With `cancel`, a
 * plain `Cancel` button stands left of it and does what Escape does.
 */
export function FormWindow(props: {
  /** The window's own title, and the one the page draws. */
  windowTitle: string;
  title: ReactNode;
  /** Absent in a form that saves each change itself. */
  button?: string;
  buttonLabel?: string;
  disabled?: boolean;
  problem?: string | undefined;
  /** A line beside the button. */
  note?: string;
  /** Added to the note's own class. */
  noteClassName?: string;
  className?: string;
  onSubmit?(): void;
  /**
   * The button's own click, for a form whose Return is its own (a document handler that takes it): the button is no submit button, so
   * the form's native submit, which no repeat filter guards, never reaches `onSubmit`.
   */
  onPress?(): void;
  /** A secondary `Cancel` button, left of the button: it calls `onClose` and closes the window, as Escape does. */
  cancel?: boolean;
  /** Called when Escape or `Cancel` closes the window, before it does. */
  onClose?(): void;
  children: ReactNode;
}) {
  const { windowTitle, title, button, buttonLabel, disabled, problem, onSubmit, children } = props;
  const { note, noteClassName, className, onClose, onPress, cancel } = props;
  const page = useRef<HTMLFormElement>(null);
  useFit(page);
  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An Escape that ends a composition is the composition's.
      if (event.key !== "Escape" || event.isComposing) return;
      onClose?.();
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <form
      ref={page}
      className={className === undefined ? "pd-form" : `pd-form ${className}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) onSubmit?.();
      }}
    >
      <h1>{title}</h1>
      {children}
      {problem !== undefined && <p className="pd-form-problem">{problem}</p>}
      {button !== undefined && (
        <div className="pd-form-actions">
          {note !== undefined && (
            <p
              className={
                noteClassName === undefined ? "pd-form-note" : `pd-form-note ${noteClassName}`
              }
            >
              {note}
            </p>
          )}
          {cancel === true && (
            <Button
              onClick={() => {
                onClose?.();
                close();
              }}
            >
              Cancel
            </Button>
          )}
          <Button
            type={onPress === undefined ? "submit" : "button"}
            kind="prominent"
            aria-label={buttonLabel}
            disabled={disabled}
            onClick={onPress}
          >
            {button}
          </Button>
        </div>
      )}
    </form>
  );
}

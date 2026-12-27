/**
 * What the Settings panes are made of: the header over each, a row of one setting
 * with its segmented choice, and the lines under rows the person's devices share.
 */
import { type ReactNode, useId } from "react";

/** A pane: its title, the line under it, its one action at the right, and what it holds. */
export function Pane(props: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { title, subtitle, action, children } = props;
  return (
    <main className="pd-pane">
      <header>
        <div>
          <h2>{title}</h2>
          {subtitle !== undefined && <p>{subtitle}</p>}
        </div>
        {action}
      </header>
      <div className="pd-pane-body scroll">{children}</div>
    </main>
  );
}

interface Choice<V> {
  label: string;
  /** A line under the row. */
  detail?: string | undefined;
  options: readonly (readonly [string, V])[];
  /** The chosen one; none while it is not known. */
  value: V | undefined;
  disabled?: boolean;
  onChoose(value: V): void;
}

/** A setting's row: the label, and the choice as segments of one width. It shows `value`, never the press. */
export function ChoiceRow<V>(props: Choice<V>) {
  const { label, detail, options, value, disabled, onChoose } = props;
  const name = useId();
  return (
    <div className="pd-settings-row">
      <div className="pd-settings-line">
        <span className="pd-settings-label">{label}</span>
        <div className="pd-choice" role="radiogroup" aria-label={label}>
          {options.map(([title, option]) => (
            <label key={title}>
              <input
                type="radio"
                name={name}
                value={title}
                checked={value === option}
                disabled={disabled}
                onChange={() => onChoose(option)}
              />
              <span>{title}</span>
            </label>
          ))}
        </div>
      </div>
      {detail !== undefined && <p className="pd-settings-detail">{detail}</p>}
    </div>
  );
}

const YES_NO = [
  ["Yes", true],
  ["No", false],
] as const;

/** The Yes and No of a setting. */
export const YesNoRow = (props: Omit<Choice<boolean>, "options">) => (
  <ChoiceRow {...props} options={YES_NO} />
);

/** The lines under rows the person's devices share: why they cannot change yet, and why the last change was refused. */
export function Notes({
  line,
  problem,
}: {
  line: string | undefined;
  problem: string | undefined;
}) {
  return (
    <>
      {line !== undefined && <p className="pd-settings-note">{line}</p>}
      {problem !== undefined && <p className="pd-settings-problem">{problem}</p>}
    </>
  );
}

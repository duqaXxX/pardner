import "./terms.css";

/** Terms and their values, one row each: the head's session details and an agent's `Details`. */
export function Terms({
  rows,
  className,
}: {
  rows: readonly { label: string; value: string; title?: string | undefined }[];
  /** Sets `--terms-label`, the width of the terms' column. */
  className: string;
}) {
  return (
    <dl className={`pd-terms ${className}`}>
      {rows.map(({ label, value, title }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd title={title}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

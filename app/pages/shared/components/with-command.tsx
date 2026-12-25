/** A sentence of ours with at most one command in backticks, drawn with the command as code. */
import "./with-command.css";

export function WithCommand({ sentence }: { sentence: string }) {
  const [before, command, after] = sentence.split("`");
  return (
    <>
      {before}
      {command !== undefined && <code className="pd-devices-command">{command}</code>}
      {after}
    </>
  );
}

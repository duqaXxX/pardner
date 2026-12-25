/**
 * The commit card in the GitHub card's frame: the header from the list's entry, then the message,
 * the people and the files with their diffs, as the bot reads them. What it keeps is `commit.ts`'s. A bot's name, a message, names, paths
 * and diff lines are another device's text: they are React children and attribute values, marked.
 */
import { memo, useMemo, useSyncExternalStore } from "react";
import { Fold as FoldMark } from "../../shared/icons.tsx";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { senderName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { useReadingValue } from "../../shared/reading/use-reading.ts";
import { Cut } from "../../shared/rows/call.tsx";
import { CardFrame } from "./card-frame.tsx";
import { CardNote } from "./card-note.tsx";
import {
  type CommitCard as Card,
  COMMIT_WORDS,
  fileContent,
  fileTitle,
  type GithubCommitDetail,
  type GithubCommitFile,
  ROW_LINES,
  showingFiles,
  showsCommitter,
  summaryWords,
} from "./commit.ts";
import { commitLine } from "./list.ts";
import "./commit-card.css";

/** What a file's fold holds: git's lines, or the sentence for a file with none. Not drawn again as another fold turns. */
const Fold = memo(function Fold({ file }: { file: GithubCommitFile }) {
  const content = useMemo(() => fileContent(file), [file]);
  if (content.is === "sentence") return <p className="pd-commit-sentence">{content.words}</p>;
  const { rows, cut } = content;
  return (
    <>
      <div className="pd-diff pd-commit-diff">
        {rows.map((row, at) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: a diff's rows keep their places
            key={at}
            className="pd-commit-row"
            data-full={row.length === ROW_LINES || undefined}
          >
            {row.map((line, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: as the rows
              <div key={n} className={`pd-diff-line pd-diff-${line.tint}`}>
                {shown(line.text)}
                {(at < rows.length - 1 || n < row.length - 1) && "\n"}
              </div>
            ))}
          </div>
        ))}
      </div>
      {cut && <p className="pd-commit-sentence">{COMMIT_WORDS.fileCut}</p>}
    </>
  );
});

function File({
  file,
  open,
  onToggle,
}: {
  file: GithubCommitFile;
  open: boolean;
  onToggle(): void;
}) {
  const title = fileTitle(file);
  return (
    <li className="pd-commit-file">
      <button type="button" aria-expanded={open} aria-label={title} onClick={onToggle}>
        <FoldMark open={open} size={10} stroke={2} />
        <Cut className="pd-commit-path" text={title} />
        {!file.binary && (
          <span className="pd-commit-counts">
            <span className="pd-commit-added">+{file.added}</span>
            <span className="pd-commit-removed">-{file.removed}</span>
          </span>
        )}
      </button>
      {open && <Fold file={file} />}
    </li>
  );
}

/** The message, the people and the files of a commit that was read. */
function Body({ detail, card }: { detail: GithubCommitDetail; card: Card }) {
  const message = useMemo(() => shownInProse(detail.message), [detail]);
  const person = (name: string, date: string) => commitLine({ author: name, date });
  const { parents, files } = detail;
  return (
    <>
      {message !== "" && <p className="pd-commit-message">{message}</p>}
      {detail.messageCut && <p className="pd-commit-muted">{COMMIT_WORDS.messageCut}</p>}
      <dl className="pd-commit-people">
        <dt>Author</dt>
        <dd>{person(detail.author, detail.authorDate)}</dd>
        {showsCommitter(detail) && (
          <>
            <dt>Committer</dt>
            <dd>{person(detail.committer, detail.committerDate)}</dd>
          </>
        )}
        <dt>Hash</dt>
        <dd className="pd-commit-mono">{shown(detail.sha)}</dd>
        {parents.length > 0 && (
          <>
            <dt>Parents</dt>
            <dd className="pd-commit-mono">
              {parents.map((one) => shown(one.slice(0, 7))).join(" ")}
            </dd>
          </>
        )}
      </dl>
      {parents.length > 1 && <p className="pd-commit-muted">{COMMIT_WORDS.firstParent}</p>}
      <p className="pd-commit-summary">{summaryWords(detail)}</p>
      {detail.filesCut && <p className="pd-commit-muted">{showingFiles(files.length)}</p>}
      <ul className="pd-commit-files">
        {files.map((file, at) => (
          <File
            // biome-ignore lint/suspicious/noArrayIndexKey: a commit's files keep their places
            key={at}
            file={file}
            open={card.isOpen(at)}
            onToggle={() => card.toggle(at)}
          />
        ))}
      </ul>
    </>
  );
}

/** The card of the commit open, if one is; `on` is the `GitHub panel` setting. */
export function CommitCard({
  card,
  reading,
  on,
}: {
  card: Card;
  reading: ReadingStore;
  on: boolean;
}) {
  const shot = useSyncExternalStore(card.subscribe, card.get);
  const bot = useReadingValue(reading, (state) =>
    shot ? shownInProse(senderName(shot.place.bot, state)) : "",
  );
  if (!shot) return null;
  const { entry, index, count } = shot;
  const detail = card.detail();
  const note = card.note(on);
  const line = commitLine(entry);
  return (
    <CardFrame
      noun="commit"
      title={shownInProse(entry.subject)}
      line={
        <p className="pd-github-card-line">
          <span className="pd-commit-sha">{shown(entry.sha.slice(0, 7))}</span>
          {line !== "" && <span>{line}</span>}
        </p>
      }
      entry={String(index)}
      link={shot.page}
      position={`${index + 1} of ${count}`}
      onClose={card.close}
      previous={index > 0 ? () => card.move(-1) : undefined}
      next={index < count - 1 ? () => card.move(1) : undefined}
    >
      {detail ? (
        <Body detail={detail} card={card} />
      ) : (
        note && (
          <CardNote
            note={note}
            words={COMMIT_WORDS}
            bot={bot}
            className="pd-commit-muted"
            onAgain={card.readAgain}
          />
        )
      )}
    </CardFrame>
  );
}

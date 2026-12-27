/**
 * The issue and pull request card in the GitHub card's frame: the title and the header's lines, from
 * the list's copy until the bot answers, then a pull request's checks, the references, the body, its files and the comments. What it keeps
 * is `item.ts`'s. A bot's name and everything GitHub holds are another device's text: React children and attribute values, marked.
 */
import { memo, useMemo, useSyncExternalStore } from "react";
import { shown, shownInProse } from "../../../../src/notification/marks.ts";
import { numberMark } from "../../../composer-rules.ts";
import { Pill } from "../../shared/components/pill.tsx";
import { useAskToOpen } from "../../shared/markdown/link-question.tsx";
import { Markdown } from "../../shared/markdown/view.tsx";
import { botNameOf, dateTime } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { useReadingValue } from "../../shared/reading/use-reading.ts";
import { Cut } from "../../shared/rows/call.tsx";
import { TextPieces } from "../viewer/text-pieces.tsx";
import { CardFrame } from "./card-frame.tsx";
import { CardNote } from "./card-note.tsx";
import {
  type ItemCard as Card,
  checkRow,
  commentHeading,
  drawsAsText,
  earlierWords,
  filesNotListed,
  headerLines,
  ITEM_WORDS,
  type ItemCheck,
  type ItemDetail,
  itemAddress,
  moreFilesWords,
  referenceLabel,
  referenceOpens,
} from "./item.ts";
import { address, type GithubItem, type ListHost } from "./list.ts";
import { Address } from "./rows.tsx";
import { changeNoun, openOn } from "./words.ts";
import "./item-card.css";

const Muted = ({ children }: { children: string }) => <p className="pd-item-muted">{children}</p>;

/** A text past the Markdown bound, in the viewer's pieces; `fills`: the box is the card's body. */
function Plain({ text, fills }: { text: string; fills: boolean }) {
  const marked = useMemo(() => shownInProse(text), [text]);
  return (
    <div className="pd-item-plain" data-fills={fills || undefined}>
      <TextPieces text={marked} />
    </div>
  );
}

/** A body or a comment: Markdown, or plain text past what is read as Markdown; `empty` is said for one that holds nothing. */
function Piece({
  body,
  cut = false,
  empty,
  fills = false,
}: {
  body: string;
  cut?: boolean;
  empty?: string;
  fills?: boolean;
}) {
  return (
    <>
      {body.trim() === "" ? (
        empty !== undefined && <Muted>{empty}</Muted>
      ) : drawsAsText(body) ? (
        <Plain text={body} fills={fills} />
      ) : (
        <Markdown text={body} />
      )}
      {cut && <Muted>{ITEM_WORDS.cut}</Muted>}
    </>
  );
}

/** A pull request's checks: a mark in the state's colour, the name (a click asks to open its page), the workflow and the time. */
function Checks({ checks }: { checks: readonly ItemCheck[] }) {
  const ask = useAskToOpen();
  return (
    <section>
      <h3>Checks</h3>
      <ul className="pd-item-checks">
        {checks.map((check, at) => {
          const { name, workflow, tone, mark, time, spoken, url } = checkRow(check);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row has no state, and two checks may be of one name
            <li key={at} className="pd-item-check">
              <span className="pd-item-mark" data-tone={tone} aria-hidden="true">
                {mark}
              </span>
              {url === undefined ? (
                <span className="pd-item-check-name" role="img" aria-label={spoken}>
                  {name}
                </span>
              ) : (
                <button
                  type="button"
                  className="pd-item-link pd-item-check-name"
                  aria-label={spoken}
                  onClick={() => ask(url)}
                >
                  {name}
                </button>
              )}
              {workflow !== "" && (
                <span className="pd-item-workflow" aria-hidden="true">
                  {workflow}
                </span>
              )}
              <span className="pd-item-time" aria-hidden="true">
                {time}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface ContentProps {
  detail: ItemDetail;
  repository: string | undefined;
  /** The repository's code host; null for none. */
  host: ListHost | null;
  onReference(item: GithubItem): void;
}

/** `Closed by:` or `Closes:`: an item of this repository opens its card, another opens its page. */
function References({ detail, repository, host, onReference }: ContentProps) {
  const references = detail.closedBy ?? detail.closes ?? [];
  if (references.length === 0) return null;
  // What closes an issue is a change request, and what one closes is an issue.
  const mark = numberMark(detail.item === "issue" ? "pull" : "issue", host?.sign);
  return (
    <div className="pd-item-refs">
      <span className="pd-item-muted">{detail.item === "issue" ? "Closed by:" : "Closes:"}</span>
      {references.map((one, at) => {
        const opens = referenceOpens(detail, one, repository);
        const label = referenceLabel(one, repository, mark);
        return opens.is === "page" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: as the checks
          <Address key={at} url={opens.url}>
            {label}
          </Address>
        ) : (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: as the checks
            key={at}
            type="button"
            className="pd-item-link"
            disabled={opens.is === "nothing"}
            onClick={() => opens.is === "card" && onReference(opens.item)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** A line of what the card leaves out, with the item's page when its address is one to open. */
function More({
  words,
  url,
  host,
}: {
  words: string;
  url: string | undefined;
  host: ListHost | null;
}) {
  return (
    <p className="pd-item-muted">
      {words} · {url !== undefined && <Address url={url}>{openOn(host)}</Address>}
    </p>
  );
}

/** What the answer holds below the header, drawn again only when the answer changes. */
const Content = memo(function Content(props: ContentProps) {
  const { detail, host } = props;
  const url = address(detail.url);
  const pull = detail.item === "pull";
  const files = detail.files ?? [];
  const left = filesNotListed(detail);
  return (
    <>
      {pull && detail.checkList !== undefined && detail.checkList.length > 0 && (
        <Checks checks={detail.checkList} />
      )}
      <References {...props} />
      <Piece body={detail.body} cut={detail.bodyCut} empty={ITEM_WORDS.noBody} />
      {pull && (
        <section>
          <h3>Files</h3>
          {files.length === 0 && left === 0 && <Muted>{ITEM_WORDS.noFiles}</Muted>}
          <ul className="pd-item-files">
            {files.map((file, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: as the checks
              <li key={at}>
                <Cut className="pd-item-path" text={shown(file.path)} />
                <span className="pd-item-added">+{file.added}</span>
                <span className="pd-item-removed">−{file.removed}</span>
              </li>
            ))}
          </ul>
          {left > 0 && <More words={moreFilesWords(left)} url={url} host={host} />}
        </section>
      )}
      {detail.earlier > 0 && <More words={earlierWords(detail.earlier)} url={url} host={host} />}
      {detail.commentsLeftOut === true && (
        <More words={ITEM_WORDS.commentsLeftOut} url={url} host={host} />
      )}
      {detail.comments.map((comment, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: as the checks
        <article key={at}>
          <p className="pd-item-who">{commentHeading(comment)}</p>
          {!comment.minimized && <Piece body={comment.body} cut={comment.cut} />}
        </article>
      ))}
    </>
  );
});

/** The card of the issue or pull request open, if one is. */
export function ItemCard({ card, reading }: { card: Card; reading: ReadingStore }) {
  const shot = useSyncExternalStore(card.subscribe, card.get);
  const bot = useReadingValue(reading, (state) => (shot ? botNameOf(state, shot.place.bot) : ""));
  if (!shot) return null;
  const { item, issue, pull, position, readAt, repository, host } = shot;
  const detail = card.detail();
  const note = card.note();
  const title = detail?.title ?? issue?.title ?? pull?.title ?? "";
  const lines = headerLines(detail, shot);
  return (
    <CardFrame
      noun={item.is === "issue" ? "issue" : changeNoun(host)}
      title={
        <>
          <span className="pd-item-number">
            {numberMark(item.is, host?.sign)}
            {item.number}
          </span>
          {title !== "" && ` ${shownInProse(title)}`}
        </>
      }
      line={
        <>
          {lines.length > 0 && (
            <div className="pd-item-lines">
              {lines.map(({ pills, text }, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a header's lines keep their places
                <p key={at} className="pd-github-card-line">
                  {pills.map((pill, n) => (
                    <Pill
                      // biome-ignore lint/suspicious/noArrayIndexKey: as the rows' pills
                      key={n}
                      tone={pill.tone}
                      {...(pill.spoken && { spoken: pill.spoken })}
                      {...(pill.color && { color: pill.color })}
                    >
                      {pill.text}
                    </Pill>
                  ))}
                  {text !== "" && <span>{text}</span>}
                </p>
              ))}
            </div>
          )}
          {/* No line for an old bot, which is told nothing: the list's copy stays. */}
          {note && (
            <CardNote
              note={note}
              bot={bot}
              className="pd-item-muted"
              row="pd-item-note"
              onAgain={card.readAgain}
            />
          )}
        </>
      }
      entry={`${item.is}/${item.number}`}
      link={itemAddress(shot, detail)}
      linkWords={openOn(host)}
      read={readAt === undefined ? undefined : `Read from the list at ${dateTime(readAt)}`}
      position={position && `${position.index + 1} of ${position.count}`}
      onClose={card.close}
      previous={position && position.index > 0 ? () => card.move(-1) : undefined}
      next={position && position.index < position.count - 1 ? () => card.move(1) : undefined}
    >
      {detail ? (
        <Content
          detail={detail}
          repository={repository}
          host={host}
          onReference={card.openReference}
        />
      ) : (
        issue && (
          <Piece
            body={issue.body}
            cut={issue.bodyCut === true}
            empty={ITEM_WORDS.noCopyBody}
            fills
          />
        )
      )}
    </CardFrame>
  );
}

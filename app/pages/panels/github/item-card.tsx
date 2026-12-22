/**
 * The issue and pull request card in the GitHub card's frame: the title and the header's lines, from
 * the list's copy until the bot answers, then a pull request's checks, the references, the body, its files and the comments. What it keeps
 * is `item.ts`'s. A bot's name and everything GitHub holds are another device's text: React children and attribute values, marked.
 */
import { memo, useMemo, useSyncExternalStore } from "react";
import { Button } from "../../shared/components/button.tsx";
import { Pill } from "../../shared/components/pill.tsx";
import { useAskToOpen } from "../../shared/markdown/link-question.tsx";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { Markdown } from "../../shared/markdown/view.tsx";
import { dateTime, senderName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { Cut } from "../../shared/rows/call.tsx";
import { waitingWords } from "../exchange/exchange.ts";
import { useHeard } from "../files/panel.tsx";
import { textChunks } from "../viewer/content.ts";
import { CardFrame } from "./card-frame.tsx";
import type { CardNote } from "./card-reader.ts";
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
import { address, type GithubItem } from "./list.ts";
import { Address } from "./rows.tsx";
import "./item-card.css";

const Muted = ({ children }: { children: string }) => <p className="pd-item-muted">{children}</p>;

/** What the card says of its own request while the answer is not there; an old bot is told nothing, the list's copy stays. */
function Note({ note, bot, onAgain }: { note: CardNote; bot: string; onAgain(): void }) {
  if (note.is === "update") return null;
  return (
    <div className="pd-item-note">
      <p className="pd-item-muted">
        {note.is === "sentence"
          ? shownInProse(note.words)
          : note.is === "waiting"
            ? waitingWords(bot)
            : ITEM_WORDS.off}
      </p>
      {note.is === "sentence" && note.again && <Button onClick={onAgain}>Read again</Button>}
    </div>
  );
}

/** A text past the Markdown bound, laid out a piece at a time in a box it scrolls in; `fills`: the box is the card's body. */
function Plain({ text, fills }: { text: string; fills: boolean }) {
  const chunks = useMemo(() => textChunks(shownInProse(text)), [text]);
  return (
    <div className="pd-item-plain" data-fills={fills || undefined}>
      <div className="pd-viewer-text scroll">
        {chunks.map((chunk, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a text's pieces keep their places
          <div key={at} className="pd-viewer-piece">
            {chunk}
          </div>
        ))}
      </div>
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
  onReference(item: GithubItem): void;
}

/** `Closed by:` or `Closes:`: an item of this repository opens its card, another opens its page. */
function References({ detail, repository, onReference }: ContentProps) {
  const references = detail.closedBy ?? detail.closes ?? [];
  if (references.length === 0) return null;
  return (
    <div className="pd-item-refs">
      <span className="pd-item-muted">{detail.item === "issue" ? "Closed by:" : "Closes:"}</span>
      {references.map((one, at) => {
        const opens = referenceOpens(detail, one, repository);
        const label = referenceLabel(one, repository);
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
function More({ words, url }: { words: string; url: string | undefined }) {
  return (
    <p className="pd-item-muted">
      {words} · {url !== undefined && <Address url={url}>Open on GitHub</Address>}
    </p>
  );
}

/** What the answer holds below the header, drawn again only when the answer changes. */
const Content = memo(function Content(props: ContentProps) {
  const { detail } = props;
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
          {left > 0 && <More words={moreFilesWords(left)} url={url} />}
        </section>
      )}
      {detail.earlier > 0 && <More words={earlierWords(detail.earlier)} url={url} />}
      {detail.commentsLeftOut === true && <More words={ITEM_WORDS.commentsLeftOut} url={url} />}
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

/** The card of the issue or pull request open, if one is; `on` is the `GitHub panel` setting. */
export function ItemCard({
  card,
  reading,
  on,
}: {
  card: Card;
  reading: ReadingStore;
  on: boolean;
}) {
  const shot = useSyncExternalStore(card.subscribe, card.get);
  const bot = useHeard(reading, (state) =>
    shot ? shownInProse(senderName(shot.place.bot, state)) : "",
  );
  if (!shot) return null;
  const { item, issue, pull, position, readAt, repository } = shot;
  const detail = card.detail();
  const note = card.note(on);
  const title = detail?.title ?? issue?.title ?? pull?.title ?? "";
  const lines = headerLines(detail, shot);
  return (
    <CardFrame
      noun={item.is === "issue" ? "issue" : "pull request"}
      title={
        <>
          <span className="pd-item-number">#{item.number}</span>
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
          {note && <Note note={note} bot={bot} onAgain={card.readAgain} />}
        </>
      }
      entry={`${item.is}/${item.number}`}
      link={itemAddress(shot, detail)}
      read={readAt === undefined ? undefined : `Read from the list at ${dateTime(readAt)}`}
      position={position && `${position.index + 1} of ${position.count}`}
      onClose={card.close}
      previous={position && position.index > 0 ? () => card.move(-1) : undefined}
      next={position && position.index < position.count - 1 ? () => card.move(1) : undefined}
    >
      {detail ? (
        <Content detail={detail} repository={repository} onReference={card.openReference} />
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

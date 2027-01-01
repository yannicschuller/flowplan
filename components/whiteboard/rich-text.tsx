"use client";
// Rich text, tags and link badges of board elements (lib/whiteboard-
// richtext.ts, lib/whiteboard-tags.ts). Everything renders as React
// elements from parsed spans – no HTML from the board ever reaches the
// page. Links carry data attributes the board reads on pointer down
// (components/whiteboard/board-actions.ts): web links open in a new tab,
// element links fly to the element.
//
// Mentions of pages and records show the target's icon before the title
// (#1086), as page links in documents do: the same store of link icons
// (components/page-link-icons-store.tsx) – pages of the sidebar tree at
// once, records and other pages asked for in batches of up to 100 and
// cached for a minute (GET /api/link-targets, only what the reader may
// read), the way mention colours (#1066) come. Nothing is asked per render.
import { useMemo, type KeyboardEvent, type ReactNode } from "react";
import { LinkSimple } from "@phosphor-icons/react";
import { LibraryIcon } from "../library-icons";
import { linkIconFor, shownLinkText, useLinkTargetsVersion } from "../page-link-icons-store";
import { PageIcon } from "../ui";
import { iconType } from "@/lib/page-link-icons";
import { parseRichText, type Span } from "@/lib/whiteboard-richtext";
import { mentionHref, parseElementLink, parseMention, safeHref } from "@/lib/whiteboard-links";
import { itemTags, tagColor } from "@/lib/whiteboard-tags";
import type { WhiteboardItem } from "@/lib/whiteboard-model";
import { vocabularyClass, vocabularyKey } from "@/lib/vocabulary-mark";
import type { VocabularyMatch } from "@/lib/vocabulary-match";
import { markSpans } from "@/lib/vocabulary-spans";
import { useVocabularyMatcher } from "../vocabulary-store";

// The icon of a mentioned page or record, at the size of the text:
// emoji, uploaded picture, library symbol or the kind's default – nothing
// while unknown or when the reader may not read the target.
export function MentionIcon({ href }: { href: string }) {
  useLinkTargetsVersion();
  const name = linkIconFor(href);
  if (!name) return null;
  const type = iconType(name);
  return (
    <span className={`page-link-icon wb-mention-icon${type === "emoji" ? " page-link-emoji" : ""}`} aria-hidden="true" data-link-icon={name}>
      <span className="page-link-glyph">
        {type === "emoji" ? (
          name
        ) : type === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={name} alt="" className="page-image-icon" />
        ) : (
          <PageIcon name={name} size={14} />
        )}
      </span>
    </span>
  );
}

// A mention's text as this reader may see it (lib/link-labels.ts).
function MentionText({ href, text }: { href: string; text: string }) {
  useLinkTargetsVersion();
  return <>{shownLinkText(href, text)}</>;
}

// A link to an element of this board is no address the browser could open:
// Enter clicks it (board-extras.tsx takes the click).
const elementLinkProps = {
  role: "link",
  tabIndex: 0,
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter") e.currentTarget.click();
  },
} as const;

function SpanView({ span }: { span: Span }) {
  const mentioned = span.href ? parseMention(span.href) : null;
  // A library symbol (#1084): drawn at the size of the text around it.
  let node: ReactNode = span.icon ? (
    <span className="wb-inline-icon" role="img" aria-label={span.text}>
      <LibraryIcon value={span.icon} size="1em" />
    </span>
  ) : mentioned?.kind === "page" ? (
    <MentionText href={mentionHref(mentioned)} text={span.text} />
  ) : (
    span.text
  );
  if (span.bold) node = <strong>{node}</strong>;
  if (span.italic) node = <em>{node}</em>;
  if (span.underline) node = <u>{node}</u>;
  if (span.size) node = <span className={`wb-size-${span.size}`}>{node}</span>;
  if (!span.href) return <>{node}</>;
  // Mentions (#567): a page, whiteboard, journal day or record opens in
  // Flowplan (the same address as a page link in a document); a person is
  // a name.
  const mention = mentioned;
  if (mention?.kind === "person") return <span className="wb-mention wb-mention-person">{node}</span>;
  if (mention) {
    const href = mentionHref(mention);
    return (
      <a className="wb-link wb-mention" href={href} data-wb-href={href} data-wb-mention="page">
        <MentionIcon href={href} />
        {node}
      </a>
    );
  }
  const element = parseElementLink(span.href);
  if (element && !element.pageId)
    return (
      <span className="wb-link" {...elementLinkProps} data-wb-item={element.itemId}>
        {node}
      </span>
    );
  return (
    <a className="wb-link" href={span.href} data-wb-href={span.href} target="_blank" rel="noopener noreferrer nofollow">
      {node}
    </a>
  );
}
// Vocabulary terms (#1799, lib/vocabulary.ts) are marked on the board as
// shown only: never in its text, and not in its exports (board-export.ts).
function VocabularyMark({ match, children }: { match: VocabularyMatch; children: ReactNode }) {
  return (
    <span className={vocabularyClass(match.list.style, match.term.color ?? match.list.color)} data-vocabulary={vocabularyKey(match.list.id, match.term.id)}>
      {children}
    </span>
  );
}
function Spans({ list }: { list: Span[] }) {
  const matcher = useVocabularyMatcher();
  const marked = useMemo(() => markSpans(list, matcher), [list, matcher]);
  return marked.map(({ span, match }, i) =>
    match ? (
      <VocabularyMark key={i} match={match}>
        <SpanView span={span} />
      </VocabularyMark>
    ) : (
      <SpanView key={i} span={span} />
    ),
  );
}
// Text without any formatting. With a term in it, in a box of its own: the
// element's text box lays out its children one below the other.
export function PlainText({ text }: { text: string }) {
  const matcher = useVocabularyMatcher();
  const marked = useMemo(() => !!matcher?.find(text, { max: 1 }).length, [text, matcher]);
  const list = useMemo(() => [{ text }], [text]);
  return marked ? (
    <div>
      <Spans list={list} />
    </div>
  ) : (
    text
  );
}

export function RichText({ text }: { text: string }) {
  const blocks = useMemo(() => parseRichText(text), [text]);
  return (
    <div className="wb-rich">
      {blocks.map((block, i) =>
        block.kind === "p" ? (
          <p key={i} className={block.heading ? "wb-heading" : undefined}>
            {block.spans.length ? <Spans list={block.spans} /> : <br />}
          </p>
        ) : block.kind === "ul" ? (
          <ul key={i}>
            {block.items.map((item, j) => (
              <li key={j}><Spans list={item} /></li>
            ))}
          </ul>
        ) : (
          <ol key={i} start={block.start}>
            {block.items.map((item, j) => (
              <li key={j}><Spans list={item} /></li>
            ))}
          </ol>
        ),
      )}
    </div>
  );
}

// Tags of a note as chips along its bottom edge.
export function TagChips({ item }: { item: WhiteboardItem }) {
  const tags = itemTags(item);
  if (!tags.length) return null;
  return (
    <foreignObject x={6} y={Math.max(0, item.h - 28)} width={Math.max(1, item.w - 12)} height={24}>
      <div className="wb-tags">
        {tags.map((tag) => {
          const [bg, fg] = tagColor(tag);
          return (
            <span key={tag} className="wb-tag" style={{ background: bg, color: fg }}>
              {tag}
            </span>
          );
        })}
      </div>
    </foreignObject>
  );
}

// A link set on the element: a small badge at its top right corner.
export function LinkBadge({ item }: { item: WhiteboardItem }) {
  const href = safeHref(item.link);
  if (!href || parseMention(href)?.kind === "person" || item.type === "connector" || item.type === "pen" || item.type === "comment") return null;
  const element = parseElementLink(href);
  const size = 22;
  return (
    <foreignObject x={item.w - size / 2} y={-size / 2} width={size} height={size} className="wb-link-badge-box">
      {element && !element.pageId ? (
        <span className="wb-link-badge" {...elementLinkProps} data-wb-item={element.itemId} title={href}>
          <LinkSimple size={13} weight="bold" />
        </span>
      ) : (
        <a className="wb-link-badge" href={href} data-wb-href={href} target="_blank" rel="noopener noreferrer nofollow" title={href}>
          <LinkSimple size={13} weight="bold" />
        </a>
      )}
    </foreignObject>
  );
}

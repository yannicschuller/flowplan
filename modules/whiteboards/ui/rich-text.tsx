"use client";
// Rich text, tags and link badges of board elements (modules/whiteboards/whiteboard-
// richtext.ts, modules/whiteboards/whiteboard-tags.ts). Everything renders as React
// elements from parsed spans – no HTML from the board ever reaches the
// page. Links carry data attributes the board reads on pointer down
// (modules/whiteboards/ui/board-extras.tsx): web links open in a new tab,
// element links fly to the element.
//
// Mentions of pages and records show the target's icon before the title
// (#1086), as page links in documents do: the same store of link icons
// (modules/editor-kit/ui/page-link-icons-store.tsx) – pages of the sidebar tree at
// once, records and other pages asked for in batches of up to 100 and
// cached for a minute (GET /api/link-targets, only what the reader may
// read), the way mention colours (#1066) come. Nothing is asked per render.
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { LinkSimple } from "@phosphor-icons/react";
import { LibraryIcon } from "@/modules/ui/ui/library-icons";
import { linkIconFor, subscribeLinkTargets } from "@/modules/editor-kit/ui/page-link-icons-store";
import { PageIcon } from "@/modules/ui/ui/ui";
import { iconType } from "@/modules/document-model/page-link-icons";
import { parseRichText, type Span } from "@/modules/whiteboards/whiteboard-richtext";
import { mentionHref, parseElementLink, parseMention, safeHref } from "@/modules/whiteboards/whiteboard-links";
import { itemTags, tagColor } from "@/modules/whiteboards/whiteboard-tags";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import {
  BOARD_HEADING,
  BOARD_INLINE_ICON,
  BOARD_LINK,
  BOARD_LINK_BADGE,
  BOARD_MENTION,
  MENTION_EMOJI,
  MENTION_GLYPH,
  MENTION_ICON,
  MENTION_IMAGE,
  PAGE_MENTION,
} from "./rich-styles";
import { vocabularyClass, vocabularyKey } from "@/modules/shared/vocabulary-mark";
import type { VocabularyMatch } from "@/modules/shared/vocabulary-match";
import { markSpans } from "@/modules/vocabulary/vocabulary-spans";
import { useVocabularyMatcher } from "@/modules/vocabulary/ui/vocabulary-store";

// The icon of a mentioned page or record, at the size of the text:
// emoji, uploaded picture, library symbol or the kind's default – nothing
// while unknown or when the reader may not read the target.
export function MentionIcon({ href }: { href: string }) {
  const name = useSyncExternalStore(subscribeLinkTargets, () => linkIconFor(href), () => null);
  if (!name) return null;
  const type = iconType(name);
  return (
    <span className={type === "emoji" ? MENTION_EMOJI : MENTION_ICON} aria-hidden="true" data-link-icon={name}>
      <span className={MENTION_GLYPH}>
        {type === "emoji" ? (
          name
        ) : type === "image" ? (
          <img src={name} alt="" className={MENTION_IMAGE} />
        ) : (
          <PageIcon name={name} size={14} />
        )}
      </span>
    </span>
  );
}

function SpanView({ span }: { span: Span }) {
  // A library symbol (#1084): drawn at the size of the text around it.
  let node: ReactNode = span.icon ? (
    <span className={BOARD_INLINE_ICON} role="img" aria-label={span.text}>
      <LibraryIcon value={span.icon} size="1em" />
    </span>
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
  const mention = parseMention(span.href);
  if (mention?.kind === "person") return <span className={`${BOARD_MENTION} font-semibold`}>{node}</span>;
  if (mention) {
    const href = mentionHref(mention);
    return (
      <a className={PAGE_MENTION} href={href} data-wb-href={href} data-wb-mention="page">
        <MentionIcon href={href} />
        {node}
      </a>
    );
  }
  const element = parseElementLink(span.href);
  if (element && !element.pageId)
    return (
      <span className={BOARD_LINK} role="link" data-wb-item={element.itemId}>
        {node}
      </span>
    );
  return (
    <a className={BOARD_LINK} href={span.href} data-wb-href={span.href} target="_blank" rel="noopener noreferrer nofollow">
      {node}
    </a>
  );
}
// Vocabulary terms (#1799, modules/document-model/vocabulary.ts) are marked on the board as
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
          <p key={i} className={block.heading ? BOARD_HEADING : undefined}>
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
      <div className="wb-tags flex h-full items-center gap-1 overflow-hidden">
        {tags.map((tag) => {
          const [bg, fg] = tagColor(tag);
          return (
            <span
              key={tag}
              className="wb-tag max-w-full flex-none truncate rounded-control px-1.75 py-0.25 text-xs font-semibold leading-normal"
              style={{ background: bg, color: fg }}
            >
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
    <foreignObject x={item.w - size / 2} y={-size / 2} width={size} height={size} className="overflow-visible">
      {element && !element.pageId ? (
        <span className={BOARD_LINK_BADGE} role="link" data-wb-item={element.itemId} title={href}>
          <LinkSimple size={13} weight="bold" />
        </span>
      ) : (
        <a className={BOARD_LINK_BADGE} href={href} data-wb-href={href} target="_blank" rel="noopener noreferrer nofollow" title={href}>
          <LinkSimple size={13} weight="bold" />
        </a>
      )}
    </foreignObject>
  );
}

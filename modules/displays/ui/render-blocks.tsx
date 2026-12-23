"use client";
// The render models of docs/specs/displays.md §6 as elements: what the
// presenter's remote shows is what the display shows. Texts only, never
// HTML; pictures under the address the server named.
import type { ReactNode } from "react";
import type { Block, PaletteColor, Span } from "@/modules/displays/types";

function Spans({ spans }: { spans: Span[] }) {
  return spans.map((span, i) => {
    let node: ReactNode = span.text;
    if (span.code) node = <code>{node}</code>;
    if (span.strike) node = <s>{node}</s>;
    if (span.italic) node = <em>{node}</em>;
    if (span.bold) node = <strong>{node}</strong>;
    return (
      <span key={i} data-block-color={span.color}>
        {node}
      </span>
    );
  });
}
type ListBlock = Extract<Block, { type: "list" }>;
type Entry = { item: ListBlock["items"][number]; below: ListBlock["items"] };
// The flat list with depths as nested lists again.
function List({ items, ordered, start, depth = 0 }: { items: ListBlock["items"]; ordered: boolean; start?: number; depth?: number }) {
  const entries: Entry[] = [];
  for (const item of items) {
    const last = entries.at(-1);
    if (last && item.depth > depth) last.below.push(item);
    else entries.push({ item, below: [] });
  }
  const own = items[0]?.ordered ?? ordered;
  const boxes = items[0]?.checked !== undefined;
  const Tag = own && !boxes ? "ol" : "ul";
  return (
    <Tag className={boxes ? "display-tasks" : undefined} {...(Tag === "ol" && !!start && { start })}>
      {entries.map(({ item, below }, i) => (
        <li key={i} className={item.checked ? "done" : undefined}>
          <p>
            {item.checked !== undefined && <span aria-hidden="true">{item.checked ? "☑ " : "☐ "}</span>}
            <Spans spans={item.spans} />
          </p>
          {below.length > 0 && <List items={below} ordered={ordered} depth={below[0].depth} />}
        </li>
      ))}
    </Tag>
  );
}
const CALLOUT = { gray: "note", brown: "note", blue: "note", green: "tip", purple: "important", orange: "warning", yellow: "warning", red: "caution", pink: "caution" } satisfies Record<PaletteColor, string>;
const HEADING = { 1: "h1", 2: "h2", 3: "h3" } as const;

function BlockView({ block }: { block: Block }): ReactNode {
  switch (block.type) {
    case "heading": {
      const Tag = HEADING[block.level];
      return (
        <Tag>
          <Spans spans={block.spans} />
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p>
          <Spans spans={block.spans} />
        </p>
      );
    case "list":
      return <List items={block.items} ordered={block.ordered} start={block.start} depth={block.items[0]?.depth ?? 0} />;
    case "quote":
      return (
        <blockquote>
          <Blocks blocks={block.blocks} />
        </blockquote>
      );
    case "callout":
      return (
        <aside data-callout={CALLOUT[block.color]}>
          <Blocks blocks={block.blocks} />
        </aside>
      );
    case "code":
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    case "image":
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={`${block.imageUrl}?w=960`} width={block.width} height={block.height} alt={block.alt ?? ""} />;
    case "table":
      return (
        <table>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => {
                  const Cell = block.header && r === 0 ? "th" : "td";
                  return (
                    <Cell key={c}>
                      <Spans spans={cell} />
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "divider":
      return <hr />;
    case "unsupported":
      return <p className="muted">{block.label}</p>;
    default:
      return null;
  }
}
export function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((block, i) => <BlockView key={i} block={block} />);
}

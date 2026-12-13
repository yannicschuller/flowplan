"use client";
// AI answers as Markdown: headings, lists (also nested), bold, italic,
// code, quotes and links – rendered as React elements, never as HTML from
// the answer. Plain text goes through `renderText`, which turns citations
// like [1] into buttons (modules/ai/ui/ai-ask.tsx).
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Fragment, useState, type ReactNode } from "react";
import { Check, Copy } from "@phosphor-icons/react";
import { Marked, type Token, type MarkedToken } from "marked";
import { useT } from "@/modules/i18n/ui/i18n";

const marked = new Marked({ gfm: true, breaks: true });
const renderedTypes = new Set<string>([
  "strong", "em", "del", "codespan", "br", "link", "text", "escape", "space",
  "heading", "paragraph", "list", "blockquote", "code", "hr", "table",
] satisfies MarkedToken["type"][]);
const builtIn = (token: Token): token is MarkedToken => renderedTypes.has(token.type);

// Links: only to the web and to mail addresses.
const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : null);

type TextRenderer = (text: string, key: string) => ReactNode;

function inline(tokens: Token[] | undefined, renderText: TextRenderer, prefix: string): ReactNode[] {
  return (tokens || []).map((token, i) => {
    const key = `${prefix}.${i}`;
    if (!builtIn(token)) return <Fragment key={key}>{renderText(unescape(token.raw), key)}</Fragment>;
    switch (token.type) {
      case "strong":
        return <strong key={key}>{inline(token.tokens, renderText, key)}</strong>;
      case "em":
        return <em key={key}>{inline(token.tokens, renderText, key)}</em>;
      case "del":
        return <del key={key}>{inline(token.tokens, renderText, key)}</del>;
      case "codespan":
        return <code key={key}>{token.text}</code>;
      case "br":
        return <br key={key} />;
      case "link": {
        const link = token;
        const href = safeHref(link.href);
        const label = inline(link.tokens, renderText, key);
        return href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ) : (
          <Fragment key={key}>{label}</Fragment>
        );
      }
      case "text": {
        const text = token;
        return text.tokens?.length ? <Fragment key={key}>{inline(text.tokens, renderText, key)}</Fragment> : <Fragment key={key}>{renderText(unescape(text.text), key)}</Fragment>;
      }
      case "escape":
        return <Fragment key={key}>{renderText(token.text, key)}</Fragment>;
      default:
        // HTML and anything unknown: as the text it is.
        return <Fragment key={key}>{renderText(unescape(token.raw), key)}</Fragment>;
    }
  });
}

// marked escapes &, <, > … in text tokens; React escapes on its own.
const unescape = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[entity]!);

function blocks(tokens: Token[], renderText: TextRenderer, prefix: string): ReactNode[] {
  return tokens.map((token, i) => {
    const key = `${prefix}-${i}`;
    if (!builtIn(token)) return <p key={key}>{renderText(unescape(token.raw), key)}</p>;
    switch (token.type) {
      case "space":
        return null;
      case "heading": {
        const heading = token;
        const Tag = heading.depth <= 2 ? "h3" : heading.depth === 3 ? "h4" : "h5";
        return <Tag key={key}>{inline(heading.tokens, renderText, key)}</Tag>;
      }
      case "paragraph":
        return <p key={key}>{inline(token.tokens, renderText, key)}</p>;
      case "list": {
        const list = token;
        const items = list.items.map((item, j) => (
          <li key={`${key}.${j}`}>
            {item.task && <input type="checkbox" checked={!!item.checked} readOnly disabled aria-hidden="true" />}
            {blocks(item.tokens, renderText, `${key}.${j}`)}
          </li>
        ));
        return list.ordered ? (
          <ol key={key} start={list.start !== "" && list.start !== 1 ? list.start : undefined}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        );
      }
      case "blockquote":
        return <blockquote key={key}>{blocks(token.tokens, renderText, key)}</blockquote>;
      case "code":
        return <CodeBlock key={key} text={token.text} />;
      case "hr":
        return <hr key={key} />;
      case "table": {
        const table = token;
        return (
          <div key={key} className="ai-md-table mt-0 mx-0 mb-fixed-8 overflow-x-auto">
            <table>
              <thead>
                <tr>
                  {table.header.map((cell, j) => (
                    <th key={j}>{inline(cell.tokens, renderText, `${key}.h${j}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, j) => (
                      <td key={j}>{inline(cell.tokens, renderText, `${key}.${r}.${j}`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "text": {
        // Text directly in a list item ("tight" lists).
        const text = token;
        return <Fragment key={key}>{text.tokens?.length ? inline(text.tokens, renderText, key) : renderText(unescape(text.text), key)}</Fragment>;
      }
      default:
        return <p key={key}>{renderText(unescape(token.raw), key)}</p>;
    }
  });
}

// A code block with its own copy button (#171): answers often hold a text
// to take along – an issue, a command, a snippet – inside a code block.
function CodeBlock({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState<boolean | null>(null);
  useSubscription(() => {
    const timer = copied === null ? undefined : window.setTimeout(() => setCopied(null), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="ai-md-code relative">
      <pre>
        <code>{text}</code>
      </pre>
      <button
        type="button"
        className="icon-button ai-md-code-copy"
        aria-label={copied ? t("Kopiert", "Copied") : t("Code kopieren", "Copy code")}
        title={copied ? t("Kopiert", "Copied") : t("Code kopieren", "Copy code")}
        onClick={async () => setCopied(await copyToClipboard(text))}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
      {copied === false && <span role="alert">{t("Kopieren nicht möglich.", "Copying failed.")}</span>}
    </div>
  );
}

export function AiMarkdown({ text, renderText = (t) => t, after }: { text: string; renderText?: TextRenderer; after?: ReactNode }) {
  let tokens: Token[];
  try {
    tokens = marked.lexer(text);
  } catch {
    return (
      <div className="ai-md leading-prose">
        <p>
          {renderText(text, "raw")}
          {after}
        </p>
      </div>
    );
  }
  return (
    <div className="ai-md leading-prose">
      {blocks(tokens, renderText, "b")}
      {after}
    </div>
  );
}

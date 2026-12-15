"use client";
// A formatted notification message in the inbox (#330, modules/notifications/notify-text.ts):
// React elements, never HTML from the text. Links open in a new tab,
// mentions of current members are the app's person chips (the hover and
// click card of link-preview.tsx), others plain "@Name"; formulas show
// their LaTeX until KaTeX is loaded (modules/ui/math-render-lazy.ts) and are set
// then.
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { Fragment, useRef, type ReactNode } from "react";
import { parseNotify } from "@/modules/notifications/notify-text";
import { renderMathInto } from "@/modules/ui/math-render-lazy";

function Formula({ expression }: { expression: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutSync(() => {
    if (ref.current) renderMathInto(ref.current, expression, true);
  }, [expression]);
  // KaTeX scales superscripts to 70% of 1.21em. The phone's 18px role keeps them above 14px.
  return (
    <span ref={ref} className="math-inline max-phone:pointer-coarse:text-lg" data-math={expression} role="math" aria-label={expression}>
      {expression}
    </span>
  );
}

function lines(text: string, key: string): ReactNode {
  if (!text.includes("\n")) return text;
  return text.split("\n").map((part, i) => (
    <Fragment key={`${key}-${i}`}>
      {i > 0 && <br />}
      {part}
    </Fragment>
  ));
}

export function NotificationText({ value, members }: { value: string; members: { id: string; name: string }[] }) {
  const runs = parseNotify(value);
  const names = new Map(members.map((m) => [m.id.toLowerCase(), m.name]));
  const out: ReactNode[] = [];
  for (let i = 0; i < runs.length; ) {
    const href = runs[i].href;
    let j = i;
    const parts: ReactNode[] = [];
    while (j < runs.length && runs[j].href === href && (href || j === i)) {
      const run = runs[j];
      const k = `r${j}`;
      let node: ReactNode;
      if (run.math) node = <Formula expression={run.text} />;
      else if (run.mention && names.has(run.mention))
        node = (
          <span className="mention" data-mention={run.mention}>
            @{names.get(run.mention)}
          </span>
        );
      else node = run.code ? <code>{run.text}</code> : lines(run.text, k);
      if (run.strike) node = <s>{node}</s>;
      if (run.underline) node = <u>{node}</u>;
      if (run.italic) node = <em>{node}</em>;
      if (run.bold) node = <strong>{node}</strong>;
      parts.push(<Fragment key={k}>{node}</Fragment>);
      j++;
    }
    out.push(
      href ? (
        <a key={`a${i}`} href={href} target="_blank" rel="noopener noreferrer">
          {parts}
        </a>
      ) : (
        <Fragment key={`t${i}`}>{parts}</Fragment>
      ),
    );
    i = j;
  }
  // `notification-text` stays for the rule it shares with the small editor (mentions wrap, app/globals.css).
  return <span className="inline-text notification-text [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_.math-inline]:py-0 [&_.math-inline]:px-0.5">{out}</span>;
}

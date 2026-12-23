"use client";
// The code field of the Flowlet editor (#1318): a plain textarea over the
// same text highlighted by the app's Shiki (modules/document-model/code-highlight.ts), with
// line numbers. Tab indents; Escape and then Tab leaves the field, so the
// keyboard is never caught in it.
import { useEffect, useMemo, useRef, useState } from "react";
import { highlightTokens, isLanguageReady, loadLanguage } from "@/modules/document-model/code-highlight";

export const CODE_FIELD = "flowlet-code-input";
const LANGUAGE: Record<string, string> = { html: "html", htm: "html", js: "javascript", mjs: "javascript", css: "css", json: "json", map: "json", svg: "xml", md: "markdown" };

export function FlowletCodeField({ path, value, onChange, label, hint, readOnly }: { path: string; value: string; onChange: (value: string) => void; label: string; hint: string; readOnly?: boolean }) {
  const language = LANGUAGE[path.split(".").pop()?.toLowerCase() || ""] || "";
  const [loaded, setLoaded] = useState("");
  const leaving = useRef(false);
  useEffect(() => {
    if (!language || isLanguageReady(language)) return;
    let gone = false;
    void loadLanguage(language).then(() => !gone && setLoaded(language));
    return () => {
      gone = true;
    };
  }, [language]);
  const parts = useMemo(() => {
    void loaded;
    const out: { text: string; className?: string }[] = [];
    let at = 0;
    for (const token of highlightTokens(language, value) || []) {
      if (token.from < at) continue;
      if (token.from > at) out.push({ text: value.slice(at, token.from) });
      out.push({ text: value.slice(token.from, token.to), className: token.className });
      at = token.to;
    }
    out.push({ text: value.slice(at) });
    return out;
  }, [language, value, loaded]);
  const lines = useMemo(() => Array.from({ length: value.split("\n").length }, (_, i) => i + 1).join("\n"), [value]);
  return (
    <div className="flowlet-code">
      <pre className="flowlet-code-lines" aria-hidden>
        {lines}
      </pre>
      <div className="flowlet-code-text">
        <pre aria-hidden>
          {parts.map((part, i) => (part.className ? <span key={i} className={part.className}>{part.text}</span> : part.text))}
          {"\n"}
        </pre>
        <textarea
          key={path}
          className={CODE_FIELD}
          aria-label={label}
          title={hint}
          value={value}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => (leaving.current = false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") leaving.current = true;
            else if (e.key === "Tab" && !e.shiftKey && !readOnly && !e.metaKey && !e.ctrlKey && !e.altKey && !leaving.current) {
              e.preventDefault();
              // As typed: the browser's own undo keeps it.
              document.execCommand("insertText", false, "  ");
            } else if (e.key !== "Tab" && e.key !== "Shift") leaving.current = false;
          }}
        />
      </div>
    </div>
  );
}

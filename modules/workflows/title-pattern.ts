// "KI: Titel erzeugen" (ai.title, #845): the pattern a generated title is
// put into, and what counts as a default title that may be replaced.
// Client-safe: the editor's check (modules/workflows/graph.ts), the server's
// check (modules/workflows/validate.ts) and the node (modules/workflows/nodes/ai.ts)
// use the same rules.
//
// A pattern is text with
//   …  (or ...)   the generated part – exactly once;
//   {Property}    the value of a property of the target record, by name;
//   {{…}}         a workflow placeholder, as everywhere.
// "[{Kategorie}] …" makes "[Bug] Login fails after the update".
import { isConfigText } from "./node-schema";
import { looksLikeFileName } from "@/modules/document-model/title-hint";

export type PatternPart = { kind: "text"; text: string } | { kind: "slot" } | { kind: "field"; name: string } | { kind: "placeholder"; text: string };
export type PatternProblem = { code: "title_pattern_slot" | "title_pattern_syntax" | "title_pattern_page" | "title_pattern_field"; params?: Record<string, string> };

type ParsedTitlePattern = { parts: PatternPart[]; error: PatternProblem | null };

const TOKEN = /\{\{[\s\S]*?\}\}|\{([^{}\n]{1,100})\}|…|\.\.\./g;

// The pattern in parts; braces that open or close nothing are a syntax error.
export function parseTitlePattern(pattern: string): ParsedTitlePattern {
  const parts: PatternPart[] = [];
  let at = 0;
  let error: PatternProblem | null = null;
  const text = (s: string) => {
    if (!s) return;
    if (/[{}]/.test(s)) error ??= { code: "title_pattern_syntax" };
    const last = parts.at(-1);
    if (last?.kind === "text") last.text += s;
    else parts.push({ kind: "text", text: s });
  };
  for (const m of pattern.matchAll(TOKEN)) {
    text(pattern.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[0].startsWith("{{")) parts.push({ kind: "placeholder", text: m[0] });
    else if (m[1] !== undefined) {
      const name = m[1].trim();
      if (!name) error ??= { code: "title_pattern_syntax" };
      else parts.push({ kind: "field", name });
    } else parts.push({ kind: "slot" });
  }
  text(pattern.slice(at));
  return { parts, error };
}

// The problems of a pattern for a target: one "…", properties only on a
// record, and – when the record's properties are known – only names of
// them. An empty pattern is fine (the title is the generated part alone).
export function titlePatternProblems(pattern: string, target: "record" | "page", fieldNames?: string[] | null): PatternProblem[] {
  if (!pattern.trim()) return [];
  const { parts, error } = parseTitlePattern(pattern);
  const out: PatternProblem[] = error ? [error] : [];
  if (parts.filter((p) => p.kind === "slot").length !== 1) out.push({ code: "title_pattern_slot" });
  const fields = parts.filter((p): p is { kind: "field"; name: string } => p.kind === "field");
  if (fields.length && target === "page") out.push({ code: "title_pattern_page" });
  else if (fieldNames)
    for (const f of fields) if (!fieldByName(fieldNames, f.name)) out.push({ code: "title_pattern_field", params: { field: f.name } });
  return out;
}
// A property by its name, case and spaces at the ends aside.
export function fieldByName<T extends string | { name: string }>(fields: T[], name: string): T | undefined {
  const key = name.trim().toLocaleLowerCase();
  return fields.find((f) => (isConfigText(f) ? f : f.name).trim().toLocaleLowerCase() === key);
}

// The title from a pattern: the fixed parts filled in, the generated part
// at "…". `room` is how many characters the generated part may have.
export function fillTitlePattern(parts: PatternPart[], values: { field: (name: string) => string; placeholder: (text: string) => string }) {
  const pieces = parts.map((p) => (p.kind === "text" ? p.text : p.kind === "field" ? values.field(p.name) : p.kind === "placeholder" ? values.placeholder(p.text) : null));
  const slot = pieces.indexOf(null);
  const clean = (s: string) => Array.from(s, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? " " : ch;
  }).join("");
  const before = clean(pieces.slice(0, slot < 0 ? pieces.length : slot).join("")),
    after = clean(slot < 0 ? "" : pieces.slice(slot + 1).join(""));
  return { before, after, put: (generated: string) => `${before}${generated}${after}`.replace(/\s+/g, " ").trim() };
}

// Placeholders of new pages and records in the interface languages – with
// a counter ("Neuer Eintrag 2") – next to what title-hint.ts counts as a
// file name or placeholder ("Ohne Titel", "Untitled", "IMG_1234",
// "Scan 2026-12-02.pdf", only a date).
const RECORD_PLACEHOLDER = /^(?:eintrag|neuer eintrag|record|new record|entry|new entry|nouvel enregistrement|enregistrement|nowy wpis|wpis|novo registro|registro|новая запись|запись|新记录|记录)(?:\s*[([]?\d{1,4}[)\]]?)?$/i;
const counted = (name: string) => new RegExp(`^${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s*[(\\[]?\\d{1,4}[)\\]]?)?$`, "i");

// Whether a title is a default one, which "only if empty or a default
// title" replaces: empty, a placeholder or a file name (looksLikeFileName,
// #805), a record placeholder, or the default value of the database's
// title property (its default name pattern, #411), with or without a counter.
export function isDefaultTitle(title: string, options: { databaseDefault?: string | null } = {}): boolean {
  const text = title.trim();
  if (!text || looksLikeFileName(text) || RECORD_PLACEHOLDER.test(text)) return true;
  const fallback = options.databaseDefault?.trim();
  return !!fallback && counted(fallback).test(text);
}

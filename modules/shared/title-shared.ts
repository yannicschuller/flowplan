// "Titel mit KI vorschlagen" (#805): the pieces both sides need – the
// limits, and how a model's answer becomes clean titles (the server's
// answer in modules/ai/titles.ts, the on-device answer in the popover,
// modules/ai/ui/ai-title-suggest.tsx).
//
// Safe for the browser: no server imports.

import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";

export const TITLE_LIMITS = {
  // Characters of a title.
  title: 80,
  // Titles proposed.
  count: 3,
  // Characters of the page (document and the text of its files) in the prompt.
  content: 8_000,
  // Of that, for the device's small context.
  deviceContent: 3_000,
  // The answer.
  maxTokens: 200,
} as const;

// One title as it may go on the page: one line, no quotes, no Markdown, no
// list marker or "Titel:" in front, no period at the end, at most `max`
// characters (TITLE_LIMITS.title unless the workflow node "KI: Titel
// erzeugen" asks for another length; cut at a word).
export function cleanTitle(raw: JsonValue | undefined, max: number = TITLE_LIMITS.title): string {
  const title = z.string().safeParse(raw);
  if (!title.success) return "";
  let text = title.data
    // Control and direction characters.
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  text = text
    .replace(/^(?:[-*•]\s+|\d{1,2}[.)]\s+|#{1,6}\s+)/, "")
    .replace(/^(?:titel|title|titre|tytuł|título|заголовок|标题)\s*\d?\s*[:：]\s*/i, "")
    .replace(/[*_`]{1,3}([^*_`]+)[*_`]{1,3}/g, "$1")
    .replace(/["“”„‟«»‹›]/g, "")
    .replace(/^['‘’‚]+|['‘’‚]+$/g, "")
    .trim();
  // No period or other closing punctuation at the end ("…" stays).
  text = text.replace(/[\s.。,，;；:：!！]+$/u, "").trim();
  if (text.length > max) {
    const cut = text.slice(0, max + 1);
    const space = cut.lastIndexOf(" ");
    text = (space > max / 2 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s.,;:–-]+$/u, "").trim();
  }
  return text;
}

// The model's answer – {"titles": […]} as asked, or plain lines when a
// model ignores that – as up to TITLE_LIMITS.count different, clean titles,
// none equal to the current one, each at most `max` characters.
export function parseTitles(answer: z.JSONType | undefined, current = "", max: number = TITLE_LIMITS.title): string[] {
  let list: JsonValue[] = [];
  const text = z.string().safeParse(answer).data;
  const json = text === undefined ? answer : extractJsonSafe(text);
  const titled = z.object({ titles: z.array(z.custom<JsonValue>()) }).safeParse(json).data;
  if (Array.isArray(json)) list = json;
  else if (titled) list = titled.titles;
  else if (text !== undefined) list = text.replace(/^```[\w-]*\n?|```$/g, "").split("\n");
  const seen = new Set([current.trim().toLocaleLowerCase()]);
  const titles: string[] = [];
  for (const item of list) {
    const entry = storedObject.safeParse(item);
    const title = cleanTitle(entry.success ? entry.data.title : item, max);
    const key = title.toLocaleLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length >= TITLE_LIMITS.count) break;
  }
  return titles;
}
// The JSON object (or array) in an answer, also inside a code fence or
// with text around it; null when there is none.
function extractJsonSafe(text: string): z.JSONType {
  for (const [open, close] of [["{", "}"], ["[", "]"]]) {
    const start = text.indexOf(open),
      end = text.lastIndexOf(close);
    if (start < 0 || end <= start) continue;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {}
  }
  return null;
}

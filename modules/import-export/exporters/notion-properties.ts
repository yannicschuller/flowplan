// Flowplan database properties and cells as Notion's, for the export to
// Notion (modules/import-export/exporters/notion-export.ts) – the reverse of
// modules/import-export/importers/notion-props.ts, so that what goes to
// Notion comes back through the Notion import with the same types:
//
// - the first property → title; text, aliases, checklist → text;
//   number, progress → number; select → select; multi-select →
//   multi-select; date → date (with time when the value has one);
//   checkbox, URL, e-mail, phone → their own; files → files;
//   relation → relation (added once every database exists).
// - created and edited time → a date (Notion sets its own timestamps to
//   the moment of the export, they cannot be written).
// - person, created by, edited by, id, sprint, time → text: the archive
//   has no names or e-mail addresses that would find Notion's people.
// - formula and rollup → left out; Notion's formula language is another,
//   and the values are computed on the fly. The report names them with the
//   expression so they can be made again by hand.
import { toPlain } from "@/modules/shared/inline-markdown";
import { MAX_TEXT, notionColor, type NotionExportNote, type NotionFile, type RichText } from "./notion-blocks";
import type { Field } from "@/modules/shared/types";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";

type Json = Record<string, JsonValue | undefined>;

export type PropertyContext = {
  file: (src: string) => NotionFile | null;
  // The Notion page of a record of any exported database.
  record: (rowId: string) => string | null;
  note: (kind: NotionExportNote, detail: string) => void;
};

// Notion's option names may not hold a comma (and are at most 100 characters).
export const optionName = (value: string) => value.replaceAll(",", " ").replace(/\s+/g, " ").trim().slice(0, 100);
const text = (value: string): RichText[] =>
  value ? Array.from({ length: Math.ceil(value.length / MAX_TEXT) }, (_, i) => ({ type: "text" as const, text: { content: value.slice(i * MAX_TEXT, (i + 1) * MAX_TEXT) } })).slice(0, 100) : [];
const list = (value: JsonValue | undefined): string[] =>
  (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map((v) => String(v)).filter(Boolean);
const textOf = (value: JsonValue | undefined): string => {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(", ");
  const item = storedObject.safeParse(value);
  if (item.success) {
    // Checklists: [{ text, done }].
    const label = z.string().safeParse(item.data.text);
    if (label.success) return `${item.data.done ? "☑" : "☐"} ${label.data}`;
    return JSON.stringify(value);
  }
  return toPlain(String(value));
};

// What becomes of a property in Notion: "skip" leaves it out, "relation"
// waits for the second pass.
export type PropertyPlan =
  | { kind: "title" }
  | { kind: "skip"; reason: string }
  | { kind: "relation"; target: string }
  | { kind: "plain"; schema: Json };

export function propertyPlan(field: Field, first: boolean): PropertyPlan {
  if (first) return { kind: "title" };
  const options = (values: string[] | undefined) => ({
    options: [...new Map((values || []).map((v) => [optionName(v), v])).entries()]
      .filter(([name]) => name)
      .slice(0, 100)
      .map(([name, original]) => {
        const color = notionColor(field.optionColors?.[original]);
        return color ? { name, color } : { name };
      }),
  });
  switch (field.type) {
    case "text":
    case "aliases":
    case "checklist":
    case "person":
    case "created_by":
    case "updated_by":
    case "id":
    case "sprint":
    case "time":
      return { kind: "plain", schema: { rich_text: {} } };
    case "number":
    case "progress":
      return { kind: "plain", schema: { number: { format: numberFormat(field.format) } } };
    case "select":
      return { kind: "plain", schema: { select: options(field.options) } };
    case "multiselect":
      return { kind: "plain", schema: { multi_select: options(field.options) } };
    case "date":
    case "created_at":
    case "updated_at":
      return { kind: "plain", schema: { date: {} } };
    case "checkbox":
      return { kind: "plain", schema: { checkbox: {} } };
    case "url":
      return { kind: "plain", schema: { url: {} } };
    case "email":
      return { kind: "plain", schema: { email: {} } };
    case "phone":
      return { kind: "plain", schema: { phone_number: {} } };
    case "files":
      return { kind: "plain", schema: { files: {} } };
    case "relation":
      return field.relationPage ? { kind: "relation", target: field.relationPage } : { kind: "skip", reason: "relation without a database" };
    case "formula":
      return { kind: "skip", reason: `formula: ${field.formula || ""}` };
    case "rollup":
      return { kind: "skip", reason: `rollup: ${field.aggregate || ""}` };
    default:
      return { kind: "skip", reason: String(field.type) };
  }
}

// Notion's number formats for Flowplan's (currencies and percent; the rest plain).
function numberFormat(format: string | undefined) {
  const known = {
    percent: "percent",
    eur: "euro",
    euro: "euro",
    usd: "dollar",
    dollar: "dollar",
    gbp: "pound",
    pound: "pound",
    jpy: "yen",
    yen: "yen",
    chf: "franc",
    vnd: "number_with_commas",
  };
  const isKnown = (key: string): key is keyof typeof known => Object.hasOwn(known, key);
  const key = format?.toLowerCase() ?? "";
  return isKnown(key) ? known[key] : "number";
}

// Notion wants a date or an ISO date-time with an offset; a local time
// without one is taken as it reads.
function dateValue(raw: JsonValue | undefined) {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}/).safeParse(raw);
  if (!day.success) return null;
  const value = day.data;
  // SQLite timestamps of created/edited time: "YYYY-MM-DD HH:MM:SS" in UTC.
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  return { date: { start: iso } };
}

// A record's cell as Notion's property value; undefined: leave it empty.
export function propertyValue(field: Field, value: JsonValue | undefined, ctx: PropertyContext, first = false): Json | undefined {
  if (first) return { title: text(textOf(value)) };
  switch (field.type) {
    case "text":
    case "aliases":
    case "checklist":
    case "person":
    case "created_by":
    case "updated_by":
    case "id":
    case "sprint":
    case "time": {
      const plain = textOf(value);
      return plain ? { rich_text: text(plain) } : undefined;
    }
    case "number":
    case "progress": {
      const number = z.number().safeParse(value).data ?? Number(z.string().trim().min(1).safeParse(value).data);
      return Number.isFinite(number) ? { number } : undefined;
    }
    case "select": {
      const name = list(value)[0];
      return name ? { select: { name: optionName(name) } } : undefined;
    }
    case "multiselect": {
      const names = [...new Set(list(value).map(optionName).filter(Boolean))];
      return names.length ? { multi_select: names.map((name) => ({ name })) } : undefined;
    }
    case "date":
    case "created_at":
    case "updated_at": {
      const date = dateValue(value);
      if (!date && value) ctx.note("value", `${field.name}: ${String(value).slice(0, 50)}`);
      return date || undefined;
    }
    case "checkbox":
      return { checkbox: value === true || value === 1 || value === "true" };
    case "url":
    case "email":
    case "phone": {
      const plain = textOf(value);
      if (!plain) return undefined;
      return field.type === "url" ? { url: plain } : field.type === "email" ? { email: plain } : { phone_number: plain };
    }
    case "files": {
      const files = list(value)
        .map((src) => {
          const file = ctx.file(src);
          if (!file) ctx.note("file", src.slice(0, 200));
          return file ? { name: fileName(src), ...file } : null;
        })
        .filter((f): f is NonNullable<typeof f> => !!f);
      return files.length ? { files } : undefined;
    }
    default:
      return undefined;
  }
}

// A relation cell as Notion's relation (the second pass, once every record
// has its Notion page).
export function relationValue(value: JsonValue | undefined, ctx: PropertyContext) {
  const ids = list(value)
    .map((rowId) => {
      const page = ctx.record(rowId);
      if (!page) ctx.note("value", `relation: ${rowId}`);
      return page;
    })
    .filter((id): id is string => !!id);
  // Notion takes at most 100 related pages per request.
  return { relation: ids.slice(0, 100).map((id) => ({ id })) };
}

const fileName = (src: string) => {
  const last = src.split(/[?#]/)[0].split("/").pop() || "file";
  try {
    return decodeURIComponent(last).slice(0, 100) || "file";
  } catch {
    return last.slice(0, 100);
  }
};

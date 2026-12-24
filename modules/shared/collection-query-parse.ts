// The parser of the search language of the search and of collections
// (issue #86): a query as a tree, with its errors. Cut out of
// modules/database-model/collection-query.ts, which re-exports these names and
// holds the rest of the language (writing back, the builder, date ranges):
// here, pure and in shared, because the query directive of the editor's
// Markdown (modules/document-model/query-block-directive.ts) checks a query with
// it and document-model must not import database-model.
import { isOneOf } from "@/modules/shared/is-one-of";

export type CondType = "text" | "title" | "tag" | "prop" | "creator" | "editor" | "created" | "updated" | "type" | "in";
export type Cond = {
  type: CondType;
  value: string;
  // prop: the property's name.
  name?: string;
  // prop: the value was written in quotes and that changes its meaning
  // (`Name:""` is empty, `Name:"*"` the text *). text: several words in
  // quotes, an exact expression; without quotes every word must occur, in
  // any order (#1608).
  quoted?: boolean;
  not?: boolean;
};
export type Group = { type: "and" | "or"; items: QueryNode[]; not?: boolean };
export type QueryNode = Cond | Group;
export type ParsedQuery = { node: QueryNode | null; errors: string[] };

export const isGroup = (node: QueryNode): node is Group => node.type === "and" || node.type === "or";

// Key → condition; the first spelling is the one written back.
const KEYS = {
  created_by: "creator",
  creator: "creator",
  updated_by: "editor",
  editor: "editor",
  created: "created",
  updated: "updated",
  type: "type",
  in: "in",
  title: "title",
} satisfies Record<string, Exclude<CondType, "text" | "tag" | "prop">>;
export const KEY_OF = { creator: "created_by", editor: "updated_by", created: "created", updated: "updated", type: "type", in: "in", title: "title" } satisfies Record<string, string>;
export const isReservedKey = (name: string) => Object.hasOwn(KEYS, name.toLowerCase());

export const ITEM_TYPES = ["document", "database", "whiteboard", "record", "notebook", "journal", "dashboard", "folder"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
// Other spellings of type: values.
const TYPE_ALIASES = { row: "record", records: "record", page: "document", doc: "document", documents: "document", board: "whiteboard", folders: "folder" } satisfies Record<string, ItemType>;
export function queryLookup<T>(entries: Readonly<Record<string, T>>, key: string): T | undefined {
  return entries[key];
}
export const itemTypeOf = (value: string): ItemType | null => {
  const v = value.trim().toLowerCase();
  return isOneOf(ITEM_TYPES, v) ? v : (queryLookup(TYPE_ALIASES, v) ?? null);
};

// ---- Tokens ----

type Token =
  | { k: "(" | ")" | "or" | "and" | "not" }
  // A term; `word` marks a bare word (joins its neighbours into one text).
  | { k: "term"; node: QueryNode; word?: boolean };

export const KEY = /^([\p{L}\p{N}_][\p{L}\p{N}_.-]*):/u;

function keyNode(key: string, keyQuoted: boolean, value: string, valueQuoted: boolean): QueryNode | null {
  // `key:a|b` is either of them.
  if (!valueQuoted && value.includes("|")) {
    const parts = value.split("|").filter(Boolean);
    if (parts.length > 1) {
      const items = parts.map((part) => keyNode(key, keyQuoted, part, false)).filter((n): n is QueryNode => !!n);
      return items.length > 1 ? { type: "or", items } : (items[0] ?? null);
    }
    value = parts[0] ?? "";
  }
  const reserved = !keyQuoted ? queryLookup(KEYS, key.toLowerCase()) : undefined;
  if (reserved) {
    const v = value.trim();
    if (!v) return null;
    return { type: reserved, value: reserved === "type" ? v.toLowerCase() : v };
  }
  const meaningful = valueQuoted && (value === "" || value === "*" || value === "-");
  return { type: "prop", name: key, value, ...(meaningful && { quoted: true }) };
}

function tokenize(input: string): Token[] {
  const s = input.replace(/[^\u0020-\uffff]/g, " ").slice(0, 2000);
  const out: Token[] = [];
  const quoted = (from: number) => {
    // From an opening quote: the text up to the closing one (or the end).
    const end = s.indexOf('"', from + 1);
    return end < 0 ? { text: s.slice(from + 1), next: s.length } : { text: s.slice(from + 1, end), next: end + 1 };
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "(" || c === ")") {
      out.push({ k: c });
      i++;
      continue;
    }
    if (c === "|") {
      while (s[i] === "|") i++;
      out.push({ k: "or" });
      continue;
    }
    const next = s[i + 1];
    if (c === "-" && next !== undefined && !/[\s\d)|-]/.test(next)) {
      out.push({ k: "not" });
      i++;
      continue;
    }
    if (c === "#") {
      if (next === '"') {
        const q = quoted(i + 1);
        i = q.next;
        const name = q.text.trim().slice(0, 200);
        if (name) out.push({ k: "term", node: { type: "tag", value: name } });
        continue;
      }
      let j = i + 1;
      while (j < s.length && !/[\s"#()|]/.test(s[j])) j++;
      // A trailing comma or full stop belongs to the sentence.
      const name = s.slice(i + 1, j).replace(/[.,;:!?]+$/, "");
      i = j;
      out.push({ k: "term", node: name ? { type: "tag", value: name } : { type: "text", value: "#" }, word: !name });
      continue;
    }
    if (c === '"') {
      const q = quoted(i);
      i = q.next;
      if (s[i] === ":") {
        // "Long name":value
        i++;
        let value: string, valueQuoted = false;
        if (s[i] === '"') {
          const v = quoted(i);
          value = v.text;
          valueQuoted = true;
          i = v.next;
        } else {
          let j = i;
          while (j < s.length && !/[\s()]/.test(s[j])) j++;
          value = s.slice(i, j);
          i = j;
        }
        const node = q.text.trim() ? keyNode(q.text.trim(), true, value, valueQuoted) : null;
        if (node) out.push({ k: "term", node });
        continue;
      }
      const text = q.text.replace(/\s+/g, " ").trim();
      if (text) out.push({ k: "term", node: { type: "text", value: text, ...(text.includes(" ") && { quoted: true }) } });
      continue;
    }
    const key = KEY.exec(s.slice(i));
    if (key) {
      i += key[0].length;
      let value: string, valueQuoted = false;
      if (s[i] === '"') {
        const v = quoted(i);
        value = v.text;
        valueQuoted = true;
        i = v.next;
      } else {
        let j = i;
        while (j < s.length && !/[\s()]/.test(s[j])) j++;
        value = s.slice(i, j);
        i = j;
      }
      const node = keyNode(key[1], false, value, valueQuoted);
      if (node) out.push({ k: "term", node });
      continue;
    }
    let j = i;
    while (j < s.length && !/[\s()|"]/.test(s[j])) j++;
    if (j === i) j = i + 1;
    const word = s.slice(i, j);
    i = j;
    if (word === "OR") out.push({ k: "or" });
    else if (word === "AND") out.push({ k: "and" });
    else if (word === "NOT") out.push({ k: "not" });
    else out.push({ k: "term", node: { type: "text", value: word }, word: true });
  }
  return out;
}

// ---- Parsing ----

const negate = (node: QueryNode): QueryNode => ({ ...node, not: !node.not || undefined });

// Groups of one become their item; a group in a group of the same kind
// (without NOT) is merged into it.
export function simplify(node: QueryNode): QueryNode {
  if (!isGroup(node)) {
    const out = { ...node };
    if (!out.not) delete out.not;
    return out;
  }
  const items = node.items.map(simplify).flatMap((item) => (isGroup(item) && item.type === node.type && !item.not ? item.items : [item]));
  if (items.length === 1) return node.not ? negate(items[0]) : items[0];
  return node.not ? { type: node.type, items, not: true } : { type: node.type, items };
}

export function parseQuery(input: string): ParsedQuery {
  const tokens = tokenize(input);
  const errors: string[] = [];
  let at = 0;
  const peek = () => tokens[at];
  function unary(): QueryNode | null {
    const t = peek();
    if (!t) return null;
    if (t.k === "not") {
      at++;
      const inner = unary();
      if (!inner) {
        errors.push("not");
        return null;
      }
      return negate(inner);
    }
    if (t.k === "(") {
      at++;
      const inner = or();
      if (peek()?.k === ")") at++;
      else errors.push("close");
      if (!inner) errors.push("empty");
      return inner;
    }
    if (t.k === "term") {
      at++;
      return t.node;
    }
    return null;
  }
  function and(): QueryNode | null {
    const items: QueryNode[] = [];
    // Bare words directly after each other form one text (all of them must
    // occur, in any order).
    let lastWord: Cond | null = null;
    while (at < tokens.length) {
      const t = peek();
      if (t.k === ")" || t.k === "or") break;
      if (t.k === "and") {
        at++;
        if (!items.length) errors.push("and");
        lastWord = null;
        continue;
      }
      const word = t.k === "term" && !!t.word;
      const node = unary();
      if (!node) {
        // Only a stray operator gets here; skip it.
        if (at < tokens.length && peek() === t) at++;
        continue;
      }
      if (word && lastWord && node.type === "text" && !node.not) {
        lastWord.value += ` ${node.value}`;
        continue;
      }
      items.push(node);
      lastWord = word && node.type === "text" && !node.not ? node : null;
    }
    if (!items.length) return null;
    return items.length === 1 ? items[0] : { type: "and", items };
  }
  function or(): QueryNode | null {
    const items: QueryNode[] = [];
    const first = and();
    if (first) items.push(first);
    while (peek()?.k === "or") {
      at++;
      const next = and();
      if (next) items.push(next);
      else errors.push("or");
    }
    if (!items.length) return null;
    return items.length === 1 ? items[0] : { type: "or", items };
  }
  const parts: QueryNode[] = [];
  while (at < tokens.length) {
    const node = or();
    if (node) parts.push(node);
    if (peek()?.k === ")") {
      errors.push("open");
      at++;
    }
  }
  const node = parts.length ? simplify(parts.length === 1 ? parts[0] : { type: "and", items: parts }) : null;
  // Copies, so the words joined above never change the tokens' nodes.
  const copy: QueryNode | null = node ? JSON.parse(JSON.stringify(node)) : null;
  return { node: copy, errors: [...new Set(errors)] };
}

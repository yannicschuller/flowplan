// Reading SQL text without parsing it: where strings, quoted names and
// comments are, and the items of a parenthesised list. For the SQLite
// bridge of the query builder (orm.ts) and the notification hook (db.ts).
//
// One scanner, PostgreSQL's lexical rules (the SQL is PostgreSQL's; SQLite
// only sees what the bridge translates): '…' with '' inside, E'…' with
// backslash escapes, "…" names with "" inside, $$…$$ and $tag$…$tag$,
// `--` to the end of the line and /* */ that nests. An unterminated one
// runs to the end of the text.

// Where the text that is not SQL starting at `i` ends (the index after
// it), or `i` when SQL starts there.
function skip(sql: string, i: number): number {
  const c = sql[i];
  if (c === "'") return quoted(sql, i, "'", sql[i - 1] !== undefined && /[eE]/.test(sql[i - 1]) && !word(sql[i - 2]));
  if (c === '"') return quoted(sql, i, '"', false);
  if (c === "-" && sql[i + 1] === "-") {
    const end = sql.indexOf("\n", i);
    return end < 0 ? sql.length : end;
  }
  if (c === "/" && sql[i + 1] === "*") return blockComment(sql, i);
  if (c === "$" && !word(sql[i - 1])) {
    const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(sql.slice(i, i + 64));
    if (tag) {
      const end = sql.indexOf(tag[0], i + tag[0].length);
      return end < 0 ? sql.length : end + tag[0].length;
    }
  }
  return i;
}

// A letter, digit, _ or $ — part of a name (a$b$ is a name, not a tag).
function word(c: string | undefined) {
  return c !== undefined && /[\w$\u0080-\uffff]/.test(c);
}

function quoted(sql: string, start: number, quote: string, escapes: boolean): number {
  for (let i = start + 1; i < sql.length; i++) {
    if (escapes && sql[i] === "\\") {
      i++;
      continue;
    }
    if (sql[i] !== quote) continue;
    if (sql[i + 1] === quote) {
      i++;
      continue;
    }
    return i + 1;
  }
  return sql.length;
}

function blockComment(sql: string, start: number): number {
  let depth = 0;
  for (let i = start; i < sql.length; i++) {
    if (sql[i] === "/" && sql[i + 1] === "*") {
      depth++;
      i++;
    } else if (sql[i] === "*" && sql[i + 1] === "/") {
      i++;
      if (--depth === 0) return i + 1;
    }
  }
  return sql.length;
}

// The SQL with what is not SQL blanked out, at the same offsets: the
// content of strings and quoted names becomes "_" (their quotes, the E of
// an E-string and the $tag$ delimiters stay), a comment becomes spaces.
// Scanners read this, cut the original.
export function code(sql: string): string {
  let out = "";
  for (let i = 0; i < sql.length; ) {
    const end = skip(sql, i);
    if (end === i) {
      out += sql[i++];
      continue;
    }
    const c = sql[i];
    if (c === "-" || c === "/") out += " ".repeat(end - i);
    else {
      const open = c === "$" ? sql.slice(i, sql.indexOf("$", i + 1) + 1) : c;
      const closed = sql.endsWith(open, end) && end - i >= open.length * 2;
      const close = closed ? open : "";
      out += open + "_".repeat(end - i - open.length - close.length) + close;
    }
    i = end;
  }
  return out;
}

// The index of the next character at or after `i` that is SQL: past
// whitespace and comments (the length of the text when there is none).
export function next(sql: string, i: number): number {
  while (i < sql.length) {
    if (/\s/.test(sql[i])) i++;
    else if (sql[i] === "-" || sql[i] === "/") {
      const end = skip(sql, i);
      if (end === i) return i;
      i = end;
    } else return i;
  }
  return i;
}

// The comma-separated items of the parenthesised list at `start`, and
// where it ends (the index of its closing parenthesis). An item is cut
// from the original text without the whitespace and comments around it.
export function tuple(sql: string, start: number) {
  if (sql[start] !== "(") throw new Error(`Expected "(" at ${start}: ${sql.slice(0, 200)}`);
  const scanned = code(sql);
  const items: string[] = [];
  const item = (from: number, to: number) => {
    const lead = scanned.slice(from, to).search(/\S/);
    const trail = scanned.slice(from, to).trimEnd().length;
    return lead < 0 ? "" : sql.slice(from + lead, from + trail);
  };
  let depth = 0;
  let from = start + 1;
  for (let i = start; i < sql.length; i++) {
    const c = scanned[i];
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) {
      items.push(item(from, i));
      return { items, end: i };
    } else if (c === "," && depth === 1) {
      items.push(item(from, i));
      from = i + 1;
    }
  }
  throw new Error(`Unbalanced parentheses: ${sql.slice(0, 200)}`);
}

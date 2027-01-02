// Helpers of the mail editor (docs/specs/mail.md "Writing"): the account's
// signature in new mail, replies and forwards (above or below the quote),
// the HTML part for an HTML signature, text snippets ("Textbausteine")
// inserted with "/" or the picker, and addresses from a Flowplan database
// chosen as contacts. Pure, for tests/mail-threads.test.ts.
import type { MailAccount, MailSnippet } from "./accounts";
import type { Address } from "./addresses";

type SignatureAccount = Pick<MailAccount, "signature" | "signatureHtml" | "signaturePlacement">;

// The signature as the editor shows it: the "-- " line (RFC 3676) and the text.
export function signatureBlock(account: Pick<MailAccount, "signature"> | null): string {
  const text = account?.signature.trim();
  return text ? `-- \n${text}` : "";
}

// The body a new editor starts with: one's own text (empty, or the AI's
// reply), the signature and what is quoted or forwarded.
export function composeBody(kind: "new" | "reply" | "forward", account: SignatureAccount | null, options: { own?: string; quoted?: string } = {}): string {
  const own = (options.own ?? "").trim();
  const sig = signatureBlock(account);
  const quoted = (options.quoted ?? "").replace(/^\n+/, "").replace(/\s+$/, "");
  const start = own ? `${own}\n` : "";
  if (kind === "new" || !quoted) return sig ? `${start}\n\n${sig}` : start;
  if (account?.signaturePlacement === "below") return `${start}\n\n${quoted}\n${sig ? `\n${sig}\n` : ""}`;
  return `${start}\n\n${sig ? `${sig}\n\n` : ""}${quoted}\n`;
}

// How long after a save with this much attached a draft is saved again: it
// goes up whole each time, and the account's connection is taken meanwhile.
// Nothing up to 1 MB, then 30 to 60 seconds.
export function autosaveGap(attachmentBytes: number): number {
  const mb = attachmentBytes / (1 << 20);
  return mb <= 1 ? 0 : Math.min(60_000, 30_000 + mb * 2_000);
}

// One's own text and what stands below it: the signature, a quote with its
// "… wrote:" line or a forwarded mail.
const BELOW = /^(?:-- ?$|-{8} .+ -{8}$|>|.*[:：][ \t]*\n>)/m;
export function ownText(body: string): { own: string; rest: string } {
  const at = body.search(BELOW);
  const own = (at < 0 ? body : body.slice(0, at)).trimEnd();
  return { own, rest: body.slice(own.length) };
}
// The body with another own text; signature and quote stay as they are.
export function withOwnText(body: string, text: string): string {
  const { rest } = ownText(body);
  return `${text}${rest && !rest.startsWith("\n") ? "\n\n" : ""}${rest}`;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

// Plain text as simple HTML: lines kept, ">" quotes as blockquotes.
export function textToHtml(text: string): string {
  const out: string[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; ) {
    if (/^>/.test(lines[i])) {
      const block: string[] = [];
      while (i < lines.length && /^>/.test(lines[i])) block.push(lines[i++].replace(/^> ?/, ""));
      out.push(`<blockquote type="cite">${textToHtml(block.join("\n"))}</blockquote>`);
    } else out.push(`${escapeHtml(lines[i++])}<br>`);
  }
  return out.join("").replace(/<br>$/, "");
}

// The HTML part of a mail whose account has an HTML signature: the text
// with the signature block (still as the editor inserted it) replaced by
// the HTML one. Null when there is none or it was edited away – then the
// mail goes as plain text only. `sanitized`: the signature after
// sanitizeMailHtml, done by the caller (it needs a DOM).
export function htmlWithSignature(text: string, account: SignatureAccount, sanitized: string): string | null {
  const block = signatureBlock(account);
  if (!account.signatureHtml.trim() || !block || !sanitized.trim()) return null;
  const at = text.indexOf(block);
  if (at < 0 || text.indexOf(block, at + 1) >= 0) return null;
  const before = text.slice(0, at).replace(/\n+$/, "");
  const after = text.slice(at + block.length).replace(/^\n+/, "");
  return `<div>${textToHtml(before)}</div><br><div class="signature">-- <br>${sanitized}</div>${after ? `<br><div>${textToHtml(after)}</div>` : ""}`;
}

// ---- Snippets ----

// The "/name" being typed before the caret: "/" at the start of a line or
// after a space, then letters, digits, "-" or "_" (an address like
// "and/or" or a path does not open the picker).
export function slashQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)\/([\p{L}\p{N}_-]{0,40})$/u.exec(before);
  if (!match) return null;
  return { start: caret - match[2].length - 1, query: match[2] };
}

const fold = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Snippets for a query: names that start with it, then names and texts
// that contain it; all when the query is empty.
export function matchSnippets(snippets: MailSnippet[], query: string, limit = 8): MailSnippet[] {
  const q = fold(query.trim());
  if (!q) return snippets.slice(0, limit);
  const scored: { s: MailSnippet; score: number }[] = [];
  for (const s of snippets) {
    const name = fold(s.name);
    const score = name.startsWith(q) ? 3 : name.split(/\s+/).some((w) => w.startsWith(q)) ? 2 : name.includes(q) ? 1 : fold(s.text).includes(q) ? 0.5 : 0;
    if (score) scored.push({ s, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name))
    .slice(0, limit)
    .map((x) => x.s);
}

// The text with `insert` in place of [start, end), and where the caret goes.
export function insertText(text: string, start: number, end: number, insert: string): { text: string; caret: number } {
  return { text: text.slice(0, start) + insert + text.slice(end), caret: start + insert.length };
}

export function newSnippetId(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  return Array.from(random(12), (byte) => alphabet[byte & 31]).join("");
}

// ---- Contacts from a database ----

type ContactField = { id: string; name: string; type: string };
type ContactRow = { cells: Record<string, unknown> };
const EMAIL = /^[^\s@<>()",;]{1,64}@[^\s@<>()",;.]+(\.[^\s@<>()",;.]+)+$/;

// The text outside of tags, without any "<" or ">" (one pass).
function withoutTags(value: string) {
  let out = "",
    inTag = false;
  for (const ch of value) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
}
const plain = (value: unknown): string => {
  // Rich text keeps its tags; a name is plain text (shown as React text),
  // so any "<" or ">" left after removing the tags goes too.
  if (typeof value === "string") return withoutTags(value).trim();
  if (typeof value === "number") return String(value);
  return "";
};

// The title as a contact's name: none where it is a person or a linked
// record, whose cell holds an ID.
export const nameField = <F extends { type: string }>(fields: readonly F[]): F | undefined => (["person", "relation"].includes(fields[0]?.type) ? undefined : fields[0]);

// The records of a database as addresses: the title (the first property)
// as the name, every e-mail property's value as an address – without one,
// text properties whose value is an address. At most `max`.
export function contactsFromRecords(fields: ContactField[], rows: ContactRow[], max = 5000): Address[] {
  const title = nameField(fields);
  let mailFields = fields.filter((f) => f.type === "email");
  if (!mailFields.length) mailFields = fields.filter((f) => f.type === "text" && f !== title);
  const out: Address[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name = title ? plain(row.cells[title.id]).split("\n")[0].slice(0, 200) : "";
    for (const field of mailFields) {
      const values = Array.isArray(row.cells[field.id]) ? (row.cells[field.id] as unknown[]) : [row.cells[field.id]];
      for (const value of values) {
        const address = plain(value).toLowerCase();
        if (!EMAIL.test(address) || seen.has(address)) continue;
        seen.add(address);
        out.push({ name: name === address ? "" : name, address });
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}

// The plain text of an HTML signature (the text part of a mail and what the
// editor shows): lines from <br> and blocks, links' text, pictures' alt text.
export function htmlToText(doc: Document): string {
  const BLOCK = /^(P|DIV|TR|LI|UL|OL|TABLE|H[1-6]|BLOCKQUOTE|SECTION|ARTICLE|HEADER|FOOTER)$/;
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === 3) out += (node.textContent ?? "").replace(/\s+/g, " ");
    else if (node.nodeType === 1) {
      const el = node as Element;
      if (/^(SCRIPT|STYLE|HEAD|TITLE)$/.test(el.tagName)) return;
      if (el.tagName === "BR") return void (out += "\n");
      if (el.tagName === "IMG") return void (out += el.getAttribute("alt") ?? "");
      const block = BLOCK.test(el.tagName);
      if (block) out += "\n";
      el.childNodes.forEach(walk);
      if (block) out += "\n";
      if (el.tagName === "TD") out += " ";
    }
  };
  (doc.body ?? doc.documentElement).childNodes.forEach(walk);
  return out
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

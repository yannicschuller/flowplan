// Live embeds in exports (#809): Word, PDF, EPUB, Jira and Confluence get
// the embedded page or section as it is at export time, read for the person
// exporting (with their rights, modules/document-model/page-embed-server.ts): a line naming
// the source, then its content. An embed inside an embed is expanded too,
// one level further only its link (EMBED_MAX_DEPTH); a page that embeds
// itself (directly or through another) gets a note. The Markdown export
// keeps the embed as Obsidian's ![[Title#Section]] instead (modules/import-export/markdown.ts).
import { escaped } from "./document-server";
import { ct } from "@/modules/platform/content-locale";
import { EMBED_MAX_DEPTH, embedPageId, readEmbedElement, type PageEmbedResult } from "./page-embed";
import { pageEmbed } from "./page-embed-server";
import type { Identity } from "@/modules/shared/types";

const EMBED = /<div\b[^>]*\bdata-page-embed="[^"]*"[^>]*>\s*<\/div>/g;
const unescape = (value: string) =>
  value.replace(/&(quot|amp|lt|gt|#39|#x27|apos);/g, (_, e: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'", apos: "'" })[e] ?? "");
const attribute = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1]) : null;
};

export const embedNote = (state: PageEmbedResult["state"] | "self" | "deep") =>
  ({
    denied: ct("Kein Zugriff", "No access"),
    missing: ct("Seite nicht gefunden", "Page not found"),
    archived: ct("Seite archiviert", "Page archived"),
    locked: ct("Gesperrt", "Locked"),
    encrypted: ct("Verschlüsselt", "Encrypted"),
    unsupported: ct("Nur Dokumente lassen sich einbetten", "Only documents can be embedded"),
    "section-missing": ct("Abschnitt nicht gefunden", "Section not found"),
    empty: ct("Noch leer", "Still empty"),
    self: ct("Bettet sich selbst ein", "Embeds itself"),
    deep: ct("Zu tief verschachtelt", "Nested too deeply"),
    ok: "",
  })[state];

// The document's HTML with every embed replaced by the source's content.
// `chain`: the pages being expanded (the host first).
export async function expandPageEmbeds(
  user: Identity,
  hostId: string,
  html: string,
  memo: Map<string, PageEmbedResult> = new Map(),
  chain: string[] = [hostId],
  // The embedded page's own content first (its Flowlets' still pictures).
  prepare: (pageId: string, html: string) => Promise<string> = async (_, html) => html,
): Promise<string> {
  if (!html.includes("data-page-embed")) return html;
  const found = [...html.matchAll(EMBED)];
  if (!found.length) return html;
  const parts: string[] = [];
  let last = 0;
  for (const match of found) {
    parts.push(html.slice(last, match.index));
    last = match.index! + match[0].length;
    const { pageId, blockId, heading } = readEmbedElement({ getAttribute: (name) => attribute(match[0], name) });
    if (!embedPageId(pageId)) continue;
    const href = `/#page=${pageId}${blockId ? `&amp;block=${blockId}` : ""}`;
    const line = (title: string, note: string) =>
      `<p><em>${escaped(ct("Eingebettet aus", "Embedded from"))} <a href="${href}">${escaped(title || ct("Ohne Titel", "Untitled"))}</a>${note ? ` – ${escaped(note)}` : ""}</em></p>`;
    if (chain.includes(pageId)) {
      parts.push(line(heading, embedNote("self")));
      continue;
    }
    const result = await pageEmbed(user, pageId, { block: blockId, heading }, memo);
    const title = result.page ? result.page.title + (result.section?.text ? ` › ${result.section.text}` : heading ? ` › ${heading}` : "") : "";
    if (result.state !== "ok") {
      parts.push(line(title, embedNote(result.state)));
      continue;
    }
    if (chain.length > EMBED_MAX_DEPTH) {
      parts.push(line(title, ""));
      continue;
    }
    const inner = await expandPageEmbeds(user, pageId, await prepare(pageId, result.html || ""), memo, [...chain, pageId], prepare);
    parts.push(line(title, "") + inner + (result.truncated ? `<p><em>${escaped(ct("Gekürzt – der Rest steht auf der Seite.", "Shortened – the rest is on the page."))}</em></p>` : ""));
  }
  parts.push(html.slice(last));
  return parts.join("");
}

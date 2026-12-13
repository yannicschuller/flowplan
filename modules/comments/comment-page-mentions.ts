// Pages and records for "@" in a comment (#450): what the workspace search
// finds for the typed text (titles first, as the quick search ranks them),
// or with nothing typed the person's recently visited pages – only what the
// author may read (both leave out everything else, modules/search/search-index.ts).
import { commentTarget, mentionQuery } from "./inline-comments";
import { recentlyVisited, searchWorkspace } from "@/modules/search/search-index";
import type { Identity } from "@/modules/shared/types";
import type { CommentPageChoice } from "@/modules/document-model/comment-content";

const COMMENT_PAGE_CHOICES = 8;

export async function commentPageCandidates(user: Identity, pageId: string, rowId: string | undefined, query: string): Promise<CommentPageChoice[]> {
  const page = await commentTarget(user, pageId, rowId);
  const q = mentionQuery(query);
  const hits = q
    ? await searchWorkspace(user, page.workspace_id, q, { kind: "all" })
    : await recentlyVisited(user, page.workspace_id, { limit: COMMENT_PAGE_CHOICES * 2 });
  const seen = new Set<string>();
  const choices: CommentPageChoice[] = [];
  for (const hit of hits) {
    if (hit.kind === "comment" || hit.kind === "file") continue;
    const key = hit.rowId ? `${hit.id}:${hit.rowId}` : hit.id;
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push({
      pageId: hit.id,
      ...(!!hit.rowId && { rowId: hit.rowId }),
      title: (hit.title || "").slice(0, 200),
      icon: hit.icon || "",
      kind: hit.kind,
      ...(!!hit.pageTitle && { pageTitle: hit.pageTitle.slice(0, 200) }),
    });
    if (choices.length === COMMENT_PAGE_CHOICES) break;
  }
  return choices;
}

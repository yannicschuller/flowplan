import { z } from "zod";
/** Internal links carry identifiers only; authorization remains on every API read. */
export type PageLocation = {
  pageId: string;
  rowId?: string;
  threadId?: string;
  // An element of a whiteboard (element links, modules/whiteboards/whiteboard-links.ts).
  itemId?: string;
  // A block of the document (block links, modules/document-model/block-ids.ts).
  blockId?: string;
  // A record shown as a page of its own in the main area instead of a
  // dialog over its database (#231): "&full=1". Only with a record.
  full?: boolean;
  // A view of a database ("&view=<id>") and, with a study view, its focus
  // mode started ("&study=1", #340: "In Flowplan lernen" on a public deck).
  // Not with a record.
  viewId?: string;
  study?: boolean;
  // A book or chapter of a library opened in the editor to change its own
  // text ("&edit=1"), not as its overview (#329, modules/document-model/library.ts). Only alone.
  edit?: boolean;
  // A database opened with its properties dialog ("&properties=1", #853:
  // from a page's "+ Eigenschaft", where formulas, relations and rollups
  // are not offered). Only alone; the database removes it once open.
  properties?: boolean;
  // A database opened with its issue sync settings ("&issueSync=1", #1184:
  // from "schon mit … verbunden"). Only alone; the database removes it.
  issueSync?: boolean;
  // A page opened with its share dialog ("&share=1", #1232: Settings →
  // Freigaben's "Teilen-Dialog öffnen"). Only alone; the page removes it
  // once open.
  share?: boolean;
  // A page opened with its results to review ("&results=1", #1317: the
  // inbox notice of results prepared after a recording). Only alone; the
  // editor removes it once open.
  results?: boolean;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parsePageLocation(hash: string): PageLocation | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (
    [...params.keys()].some((key) => !["page", "row", "thread", "item", "block", "full", "view", "study", "edit", "properties", "issueSync", "share", "results"].includes(key))
  )
    return null;
  if (["page", "row", "thread", "item", "block", "full", "view", "study", "edit", "properties", "issueSync", "share", "results"].some((key) => params.getAll(key).length > 1))
    return null;
  const pageId = params.get("page"),
    rowId = params.get("row"),
    threadId = params.get("thread"),
    itemId = params.get("item"),
    blockId = params.get("block"),
    full = params.get("full"),
    viewId = params.get("view"),
    study = params.get("study"),
    edit = params.get("edit"),
    properties = params.get("properties"),
    issueSync = params.get("issueSync"),
    share = params.get("share"),
    results = params.get("results");
  if (
    !pageId ||
    !uuid.test(pageId) ||
    (itemId !== null && !/^[\w-]{1,64}$/.test(itemId)) ||
    (blockId !== null && !/^[\w-]{1,64}$/.test(blockId)) ||
    (rowId !== null && !uuid.test(rowId)) ||
    (threadId !== null && !uuid.test(threadId)) ||
    (full !== null && (full !== "1" || rowId === null)) ||
    (viewId !== null && (!/^[\w-]{1,64}$/.test(viewId) || rowId !== null)) ||
    (study !== null && (study !== "1" || viewId === null)) ||
    (edit !== null && (edit !== "1" || [rowId, threadId, itemId, blockId, viewId].some((v) => v !== null))) ||
    (properties !== null && (properties !== "1" || [rowId, threadId, itemId, blockId, viewId, edit].some((v) => v !== null))) ||
    (issueSync !== null && (issueSync !== "1" || [rowId, threadId, itemId, blockId, viewId, edit, properties].some((v) => v !== null))) ||
    (share !== null && (share !== "1" || [rowId, threadId, itemId, blockId, viewId, edit, properties, issueSync].some((v) => v !== null))) ||
    (results !== null && (results !== "1" || [rowId, threadId, itemId, blockId, viewId, edit, properties, issueSync, share].some((v) => v !== null)))
  )
    return null;
  return {
    pageId,
    ...(!!rowId && { rowId }),
    ...(!!threadId && { threadId }),
    ...(!!itemId && { itemId }),
    ...(!!blockId && { blockId }),
    ...(!!full && { full: true }),
    ...(!!viewId && { viewId }),
    ...(!!study && { study: true }),
    ...(!!edit && { edit: true }),
    ...(!!properties && { properties: true }),
    ...(!!issueSync && { issueSync: true }),
    ...(!!share && { share: true }),
    ...(!!results && { results: true }),
  };
}
export function pageLocationHash(target: PageLocation): string {
  const params = new URLSearchParams({ page: target.pageId });
  if (target.rowId) params.set("row", target.rowId);
  if (target.threadId) params.set("thread", target.threadId);
  if (target.itemId) params.set("item", target.itemId);
  if (target.blockId) params.set("block", target.blockId);
  if (target.full && target.rowId) params.set("full", "1");
  if (target.viewId && !target.rowId) {
    params.set("view", target.viewId);
    if (target.study) params.set("study", "1");
  }
  if (target.edit && [...params].length === 1) params.set("edit", "1");
  if (target.properties && [...params].length === 1) params.set("properties", "1");
  if (target.issueSync && [...params].length === 1) params.set("issueSync", "1");
  if (target.share && [...params].length === 1) params.set("share", "1");
  if (target.results && [...params].length === 1) params.set("results", "1");
  const hash = `#${params}`;
  return parsePageLocation(hash) ? hash : "#inbox";
}
// Where a notification leads beyond pages (notifications.link): only
// in-app hash routes of the settings ("#settings/…", the instance's
// "#settings/instance/…" and the old "#admin/…" of notifications made
// before #532, with plain path segments), the screen "#study" (the
// study reminder), a chat message "#chat/<conversation>/<message>"
// (#951) and a scheduled meeting "#meeting/<id>" (#953: its invitation,
// changes, reminder and guests) – never another address.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const notificationLink = new RegExp(`^(#admin(/[A-Za-z0-9_-]{1,64}){0,3}|#settings(/instance)?(/[A-Za-z0-9_-]{1,64}){0,3}|#study|#chat/${UUID}(/${UUID})?|#meeting/${UUID})$`);
export const isNotificationLink = (link: z.JSONType | undefined): link is string =>
  typeof link === "string" && link.length <= 200 && notificationLink.test(link);
export function notificationUrl(notification: {
  page_id: string | null;
  row_id?: string | null;
  thread_id?: string | null;
  link?: string | null;
  kind?: string | null;
  body?: string | null;
}): string {
  if (!notification.page_id) {
    if (isNotificationLink(notification.link)) return `/${notification.link}`;
    // Incidents reported before notifications had a target (kind
    // "security", "Sicherheit: …"): the administration's security page.
    if (notification.kind === "security" && notification.body?.startsWith("Sicherheit: ")) return "/#settings/instance/threats";
  }
  // Results to review on the page (#1317): "results".
  if (notification.page_id && notification.link === "results") return `/${pageLocationHash({ pageId: notification.page_id, results: true })}`;
  // A block of the page (a meeting's reminder, modules/meetings/meeting-reminders.ts): "block:<id>".
  const block = notification.page_id && notification.link ? /^block:([\w-]{1,64})$/.exec(notification.link)?.[1] : undefined;
  return notification.page_id
    ? `/${pageLocationHash({ pageId: notification.page_id, rowId: notification.row_id || undefined, threadId: notification.thread_id || undefined, ...(!!block && { blockId: block }) })}`
    : "/#inbox";
}

/** OIDC return paths are limited to the application root and validated hash targets. */
const FORM_RETURN = /^\/forms\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The way back to a form after signing in: "/forms/<token>", or "" if the
// value is no form token.
export const formReturnPath = (token: z.JSONType | undefined) => {
  const text = z.string().safeParse(token).data;
  return text !== undefined && FORM_RETURN.test(`/forms/${text}`) ? `/forms/${text}` : "";
};
// "/#setup?config=v1.…": the code's characters only (base64url; at most
// MAX_SETUP_CODE = 2048 with the version in front).
const SETUP_RETURN = /^\/#setup\?config=(?=.{4,2048}$)v\d{1,4}\.[A-Za-z0-9_-]+$/;
export function loginReturnPath(value: z.JSONType | undefined): string {
  if (value === "/#inbox") return value;
  const text = z.string().safeParse(value).data;
  if (text === undefined) return "/";
  // An invitation link for several people (#320, modules/workspaces/invite-links.ts).
  if (/^\/\?join=[A-Za-z0-9_-]{43}$/.test(text)) return text;
  // Where a notification leads (an incident of the instance).
  if (text.startsWith("/#") && isNotificationLink(text.slice(1))) return text;
  // Signing in the desktop app through the browser (modules/auth/desktop-sign-in.ts).
  if (/^\/api\/auth\/desktop\?challenge=[A-Za-z0-9_-]{43}(?:&scheme=knote)?$/.test(text)) return text;
  // Content shared from another app waits for the sign-in.
  if (/^\/share-target\?[^#\\]{0,4000}$/.test(text) && !text.includes("//"))
    return text;
  // The remote of a presentation on a display (app/remote, #1479).
  if (/^\/remote\/[0-9a-f-]{36}$/.test(text)) return text;
  // A form that asks for a sign-in (app/forms/[token], #416).
  if (FORM_RETURN.test(text)) return text;
  // Copying a publication into a workspace (modules/publishing/ui/publication-copy.tsx, #819).
  // A setup link (#839, modules/feature-modules/feature-assistant/setup-link.ts): the proposal
  // waits for the sign-in; it is only read (and checked) in the app.
  if (SETUP_RETURN.test(text)) return text;
  if (/^\/share\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\?copy=1$/.test(text)) return text;
  if (!text.startsWith("/#")) return "/";
  const target = parsePageLocation(text.slice(1));
  return target ? `/${pageLocationHash(target)}` : "/";
}

/**
 * The in-app page location a link leads to, as its hash ("#page=…"), when
 * the link stays in this app: same origin, the app's root path and a valid
 * page location. Null
 * for every other link (another instance, a web address, a broken hash).
 * Read-only documents use it to open page links in the same window (#274).
 */
export function inAppPageHash(href: string, base: string): string | null {
  if (!href || !href.includes("#page=")) return null;
  let url: URL, from: URL;
  try {
    url = new URL(href, base);
    from = new URL(base);
  } catch {
    return null;
  }
  // The app lives at the root; other paths (published pages …) are not it.
  if (url.origin !== from.origin || url.pathname !== "/" || url.search) return null;
  const target = parsePageLocation(url.hash);
  return target ? pageLocationHash(target) : null;
}

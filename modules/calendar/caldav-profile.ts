// CalDAV in one tap on iPhone, iPad and Mac: a configuration profile
// (.mobileconfig) with one CalDAV account per chosen calendar view
// (modules/calendar/caldav.ts). The account settings create a link that works once and
// for ten minutes; opening it in Safari (the app hands it over, a computer
// shows it as QR code) downloads the profile, and the system installs it
// under Settings → "Profile downloaded".
//
// The accesses are only made when the profile is downloaded, so a link
// nobody opens leaves nothing behind. Each profile gets accesses of its
// own: an existing account on another device keeps working; "End access"
// (or a new password) in the calendar's subscribe dialog ends all of them. The passwords exist
// only inside the profile – the database keeps their hashes, the link only
// the hash of its own token.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { eq, lte } from "drizzle-orm";
import { all, id, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { caldavAccessesTable } from "@/modules/platform/db-schema/caldav-accesses";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { caldavProfileLinksTable } from "./db-schema/caldav-profile-links";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { translate } from "@/modules/i18n/i18n";
import { userLocale } from "@/modules/platform/user-locale";
import type { Identity, Page, View } from "@/modules/shared/types";
import { filterAsync, flatMapAsync } from "@/modules/shared/each-async";

const LINK_MS = 10 * 60_000;
const MAX_CALENDARS = 20;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

const calendarViews = async (pageId: string) => {
  const [db] = await orm.select({ views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  const views: View[] = JSON.parse(db?.views || "[]");
  return views.filter((v) => v.type === "calendar");
};

function refuse(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
}

// The calendar views of all the person's workspaces, for the settings.
export async function profileCalendars(user: Identity) {
  refuse(user);
  // Raw: p.* read as a Page.
  // The space tells apart databases of the same name (one per space); the
  // name of someone else's private space is left out.
  const pages = await all<Page & { workspace_name: string; space_name: string | null }>(
    `SELECT p.*,w.name workspace_name,CASE WHEN s.visibility='private' AND (s.owner_id IS NULL OR s.owner_id<>?) THEN NULL ELSE s.name END space_name
       FROM pages p JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=?
       JOIN workspaces w ON w.id=p.workspace_id
       LEFT JOIN spaces s ON s.id=p.space_id
     WHERE p.kind='database' AND p.deleted_at IS NULL ORDER BY lower(w.name),lower(p.title) LIMIT 2000`,
    user.id,
    user.id,
  );
  const syncing = new Set(
    (
      await orm.select({ page_id: caldavAccessesTable.page_id, view_id: caldavAccessesTable.view_id }).from(caldavAccessesTable).where(eq(caldavAccessesTable.user_id, user.id))
    ).map((a) => `${a.page_id}|${a.view_id}`),
  );
  return (await flatMapAsync(await filterAsync(pages, async (page) => await pageRole(user, page)), async (page) =>
      (await calendarViews(page.id)).map((view) => ({
        pageId: page.id,
        viewId: view.id,
        page: page.title || "",
        view: view.name || "",
        workspace: page.workspace_name || "",
        space: page.space_name || "",
        syncing: syncing.has(`${page.id}|${view.id}`),
      })),
    ))
    .slice(0, 200);
}

const selection = z
  .array(z.object({ pageId: z.uuid(), viewId: z.string().min(1).max(100) }))
  .min(1)
  .max(MAX_CALENDARS);
type ProfileRequest = { calendars?: z.input<typeof selection> };

// A link that downloads the profile once, within ten minutes.
export async function createProfileLink(user: Identity, input: ProfileRequest | null | undefined, now = Date.now()) {
  refuse(user);
  const calendars = selection.parse(input?.calendars);
  for (const calendar of calendars) {
    const page = await requirePage(user, calendar.pageId);
    if (!(await calendarViews(page.id)).some((v) => v.id === calendar.viewId)) throw new HttpError(404, "Kalenderansicht nicht gefunden.");
  }
  await orm.delete(caldavProfileLinksTable).where(lte(caldavProfileLinksTable.expires, now));
  const token = randomBytes(24).toString("base64url");
  await orm.insert(caldavProfileLinksTable).values({ token_hash: hash(token), user_id: user.id, calendars: JSON.stringify(calendars), expires: now + LINK_MS });
  return { url: `${appUrl()}/api/calendar-profile?token=${token}`, expires: now + LINK_MS };
}

const xml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const entry = (key: string, value: string) => `<key>${key}</key><string>${xml(value)}</string>`;
const integer = (key: string, value: number) => `<key>${key}</key><integer>${value}</integer>`;
const flag = (key: string, value: boolean) => `<key>${key}</key>${value ? "<true/>" : "<false/>"}`;

// The profile behind a link (null: unknown, used or expired). The link is
// used up by this call.
export async function redeemProfileLink(token: string, now = Date.now()) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const [link] = await orm.select().from(caldavProfileLinksTable).where(eq(caldavProfileLinksTable.token_hash, hash(token))).limit(1);
  if (!link || !(await changes(orm.delete(caldavProfileLinksTable).where(eq(caldavProfileLinksTable.token_hash, link.token_hash)))) || link.expires <= now) return null;
  // Raw: SELECT * read as an Identity and a Page.
  const account = await one<Identity & { demo_until: string | null }>("SELECT * FROM users WHERE id=? AND disabled=0", link.user_id);
  if (!account || account.demo_until) return null;
  const user: Identity = { ...account, groups: [], isAdmin: false };
  const say = translate(await userLocale(user.id));
  const base = new URL(appUrl());
  const ssl = base.protocol === "https:";
  const port = Number(base.port) || (ssl ? 443 : 80);
  const accounts: string[] = [];
  for (const calendar of selection.parse(JSON.parse(link.calendars))) {
    // Access may have ended since the link was made.
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", calendar.pageId);
    const view = page && await pageRole(user, page) ? (await calendarViews(page.id)).find((v) => v.id === calendar.viewId) : undefined;
    if (!page || !view) continue;
    const password = randomBytes(18).toString("base64url");
    const access = id();
    await orm.insert(caldavAccessesTable).values({ id: access, user_id: user.id, page_id: page.id, view_id: view.id, token_hash: hash(password), created_at: now });
    const name = `${page.title || say("Ohne Titel", "Untitled")} · ${view.name || say("Kalender", "Calendar")}`;
    accounts.push(
      `<dict>${[
        entry("CalDAVAccountDescription", `K-Note – ${name}`),
        entry("CalDAVHostName", base.hostname),
        integer("CalDAVPort", port),
        entry("CalDAVPrincipalURL", `${base.origin}/api/caldav/principal/`),
        flag("CalDAVUseSSL", ssl),
        entry("CalDAVUsername", user.email || user.name),
        entry("CalDAVPassword", password),
        entry("PayloadDescription", say("Richtet einen K-Note-Kalender mit CalDAV ein.", "Sets up a K-Note calendar with CalDAV.")),
        entry("PayloadDisplayName", name),
        entry("PayloadIdentifier", `org.flowplan.caldav.${base.hostname}.${access}`),
        entry("PayloadType", "com.apple.caldav.account"),
        entry("PayloadUUID", randomUUID().toUpperCase()),
        integer("PayloadVersion", 1),
      ].join("")}</dict>`,
    );
  }
  if (!accounts.length) return null;
  const body = [
    `<key>PayloadContent</key><array>${accounts.join("")}</array>`,
    entry("PayloadDescription", say("Deine K-Note-Kalender in Apple Kalender – Änderungen dort landen in K-Note.", "Your K-Note calendars in Apple Calendar – changes there land in K-Note.")),
    entry("PayloadDisplayName", say(`K-Note-Kalender (${base.hostname})`, `K-Note calendars (${base.hostname})`)),
    // The same per person and instance: installing again replaces the
    // previous profile on that device.
    entry("PayloadIdentifier", `org.flowplan.caldav.${base.hostname}.${hash(user.id).slice(0, 16)}`),
    entry("PayloadOrganization", "K-Note"),
    flag("PayloadRemovalDisallowed", false),
    entry("PayloadType", "Configuration"),
    entry("PayloadUUID", randomUUID().toUpperCase()),
    integer("PayloadVersion", 1),
  ].join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${body}</dict></plist>
`;
}

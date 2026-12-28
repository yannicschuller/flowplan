// A booking page and its types as they are stored, for one's own (#1655,
// ./manage.ts) and a team's (#1656, ./team.ts): a free address, saving the
// page's settings, a type as the settings show it.
import { all, audit, one, run } from "@/modules/platform/db";
import { mailConfig } from "@/modules/notifications/mail";
import { assertMayPublish } from "@/modules/publishing/public-sharing";
import type { Identity } from "@/modules/shared/types";
import { readConfig, slugOf, reservedPageSlug, validPageSlug, type TypeConfig } from "./config";
import { fail } from "./own";
import { TYPE_BY_LINK, type PageRow, type TypeRow } from "./store";

export const TEXTS = {
  slug: "Die Adresse darf nur Kleinbuchstaben, Ziffern und einzelne Bindestriche enthalten und braucht mindestens drei Zeichen.",
  typeSlug: "Die Adresse darf nur Kleinbuchstaben, Ziffern und einzelne Bindestriche enthalten.",
  taken: "Diese Adresse ist schon vergeben.",
  smtp: "Buchungsseiten brauchen einen eingerichteten Mailversand (SMTP).",
  many: "Mehr Terminarten passen nicht auf eine Seite.",
};

// "link": only a one-time link opens it, the page does not list it (#1667).
export type TypeOpen = boolean | "link";
export type OwnType = { id: string; slug: string; name: string; enabled: TypeOpen; config: TypeConfig };

export async function freePageSlug(name: string) {
  const own = slugOf(name);
  const wanted = validPageSlug(own) ? own : validPageSlug(`${own}-page`) ? `${own}-page` : "my-page";
  let slug = wanted;
  for (let n = 2; await one("SELECT 1 FROM appt_pages WHERE slug=?", slug); n++) slug = `${wanted}-${n}`;
  return slug;
}

export const typeView = (t: TypeRow): OwnType => ({ id: t.id, slug: t.slug, name: t.name, enabled: t.enabled === TYPE_BY_LINK ? "link" : !!t.enabled, config: readConfig(t.config) });
export const typesOf = async (pageId: string) => (await all<TypeRow>("SELECT * FROM appt_types WHERE page_id=? ORDER BY position,created_at,id", pageId)).map(typeView);

export async function savePage(user: Identity, page: PageRow, b: { slug?: string; title?: string; intro?: string; enabled?: boolean; websites?: string[] }, now: number) {
  const slug = b.slug ?? page.slug;
  if (slug !== page.slug) {
    if (!validPageSlug(slug)) fail(400, reservedPageSlug(slug) ? TEXTS.taken : TEXTS.slug);
    if (await one("SELECT 1 FROM appt_pages WHERE slug=? AND id<>?", slug, page.id)) fail(409, TEXTS.taken);
  }
  if (b.enabled && !page.enabled) {
    if (!mailConfig()) fail(400, TEXTS.smtp);
    // The same rules as for everything else that becomes public.
    await assertMayPublish(user, page.workspace_id, now);
  }
  await run("UPDATE appt_pages SET slug=?,title=?,intro=?,enabled=?,updated_at=? WHERE id=?", slug, b.title ?? page.title, b.intro ?? page.intro, (b.enabled ?? !!page.enabled) ? 1 : 0, now, page.id);
  if (b.websites) await run("UPDATE appt_pages SET websites=? WHERE id=?", JSON.stringify(b.websites), page.id);
  await audit(user.id, "appointments.page", page.id, `${slug}${b.enabled === undefined ? "" : b.enabled ? " on" : " off"}${b.websites ? ` websites: ${b.websites.join(" ") || "-"}` : ""}`);
}

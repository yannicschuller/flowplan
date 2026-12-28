// "Im Web veröffentlichen" of a whole space: one publication whose tree is
// the space (modules/publishing/publication.ts spaceTree). It is an ordinary publication
// (the table publications, its password, end date, copy setting, look,
// custom domain, report link) stored with its start page – that page holds
// the token, so `/share/<token>` opens it – and with publications.space_id
// naming the space. Every page of the space the publisher could publish by
// hand joins it, on every visit, like "Neue Unterseiten automatisch
// veröffentlichen" does below a published page.
//
// Who may: someone who may write in the space (spaceRole editor or owner)
// and edit the start page, under the rules of public sharing
// (assertMayPublish: the instance's and the workspace's "Veröffentlichen"
// switch, account age, daily limit). Never an encrypted space; the start
// page is no workflow, in no journal with a PIN, not locked for the
// person, and not published on its own already.
import { z } from "zod";
import { all, id, nowText, one, run } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requirePageSharer, spaceRole } from "@/modules/workspaces/permissions";
import { assertMayPublish } from "./public-sharing";
import { inPinJournal, lockedPageIds, PIN_JOURNAL_NOT_SHARED } from "@/modules/workspaces/page-locks";
import { forgetParkedPublication, parkPublication, parkedToken, publicationSettings } from "./publication";
import { publicAppearanceJson, publicAppearanceSchema, type PublicAppearance } from "./public-appearance";
import { storedPublicAppearance, userPublicAppearance } from "./user-public-appearance";
import { userExternalLinkIcon } from "@/modules/document-model/user-external-link-icon";
import type { Identity, Space } from "@/modules/shared/types";

export const SPACE_NOT_PUBLISHABLE = "Verschlüsselte Bereiche lassen sich nicht veröffentlichen.";

export const spacePublishInput = z.object({
  spaceId: z.uuid(),
  enabled: z.boolean(),
  startPageId: z.uuid().optional(),
  allowCopy: z.boolean().optional(),
  externalLinkIcon: z.boolean().optional(),
  sidebar: z.boolean().optional(),
  appearance: publicAppearanceSchema.optional(),
});

type Kept = {
  page_id: string;
  allow_copy: number;
  external_link_icon: number;
  appearance: string | null;
  published_by: string | null;
  sidebar: number;
};

async function spaceOf(user: Identity, spaceId: string, write: boolean) {
  const space = await one<Space & { encrypted?: number }>("SELECT * FROM spaces WHERE id=? AND deleted_at IS NULL", spaceId);
  const role = space ? await spaceRole(user, space) : null;
  if (!space || !role) throw new HttpError(404, "Bereich nicht gefunden.");
  if (write && role !== "editor" && role !== "owner") throw new HttpError(403, "Zum Veröffentlichen brauchst du Bearbeitungsrechte im Bereich.");
  return { space, role };
}

// The top-level pages of the space, in the sidebar's order: the choices
// for the start page (the first is the default). A template's open edits
// are not among them (modules/templates/template-drafts.ts).
async function topPages(spaceId: string) {
  return await all<{ id: string; title: string; icon: string | null; kind: string }>(
    "SELECT id,title,icon,kind FROM pages WHERE space_id=? AND parent_id IS NULL AND deleted_at IS NULL AND template_draft IS NULL AND kind<>'workflow' ORDER BY position",
    spaceId,
  );
}

// What the space's dialog shows: whether and how it is published.
export async function spacePublication(user: Identity, spaceId: string) {
  const { space, role } = await spaceOf(user, z.uuid().parse(spaceId), false);
  const kept = await one<{ page_id: string; token: string | null; start_space: string | null; start_deleted: string | null }>(
    "SELECT u.page_id,g.public_token token,g.space_id start_space,g.deleted_at start_deleted FROM publications u JOIN pages g ON g.id=u.page_id WHERE u.space_id=?",
    space.id,
  );
  const settings = kept ? await publicationSettings(kept.page_id) : null;
  return {
    spaceId: space.id,
    name: space.name,
    editable: role === "editor" || role === "owner",
    encrypted: !!space.encrypted,
    pages: await topPages(space.id),
    published: !!kept?.token,
    token: kept?.token || null,
    startPageId: kept?.page_id || null,
    // The start page was moved to another space or the trash: the website
    // shows nothing until another one is chosen.
    startMissing: !!kept && (kept.start_space !== space.id || !!kept.start_deleted),
    settings,
  };
}

export type SpacePublishInput = z.infer<typeof spacePublishInput>;

export async function publishSpace(user: Identity, b: SpacePublishInput) {
  const { space } = await spaceOf(user, b.spaceId, true);
  const kept = await one<Kept>(
    "SELECT page_id,allow_copy,external_link_icon,appearance,published_by,sidebar FROM publications WHERE space_id=?",
    space.id,
  );
  if (!b.enabled) {
    if (kept) await endPublication(kept.page_id);
    return await spacePublication(user, space.id);
  }
  if (space.encrypted) throw new HttpError(409, SPACE_NOT_PUBLISHABLE);
  // Switched on again (#1413): the publication kept aside when it was
  // switched off – its address, password, end date and settings.
  const parked = kept
    ? undefined
    : await one<{ page_id: string; token: string; allow_copy: number; external_link_icon: number; appearance: string | null; password_hash: string | null; expires_at: number | null; sidebar: number; here: number }>(
        "SELECT k.page_id,k.token,k.allow_copy,k.external_link_icon,k.appearance,k.password_hash,k.expires_at,k.sidebar,CASE WHEN g.space_id=k.space_id AND g.deleted_at IS NULL THEN 1 ELSE 0 END here FROM publication_parked k JOIN pages g ON g.id=k.page_id WHERE k.space_id=? ORDER BY k.parked_at DESC LIMIT 1",
        space.id,
      );
  const startId = b.startPageId ?? kept?.page_id ?? (parked?.here ? parked.page_id : undefined) ?? (await topPages(space.id))[0]?.id;
  if (!startId) throw new HttpError(400, "Der Bereich hat noch keine Seite, die sich veröffentlichen lässt.");
  const start = await requirePageSharer(user, startId);
  if (start.space_id !== space.id) throw new HttpError(400, "Die Startseite muss in diesem Bereich liegen.");
  if (start.kind === "workflow") throw new HttpError(409, "Workflow-Seiten lassen sich nicht veröffentlichen oder per Link teilen.");
  if (await inPinJournal(start)) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
  if ((await lockedPageIds(user, start.workspace_id)).has(start.id)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
  const moving = !kept || kept.page_id !== start.id;
  // A page published on its own keeps its own publication.
  if (moving && start.public_token)
    throw new HttpError(409, "Diese Seite ist schon einzeln veröffentlicht. Beende dort die Veröffentlichung oder wähle eine andere Startseite.");
  // A new publication counts against who may share publicly (#819).
  if (!kept) await assertMayPublish(user, space.workspace_id);
  const before = kept ?? (parked ? { ...parked, published_by: user.id } : undefined);
  let look: PublicAppearance = before ? await storedPublicAppearance(before.appearance, before.published_by) : await userPublicAppearance(user.id);
  if (b.appearance) {
    const { pageIcon, font, strikeDoneTasks } = b.appearance;
    look = {
      ...look,
      pageIcon: pageIcon !== undefined ? pageIcon : look.pageIcon,
      font: font !== undefined ? font : look.font,
      strikeDoneTasks: strikeDoneTasks !== undefined ? strikeDoneTasks : look.strikeDoneTasks,
    };
  }
  const linkIcon = b.externalLinkIcon ?? (before ? !!before.external_link_icon : await userExternalLinkIcon(user.id));
  const allowCopy = b.allowCopy ?? (before ? !!before.allow_copy : true);
  const sidebar = b.sidebar ?? (before ? !!before.sidebar : true);
  if (kept && moving) {
    // Another start page: the publication, its token (the address stays),
    // its look and its custom domain move along.
    const token = (await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", kept.page_id))?.public_token || id();
    await run("UPDATE pages SET public_token=NULL WHERE id=?", kept.page_id);
    await run("UPDATE pages SET public_token=? WHERE id=?", token, start.id);
    await run("DELETE FROM publication_pages WHERE root_id=? OR root_id=?", kept.page_id, start.id);
    await run("DELETE FROM publications WHERE page_id=?", start.id);
    await run("UPDATE publications SET page_id=? WHERE page_id=?", start.id, kept.page_id);
    await run("DELETE FROM publication_themes WHERE page_id=?", start.id);
    await run("UPDATE publication_themes SET page_id=? WHERE page_id=?", start.id, kept.page_id);
    await run("UPDATE custom_domains SET page_id=? WHERE page_id=?", start.id, kept.page_id);
  }
  if (kept)
    await run(
      "UPDATE publications SET allow_copy=?,external_link_icon=?,appearance=?,sidebar=?,published_by=? WHERE page_id=?",
      allowCopy ? 1 : 0,
      linkIcon ? 1 : 0,
      publicAppearanceJson(look),
      sidebar ? 1 : 0,
      user.id,
      start.id,
    );
  else {
    // The kept address comes back, also with another start page.
    const token = (await parkedToken(parked)) || id();
    if (parked) await forgetParkedPublication(parked.page_id);
    await forgetParkedPublication(start.id);
    // Another start page than before: its look and custom domain move along.
    if (parked && parked.page_id !== start.id) {
      await run("DELETE FROM publication_themes WHERE page_id=?", start.id);
      await run("UPDATE publication_themes SET page_id=? WHERE page_id=?", start.id, parked.page_id);
      await run("UPDATE custom_domains SET page_id=? WHERE page_id=?", start.id, parked.page_id);
    }
    await run("UPDATE pages SET public_token=? WHERE id=?", token, start.id);
    await run(
      "INSERT INTO publications(page_id,include_children,auto_children,published_at,published_by,allow_copy,external_link_icon,appearance,space_id,sidebar,password_hash,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      start.id,
      1,
      1,
      nowText(),
      user.id,
      allowCopy ? 1 : 0,
      linkIcon ? 1 : 0,
      publicAppearanceJson(look),
      space.id,
      sidebar ? 1 : 0,
      parked?.password_hash ?? null,
      // An end date already past is not brought back.
      parked?.expires_at && parked.expires_at > Date.now() ? parked.expires_at : null,
    );
  }
  return await spacePublication(user, space.id);
}

// Switched off: kept aside to come back the same (#1413).
async function endPublication(pageId: string) {
  await parkPublication(pageId);
  await run("DELETE FROM publication_pages WHERE root_id=?", pageId);
  await run("DELETE FROM publications WHERE page_id=?", pageId);
  await run("UPDATE pages SET public_token=NULL WHERE id=?", pageId);
}

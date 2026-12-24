// "Neuigkeiten nach Updates" per person (#223, modules/shared/update-notes-pref.ts):
//   users.update_notes  the level (NULL: no own value – the instance's
//                       default, updateNotesDefault; "Instanz-Standard" in
//                       Administration → Benutzer)
//   users.seen_version  the last version whose notes the person saw (NULL:
//                       not tracked yet)
// The bootstrap hands out the versions between the two once after an update;
// closing the dialog marks the running version as seen (profile.updateNotes).
// Administrators set the level per person (admin.updateNotes, Administration
// → Benutzer); the person sees it and can still change it.
import { z } from "zod";
import { americanEnglish } from "@/modules/i18n/american-english.mjs";
import { HttpError } from "@/modules/platform/http-error";
import { buildInfo } from "@/modules/platform/build-info";
import { contentLocale } from "@/modules/platform/content-locale";
import { and, eq, isNull, sql } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { CHANGELOG_URL, isVersion, loadReleaseNotes, notesBetween, notesForLevel } from "./release-notes";
import { compareVersions } from "./update-check";
import { RELEASE_NOTE_SECTIONS, updateNotesLevelOf, updateNotesLevelSchema, type ReleaseNotes, type UpdateNotesBoot, type UpdateNotesLevel } from "@/modules/shared/update-notes-pref";
import type { Identity } from "@/modules/shared/types";

type Row = { seen_version: string | null; update_notes: string | null; onboarded_at: number | null; last_open_at: number | null };
// The notes are written in British English; "English (US)" reads them in
// American spelling, here on the server so the app does not carry the rules.
function inReadersEnglish(versions: ReleaseNotes[]): ReleaseNotes[] {
  if (contentLocale() !== "en-US") return versions;
  return versions.map((notes) => ({
    ...notes,
    ...Object.fromEntries(RELEASE_NOTE_SECTIONS.flatMap((s) => (notes[s] ? [[s, notes[s].map((item) => ({ ...item, en: americanEnglish(item.en) }))]] : []))),
  }));
}
type Options = { current?: string; notes?: ReleaseNotes[] };
const u = usersTable;

// The level that applies: the own one, without one the instance's default.
async function effectiveLevel(stored: string | null | undefined): Promise<UpdateNotesLevel> {
  return stored === null || stored === undefined ? (await instanceSettings()).updateNotesDefault : updateNotesLevelOf(stored);
}

// For the bootstrap. Side effects only where nothing is to be shown, so the
// next update compares with the right version:
// - A new account (no introduction finished or the app never open) starts at
//   the running version with the administration's default level: no backlog.
// - Accounts from before #223 (seen_version NULL, but used before) see the
//   running version's notes once and keep the level they start with.
// - Otherwise an account without a level of its own (an administrator chose
//   "Instanz-Standard") follows the instance's default.
// - Nothing to show (level, or no notes for the skipped versions): the
//   running version counts as seen.
// API tokens and demo accounts only read.
export async function userUpdateNotes(user: Identity, options: Options = {}): Promise<UpdateNotesBoot> {
  const current = options.current ?? buildInfo().version;
  const [row]: (Row | undefined)[] = await orm
    .select({ seen_version: u.seen_version, update_notes: u.update_notes, onboarded_at: u.onboarded_at, last_open_at: u.last_open_at })
    .from(u)
    .where(eq(u.id, user.id))
    .limit(1);
  const level = await effectiveLevel(row?.update_notes);
  if (!row || !isVersion(current) || user.apiScope || user.demo) return { level };
  const all = options.notes ?? loadReleaseNotes();
  let skipped: ReleaseNotes[];
  if (row.seen_version === null) {
    if (row.onboarded_at === null || row.last_open_at === null) {
      await orm
        .update(u)
        .set({ seen_version: current, update_notes: sql`coalesce(${u.update_notes}, ${level})` })
        .where(and(eq(u.id, user.id), isNull(u.seen_version)));
      return { level };
    }
    // They keep the level they start with, as new accounts do: a later
    // change of the instance's default leaves them alone.
    await orm
      .update(u)
      .set({ update_notes: sql`coalesce(${u.update_notes}, ${level})` })
      .where(and(eq(u.id, user.id), isNull(u.seen_version)));
    skipped = notesBetween(all, null, current).slice(0, 1);
  } else skipped = notesBetween(all, row.seen_version, current);
  const pending = notesForLevel(skipped, level);
  if (pending.length) return { level, pending: inReadersEnglish(pending), changelog: CHANGELOG_URL };
  if (row.seen_version === null || compareVersions(current, row.seen_version) > 0) await markSeen(user.id, current);
  return { level };
}

// Only ever forward: after a downgrade the newer version stays seen.
async function markSeen(userId: string, current: string) {
  const [row] = await orm.select({ seen_version: u.seen_version }).from(u).where(eq(u.id, userId)).limit(1);
  if (row && (row.seen_version === null || !isVersion(row.seen_version) || compareVersions(current, row.seen_version) > 0))
    await orm.update(u).set({ seen_version: current }).where(eq(u.id, userId));
}

const commandSchema = z
  .object({ level: updateNotesLevelSchema.optional(), seen: z.literal(true).optional() })
  .refine((b) => b.level !== undefined || b.seen !== undefined, "level or seen");

// profile.updateNotes: the level, and/or "seen" – the dialog was closed.
export async function setUserUpdateNotes(user: Identity, input: Parameters<typeof commandSchema.parse>[0], options: Options = {}) {
  const b = commandSchema.parse(input);
  if (b.level) await orm.update(u).set({ update_notes: b.level }).where(eq(u.id, user.id));
  const current = options.current ?? buildInfo().version;
  if (b.seen && isVersion(current)) await markSeen(user.id, current);
  const [row] = await orm.select({ seen_version: u.seen_version, update_notes: u.update_notes }).from(u).where(eq(u.id, user.id)).limit(1);
  if (!row) throw new HttpError(404, "Benutzer nicht gefunden.");
  return { level: await effectiveLevel(row.update_notes), seenVersion: row.seen_version };
}

// admin.updateNotes: an administrator sets a person's level, null for the
// instance's default (no own value). Where the person's own setting lives,
// so they see it and can change it again.
export const adminUpdateNotesSchema = z.object({ userId: z.uuid(), level: updateNotesLevelSchema.nullable() });
export async function adminSetUpdateNotes(input: Parameters<typeof adminUpdateNotesSchema.parse>[0]) {
  const b = adminUpdateNotesSchema.parse(input);
  if (!(await changes(orm.update(u).set({ update_notes: b.level }).where(and(eq(u.id, b.userId), isNull(u.demo_until))))))
    throw new HttpError(404, "Benutzer nicht gefunden.");
  return { level: b.level, effective: await effectiveLevel(b.level) };
}

// releaseNotes.list ("Was ist neu", any time, whatever the level): the
// latest versions up to the running one.
const recentNotesSchema = z.object({ limit: z.number().int().min(1).max(20).optional() });
export function recentReleaseNotes(input: Parameters<typeof recentNotesSchema.parse>[0], options: Options = {}) {
  const { limit } = recentNotesSchema.parse(input ?? {});
  const current = options.current ?? buildInfo().version;
  const all = options.notes ?? loadReleaseNotes();
  // A build without a release version (development): the newest files.
  const versions = isVersion(current) ? notesBetween(all, null, current) : all;
  return { current: current || null, versions: inReadersEnglish(versions.slice(0, limit ?? 5)), changelog: CHANGELOG_URL };
}

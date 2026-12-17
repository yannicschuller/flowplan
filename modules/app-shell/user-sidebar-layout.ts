// The person's sidebar (modules/shared/sidebar-layout.ts), kept in
// users.sidebar_layout as JSON (NULL: the default) and
// users.sidebar_layout_set (1 once saved or reset). Never saved, the
// default applies in the order of Home and Meetings the older tab layout
// (users.sidebar_tab_layout, modules/app-shell/user-sidebar-tabs.ts) has –
// read so, not written until the first save.
import { eq } from "drizzle-orm";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { formatSidebarTabLayout, sidebarTabLayoutOf, type SidebarTabLayout } from "@/modules/chat/sidebar-tabs";
import {
  defaultSidebarLayout,
  isDefaultSidebarLayout,
  legacyTabLayoutOf,
  sameSidebarLayout,
  sidebarLayoutFromLegacy,
  sidebarLayoutOf,
  withLegacyTabOrder,
  type SidebarLayout,
} from "@/modules/shared/sidebar-layout";

// What applies to the person, whether they saved a layout, and the older
// tab layout as stored.
export async function userSidebarLayoutState(userId: string): Promise<{ layout: SidebarLayout; set: boolean; legacy: SidebarTabLayout }> {
  const row = (
    await orm
      .select({ layout: usersTable.sidebar_layout, set: usersTable.sidebar_layout_set, legacy: usersTable.sidebar_tab_layout })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1)
  )[0];
  const legacy = sidebarTabLayoutOf(row?.legacy ?? null);
  if (!row?.set) return { layout: sidebarLayoutFromLegacy(legacy), set: false, legacy };
  return { layout: row.layout ? sidebarLayoutOf(row.layout) : defaultSidebarLayout(), set: true, legacy };
}
export async function userSidebarLayout(userId: string): Promise<SidebarLayout> {
  return (await userSidebarLayoutState(userId)).layout;
}
// The older tab layout for older clients: Pages and Calendar in the order
// Home and Meetings have in the person's layout.
export async function userLegacySidebarTabLayout(userId: string): Promise<SidebarTabLayout> {
  const state = await userSidebarLayoutState(userId);
  return legacyTabLayoutOf(state.legacy, state.layout);
}

// The person's row, locked until the transaction ends (the command's own):
// a second save waits and compares with what the first one wrote.
async function lockUser(userId: string) {
  await orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).limit(1).for("update");
}
async function writeLayout(userId: string, layout: SidebarLayout) {
  await orm
    .update(usersTable)
    .set({ sidebar_layout: isDefaultSidebarLayout(layout) ? null : JSON.stringify(layout), sidebar_layout_set: 1 })
    .where(eq(usersTable.id, userId));
}

export const sidebarLayoutStale = () =>
  ct(
    "Die Seitenleiste wurde inzwischen auf einem anderen Gerät oder in einem anderen Tab geändert. Lade sie neu und ändere sie noch einmal.",
    "The sidebar was changed meanwhile on another device or in another tab. Load it again and make your change once more.",
  );
// `layout` (validated strictly by the caller; null: the default) replaces
// the person's layout. `base`: the layout the change was made on, as the
// client showed it, required for every write and the reset too – refused
// (409) when the layout in effect differs, so a change made in another tab
// or on another device is never overwritten.
// A layout equal to the default is stored as NULL.
export async function setUserSidebarLayout(userId: string, layout: SidebarLayout | null, base: SidebarLayout) {
  await lockUser(userId);
  const now = await userSidebarLayoutState(userId);
  if (!sameSidebarLayout(base, now.layout)) throw new HttpError(409, sidebarLayoutStale());
  const next = layout ?? defaultSidebarLayout();
  await writeLayout(userId, next);
  return { sidebarLayout: next };
}

// profile.sidebarTabLayout from an older client: the older column as
// before, and – once the person has a layout of their own – Home and
// Meetings moved into the same order there (custom tabs and other changes
// stay), in the same transaction.
export async function setLegacySidebarTabLayout(userId: string, legacy: SidebarTabLayout) {
  await lockUser(userId);
  await orm.update(usersTable).set({ sidebar_tab_layout: formatSidebarTabLayout(legacy) }).where(eq(usersTable.id, userId));
  const now = await userSidebarLayoutState(userId);
  if (!now.set) return;
  const next = withLegacyTabOrder(now.layout, legacy);
  if (!sameSidebarLayout(next, now.layout)) await writeLayout(userId, next);
}

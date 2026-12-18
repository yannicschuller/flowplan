// The person's "Unterseiten-Liste" (#1283) and "Seitenkommentare" (#1282,
// modules/shared/page-layout-prefs.ts), kept in users.subpage_list and
// users.page_comments (NULL: never chosen, the default applies).
import { one, run } from "@/modules/platform/db";
import {
  DEFAULT_PAGE_COMMENTS,
  DEFAULT_SUBPAGE_LIST,
  pageCommentsOf,
  pageCommentsSchema,
  subpageListOf,
  subpageListSchema,
} from "@/modules/shared/page-layout-prefs";
import type { z } from "zod";
import type { Identity } from "@/modules/shared/types";

export async function userPageLayout(userId: string) {
  const row = await one<{ subpage_list: string | null; page_comments: string | null }>(
    "SELECT subpage_list,page_comments FROM users WHERE id=?",
    userId,
  );
  return { subpageList: subpageListOf(row?.subpage_list), pageComments: pageCommentsOf(row?.page_comments) };
}
// The default is stored as NULL: a later change of the default reaches
// everyone who never chose.
export async function setUserSubpageList(user: Identity, subpageList: z.output<typeof subpageListSchema>) {
  await run("UPDATE users SET subpage_list=? WHERE id=?", subpageList === DEFAULT_SUBPAGE_LIST ? null : subpageList, user.id);
  return { subpageList };
}
export async function setUserPageComments(user: Identity, pageComments: z.output<typeof pageCommentsSchema>) {
  await run("UPDATE users SET page_comments=? WHERE id=?", pageComments === DEFAULT_PAGE_COMMENTS ? null : pageComments, user.id);
  return { pageComments };
}

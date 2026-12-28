// The question before mails are deleted for good (docs/specs/mail.md
// "Choosing several rows"): from the trash, or in a mailbox without one. The
// same for the Delete key, the open mail, the selection's bar and a row's menu. True: go on
// (also when the mails only move to the trash, which asks nothing).
import { confirmDanger } from "../confirm-dialog";
import type { MailRuntime } from "./runtime";

export async function confirmRemoval(runtime: MailRuntime, groups: { account: string; folder: string; uids: number[] }[], t: (de: string, en: string) => string): Promise<boolean> {
  const final = await Promise.all(groups.map((g) => runtime.removesForGood(g.account, g.folder)));
  const n = groups.reduce((sum, g, i) => sum + (final[i] ? g.uids.length : 0), 0);
  return (
    n === 0 ||
    confirmDanger(
      n === 1 ? t("Diese Mail endgültig löschen? Das lässt sich nicht rückgängig machen.", "Delete this mail for good? This cannot be undone.") : t(`${n} Mails endgültig löschen? Das lässt sich nicht rückgängig machen.`, `Delete ${n} mails for good? This cannot be undone.`),
      t("Endgültig löschen", "Delete permanently"),
    )
  );
}

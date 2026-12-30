// "In „Archiv“ verschoben · Rückgängig" after mails were moved or deleted
// into the trash: the same offer from the list, the open mail, a row's menu
// and the keyboard. Deleting for good asks before and offers nothing.
import type { MovedMail } from "@/lib/mail-app/moved";
import { showUndo } from "../toast";
import { folderName } from "./folder-icon";
import type { MailRuntime } from "./runtime";

type T = (de: string, en: string) => string;

// `work`: the moves just started; shown once they are done, so that a
// failed one says so instead. Rejects when one of them failed.
export async function moving(runtime: MailRuntime, work: Promise<MovedMail | null>[], t: T, onError: (error: unknown) => void) {
  const done = await Promise.allSettled(work);
  const moved = done.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
  const failed = done.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  if (!moved.length) return;
  const targets = new Set(moved.map((m) => {
    const folder = runtime.getSnapshot().folders[m.account]?.find((f) => f.path === m.folder);
    return folder ? folderName(folder, t) : m.folder;
  }));
  const [name] = targets;
  showUndo(targets.size === 1 ? t(`In „${name}“ verschoben.`, `Moved to “${name}”.`) : t("Verschoben.", "Moved."), async () => {
    try {
      const back = await Promise.all(moved.map((m) => runtime.moveBack(m)));
      if (back.includes(false)) onError(new Error(t("Die Mail liegt nicht mehr dort, wohin sie verschoben wurde.", "The mail is no longer where it was moved to.")));
    } catch (error) {
      onError(error);
    }
  });
}

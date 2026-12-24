// "Als ZIP herunterladen" (#1660, modules/folders/folder-zip.ts): asked first what the
// ZIP would hold – a refusal shows as a message instead of a broken
// download, and what stays out is said –, then the browser downloads it
// like any file.
import { reportError } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { serverMessage } from "@/modules/i18n/server-message";

type T = (de: string, en: string) => string;
type Info = { otherPages: number; lockedFolders: number; error?: string };

export async function downloadZip(url: string, t: T) {
  try {
    const answer = await fetch(`${url}${url.includes("?") ? "&" : "?"}info=1`, { cache: "no-store" });
    const info = (await answer.json()) as Info;
    if (!answer.ok) throw new Error(serverMessage(info.error));
    const link = document.createElement("a");
    link.href = url;
    link.download = "";
    document.body.append(link);
    link.click();
    link.remove();
    const left = [
      info.otherPages === 1 ? t("Eine Seite, die kein Ordner ist, ist nicht dabei.", "One page that is not a folder is not included.") : info.otherPages ? t(`${info.otherPages} Seiten, die keine Ordner sind, sind nicht dabei.`, `${info.otherPages} pages that are not folders are not included.`) : "",
      info.lockedFolders ? t("Gesperrte Unterordner sind nicht dabei.", "Locked subfolders are not included.") : "",
    ].filter(Boolean);
    showToast({ text: [t("Der Download beginnt.", "The download is starting."), ...left].join(" "), tone: "info" });
  } catch (error) {
    reportError(error);
  }
}

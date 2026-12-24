// A folder on a share link or a publication (#1658, modules/folders/folder-share.ts):
// its files as a list or as tiles, sorted by links in the address (works
// without script), opened in the same viewers as in the app. Read-only; the
// pages below it are listed by the page itself ("Unterseiten").
import { DownloadSimple, FileZip } from "@phosphor-icons/react";
import { requestLocale, serverT } from "@/modules/auth/i18n-server";
import { FILE_IMAGE_ATTRIBUTE, FILE_IMAGES_ATTRIBUTE, isViewableImage } from "@/modules/files/file-image-group";
import { publicFolderQuery, type PublicFolderFile, type PublicFolderState } from "@/modules/folders/folder-share";
import { sizeText } from "@/modules/shared/size-text";
import { FileThumb } from "@/modules/files/ui/file-thumb";
import { fileViewerProps } from "@/modules/files/file-viewer-props";
import { cn } from "@/modules/ui/cn";
import { FOLDER, folderEntry, folderLink, folderList, folderMeta, folderMore, folderName, folderPicture, folderSize, META_TEXT, TOOLBAR, TOTAL } from "./folder-styles";

// i18n-table: 2 – [order, German, English]
const SORTS: [PublicFolderState["sort"], string, string][] = [
  ["name", "Name", "Name"],
  ["date", "Datum", "Date"],
  ["size", "Größe", "Size"],
  ["kind", "Art", "Kind"],
];

const LINKS = "flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 text-md";
const LINK = "inline-flex items-center gap-1 pointer-coarse:min-h-11 text-muted-foreground no-underline hover:underline aria-[current]:font-semibold aria-[current]:text-foreground";

export async function PublicFolder({
  files,
  total,
  bytes,
  parts,
  state,
  path,
  empty,
  zip,
  folders,
}: {
  files: PublicFolderFile[];
  total: number;
  bytes: number;
  parts: number;
  state: PublicFolderState;
  // The page's address without its query.
  path: string;
  // No shared page below it either.
  empty: boolean;
  // The address of everything as one ZIP (#1660, modules/folders/folder-zip.ts).
  zip: string;
  // A shared folder below it: a ZIP even without files of its own.
  folders: boolean;
}) {
  const t = await serverT();
  const lang = await requestLocale();
  const link = (changes: Partial<PublicFolderState>) => `${path}${publicFolderQuery(state, changes)}`;
  const day = (value: string) => new Date(`${value.replace(" ", "T")}Z`).toLocaleDateString(lang, { timeZone: "UTC" });
  const images = files.filter((f) => isViewableImage(f.mime)).map((f) => ({ src: f.url, alt: f.name }));
  const { view } = state;
  const tiles = view === "tiles";
  const everything = (
    <a className="ui-button ui-button-secondary ui-size-sm justify-self-start no-underline" href={zip} rel="nofollow">
      <FileZip aria-hidden="true" />
      {t("Als ZIP herunterladen", "Download as ZIP")}
    </a>
  );
  if (!total) return empty ? <p className="text-muted-foreground">{t("Dieser Ordner ist leer.", "This folder is empty.")}</p> : folders && <div className={FOLDER}>{everything}</div>;
  return (
    <section className={FOLDER} aria-label={t("Dateien", "Files")}>
      <div className={TOOLBAR}>
        <p className={cn(TOTAL, "me-auto")}>
          {total === 1 ? t(`1 Datei · ${sizeText(bytes, lang)}`, `1 file · ${sizeText(bytes, lang)}`) : t(`${total} Dateien · ${sizeText(bytes, lang)}`, `${total} files · ${sizeText(bytes, lang)}`)}
        </p>
        {everything}
        <nav className={LINKS} aria-label={t("Sortieren nach", "Sort by")}>
          {SORTS.map(([id, de, en]) => (
            <a key={id} className={LINK} href={link({ sort: id, dir: state.sort === id && state.dir === "asc" ? "desc" : "asc", part: 1 })} aria-current={state.sort === id || undefined}>
              {t(de, en)}
              {state.sort === id && (
                <span aria-label={state.dir === "asc" ? t("aufsteigend", "ascending") : t("absteigend", "descending")}>{state.dir === "asc" ? " ↑" : " ↓"}</span>
              )}
            </a>
          ))}
        </nav>
        <nav className={LINKS} aria-label={t("Darstellung", "Layout")}>
          <a className={LINK} href={link({ view: "list" })} aria-current={!tiles || undefined}>
            {t("Liste", "List")}
          </a>
          <a className={LINK} href={link({ view: "tiles" })} aria-current={tiles || undefined}>
            {t("Kacheln", "Tiles")}
          </a>
        </nav>
      </div>
      <ul className={cn(folderList(view), tiles && "as-tiles")} aria-label={t("Dateien", "Files")} {...(images.length > 1 ? { [FILE_IMAGES_ATTRIBUTE]: JSON.stringify(images) } : {})}>
        {files.map((file) => (
          <li key={file.id} className={folderEntry(view, { shared: true })}>
            <a
              className={folderLink(view, true)}
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              title={file.name}
              {...fileViewerProps(file)}
              {...(isViewableImage(file.mime) ? { [FILE_IMAGE_ATTRIBUTE]: "" } : {})}
            >
              <span className={cn(folderPicture(view), "folder-picture")} aria-hidden="true">
                <FileThumb file={file} size={tiles ? 36 : 20} compact={!tiles} />
              </span>
              <span className={folderName(view)}>{file.name}</span>
            </a>
            <span className={folderMeta(view, { shared: true })}>
              <span className={folderSize(view)}>{sizeText(file.size, lang)}</span>
              <span className={cn(META_TEXT, "folder-date")}>{day(file.createdAt)}</span>
            </span>
            <a className={cn(folderMore(view, true), "ui-icon-button ui-size-sm")} href={file.url} download={file.name} aria-label={t(`${file.name} herunterladen`, `Download ${file.name}`)} title={t("Herunterladen", "Download")}>
              <DownloadSimple aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
      {parts > 1 && (
        <nav className={LINKS} aria-label={t("Teile", "Parts")}>
          {state.part > 1 && (
            <a className={LINK} href={link({ part: state.part - 1 })} rel="prev">
              {t("Zurück", "Previous")}
            </a>
          )}
          <span className="text-muted-foreground">{t(`Teil ${state.part} von ${parts}`, `Part ${state.part} of ${parts}`)}</span>
          {state.part < parts && (
            <a className={LINK} href={link({ part: state.part + 1 })} rel="next">
              {t("Weiter", "Next")}
            </a>
          )}
        </nav>
      )}
    </section>
  );
}

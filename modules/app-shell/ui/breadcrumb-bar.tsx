import type { Dispatch, SetStateAction } from "react";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { useWorkspaceLayout } from "./use-workspace-layout";
import type { ShortcutAction } from "@/modules/ui/keymap";
import { type StepLook, HistoryButtons } from "@/modules/settings-kit/ui/history-buttons";
import { useSettingsBack } from "@/modules/settings-kit/ui/settings-back";
import type { Bootstrap } from "@/modules/shared/types";
import type { Screen } from "./screen";
import type { Places } from "./navigation/use-places";
import type { PageData } from "./page-data";
import type { useDecryptedTitles } from "@/modules/auth/ui/e2ee";
import { parseLibraryHash, LIBRARY_HOME, libraryHash } from "@/modules/document-model/library";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import { SETTINGS_DIALOG_MEDIA } from "@/modules/settings-kit/ui/settings-frame";
import { useMediaQuery } from "@/modules/ui/ui/use-media-query";
import { SidebarSimple, ListDashes } from "@phosphor-icons/react";
import { PageBreadcrumb } from "@/modules/documents/ui/page-breadcrumb";
import { pageLocationHash } from "@/modules/ui/page-location";
import { structuralPath } from "@/modules/document-model/page-path";
export function BreadcrumbBar({
  t,
  setMobile,
  chooseCollapsed,
  docList,
  phone,
  hint,
  setDocListScreen,
  toggleDocList,
  backHint,
  forwardHint,
  describeStep,
  boot,
  screen,
  data,
  spaceCrumbs,
  titledPages,
  recordView,
  subspaceId,
  librarySpace,
  libraryPlace,
  collectionId,
  officeShown,
  missingPage,
  pageId,
  busy,
}: {
  t: ReturnType<typeof useT>;
  setMobile: ReturnType<typeof useWorkspaceLayout>["setMobile"];
  chooseCollapsed: ReturnType<typeof useWorkspaceLayout>["chooseCollapsed"];
  docList: boolean;
  phone: boolean;
  hint: (action: ShortcutAction) => string;
  setDocListScreen: Dispatch<SetStateAction<boolean>>;
  toggleDocList: () => void;
  backHint: string;
  forwardHint: string;
  describeStep: (hash: string) => StepLook;
  boot: Bootstrap;
  screen: Screen;
  data: PageData | null;
  spaceCrumbs: (id: string, current?: boolean) => { kind: string; key: string; title: string; icon: string; hash: string; current: boolean }[];
  titledPages: ReturnType<typeof useDecryptedTitles>;
  recordView: { rowId: string; title: string; icon: string; full: boolean } | null;
  subspaceId: string | null;
  librarySpace: Bootstrap["spaces"][number] | undefined;
  libraryPlace: ReturnType<typeof parseLibraryHash>;
  collectionId: string | null;
  officeShown: Places["officeShown"];
  missingPage: { id: string; status: number } | null;
  pageId: string | null;
  busy: boolean;
}) {
  // The settings are a dialog on wide screens: no breadcrumb or history
  // arrows for them in the bar behind it.
  const settingsDialog = useMediaQuery(SETTINGS_DIALOG_MEDIA, "immediate") && screen === "settings";
  // Phones: in the settings the one back arrow says where it leads.
  const settingsBack = useSettingsBack(describeStep);
  return (
    <>
    <div className="breadcrumb">
      <button
        className="icon-button mobile-menu"
        aria-label={t("Navigation öffnen", "Open navigation")}
        onClick={() => {
          setMobile(true);
          if (!isPhoneLayout()) chooseCollapsed(false);
        }}
      >
        <SidebarSimple size={21} />
      </button>
      {/* Phones: none on the main tabs (the bar below leads there). */}
      {!settingsDialog && !(phone && (screen === "home" || screen === "inbox")) && (
        <HistoryButtons
          backHint={backHint}
          forwardHint={forwardHint}
          describe={describeStep}
          named={phone && screen === "settings" ? settingsBack : undefined}
        />
      )}
      {/* The document list (#1010): on or off; on phones, where it is a
          screen of its own, the way back to it. */}
      <button
        type="button"
        className={`icon-button doclist-toggle${docList ? " active" : ""}`}
        aria-pressed={phone ? undefined : docList}
        aria-label={phone && docList ? t("Zur Dokumentliste", "To the document list") : t("Dokumentliste", "Document list")}
        title={
          phone && docList
            ? t("Zur Dokumentliste", "To the document list")
            : (docList ? t("Dokumentliste ausblenden", "Hide the document list") : t("Dokumentliste anzeigen", "Show the document list")) + hint("docList")
        }
        onClick={() => (phone && docList ? setDocListScreen(true) : toggleDocList())}
      >
        <ListDashes size={20} />
      </button>
      {/* The path of the page only, as in Notion: the workspace is in the
          sidebar; a page at the top shows just its icon and title. */}
      {settingsDialog ? null : screen === "page" && data ? (
        <PageBreadcrumb
          segments={[
            // A page in a sub-space (#818): its spaces first.
            ...spaceCrumbs(data.page.space_id),
            ...structuralPath(
              titledPages,
              { ...data.page, title: titledPages.find((p) => p.id === data.page.id)?.title ?? data.page.title },
              data.page.kind === "database" ? recordView : null,
              boot.recordParents,
            ),
          ]}
          room={phone ? 2 : 4}
        />
      ) : screen === "subspace" && subspaceId && boot.spaces.some((sp) => sp.id === subspaceId) ? (
        <PageBreadcrumb segments={spaceCrumbs(subspaceId, true)} room={phone ? 2 : 4} />
      ) : screen === "library" && librarySpace ? (
        <span className="library-crumbs inline-flex items-center gap-fixed-6 min-w-[0]">
          <a href={`#${LIBRARY_HOME}`}>{t("Bibliothek", "Library")}</a>
          <span className="breadcrumb-divider text-muted-foreground">/</span>
          {libraryPlace?.bookId ? (
            <>
              <a href={`#${libraryHash(librarySpace.id)}`}>{librarySpace.name}</a>
              <span className="breadcrumb-divider text-muted-foreground">/</span>
              {libraryPlace.chapterId ? (
                <>
                  <a href={`#${libraryHash(librarySpace.id, libraryPlace.bookId)}`}>{titledPages.find((p) => p.id === libraryPlace.bookId)?.title || t("Buch", "Book")}</a>
                  <span className="breadcrumb-divider text-muted-foreground">/</span>
                  <span>{titledPages.find((p) => p.id === libraryPlace.chapterId)?.title || t("Kapitel", "Chapter")}</span>
                </>
              ) : (
                <span>{titledPages.find((p) => p.id === libraryPlace.bookId)?.title || t("Buch", "Book")}</span>
              )}
            </>
          ) : (
            <span>{librarySpace.name}</span>
          )}
        </span>
      ) : screen === "office" && officeShown?.page ? (
        <a href={pageLocationHash({ pageId: officeShown.page.id })}>{officeShown.page.title || t("Ohne Titel", "Untitled")}</a>
      ) : (
        <span className={screen === "home" ? "breadcrumb-home" : screen === "settings" ? "breadcrumb-settings" : undefined}>
          {
            {
              home: t("Startseite", "Home"),
              trash: t("Papierkorb", "Trash"),
              inbox: t("Posteingang", "Inbox"),
              tasks: t("Meine Aufgaben", "My tasks"),
              chat: t("Chat", "Chat"),
              mail: t("Mail", "Mail"),
              meetings: t("Meetings", "Meetings"),
              calendars: t("Alle Kalender", "All calendars"),
              office: t("Office-Datei", "Office file"),
              tags: t("Tags", "Tags"),
              collection: boot.collections?.find((c) => c.id === collectionId)?.name ?? t("Sammlung", "Collection"),
              library: t("Bibliothek", "Library"),
              browse: t("Alle Seiten", "All pages"),
              graph: t("Graph", "Graph"),
              media: t("Medien", "Media"),
              study: t("Lernen", "Study"),
              settings: t("Einstellungen", "Settings"),
              subspace: t("Unterbereich", "Sub-space"),
              page: missingPage && missingPage.id === pageId && !busy ? t("Seite nicht gefunden", "Page not found") : t("Seite", "Page"),
            }[screen]
          }
        </span>
      )}
    </div>
    </>
  );
}

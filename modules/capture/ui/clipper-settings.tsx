"use client";
// Settings → Web-Clipper: a bookmarklet for the browser's bookmarks bar, the
// browser extension, the default capture database and importing the
// bookmarks file browsers export.
import { useT } from "@/modules/i18n/ui/i18n";
import { useHydrated } from "@tanstack/react-router";
import { useState } from "react";
import { BookmarkSimple, Key, PuzzlePiece, UploadSimple } from "@phosphor-icons/react";

// The extension in the Chrome Web Store (also for Edge, Brave and Opera).
export const CHROME_WEB_STORE_URL = "https://chromewebstore.google.com/detail/flowplan-web-clipper/nfbdggkpnbofffgknafclhiiopjdgkfc";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { cn } from "@/modules/ui/cn";
import { CONTROL } from "@/modules/ui/ui/form-primitives";
import { Select } from "@/modules/ui/ui/select";
import { CaptureDefaultSetting } from "./capture-target";

export function bookmarklet(origin: string) {
  // Opens the "save to Flowplan" window with title, address and the
  // selected text of the current tab.
  const code = `(()=>{const s=String(getSelection()||'').slice(0,20000);const q=new URLSearchParams({title:document.title,url:location.href,text:s});window.open('${origin}/share-target?'+q,'flowplan','width=520,height=720');})()`;
  return `javascript:${encodeURIComponent(code)}`;
}

export function ClipperSettings({
  workspaceId,
  spaces,
  canWrite,
  onImport,
}: {
  workspaceId: string;
  spaces: { id: string; name: string }[];
  canWrite: boolean;
  // Resolves to the text shown next to the button ("12 Lesezeichen importiert").
  onImport: (spaceId: string, html: string) => Promise<string>;
}) {
  const t = useT();
  const origin = useHydrated() ? location.origin : "";
  const [space, setSpace] = useState(spaces[0]?.id || "");
  const [result, setResult] = useState<{ text: string; error?: boolean } | null>(null),
    [busy, setBusy] = useState(false);
  // React refuses javascript: links in markup; the bookmarklet is exactly
  // that, so its address is set directly (it only runs when dragged into
  // the bookmarks bar and clicked there).
  return (
    <div className="clipper-settings">
      <SettingGroup
        id="clipper"
        title={t("Web-Clipper", "Web clipper")}
        description={t(
          "Speichert die geöffnete Webseite in K-Note – als Seite (auf Wunsch mit dem Artikeltext), als Eintrag in einer Datenbank oder als Lesezeichen. Markierter Text wird mitgenommen. Auf dem Handy geht das über „Teilen“ → K-Note.",
          "Saves the open web page to K-Note – as a page (with the article text if you like), as a record in a database or as a bookmark. Selected text comes along. On the phone use “Share” → K-Note.",
        )}
      >
        <SettingRow label={t("Lesezeichen-Knopf", "Bookmark button")} description={t("Zieh den Knopf in die Lesezeichenleiste deines Browsers; ein Klick darauf speichert die Seite.", "Drag the button to your browser's bookmarks bar; a click on it saves the page.")}>
          {origin && (
            <a
              href={origin}
              ref={(link) => { link?.setAttribute("href", bookmarklet(origin)); }}
              className="button bookmarklet w-fit cursor-grab border-dashed"
              onClick={(e) => e.preventDefault()}
              draggable
              title={t("In die Lesezeichenleiste ziehen", "Drag to the bookmarks bar")}
            >
              <BookmarkSimple aria-hidden /> {t("In K-Note speichern", "Save to K-Note")}
            </a>
          )}
        </SettingRow>
        <SettingRow
          label={t("Browser-Erweiterung", "Browser extension")}
          description={t(
            "Ganze Artikel, Auswahlen, Lesezeichen mit Tags und Markierungen per Rechtsklick. Für Chrome, Edge, Brave und Opera im Chrome Web Store; sie aktualisiert sich selbst. Sie meldet sich mit einem API-Token mit dem Recht „Nur Browser-Erweiterung“ an.",
            "Whole articles, selections, bookmarks with tags and highlights by right-click. For Chrome, Edge, Brave and Opera in the Chrome Web Store; it updates itself. It signs in with an API token with the permission “Browser extension only”.",
          )}
        >
          <a className="button" href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer">
            <PuzzlePiece aria-hidden /> {t("Im Chrome Web Store installieren", "Install from the Chrome Web Store")}
          </a>
          <a className="button" href={settingsHash({ area: "settings", section: "api", anchor: "tokens" })}>
            <Key aria-hidden /> {t("Token erstellen", "Create token")}
          </a>
        </SettingRow>
      </SettingGroup>
      {canWrite && <CaptureDefaultSetting workspaceId={workspaceId} />}
      <SettingGroup
        id="bookmarks"
        title={t("Browser-Lesezeichen importieren", "Import browser bookmarks")}
        description={t(
          "Exportiere deine Lesezeichen als HTML-Datei (Chrome, Edge, Firefox, Safari: „Lesezeichen exportieren“). Sie landen in der Datenbank „Lesezeichen“ des gewählten Bereichs, mit Ordnern und Datum; doppelte Links werden übersprungen.",
          "Export your bookmarks as an HTML file (Chrome, Edge, Firefox, Safari: “Export bookmarks”). They land in the “Lesezeichen” database of the chosen space, with folders and dates; duplicate links are skipped.",
        )}
      >
        <SettingRow id="bookmarks-space" label={t("Bereich für Lesezeichen", "Space for bookmarks")}>
          <Select id="bookmarks-space" className={CONTROL.md} value={space} onChange={(e) => setSpace(e.target.value)}>
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SettingRow label={t("Lesezeichen-Datei", "Bookmarks file")} description={canWrite ? t("HTML-Datei aus dem Browser.", "HTML file from the browser.") : t("Mit Leserechten lässt sich nichts importieren.", "With read access nothing can be imported.")}>
          {result && (
            <span className={cn("save-state gap-fixed-6 min-h-fixed-20", result.error ? "error" : "saved")} role={result.error ? "alert" : "status"}>
              {result.text}
            </span>
          )}
          <label className={cn("button file-label relative focus-within:shadow-field-focus", (!canWrite || busy) && "disabled")}>
            <UploadSimple aria-hidden />
            {t("Lesezeichen-Datei wählen", "Choose bookmarks file")}
            <input
              type="file"
              accept=".html,.htm"
              className="absolute size-px opacity-0"
              disabled={!canWrite || !space || busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                setResult(null);
                try {
                  setResult({ text: await onImport(space, await file.text()) });
                } catch (err) {
                  setResult({ text: err instanceof Object && "message" in err ? String(err.message) : String(err), error: true });
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
        </SettingRow>
      </SettingGroup>
    </div>
  );
}

"use client";
// The trash as a popover above the sidebar's footer: a search field, one row per
// deleted page (icon, title, where it was) with "Wiederherstellen" and "Endgültig
// löschen" as icon buttons on hover or focus. Spaces, records, files and "Papierkorb
// leeren" stay on the full page (trash-view.tsx), one link away.
import { useMemo, useRef, useState, type RefObject } from "react";
import { Popover } from "@base-ui/react/popover";
import { ArrowCounterClockwise, MagnifyingGlass, Trash } from "@phosphor-icons/react";
import type { Bootstrap, Page } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, PageIcon } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { useEscapeLayer } from "@/modules/ui/ui/escape-layers";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";

type Act = (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer | null>;
// A long trash lists its newest pages; the search reaches the rest.
const SHOWN = 100;

// "Space / … / parent": the space, a gap for the levels in between, the page above.
function pathOf(page: Page, byId: Map<string, Page>, spaces: Bootstrap["spaces"]) {
  const space = spaces.find((s) => s.id === page.space_id)?.name ?? "";
  const above: Page[] = [];
  const seen = new Set<string>([page.id]);
  for (let parent = page.parent_id ? byId.get(page.parent_id) : undefined; parent && !seen.has(parent.id); parent = parent.parent_id ? byId.get(parent.parent_id) : undefined) {
    seen.add(parent.id);
    above.push(parent);
  }
  const names = above.map((p) => p.title);
  return [space, ...(names.length > 1 ? ["…"] : []), ...(names.length ? [names[0]] : [])].filter(Boolean).join(" / ");
}

export function TrashPopover({
  open,
  onOpenChange,
  anchor,
  boot,
  act,
  onOpenAll,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: RefObject<HTMLElement | null>;
  boot: Bootstrap;
  act: Act;
  onOpenAll: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [purging, setPurging] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const days = boot.trashDays ?? 30;
  const byId = useMemo(() => new Map(boot.pages.map((p) => [p.id, p])), [boot.pages]);
  const trashed = useMemo(
    () => boot.pages.filter((p) => p.deleted_at).sort((a, b) => (b.deleted_at ?? "").localeCompare(a.deleted_at ?? "")),
    [boot.pages],
  );
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle ? trashed.filter((p) => (p.title || t("Ohne Titel", "Untitled")).toLocaleLowerCase().includes(needle)) : trashed;
  // Closing without "Open all" puts focus back on the Trash tool, or on the
  // "More" button when the tool sits in its popover; the search field unmounts.
  const closeToTool = () => {
    onOpenChange(false);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[data-sidebar-tool="trash"], .sidebar-tools-toggle')?.focus(),
    );
  };
  useEscapeLayer(open && !purging, (event) => {
    event.preventDefault();
    closeToTool();
  });
  // The trashed sub-pages that go with the page.
  const below = (page: Page) => {
    const set = new Set<string>([page.id]);
    for (let grown = true; grown; ) {
      grown = false;
      for (const p of trashed)
        if (p.parent_id && set.has(p.parent_id) && !set.has(p.id)) {
          set.add(p.id);
          grown = true;
        }
    }
    return set.size - 1;
  };
  const purgeCount = purging ? below(purging) : 0;
  async function purge() {
    if (!purging) return;
    setBusy(true);
    try {
      if (await act({ action: "page.purge", pageId: purging.id })) setPurging(null);
    } finally {
      setBusy(false);
    }
  }
  const title = t("Papierkorb", "Trash");
  return (
    <>
      <Popover.Root
        open={open}
        onOpenChange={(next, details) => {
          if (details.reason === "escape-key") return details.cancel();
          // The confirmation is a dialog above: a click in it is not "outside".
          if (!next && purging) return details.cancel();
          if (!next) {
            setQuery("");
            // Only a keyboard dismissal (focus inside) restores focus; a click elsewhere keeps its target.
            if (details.reason === "focus-out") return closeToTool();
          }
          onOpenChange(next);
        }}
      >
        <Popover.Portal>
          <Popover.Positioner
            className="trash-pop-positioner"
            anchor={anchor}
            side="top"
            align="start"
            sideOffset={6}
            collisionAvoidance={{ side: "none", align: "shift", fallbackAxisSide: "none" }}
            collisionPadding={safeCollisionPadding()}
          >
            <Popover.Popup className="dropdown trash-pop" aria-label={title} initialFocus={field} finalFocus={false}>
              <label className="trash-pop-search">
                <MagnifyingGlass size={15} aria-hidden />
                <input
                  ref={field}
                  type="search"
                  value={query}
                  placeholder={t("Seiten im Papierkorb suchen", "Search pages in Trash")}
                  aria-label={t("Seiten im Papierkorb suchen", "Search pages in Trash")}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="trash-pop-list" role="list">
                {matches.slice(0, SHOWN).map((p) => {
                  const where = pathOf(p, byId, boot.spaces);
                  const name = p.title || t("Ohne Titel", "Untitled");
                  return (
                    <div className="trash-pop-row" role="listitem" key={p.id} data-page-id={p.id}>
                      <span className="trash-pop-icon">
                        <PageIcon name={shownPageIcon(p.icon, p.kind)} />
                      </span>
                      <span className="trash-pop-text">
                        <strong>{name}</strong>
                        {where && <small>{where}</small>}
                      </span>
                      <span className="trash-pop-actions">
                        <button
                          type="button"
                          className="icon-button"
                          title={t("Wiederherstellen", "Restore")}
                          aria-label={t(`„${name}“ wiederherstellen`, `Restore “${name}”`)}
                          onClick={() => act({ action: "page.restore", pageId: p.id })}
                        >
                          <ArrowCounterClockwise size={15} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          title={t("Endgültig löschen", "Delete permanently")}
                          aria-label={t(`„${name}“ endgültig löschen`, `Delete “${name}” permanently`)}
                          onClick={() => setPurging(p)}
                        >
                          <Trash size={15} aria-hidden />
                        </button>
                      </span>
                    </div>
                  );
                })}
                {!matches.length && (
                  <p className="trash-pop-empty" role="status">
                    <strong>{needle ? t("Keine Treffer", "No matches") : t("Keine gelöschten Seiten", "No deleted pages")}</strong>
                    <small>{needle ? t("Prüfe die Schreibweise.", "Try checking for typos.") : t("Gelöschte Seiten erscheinen hier.", "Deleted pages show up here.")}</small>
                  </p>
                )}
              </div>
              <div className="trash-pop-foot">
                <span>
                  {days > 0
                    ? days === 1
                      ? t("Wird nach 1 Tag endgültig gelöscht.", "Deleted permanently after 1 day.")
                      : t(`Wird nach ${days} Tagen endgültig gelöscht.`, `Deleted permanently after ${days} days.`)
                    : t("Bleibt im Papierkorb, bis du ihn leerst.", "Stays in the trash until you empty it.")}
                </span>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenAll();
                  }}
                >
                  {t("Alles öffnen", "Open all")}
                </button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <Modal sheet open={!!purging} onClose={() => !busy && setPurging(null)} title={t("Endgültig löschen", "Delete permanently")}>
        <p>
          {purgeCount === 0
            ? t(`„${purging?.title}“ endgültig löschen?`, `Delete “${purging?.title}” permanently?`)
            : purgeCount === 1
              ? t(`„${purging?.title}“ und 1 Unterseite endgültig löschen?`, `Delete “${purging?.title}” and 1 sub-page permanently?`)
              : t(`„${purging?.title}“ und ${purgeCount} Unterseiten endgültig löschen?`, `Delete “${purging?.title}” and ${purgeCount} sub-pages permanently?`)}{" "}
          {t(
            "Inhalte, Versionen, Kommentare, Einträge und Dateien werden gelöscht. Das kann nicht rückgängig gemacht werden.",
            "Content, versions, comments, records and files are deleted. This cannot be undone.",
          )}
        </p>
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={() => setPurging(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button danger" disabled={busy} onClick={purge}>
            {t("Endgültig löschen", "Delete permanently")}
          </button>
        </div>
      </Modal>
    </>
  );
}

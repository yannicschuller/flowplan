"use client";
// Several tags at once (#1874), in Settings → Tags & Eigenschaften: the
// dialogs that merge or delete the chosen tags, and "Unbenutzte Tags
// löschen" with what goes, before anything happens. There is no way back,
// so each says what is used where (tag.usage, lib/tag-usage-server.ts).
// Loaded when one opens.
import { useEffect, useMemo, useState } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { Modal, SHEET_MEDIA, api } from "../../ui";
import { currentToast, dismissToast, showToast } from "../../toast";
import { TagChip } from "../../page-properties";
import { ScopeBadge } from "../../meta-scope";
import { foldName, type PageTag } from "@/lib/page-properties";

export type TagBulkMode = "merge" | "delete" | "unused";
type Usage = { id: string; name: string; spaceId: string | null; pages: number; records: number; elsewhere: number; below: number; unused: boolean };
type Answer = { changed: number; results: { result: string; name?: string; error?: string }[] };
// So many targets at once; the search finds the others.
const TARGETS = 50;

export default function TagBulkDialog({
  mode,
  chosen,
  tags,
  spaces,
  workspaceId,
  busy,
  run,
  onDone,
  onClose,
}: {
  mode: TagBulkMode;
  // The tags to merge or delete (none for "unused").
  chosen: PageTag[];
  // Every tag the person manages.
  tags: PageTag[];
  spaces: { id: string; name: string }[];
  workspaceId: string;
  busy: boolean;
  run: (b: Record<string, unknown>) => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [usage, setUsage] = useState<Map<string, Usage> | null>(null),
    [failed, setFailed] = useState(""),
    [kept, setKept] = useState<ReadonlySet<string>>(new Set()),
    [into, setInto] = useState(""),
    [query, setQuery] = useState("");
  // As when the dialog opened: the list behind it may change meanwhile.
  const [sources] = useState(chosen);
  // On phones the last one's "3 Tags gelöscht" lay over this one's warning.
  useEffect(() => {
    const said = currentToast();
    if (said && !said.stays && window.matchMedia(SHEET_MEDIA).matches) dismissToast(said.id);
  }, []);
  useEffect(() => {
    let live = true;
    void api<{ tags: Usage[] }>("/api/command", { action: "tag.usage", workspaceId, ...(mode === "unused" ? {} : { tagIds: sources.map((x) => x.id) }) })
      .then((r) => live && setUsage(new Map(r.tags.map((u) => [u.id, u]))))
      .catch((e) => live && setFailed((e as Error).message));
    return () => {
      live = false;
    };
  }, [mode, workspaceId, sources]);

  // Every page of a source must be allowed to carry the target: one of the
  // whole workspace or of the same space as all of them (#136).
  // The chosen ones first: mostly one of them is the one to keep.
  const targets = useMemo(() => {
    const fits = tags.filter((x) => (!x.spaceId || sources.every((s) => s.spaceId === x.spaceId)) && (sources.length > 1 || x.id !== sources[0]?.id));
    const among = new Set(sources.map((x) => x.id));
    return [...fits.filter((x) => among.has(x.id)), ...fits.filter((x) => !among.has(x.id))];
  }, [tags, sources]);
  const found = targets.filter((x) => foldName(x.name).includes(foldName(query)));
  const target = targets.find((x) => x.id === into);
  const unused = useMemo(() => [...(usage?.values() ?? [])].filter((u) => u.unused), [usage]);
  const going = mode === "unused" ? tags.filter((x) => usage?.get(x.id)?.unused && !kept.has(x.id)) : sources.filter((x) => x.id !== into || mode !== "merge");
  const uses = going.map((x) => usage?.get(x.id)).filter((u): u is Usage => !!u);
  const sum = (key: "pages" | "records" | "elsewhere") => uses.reduce((n, u) => n + u[key], 0);
  // Whole sentences: other languages count differently.
  const mergeTitle = (n: number) => (n === 1 ? t("Tag zusammenführen", "Merge tag") : t(`${n} Tags zusammenführen`, `Merge ${n} tags`));
  const deleteTitle = (n: number) => (n === 1 ? t("1 Tag löschen", "Delete 1 tag") : t(`${n} Tags löschen`, `Delete ${n} tags`));
  const where = (u: Pick<Usage, "pages" | "records" | "elsewhere">) =>
    [
      u.pages ? (u.pages === 1 ? t("1 Seite", "1 page") : t(`${u.pages} Seiten`, `${u.pages} pages`)) : "",
      u.records ? (u.records === 1 ? t("1 Eintrag", "1 record") : t(`${u.records} Einträge`, `${u.records} records`)) : "",
      u.elsewhere ? (u.elsewhere === 1 ? t("1 weitere Stelle", "1 other place") : t(`${u.elsewhere} weitere Stellen`, `${u.elsewhere} other places`)) : "",
    ]
      .filter(Boolean)
      .join(", ");

  const submit = async () => {
    const tagIds = going.map((x) => x.id);
    const result = (await run(
      mode === "merge" ? { action: "tag.mergeMany", tagIds, into } : { action: "tag.deleteMany", tagIds, used: mode === "delete" },
    )) as Answer | null;
    if (!result) return;
    const left = result.results.length - result.changed;
    const n = result.changed;
    const done =
      mode === "merge"
        ? n === 1
          ? t("1 Tag zusammengeführt", "1 tag merged")
          : t(`${n} Tags zusammengeführt`, `${n} tags merged`)
        : n === 1
          ? t("1 Tag gelöscht", "1 tag deleted")
          : t(`${n} Tags gelöscht`, `${n} tags deleted`);
    showToast({ text: left ? `${done} · ${left === 1 ? t("1 blieb unverändert", "1 stayed as it was") : t(`${left} blieben unverändert`, `${left} stayed as they were`)}` : done });
    onDone();
    onClose();
  };

  const title =
    mode === "merge"
      ? mergeTitle(sources.length)
      : mode === "delete"
        ? deleteTitle(sources.length)
        : t("Unbenutzte Tags löschen", "Delete unused tags");
  const list = (items: PageTag[]) => (
    <ul className="tag-bulk-list" aria-label={t("Betroffene Tags", "Affected tags")} tabIndex={0}>
      {items.map((x) => {
        const u = usage?.get(x.id);
        return (
          <li key={x.id}>
            <TagChip tag={x} path />
            <ScopeBadge spaceId={x.spaceId} spaces={spaces} />
            {u && <span className="muted">{where(u) || t("unbenutzt", "unused")}</span>}
          </li>
        );
      })}
    </ul>
  );
  return (
    <Modal open onClose={() => !busy && onClose()} title={title}>
      <form
        className={`tag-bulk tag-bulk-${mode}`}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {mode === "merge" && (
          <>
            <p>{t("Alles mit einem dieser Tags bekommt den Tag, den du hier wählst. Die anderen werden gelöscht.", "Everything with one of these tags gets the tag you choose here. The others are deleted.")}</p>
            {list(sources)}
            <span className="admin-search tag-bulk-search">
              <MagnifyingGlass size={16} aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t("Ziel-Tag suchen", "Search the target tag")} placeholder={t("Ziel-Tag suchen …", "Search the target tag …")} />
            </span>
            {found.length ? (
              <fieldset className="tag-bulk-list">
                <legend className="sr-only">{t("Zusammenführen in", "Merge into")}</legend>
                {[...(target && !found.slice(0, TARGETS).includes(target) ? [target] : []), ...found.slice(0, TARGETS)].map((x) => (
                  <label className="checkbox-label" key={x.id}>
                    <input type="radio" name="into" checked={into === x.id} onChange={() => setInto(x.id)} />
                    <TagChip tag={x} path />
                    <ScopeBadge spaceId={x.spaceId} spaces={spaces} />
                  </label>
                ))}
                {found.length > TARGETS && <p className="muted">{t(`${found.length - TARGETS} weitere: Suche nach dem Namen.`, `${found.length - TARGETS} more: search for the name.`)}</p>}
              </fieldset>
            ) : (
              <p className="muted">
                {targets.length
                  ? t("Kein Tag mit diesem Namen.", "No tag with this name.")
                  : t("Kein passendes Ziel: Es muss ein Tag des ganzen Arbeitsbereichs oder desselben Bereichs sein, den du verwaltest.", "No suitable target: it has to be a tag of the whole workspace or of the same space that you manage.")}
              </p>
            )}
          </>
        )}
        {mode === "unused" && (
          <>
            <p>
              {t(
                "Als benutzt gilt ein Tag, den irgendeine Seite oder ein Eintrag trägt – auch im Papierkorb und in Bereichen, die du nicht siehst – oder den ein Text, ein Filter, eine Automation, eine gespeicherte Suche, ein Dashboard, ein Workflow oder eine Vorlage nennt. Tags über einem benutzten bleiben auch.",
                "A tag counts as used when any page or record carries it, also in the trash and in spaces you do not see, or when a text, filter, automation, saved search, dashboard, workflow or template names it. Tags above a used one stay too.",
              )}
            </p>
            {usage && !unused.length && <p className="muted">{t("Alle Tags werden benutzt.", "All tags are used.")}</p>}
            {unused.length > 0 && (
              <fieldset className="tag-bulk-list">
                <legend className="sr-only">{t("Diese Tags löschen", "Delete these tags")}</legend>
                {tags
                  .filter((x) => usage?.get(x.id)?.unused)
                  .map((x) => (
                    <label className="checkbox-label" key={x.id}>
                      <input
                        type="checkbox"
                        checked={!kept.has(x.id)}
                        onChange={(e) =>
                          setKept((now) => {
                            const next = new Set(now);
                            if (e.target.checked) next.delete(x.id);
                            else next.add(x.id);
                            return next;
                          })
                        }
                      />
                      <TagChip tag={x} path />
                      <ScopeBadge spaceId={x.spaceId} spaces={spaces} />
                    </label>
                  ))}
              </fieldset>
            )}
          </>
        )}
        {mode === "delete" && list(sources)}
        {!usage && !failed && <p className="muted">{t("Wird geprüft …", "Checking …")}</p>}
        {failed && (
          <p className="tag-bulk-failed" role="alert">
            {failed}
          </p>
        )}
        {mode !== "unused" && usage && (
          <p>
            {where({ pages: sum("pages"), records: sum("records"), elsewhere: sum("elsewhere") })
              ? t(
                  `Betrifft: ${where({ pages: sum("pages"), records: sum("records"), elsewhere: sum("elsewhere") })}. Seiten mit mehreren dieser Tags zählen mehrfach.`,
                  `Affects: ${where({ pages: sum("pages"), records: sum("records"), elsewhere: sum("elsewhere") })}. Pages with several of these tags count more than once.`,
                )
              : t("Keiner dieser Tags wird benutzt.", "None of these tags is used.")}
            {sum("elsewhere") > 0 && ` ${t("Texte, Automationen, gespeicherte Suchen, Workflows und Vorlagen nennen danach weiter den alten Namen.", "Texts, automations, saved searches, workflows and templates still name the old tag afterwards.")}`}
          </p>
        )}
        {(mode !== "unused" || unused.length > 0) && <p className="muted">{t("Das lässt sich nicht rückgängig machen.", "This cannot be undone.")}</p>}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {mode === "unused" && usage && !unused.length ? t("Schließen", "Close") : t("Abbrechen", "Cancel")}
          </button>
          {(mode !== "unused" || unused.length > 0) && (
            <button className={`button ${mode === "merge" ? "primary" : "danger-solid"}`} disabled={busy || !usage || !going.length || (mode === "merge" && !target)}>
              {mode === "merge"
                ? target
                  ? t(`In „${target.name}“ zusammenführen`, `Merge into “${target.name}”`)
                  : t("Zusammenführen", "Merge")
                : deleteTitle(going.length)}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

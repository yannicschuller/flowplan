"use client";
// "An diesem Tag erledigt" (#169): below a journal day, the database records
// that became done that day, the tasks ticked off in documents (#208) and
// the flashcards the reader studied per deck (modules/journal/journal-completed.ts). Computed on every
// load, nothing is stored in the day; hidden while there is nothing.
// "Alle / Nur meine" in the header: the server filters (mine=1), and the
// choice is the reader's per journal on all devices (journal.completedMine).
import { usePanelQuery, useQuerySession } from "@/modules/ui/ui/query-boundary";
import { useEffect, useState } from "react";
import { useMutation, type UseQueryResult } from "@tanstack/react-query";
import { Cards, CheckCircle, CheckSquare } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { formatTimeOfDay } from "@/modules/ui/clock";
import { useClockVersion } from "@/modules/ui/use-clock";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";

// A record, or a task ticked off in a document (#208; `database` is then its page).
// "study": the cards studied in a deck that day (`count`; the reader's own).
type Completed = { kind?: "record" | "task" | "study"; pageId: string; rowId: string; title: string; database: string; icon: string; at: number; count?: number };
type List = { items: Completed[]; more: number; mine: boolean; all: number };

function useCompletedRefresh(refetch: UseQueryResult<List>["refetch"]) {
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === "visible") return refetch({ cancelRefetch: false });
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refetch]);
}

export function JournalCompleted({ pageId, journalId }: { pageId: string; journalId: string }) {
  const t = useT();
  // Times in the person's clock (#986, modules/ui/clock.ts).
  useClockVersion();
  const session = useQuerySession();
  const [filter, setFilter] = useState<boolean | null>(null);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const { data: list, refetch, isFetching } = usePanelQuery(["journal-completed", journalId, pageId, zone, filter], (signal) => {
    const params = new URLSearchParams({ zone });
    if (filter !== null) params.set("mine", filter ? "1" : "0");
    return api<List>(`/api/journals/${pageId}/completed?${params}`, undefined, {}, signal);
  });
  useCompletedRefresh(refetch);
  const preference = useMutation({
    scope: { id: JSON.stringify(["journal.completedMine", session?.accountId, journalId]) },
    mutationFn: (mine: boolean) => {
      if (!session) throw new Error("Session ended");
      session.signal.throwIfAborted();
      return api("/api/command", { action: "journal.completedMine", pageId: journalId, mine }, {}, session.signal);
    },
    gcTime: 0,
    retry: false,
    networkMode: "always",
  });
  const mine = filter ?? list?.mine;
  const choose = (only: boolean) => {
    if (mine === only) return;
    setFilter(only);
    preference.mutate(only, { onError: () => setFilter(null) });
  };
  // Keep the filters operable during a switch, without showing the old list.
  if (!list?.all && !(filter !== null && isFetching)) return null;
  const name = `journal-completed-${pageId}`;
  return (
    <section className="journal-completed" aria-label={t("An diesem Tag erledigt", "Completed this day")}>
      {/* The filter sits beside the heading, not in it: the heading's name
          stays the title and the count (#743). */}
      <div className="journal-completed-head flex items-center gap-fixed-6 m-[0_0_theme(--spacing-fixed-8)]">
        <h3>
          <CheckCircle size={15} weight="fill" aria-hidden="true" /> {t("An diesem Tag erledigt", "Completed this day")}
          <span className="journal-completed-count [font-variant-numeric:tabular-nums] [font-weight:500]">{list && list.items.length + list.more}</span>
        </h3>
        <span className="segmented journal-completed-filter" role="radiogroup" aria-label={t("Erledigtes", "Completed items")}>
          <label data-active={!mine}>
            <input type="radio" name={name} checked={!mine} onChange={() => choose(false)} />
            {t("Alle", "All")}
          </label>
          <label data-active={mine}>
            <input type="radio" name={name} checked={mine} onChange={() => choose(true)} />
            {t("Nur meine", "Only mine")}
          </label>
        </span>
      </div>
      {list && (list.items.length ? (
        <ul>
          {list.items.map((item) => (
            <li key={`${item.kind || "record"}-${item.pageId}-${item.rowId}-${item.kind === "task" ? item.title : ""}`} data-kind={item.kind || "record"}>
              <time dateTime={new Date(item.at).toISOString()}>{formatTimeOfDay(item.at, LOCALE_TAG)}</time>
              {item.kind === "study" ? (
                <a href={`/#page=${item.pageId}`}>
                  <Cards size={13} aria-label={t("Lernkarten", "Flashcards")} className="journal-completed-task" />
                  {item.count === 1 ? t("1 Karte gelernt", "Studied 1 card") : t(`${item.count ?? 0} Karten gelernt`, `Studied ${item.count ?? 0} cards`)}
                </a>
              ) : (
                <a href={item.rowId ? `/#page=${item.pageId}&row=${item.rowId}` : `/#page=${item.pageId}`}>
                  {item.kind === "task" && <CheckSquare size={13} aria-label={t("Aufgabe", "Task")} className="journal-completed-task" />}
                  {item.title || (item.kind === "task" ? t("Ohne Text", "No text") : t("Ohne Titel", "Untitled"))}
                </a>
              )}
              <small>
                {item.kind === "study"
                  ? t(`in ${item.database || t("Ohne Titel", "Untitled")}`, `in ${item.database || t("Ohne Titel", "Untitled")}`)
                  : item.database || (item.kind === "task" ? t("Ohne Titel", "Untitled") : t("Datenbank", "Database"))}
              </small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="journal-completed-empty m-[0] text-muted-foreground">
          {t("Nichts davon hast du erledigt oder ist dir zugewiesen.", "None of it was done by you or is assigned to you.")}
        </p>
      ))}
      {list && list.more > 0 && (
        <p className="journal-completed-more m-[theme(--spacing-fixed-6)_0_0] text-muted-foreground">
          {t(`und ${list.more} weitere`, `and ${list.more} more`)}
        </p>
      )}
    </section>
  );
}

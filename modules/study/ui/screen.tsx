"use client";
// The screen #study, "Lernen" (docs/specs/flashcards.md §2.6, §6.1): every
// deck of the workspace with what is left today – the person's own counts
// from one aggregated query (modules/study/study-stats.ts studyDue), not a queue per
// deck –, a session per deck, "Alle Stapel lernen" (the decks one after
// the other, each within its own limits), the streak and the statistics
// over all decks – and "Aus Anki importieren" (modules/study/ui/anki-import.tsx).
// Also the daily study reminder ("Lernerinnerung", modules/study/study-reminders.ts):
// on or off and its time, saved with study.reminder for all workspaces.
import { DatePart } from "@/modules/ui/ui/date-part";
import { useEffectEvent, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useQueryClient } from "@tanstack/react-query";
import { usePanelKey, usePanelQuery } from "@/modules/ui/ui/query-boundary";
import dynamic from "@/modules/ui/ui/lazy-view";
import { BellRinging, Cards, ChartBar, DownloadSimple, Fire, Play } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PageIcon, api } from "@/modules/ui/ui/ui";
import { Switch } from "@/modules/ui/ui/form-primitives";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { StudyFocus } from "./focus";
import { StudyStatsPanel } from "./stats";
import { useStudyPending } from "./offline";
import { StudyPendingNote } from "./pending";
import { cn } from "@/modules/ui/cn";
import type { Space } from "@/modules/shared/types";
import { localZone } from "@/modules/ui/ui/format";
import type { DueDeck } from "@/modules/study/study-stats";

const StudyAnkiImport = dynamic(() => import("./anki-import"), { ssr: false });

type Due = { day: string; zone: string; decks: DueDeck[]; streak: number; reminder?: string | null };
const left = (d: DueDeck) => d.new + d.learning + d.review;
const DEFAULT_REMINDER = "18:00";

function StudyReminder({ value, onSaved }: { value: string | null; onSaved: (value: string | null) => void }) {
  const t = useT();
  const [draft, setDraft] = useState(value || DEFAULT_REMINDER),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [saved, setSaved] = useState(value);
  if (saved !== value) {
    setSaved(value);
    setDraft(value || DEFAULT_REMINDER);
  }
  const save = async (next: string | null) => {
    setBusy(true);
    try {
      await api("/api/command", { action: "study.reminder", remindAt: next, zone: localZone() });
      onSaved(next);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  // A new time is saved shortly after it was chosen (phones close their
  // time picker without leaving the field), and when the field is left.
  const saveDraft = useEffectEvent(() => {
    if (!busy) return save(draft);
  });
  useSubscription(() => {
    const timer = value && draft !== value ? setTimeout(() => saveDraft(), 800) : undefined;
    return () => clearTimeout(timer);
  }, [draft, value]);
  return (
    <section className="study-reminder" aria-labelledby="study-screen-reminder">
      <h3 id="study-screen-reminder" className="mx-0 mt-0 mb-2.5 flex items-center gap-1.5 text-lg">
        <BellRinging aria-hidden /> {t("Lernerinnerung", "Study reminder")}
      </h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Switch checked={!!value} disabled={busy} label={t("Täglich an fällige Karten erinnern", "Remind me daily of due cards")} onChange={(on) => save(on ? draft : null)} />
        <span>{t("Täglich erinnern um", "Remind me daily at")}</span>
        <DatePart
          type="time"
          className="font-time"
          step={300}
          value={draft}
          disabled={busy}
          aria-label={t("Uhrzeit der Lernerinnerung", "Time of the study reminder")}
          onChange={(e) => setDraft(e.target.value.slice(0, 5) || DEFAULT_REMINDER)}
          onBlur={() => {
            if (value && draft !== value && !busy) return save(draft);
          }}
        />
      </div>
      <p className="muted mx-0 mt-2 mb-0 text-md">
        {t(
          "Nur an Tagen, an denen Karten fällig sind und du noch nicht gelernt hast. Nach 30 Tagen ohne Lernen pausiert die Erinnerung. Wohin sie kommt, stellst du unter Einstellungen → Benachrichtigungen bei „Lernerinnerungen“ ein.",
          "Only on days with cards due that you have not studied yet. After 30 days without studying the reminder pauses. Where it arrives you choose under Settings → Notifications at “Study reminders”.",
        )}
      </p>
      {error && (
        <p className="study-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

// New, learning phase, due: coloured numbers with their word, no frame (they
// are no buttons); a zero is quiet. The same three words everywhere.
// Tailwind (unit U4+): study-deck-count and its new/learning/review stay as
// hooks (tests/browser/study-phase2.spec.ts).
const COUNT_NUMBER = { new: "text-study-new", learning: "text-study-learning", review: "text-study-review" } as const;
// The main action of "Heute" fills its line in a narrow main area (was the
// @container main rule .study-today .study-actions > .primary of app/study.css).
const TODAY_START = "study-main-narrow:flex-[1_1_100%] study-main-narrow:justify-center study-main-narrow:min-h-12 study-main-narrow:text-lg";
function StudyCounts({ counts, className }: { counts: { new: number; learning: number; review: number }; className: string }) {
  const t = useT();
  const parts = [
    { key: "new", n: counts.new, label: t("neu", "new") },
    { key: "learning", n: counts.learning, label: t("in der Lernphase", "learning") },
    { key: "review", n: counts.review, label: t("fällig", "due||cards") },
  ] as const;
  return (
    <span className={cn("flex flex-wrap gap-x-3 gap-y-0.5 text-secondary-text tabular-nums study-phone:col-[1/-1] study-phone:row-2 study-phone:flex-wrap", className)}>
      {parts.map((p) => (
        <span key={p.key} className={cn("study-deck-count whitespace-nowrap", p.key)}>
          <b className={p.n ? cn("font-demibold", COUNT_NUMBER[p.key]) : "font-medium text-secondary-text"}>{p.n}</b> {p.label}
        </span>
      ))}
    </span>
  );
}

export function StudyScreen({ workspaceId, userId, spaces = [], onOpenPage }: { workspaceId: string; userId?: string; spaces?: Pick<Space, "id" | "name">[]; onOpenPage: (pageId: string) => void }) {
  const t = useT();
  // The decks of a running session, and which one is on.
  const [session, setSession] = useState<{ decks: DueDeck[]; index: number } | null>(null),
    [version, setVersion] = useState(0),
    [anki, setAnki] = useState(false);
  const client = useQueryClient();
  const params = new URLSearchParams({ workspace: workspaceId, zone: localZone() });
  const key = ["study-due", params.toString()];
  const queryKey = usePanelKey(key);
  const { data: due, error, refetch } = usePanelQuery(key, (signal) =>
    api<Due>(`/api/study/due?${params}`, undefined, {}, signal),
  );
  const refresh = () => {
    setVersion((v) => v + 1);
    return refetch();
  };
  const pending = useStudyPending(userId);
  const decks = due?.decks || [];
  const open = decks.filter((d) => left(d) > 0);
  const total = open.reduce((n, d) => n + left(d), 0);
  const sum = decks.reduce((n, d) => ({ new: n.new + d.new, learning: n.learning + d.learning, review: n.review + d.review }), { new: 0, learning: 0, review: 0 });
  const current = session ? session.decks[session.index] : null;
  const following = session && session.index + 1 < session.decks.length ? session.decks[session.index + 1] : null;
  return (
    <div className="study-screen mx-auto flex max-w-215 flex-col gap-6 px-4 pt-6 pb-15">
      <header className="flex flex-wrap items-center gap-x-4.5 gap-y-2.5">
        <h1 className="m-0 flex items-center gap-2.5 font-display text-[2rem] font-display-face study-phone:text-[1.625rem]">
          <Cards aria-hidden /> {t("Lernen", "Study")}
        </h1>
        {spaces.length > 0 && (
          <button type="button" className="button compact order-3 ml-auto" onClick={() => setAnki(true)}>
            <DownloadSimple aria-hidden /> {t("Aus Anki importieren", "Import from Anki")}
          </button>
        )}
        {due && due.streak > 0 && (
          <span className="inline-flex items-center gap-1.25 font-semibold py-0.75 px-2.5 rounded-control border border-border [&_svg]:text-study-learning" title={t(`${due.streak} Lerntage in Folge`, `${due.streak} study days in a row`)}>
            <Fire aria-hidden weight="fill" /> {due.streak === 1 ? t("Serie: 1 Tag", "Streak: 1 day") : t(`Serie: ${due.streak} Tage`, `Streak: ${due.streak} days`)}
          </span>
        )}
      </header>
      {error && (
        <p className="study-error" role="alert">
          {error.message}
        </p>
      )}
      <StudyPendingNote count={pending} />
      {!due && !error && <p className="muted">{t("Stapel werden geladen …", "Loading decks …")}</p>}
      {due && !decks.length && (
        <div className="items-center text-center mx-auto mt-10 mb-0 max-w-130 text-muted-foreground">
          <Cards size={32} aria-hidden />
          <h3 className="text-foreground m-0">{t("Noch keine Lernkarten", "No flashcards yet")}</h3>
          <p className="muted">
            {t(
              "Erstelle eine neue Datenbank der Art „Lernkarten“ oder füge einer Datenbank die Ansicht „Lernen“ hinzu – jeder Eintrag wird zur Karte.",
              "Create a database of the kind “Flashcards” or add the view “Study” to a database – every record becomes a card.",
            )}
          </p>
        </div>
      )}
      {decks.length > 0 && (
        <section className="study-today" aria-labelledby="study-screen-today">
          {/* "Heute dran" counts what a session would show today: new cards,
              cards in the learning phase and due reviews. "Fällig" is only
              the reviews, the same word as in each deck's counts below. */}
          <div className="mx-0 mt-0 mb-3 flex flex-wrap items-baseline gap-x-3.5 gap-y-1 text-lg" aria-live="polite">
            <h3 id="study-screen-today" className="m-0 text-[1.125rem] font-semibold">
              {total === 0
                ? t("Für heute ist alles gelernt.", "Everything is studied for today.")
                : total === 1
                  ? t("Heute dran: 1 Karte", "Today: 1 card")
                  : t(`Heute dran: ${total} Karten`, `Today: ${total} cards`)}
            </h3>
            {total > 0 && <StudyCounts counts={sum} className="text-md" />}
          </div>
          <div className="study-actions flex flex-wrap gap-2.25">
            <button className={`button primary ${TODAY_START}`} disabled={!open.length} onClick={() => setSession({ decks: open, index: 0 })}>
              <Play aria-hidden weight="fill" /> {t("Alle Stapel lernen", "Study all decks")}
            </button>
          </div>
          <ul className="study-deck-list mx-0 mt-4 mb-2 display-grid list-none gap-0.5 p-0">
            {decks.map((d) => (
              <li key={d.pageId} className={cn("display-grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2.5 border-b border-b-border px-1 py-1.5 study-phone:grid-cols-[minmax(0,1fr)_auto]", !left(d) && "opacity-72")}>
                <button type="button" className="font-deck-name flex min-w-0 [&_span]:truncate cursor-pointer items-center justify-start gap-2 rounded-control [border:0] [background:none] p-1 text-left text-foreground hover-any:[background:var(--hover)]" onClick={() => onOpenPage(d.pageId)} title={t("Stapel öffnen", "Open the deck")}>
                  <PageIcon name={shownPageIcon(d.icon, "database")} size={16} />
                  <span className="truncate">{d.title || t("Ohne Titel", "Untitled")}</span>
                </button>
                <StudyCounts counts={d} className="text-sm" />
                <button className="button compact" disabled={!left(d)} onClick={() => setSession({ decks: [d], index: 0 })} aria-label={t(`${d.title || t("Ohne Titel", "Untitled")} lernen`, `Study ${d.title || t("Ohne Titel", "Untitled")}`)}>
                  <Play aria-hidden weight="fill" /> {t("Lernen", "Study")}
                </button>
              </li>
            ))}
          </ul>
          <p className="muted">{t("Die Zahlen gelten für den ganzen Stapel; Ansichten mit Filtern lernen davon nur einen Teil.", "The numbers are for the whole deck; views with filters study only part of it.")}</p>
        </section>
      )}
      {due && decks.length > 0 && <StudyReminder value={due.reminder ?? null} onSaved={(reminder) => client.setQueryData<Due>(queryKey, (d) => (d ? { ...d, reminder } : d))} />}
      {decks.length > 0 && (
        <section aria-labelledby="study-screen-stats">
          <h3 id="study-screen-stats" className="mx-0 mt-0 mb-3 flex items-center gap-1.5 text-lg">
            <ChartBar aria-hidden /> {t("Statistik aller Stapel", "Statistics of all decks")}
          </h3>
          <StudyStatsPanel workspaceId={workspaceId} version={version} />
        </section>
      )}
      {anki && (
        <StudyAnkiImport
          open={anki}
          onClose={() => {
            setAnki(false);
            return refresh();
          }}
          workspaceId={workspaceId}
          spaces={spaces}
          onOpenPage={onOpenPage}
        />
      )}
      {current && (
        <StudyFocus
          key={current.pageId}
          pageId={current.pageId}
          title={current.title || t("Lernen", "Study")}
          next={following ? { title: following.title || t("Ohne Titel", "Untitled"), start: () => setSession((s) => (s ? { ...s, index: s.index + 1 } : s)) } : undefined}
          onClose={() => {
            setSession(null);
            return refresh();
          }}
        />
      )}
    </div>
  );
}
export default StudyScreen;

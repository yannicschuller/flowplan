"use client";
// The study view of a shared or published deck (docs/specs/flashcards.md
// §7.3): "Durchblättern" – the cards as a grid, rendered on the server; a
// click (or "Umdrehen") turns a card – and "Üben", the focus mode without an
// account (./study/public-practice.tsx, loaded when started). The practice
// keeps its state in this browser only; "Fortschritt löschen" removes it.
// A signed-in member of the workspace gets "In Flowplan lernen" instead of
// a state in the browser: the session of this view in the app (#340).
import dynamic from "@/modules/ui/ui/lazy-view";
import { useState, useSyncExternalStore } from "react";
import { useHydrated } from "@tanstack/react-router";
import { ArrowsClockwise, Cards, GraduationCap } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Side } from "./card-parts";
import { OcclusionImage } from "./occlusion-image";
import { hasProgress, progressKey } from "@/modules/study/public-study-key";
import type { PublicStudyCard } from "@/modules/study/public-study-types";

// Tailwind (unit U4+): class names kept as hooks of tests, scenes and the
// style-snapshot states: public-flashcard with flipped, public-flashcard-back,
// public-flashcard-turn, public-flashcard-reveal, public-study-modes,
// study-context, study-extra, occlusion-answer; study-text (./card-parts.tsx)
// takes the card's size here.
const CONTEXT = "study-context text-center text-secondary-text text-lg";
const EXTRA = "study-extra mt-3.5 text-secondary-text";
const TURN = "text-button public-flashcard-turn self-end items-center gap-1 mt-auto text-[0.85rem]";

const PublicPractice = dynamic(() => import("./public-practice"), { ssr: false });

// Until the script runs (or without JavaScript), a card turns with
// <details>: the back opens below the front, in the server's HTML (#340).
function FlashCard({ card, pageId, token, index, live }: { card: PublicStudyCard; pageId: string; token: string; index: number; live: boolean }) {
  const t = useT();
  const [flipped, setFlipped] = useState(false);
  const turn = () => setFlipped((f) => !f);
  const side = (s: PublicStudyCard["front"]) => <Side side={s} pageId={pageId} shareToken={token} />;
  const answer = card.occlusion ? ("text" in card.back ? card.back.text : "") : "";
  // A cloze shows its answer in place of the front once turned; under
  // <details> the front stays, so the back carries it.
  const back = (
    <div className="public-flashcard-back flex flex-col gap-2 pt-2.5 border-t border-t-border [.public-flashcard-reveal>&]:mt-2.5">
      {!card.occlusion && (card.kind !== "cloze" || !live) && side(card.back)}
      {answer && <p className="study-text occlusion-answer m-0 whitespace-pre-wrap font-semibold">{answer}</p>}
      {card.note && <div className={EXTRA}>{side(card.note)}</div>}
      {card.extra && <div className={EXTRA}>{side(card.extra)}</div>}
    </div>
  );
  const turnLabel = (
    <>
      <ArrowsClockwise aria-hidden size={14} /> {flipped ? t("Vorderseite", "Front") : t("Umdrehen", "Turn over")}
    </>
  );
  return (
    <li className="flex min-w-0">
      <article
        className={`public-flashcard flex-1 min-w-0 flex flex-col justify-center gap-2.5 min-h-37.5 pt-4.5 px-4.5 pb-3 border rounded-[0.75rem] [background:var(--surface)] shadow-raised cursor-pointer wrap-anywhere [&_.study-text]:m-0 [&_.study-text]:text-[1.05rem] [&_.occlusion-frame_img]:max-h-65 ${
          flipped ? "flipped [border-color:color-mix(in_srgb,var(--accent-strong,var(--blue))_45%,var(--border))]" : "border-border"
        }`}
        aria-label={t(`Karte ${index}`, `Card ${index}`)}
        onClick={(e) => {
          // Links and media in the card keep their clicks.
          if (e.target instanceof Element && e.target.closest("a, button, video, audio, input, summary")) return;
          turn();
        }}
      >
        {card.context && <div className={CONTEXT}>{side(card.context)}</div>}
        {card.occlusion ? (
          <OcclusionImage occlusion={card.occlusion} reveal={flipped} />
        ) : card.kind === "cloze" ? (
          side(flipped ? card.back : card.front)
        ) : (
          <div>{side(card.front)}</div>
        )}
        {!flipped && card.hint && <div className="muted text-[0.9rem]">{side(card.hint)}</div>}
        {live ? (
          <>
            {flipped && back}
            <button type="button" className={`${TURN} inline-flex`} aria-pressed={flipped} onClick={turn}>
              {turnLabel}
            </button>
          </>
        ) : (
          <details className="public-flashcard-reveal mt-auto">
            <summary className={`${TURN} flex w-fit ml-auto list-none cursor-pointer [&::-webkit-details-marker]:hidden`}>{turnLabel}</summary>
            {back}
          </details>
        )}
      </article>
    </li>
  );
}

function subscribeProgress(update: () => void) {
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

export function PublicStudy({
  token,
  pageId,
  viewId,
  title,
  cards,
  total,
  first,
  pages,
  memberHref,
}: {
  token: string;
  pageId: string;
  viewId?: string;
  title: string;
  cards: PublicStudyCard[];
  total: number;
  // The number of the first card shown, and links to the other parts.
  first: number;
  pages: { previous?: string; next?: string };
  // "In Flowplan lernen" for a signed-in member.
  memberHref?: string;
}) {
  const t = useT();
  const [practice, setPractice] = useState(false);
  const [status, setStatus] = useState("");
  // The script runs: cards turn with their button instead of <details>.
  const live = useHydrated();
  const stored = useSyncExternalStore(subscribeProgress, () => {
    try {
      return hasProgress(token, window.localStorage);
    } catch {
      return false;
    }
  }, () => false);
  return (
    <section className="mt-2" aria-label={t("Lernkarten", "Flashcards")}>
      <div className="flex flex-wrap items-center gap-y-2 gap-x-3 mb-4">
        <div className="public-study-modes inline-flex gap-1.5" role="group" aria-label={t("Lernen", "Study")}>
          <button type="button" className="button compact aria-pressed:border-(--accent-strong,var(--blue)) aria-pressed:text-(--accent-strong,var(--blue))" aria-pressed={!practice}>
            <Cards aria-hidden size={16} /> {t("Durchblättern", "Browse")}
          </button>
          <button type="button" className="button compact primary" aria-pressed={practice} disabled={!live || !total} onClick={() => {
            setStatus("");
            setPractice(true);
          }}>
            <GraduationCap aria-hidden size={16} /> {t("Üben", "Practise")}
          </button>
        </div>
        <span className="muted mr-auto">{total === 1 ? t("1 Karte", "1 card") : t(`${total} Karten`, `${total} cards`)}</span>
        {memberHref && (
          <a className="button compact" href={memberHref}>
            {t("In K-Note lernen", "Study in K-Note")}
          </a>
        )}
        {stored && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              try {
                window.localStorage.removeItem(progressKey(token));
              } catch {
                return;
              }
              setStatus(t("Fortschritt gelöscht.", "Progress deleted."));
            }}
          >
            {t("Fortschritt löschen", "Delete progress")}
          </button>
        )}
      </div>
      <p className="sr-only" role="status">
        {status}
      </p>
      {cards.length ? (
        <ol className="list-none m-0 p-0 display-grid grid-cols-[repeat(auto-fill,minmax(min(100%,16.25rem),1fr))] gap-3.5" start={first}>
          {cards.map((card, i) => (
            <FlashCard key={`${card.rowId}:${card.sub}`} card={card} pageId={pageId} token={token} index={first + i} live={live} />
          ))}
        </ol>
      ) : (
        <p className="muted">{t("Dieser Stapel hat noch keine Karten.", "This deck has no cards yet.")}</p>
      )}
      {(pages.previous || pages.next) && (
        <nav className="public-month flex items-center gap-fixed-12 justify-between mt-4.5" aria-label={t("Weitere Karten", "More cards")}>
          {pages.previous ? <a href={pages.previous}>← {t("Vorherige Karten", "Previous cards")}</a> : <span />}
          <span className="muted">{t(`Karten ${first}–${first + cards.length - 1} von ${total}`, `Cards ${first}–${first + cards.length - 1} of ${total}`)}</span>
          {pages.next ? <a href={pages.next}>{t("Nächste Karten", "Next cards")} →</a> : <span />}
        </nav>
      )}
      {practice && (
        <PublicPractice
          key={JSON.stringify([token, pageId, viewId])}
          token={token}
          pageId={pageId}
          viewId={viewId}
          title={title}
          onClose={() => setPractice(false)}
          onCleared={() => setStatus(t("Fortschritt gelöscht.", "Progress deleted."))}
        />
      )}
    </section>
  );
}

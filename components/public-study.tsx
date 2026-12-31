"use client";
// The study view of a shared or published deck (docs/specs/flashcards.md
// §7.3): "Durchblättern" – the cards as a grid, rendered on the server; a
// click (or "Umdrehen") turns a card – and "Üben", the focus mode without an
// account (./study/public-practice.tsx, loaded when started). The practice
// keeps its state in this browser only; "Fortschritt löschen" removes it.
// A signed-in member of the workspace gets "In Flowplan lernen" instead of
// a state in the browser: the session of this view in the app (#340).
import dynamic from "next/dynamic";
import { loadView } from "./load-view";
import { useEffect, useRef, useState } from "react";
import { ArrowsClockwise, Cards, GraduationCap } from "@phosphor-icons/react";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { Side } from "./study/card-parts";
import { OcclusionImage } from "./study/occlusion-image";
import { hasProgress, progressKey } from "@/lib/public-study-key";
import type { PublicStudyCard } from "@/lib/shared-study";

const PublicPractice = dynamic(() => loadView(() => import("./study/public-practice")), { ssr: false });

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
    <div className="public-flashcard-back">
      {!card.occlusion && (card.kind !== "cloze" || !live) && side(card.back)}
      {answer && <p className="study-text occlusion-answer">{answer}</p>}
      {card.note && <div className="study-extra">{side(card.note)}</div>}
      {card.extra && <div className="study-extra">{side(card.extra)}</div>}
    </div>
  );
  const turnLabel = (
    <>
      <ArrowsClockwise aria-hidden size={14} /> {flipped ? t("Vorderseite", "Front") : t("Umdrehen", "Turn over")}
    </>
  );
  return (
    <li>
      <article
        className={`public-flashcard${flipped ? " flipped" : ""}`}
        aria-label={t(`Karte ${index}`, `Card ${index}`)}
        onClick={(e) => {
          // Links and media in the card keep their clicks.
          if ((e.target as HTMLElement).closest("a, button, video, audio, input, summary")) return;
          turn();
        }}
      >
        {card.context && <div className="study-context">{side(card.context)}</div>}
        {card.occlusion ? (
          <OcclusionImage occlusion={card.occlusion} reveal={flipped} />
        ) : card.kind === "cloze" ? (
          side(flipped ? card.back : card.front)
        ) : (
          <div className="public-flashcard-front">{side(card.front)}</div>
        )}
        {!flipped && card.hint && <div className="public-flashcard-hint muted">{side(card.hint)}</div>}
        {live ? (
          <>
            {flipped && back}
            <button type="button" className="text-button public-flashcard-turn" aria-pressed={flipped} onClick={turn}>
              {turnLabel}
            </button>
          </>
        ) : (
          <details className="public-flashcard-reveal">
            <summary className="text-button public-flashcard-turn">{turnLabel}</summary>
            {back}
          </details>
        )}
      </article>
    </li>
  );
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
  const [stored, setStored] = useState(false);
  const [status, setStatus] = useState("");
  const list = useRef<HTMLOListElement>(null);
  // The script runs: cards turn with their button instead of <details>.
  const [live, setLive] = useState(false);
  useEffect(() => setLive(true), []);
  const read = () => {
    try {
      setStored(hasProgress(token, window.localStorage));
    } catch {
      setStored(false);
    }
  };
  useEffect(read, [token]);
  return (
    <section className="public-study" aria-label={t("Lernkarten", "Flashcards")}>
      <div className="public-study-bar">
        <div className="public-study-modes" role="group" aria-label={t("Lernen", "Study")}>
          <button type="button" className="button compact" aria-pressed={!practice} onClick={() => list.current?.scrollIntoView({ block: "start" })}>
            <Cards aria-hidden size={16} /> {t("Durchblättern", "Browse")}
          </button>
          <button type="button" className="button compact primary" aria-pressed={practice} disabled={!total} onClick={() => setPractice(true)}>
            <GraduationCap aria-hidden size={16} /> {t("Üben", "Practise")}
          </button>
        </div>
        <span className="muted public-study-count">{total === 1 ? t("1 Karte", "1 card") : t(`${total} Karten`, `${total} cards`)}</span>
        {memberHref && (
          <a className="button compact" href={memberHref}>
            {t("In Flowplan lernen", "Study in Flowplan")}
          </a>
        )}
        {stored && (
          <button
            type="button"
            className="text-button"
            onClick={async () => {
              if (!(await confirmDanger(t("Fortschritt löschen? Er liegt nur in diesem Browser und lässt sich nicht wiederherstellen.", "Delete your progress? It is kept in this browser only and cannot be restored."), t("Löschen", "Delete")))) return;
              try {
                window.localStorage.removeItem(progressKey(token));
              } catch {}
              read();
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
        <ol ref={list} className="public-study-grid" start={first}>
          {cards.map((card, i) => (
            <FlashCard key={`${card.rowId}:${card.sub}`} card={card} pageId={pageId} token={token} index={first + i} live={live} />
          ))}
        </ol>
      ) : (
        <p className="muted">{t("Dieser Stapel hat noch keine Karten.", "This deck has no cards yet.")}</p>
      )}
      {(pages.previous || pages.next) && (
        <nav className="public-month public-study-pages" aria-label={t("Weitere Karten", "More cards")}>
          {pages.previous ? <a href={pages.previous}>← {t("Vorherige Karten", "Previous cards")}</a> : <span />}
          <span className="muted">{t(`Karten ${first}–${first + cards.length - 1} von ${total}`, `Cards ${first}–${first + cards.length - 1} of ${total}`)}</span>
          {pages.next ? <a href={pages.next}>{t("Nächste Karten", "Next cards")} →</a> : <span />}
        </nav>
      )}
      {practice && (
        <PublicPractice
          token={token}
          pageId={pageId}
          viewId={viewId}
          title={title}
          onClose={() => {
            setPractice(false);
            read();
          }}
        />
      )}
    </section>
  );
}

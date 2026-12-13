"use client";
// "Üben" on a public link (docs/specs/flashcards.md §7.3): the focus mode
// (./focus-core.tsx) without an account. The cards come from the share
// (GET /api/share/<token>?study=1, modules/publishing/shared-study.ts, in parts of 2000),
// the learning state stays in this browser (modules/study/public-study-progress.ts) –
// nothing about the practice goes to the server. Loaded only when a visitor
// starts it (modules/study/ui/public-study.tsx).
import { useMemo, useRef, useState } from "react";
import { Info } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { FocusSession, type FocusBackend } from "./focus-core";
import { currentDeck, practiceParams, practiceQueue, progressStore, MAX_DAY_REVIEWS } from "@/modules/study/public-study-progress";
import type { PublicStudyAnswer, PublicStudyCard } from "@/modules/study/public-study-types";
import { localZone } from "@/modules/ui/ui/format";

// At most this many parts of 2000 cards are fetched.
const MAX_PARTS = 10;

async function fetchCards(token: string, pageId: string, viewId: string | undefined) {
  const cards: PublicStudyCard[] = [];
  let first: PublicStudyAnswer | null = null;
  let offset: number | null = 0;
  for (let part = 0; part < MAX_PARTS && offset !== null; part++) {
    const query = new URLSearchParams({ study: "1", pageId, offset: String(offset) });
    if (viewId) query.set("viewId", viewId);
    const response = await fetch(`/api/share/${encodeURIComponent(token)}?${query}`, { cache: "no-store", credentials: "same-origin" });
    const body: PublicStudyAnswer & { error?: string } = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || response.statusText);
    first ??= body;
    cards.push(...body.cards);
    offset = body.next;
  }
  return { ...first!, cards };
}

function localStore(): Storage | null {
  try {
    return globalThis.window?.localStorage ?? null;
  } catch {
    return null;
  }
}

export default function PublicPractice({
  token,
  pageId,
  viewId,
  title,
  onClose,
  onCleared,
}: {
  token: string;
  pageId: string;
  viewId?: string;
  title: string;
  onClose: () => void;
  onCleared: () => void;
}) {
  const t = useT();
  const [zone] = useState(localZone);
  const [store] = useState(() => progressStore(token, localStore()));
  const [noted, setNoted] = useState(() => !!store.read().noted);
  const deck = useRef<Promise<Awaited<ReturnType<typeof fetchCards>>> | null>(null);
  const backend = useMemo<FocusBackend>(() => {
    const cards = () => (deck.current ??= fetchCards(token, pageId, viewId));
    const progressOf = async (now: number) => {
      const { settings } = await cards();
      return currentDeck(store.read().decks[pageId], practiceParams(settings), now, zone);
    };
    const save = (progress: Awaited<ReturnType<typeof progressOf>>) => {
      const all = store.read();
      store.write({ ...all, decks: { ...all.decks, [pageId]: progress } });
    };
    const queue = async (limit: number, ahead = false) => {
      const answer = await cards();
      const now = Date.now();
      const progress = await progressOf(now);
      const { options: _options, ...batch } = practiceQueue({ pageId, title: answer.title, settings: answer.settings, cards: answer.cards, progress }, { now, zone, limit, ahead });
      return { ...batch, settings: { ...batch.settings, typedCompare: answer.settings.typedCompare } };
    };
    return {
      load: (ahead) => queue(50, ahead),
      rate: async ({ card, rating, reviewId, durationMs }) => {
        const now = Date.now();
        const progress = await progressOf(now);
        progress.reviews = [...progress.reviews, { id: reviewId, userId: "", pageId, rowId: card.rowId, sub: card.sub, rating, reviewedAt: now, zone, durationMs, baseReps: card.memory?.reps ?? 0 }].slice(-MAX_DAY_REVIEWS);
        save(progress);
        return { deck: await queue(0) };
      },
      undo: async (last) => {
        const progress = await progressOf(Date.now());
        progress.reviews = progress.reviews.filter((r) => r.id !== last.reviewId);
        save(progress);
        return { deck: await queue(0), card: null };
      },
      more: async () => {
        const now = Date.now();
        const progress = await progressOf(now);
        progress.more[progress.day] = (progress.more[progress.day] || 0) + 10;
        save(progress);
      },
    };
  }, [token, pageId, viewId, zone, store]);
  const clear = () => {
    store.clear();
    onCleared();
    onClose();
  };
  const persistent = store.persistent;
  const notice = !noted ? (
    <div className="public-study-note flex flex-wrap items-center gap-y-2 gap-x-2.5 w-[min(45rem,calc(100%-1.75rem))] mt-2 mx-auto mb-0 py-2.5 px-3 border border-border rounded-md [background:var(--surface)] text-[0.92rem]" role="note">
      <Info aria-hidden size={18} />
      <p className="flex-[1_1_13.75rem] m-0">
        {persistent
          ? t("Dein Fortschritt bleibt nur in diesem Browser. K-Note speichert nichts davon.", "Your progress stays in this browser only. K-Note stores none of it.")
          : t("Dieser Browser speichert keinen Fortschritt – die Übung gilt nur für diese Sitzung. K-Note speichert nichts davon.", "This browser keeps no progress – the practice lasts for this session only. K-Note stores none of it.")}
      </p>
      <span className="no-select inline-flex gap-1.5 ml-auto">
        {persistent && (
          <button type="button" className="button compact" onClick={clear}>
            {t("Fortschritt löschen", "Delete progress")}
          </button>
        )}
        <button
          type="button"
          className="button compact primary"
          onClick={() => {
            const all = store.read();
            store.write({ ...all, noted: true });
            setNoted(true);
          }}
        >
          {t("Verstanden", "Got it")}
        </button>
      </span>
    </div>
  ) : null;
  return <FocusSession pageId={pageId} title={title} onClose={onClose} backend={backend} notice={notice} shareToken={token} />;
}

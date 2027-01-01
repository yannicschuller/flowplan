"use client";
// The focus mode of a study session in the app (docs/specs/flashcards.md
// §6): the session of ./focus-core.tsx with the server and the device's
// offline copy as its backend.
//
// - The cards come from the server (GET /api/pages/{id}/study); offline (or
//   with the server out of reach) the device builds the batch from its copy
//   of the deck (components/study/offline.ts).
// - A rating goes to the server (study.review); offline, with a busy server
//   or a session that ended it waits on the device and the counts come from
//   its copy. Ratings still on their way when the page goes away are left
//   there as well; sent a second time they are known by their id.
// - Undo asks the server (study.undo), which replays the card's log; a
//   rating still waiting on the device is taken back there, and on the server
//   as well: it may have it, with only the answer lost.
// - The answer time is only kept in the person's own log.
// - Card actions (#811) go to the server (study.card, study.card.undo);
//   without a connection they are off (the menu says so). Editing ends the
//   session and opens the record (`onEdit`, else by its address).
import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "../i18n";
import { ApiError, api, deviceOffline } from "../ui";
import { NotOffline, refreshStoredDeck, studyLoad, studyRateOffline, studyReviewsSettled, useStudyPending } from "./offline";
import { dropReviews, pendingReviews } from "@/lib/study-offline";
import { StudyPendingNote } from "./pending";
import type { Memory } from "@/lib/fsrs";
import { FocusSession, studyZoneNow, type FocusBackend, type FocusReview, type Ready, type StudyCard, type StudyOverview } from "./focus-core";

export { studyZoneNow } from "./focus-core";
export type { StudyCard, StudyModel, StudyFit, StudyOverview, StudySide } from "./focus-core";

// The most the server gives at once (lib/study.ts MAX_BATCH).
const BATCH = 50;
// A rating that waited longer than this is sent with the time it was made:
// else it counts when it arrives (a device's clock may be wrong).
const LATE = 10_000;
// The ratings of a session just left that are still on their way, by deck: a
// session started again waits for them (a while), else their cards come again.
const leaving = new Map<string, Promise<unknown>>();
const LEAVING_WAIT = 10_000;
// The server said no to this rating for good: a card that is gone, a deck
// one may no longer study. Anything else is over some time.
const refusedForGood = (e: unknown) => e instanceof ApiError && !e.transient && e.status >= 400 && e.status < 500 && ![401, 408, 425, 429].includes(e.status);

export function StudyFocus({
  pageId,
  viewId,
  title,
  onClose,
  next,
  onEdit,
}: {
  pageId: string;
  viewId?: string;
  title: string;
  onClose: () => void;
  next?: { title: string; start: () => void };
  // "Eintrag bearbeiten": the session is over, the record opens.
  onEdit?: (rowId: string) => void;
}) {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const zone = useMemo(studyZoneNow, []);
  // The person (from the first answer), for the ratings kept offline.
  const userRef = useRef<string | undefined>(undefined),
    offlineRef = useRef(false);
  const [userId, setUserId] = useState<string | undefined>(undefined);
  const notOffline = () => new Error(tRef.current("Dieser Stapel ist auf diesem Gerät nicht offline verfügbar.", "This deck is not available offline on this device."));
  const editRef = useRef(onEdit),
    closeRef = useRef(onClose);
  editRef.current = onEdit;
  closeRef.current = onClose;
  // The ratings on their way, and those left on the device meanwhile.
  const [before] = useState(() => {
    const going = leaving.get(pageId);
    return going ? Promise.race([going, new Promise((done) => setTimeout(done, LEAVING_WAIT))]) : Promise.resolve();
  });
  const sending = useRef<Promise<unknown>>(before),
    left = useRef(new Set<string>());
  const backend = useMemo<FocusBackend>(() => {
    const view = viewId ? { viewId } : {};
    const local = async () => {
      const deck = await studyLoad<StudyOverview>(pageId, { ...view, limit: 0, zone, userId: userRef.current }).catch(() => null);
      return deck?.configured ? deck : null;
    };
    const waitingReview = ({ card, rating, reviewId, durationMs, reviewedAt }: FocusReview, userId: string) => ({ id: reviewId, userId, pageId, rowId: card.rowId, sub: card.sub, rating, reviewedAt, zone, durationMs, baseReps: card.memory?.reps ?? 0 });
    return {
      batch: BATCH,
      keep: (reviews) => {
        const userId = userRef.current;
        if (!userId) return;
        for (const r of reviews) left.current.add(r.reviewId);
        void studyRateOffline(...reviews.map((r) => waitingReview(r, userId))).catch(() => undefined);
      },
      load: async (ahead) => {
        let batch: StudyOverview;
        try {
          batch = await studyLoad<StudyOverview>(pageId, { ...view, limit: BATCH, ahead, zone, userId: userRef.current });
        } catch (e) {
          if (e instanceof NotOffline) throw notOffline();
          throw e;
        }
        userRef.current = batch.userId ?? userRef.current;
        if (batch.userId) setUserId(batch.userId);
        offlineRef.current = !!batch.offline;
        return batch;
      },
      rate: async (review) => {
        const { card, rating, reviewId, durationMs } = review;
        // Offline (or the server out of reach): the rating waits on the
        // device and the counts come from its copy of the deck.
        const keep = async () => {
          const userId = userRef.current;
          if (!userId) throw notOffline();
          await studyRateOffline(waitingReview(review, userId));
          return { deck: await local(), offline: true };
        };
        if (offlineRef.current) return await keep();
        // Through (or refused): what was left on the device for it goes.
        const settled = async () => {
          if (left.current.delete(reviewId)) await dropReviews([reviewId]).catch(() => undefined);
        };
        try {
          const late = Date.now() - review.reviewedAt > LATE ? { reviewedAt: review.reviewedAt } : {};
          const deck = await api<Ready & { review: { memory: Memory } }>("/api/command", { action: "study.review", id: reviewId, pageId, rowId: card.rowId, sub: card.sub, rating, zone, durationMs, ...late, ...view });
          await settled();
          return { deck };
        } catch (e) {
          if (refusedForGood(e)) {
            await settled();
            throw e;
          }
          // A device that keeps nothing: the server's own answer says why.
          return await keep().catch(() => {
            throw e;
          });
        }
      },
      undo: async (last) => {
        const userId = userRef.current;
        const onServer = async (signal?: AbortSignal) => {
          const answer = await api<Ready & { card: StudyCard | null }>("/api/command", { action: "study.undo", pageId, reviewId: last.reviewId, zone, ...view }, {}, signal);
          return { deck: answer, card: answer.card };
        };
        if (last.offline) await studyReviewsSettled();
        const waiting = last.offline && userId && (await pendingReviews(userId, pageId)).some((r) => r.id === last.reviewId);
        if (!waiting) return await onServer();
        await dropReviews([last.reviewId]);
        // "Not found" is the rule here, and without an answer it stays so.
        const undone = deviceOffline() ? null : await onServer(AbortSignal.timeout(5000)).catch(() => null);
        return undone ?? { deck: offlineRef.current ? await local() : null, card: null };
      },
      more: async () => {
        await api("/api/command", { action: "study.prefs", pageId, zone, more: { new: 10 } });
      },
      actions: {
        offline: () => offlineRef.current || deviceOffline(),
        run: async (card, request) => {
          const answer = await api<Ready & { action: { id: string | null } }>("/api/command", {
            action: "study.card",
            pageId,
            op: request.op,
            cards: [{ rowId: card.rowId, sub: card.sub }],
            ...(request.flag !== undefined ? { flag: request.flag } : {}),
            ...(request.due ? { due: request.due } : {}),
            zone,
            ...view,
          });
          return { deck: answer, id: answer.action.id };
        },
        undo: async (id) => ({ deck: await api<Ready>("/api/command", { action: "study.card.undo", pageId, id, zone, ...view }) }),
        edit: (card) => {
          if (editRef.current) return editRef.current(card.rowId);
          closeRef.current();
          location.hash = `#page=${pageId}&row=${card.rowId}`;
        },
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, viewId, zone]);
  const pending = useStudyPending(userId, pageId);
  // Studied online: the device's copy of the deck follows when it ends.
  useEffect(
    () => () => {
      const going = sending.current;
      leaving.set(pageId, going);
      void going.then(() => {
        if (leaving.get(pageId) === going) leaving.delete(pageId);
        return refreshStoredDeck(pageId);
      });
    },
    [pageId],
  );
  return (
    <FocusSession
      pageId={pageId}
      title={title}
      onClose={onClose}
      next={next}
      backend={backend}
      sending={sending}
      notice={pending > 0 ? <StudyPendingNote count={pending} className="study-focus-pending" /> : null}
    />
  );
}

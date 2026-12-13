"use client";
// The focus mode of a study session in the app (docs/specs/flashcards.md
// §6): the session of ./focus-core.tsx with the server and the device's
// offline copy as its backend.
//
// - The cards come from the server (GET /api/pages/{id}/study); offline (or
//   with the server out of reach) the device builds the batch from its copy
//   of the deck (modules/study/ui/offline.ts).
// - A rating goes to the server (study.review); offline it waits on the
//   device and the counts come from its copy.
// - Undo asks the server (study.undo), which replays the card's log; a
//   rating still waiting on the device is simply taken back there.
// - The answer time is only kept in the person's own log.
// - Card actions (#811) go to the server (study.card, study.card.undo);
//   without a connection they are off (the menu says so). Editing ends the
//   session and opens the record (`onEdit`, else by its address).
import { useCallback, useMemo, useRef, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, deviceOffline, isTransient } from "@/modules/ui/ui/ui";
import { NotOffline, refreshStoredDeck, studyLoad, studyRateOffline, useStudyPending } from "./offline";
import { dropReviews, pendingReviews } from "@/modules/study/study-offline";
import { StudyPendingNote } from "./pending";
import type { Memory } from "@/modules/study/fsrs";
import { FocusSession, type FocusBackend, type Ready, type StudyCard, type StudyOverview } from "./focus-core";
import { localZone } from "@/modules/ui/ui/format";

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
  const [zone] = useState(localZone);
  // The person (from the first answer), for the ratings kept offline.
  const userRef = useRef<string | undefined>(undefined),
    offlineRef = useRef(false);
  const [userId, setUserId] = useState<string | undefined>(undefined);
  const backend = useMemo<FocusBackend>(() => {
    const notOffline = () => new Error(t("Dieser Stapel ist auf diesem Gerät nicht offline verfügbar.", "This deck is not available offline on this device."));
    const view = viewId ? { viewId } : {};
    const local = async () => {
      try {
        const deck = await studyLoad(pageId, { ...view, limit: 0, zone, userId: userRef.current });
        return deck.configured ? deck : null;
      } catch (error) {
        if (!(error instanceof NotOffline)) console.warn("study: could not refresh local counts", error);
        return null;
      }
    };
    return {
      load: async (ahead) => {
        let batch: StudyOverview;
        try {
          batch = await studyLoad(pageId, { ...view, limit: 50, ahead, zone, userId: userRef.current });
        } catch (e) {
          if (e instanceof NotOffline) throw notOffline();
          throw e;
        }
        userRef.current = batch.userId ?? userRef.current;
        if (batch.userId) setUserId(batch.userId);
        offlineRef.current = !!batch.offline;
        return batch;
      },
      rate: async ({ card, rating, reviewId, durationMs }) => {
        // Offline (or the server out of reach): the rating waits on the
        // device and the counts come from its copy of the deck.
        const keep = async () => {
          const userId = userRef.current;
          if (!userId) throw notOffline();
          await studyRateOffline({ id: reviewId, userId, pageId, rowId: card.rowId, sub: card.sub, rating, reviewedAt: Date.now(), zone, durationMs, baseReps: card.memory?.reps ?? 0 });
          return { deck: await local(), offline: true };
        };
        if (offlineRef.current) return await keep();
        try {
          const deck = await api<Ready & { review: { memory: Memory; leech?: { suspended: boolean } } }>("/api/command", { action: "study.review", id: reviewId, pageId, rowId: card.rowId, sub: card.sub, rating, zone, durationMs, ...view });
          return { deck };
        } catch (e) {
          if (!isTransient(e)) throw e;
          return await keep();
        }
      },
      undo: async (last) => {
        const userId = userRef.current;
        const waiting = last.offline && userId && (await pendingReviews(userId, pageId)).some((r) => r.id === last.reviewId);
        if (waiting) {
          await dropReviews([last.reviewId]);
          return { deck: offlineRef.current ? await local() : null, card: null };
        }
        const answer = await api<Ready & { card: StudyCard | null }>("/api/command", { action: "study.undo", pageId, reviewId: last.reviewId, zone, ...view });
        return { deck: answer, card: answer.card };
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
            flag: request.flag,
            due: request.due || undefined,
            zone,
            ...view,
          });
          return { deck: answer, id: answer.action.id };
        },
        undo: async (id) => ({ deck: await api<Ready>("/api/command", { action: "study.card.undo", pageId, id, zone, ...view }) }),
        edit: (card) => {
          if (onEdit) return onEdit(card.rowId);
          onClose();
          location.hash = `#page=${pageId}&row=${card.rowId}`;
        },
      },
    };
  }, [pageId, viewId, zone, t, onEdit, onClose]);
  const pending = useStudyPending(userId, pageId);
  // Studied online: the device's copy of the deck follows when it ends.
  const finish = useCallback(() => {
    refreshStoredDeck(pageId).catch((error) => console.warn("study: offline deck refresh failed", error));
  }, [pageId]);
  return (
    <FocusSession
      pageId={pageId}
      title={title}
      onClose={onClose}
      next={next}
      backend={backend}
      onFinish={finish}
      notice={pending > 0 ? <StudyPendingNote count={pending} className="mt-2 mx-auto mb-0" /> : null}
    />
  );
}

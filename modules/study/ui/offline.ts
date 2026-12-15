"use client";
// Loading and rating flashcards with and without a connection
// (docs/specs/flashcards.md §10.4; the queue and its storage:
// modules/study/study-offline.ts).
//
// - studyLoad: the deck from the server; offline (or when the request
//   finds no server) built on the device from the offline copy
//   (GET /api/pages/{id}/study?offline=1 in the data cache) with the
//   ratings still waiting applied – the answer carries `offline: true`.
//   Waiting ratings of the deck are sent first when online, so the server's
//   answer already counts them.
// - studyRateOffline: a rating kept on the device (IndexedDB) for later.
// - flushStudyReviews: sends the waiting ratings (study.reviews, 500 at a
//   time); every answer but a missing connection or a busy server removes
//   them (ok, replayed, duplicate, orphaned – all final).
// - useStudyPending: the count for "N Wertungen warten auf Verbindung",
//   and the sending once the connection is back (every 30 s while some
//   wait, and on "online").
import type { Ready, StudyCard, StudyOverview } from "./focus-core";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useMemo, useSyncExternalStore } from "react";
import { api, deviceOffline, isTransient } from "@/modules/ui/ui/ui";
import { DATA_CACHE, offlineStore } from "@/modules/ui/offline-store";
import { studyUrl } from "@/modules/offline/offline-plan";
import { OFFLINE_HEADER } from "@/modules/offline/offline-kind";
import { nativeApp } from "@/modules/ui/native-app";
import { IDEMPOTENCY_HEADER, newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { STUDY_PENDING } from "@/modules/study/study-pending-flag";
import {
  dropReviews,
  isOfflineDeck,
  localQueue,
  pendingReviews,
  queueReview,
  reviewBatches,
  type OfflineDeck,
  type PendingReview,
} from "@/modules/study/study-offline";

type StoredDeck = OfflineDeck<StudyCard> & Pick<Ready, "prefs" | "deckDefaults" | "options" | "settings">;

async function storedDeck(pageId: string): Promise<StoredDeck | null> {
  try {
    const store = offlineStore();
    if (!store) return null;
    const answer = await (await store.open(DATA_CACHE)).match(studyUrl(pageId));
    const value: StoredDeck | null = answer ? await answer.json() : null;
    return isOfflineDeck(value) ? value : null;
  } catch {
    return null;
  }
}
// After studying online: the stored deck follows (only where the copy
// keeps it already), so the device does not show cards again offline that
// were studied since its last refresh.
export async function refreshStoredDeck(pageId: string) {
  try {
    const store = offlineStore();
    if (!store || deviceOffline()) return;
    const cache = await store.open(DATA_CACHE);
    const key = studyUrl(pageId);
    if (!(await cache.match(key))) return;
    const response = await fetch(key, { cache: "no-store", credentials: "same-origin", headers: { [OFFLINE_HEADER]: "1" }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok || !(response.headers.get("content-type") || "").includes("application/json")) return;
    const text = await response.text();
    if (isOfflineDeck(JSON.parse(text))) await cache.put(key, new Response(text, { status: 200, headers: response.headers }));
  } catch {}
}

export class NotOffline extends Error {}
type Load = { viewId?: string; limit: number; ahead?: boolean; zone: string; userId?: string; signal?: AbortSignal };
// The deck like GET /api/pages/{id}/study, from the server or the device.
export async function studyLoad(pageId: string, options: Load): Promise<StudyOverview> {
  const local = async () => {
    const deck = await storedDeck(pageId);
    if (!deck) throw new NotOffline();
    const pending = await pendingReviews(deck.userId, pageId);
    const batch = localQueue(deck, pending, { now: Date.now(), zone: options.zone, viewId: options.viewId, limit: options.limit, ahead: options.ahead });
    return { ...batch, settings: deck.settings, options: deck.options, prefs: deck.prefs, deckDefaults: deck.deckDefaults };
  };
  if (deviceOffline()) return await local();
  if (options.userId && (await pendingReviews(options.userId, pageId)).length) await flushStudyReviews(options.userId).catch((error) => console.warn("study: could not send offline ratings", error));
  const query = new URLSearchParams({ zone: options.zone, limit: String(options.limit) });
  if (options.viewId) query.set("view", options.viewId);
  if (options.ahead) query.set("ahead", "1");
  try {
    return await api<StudyOverview>(`/api/pages/${pageId}/study?${query}`, undefined, {}, options.signal);
  } catch (error) {
    if (options.signal?.aborted || !isTransient(error)) throw error;
    return await local();
  }
}

export async function studyRateOffline(review: PendingReview) {
  await queueReview(review);
}

let flushing: Promise<number> | null = null;
// Sends the waiting ratings; returns how many the server took.
export function flushStudyReviews(userId: string): Promise<number> {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    try {
      if (deviceOffline()) return 0;
      for (const batch of reviewBatches(await pendingReviews(userId), userId)) {
        // A request of its own (not api()): it never waits for a sign-in
        // and gives up after 30 seconds, so a later attempt is not blocked.
        let response: Response;
        try {
          response = await fetch("/api/command", {
            method: "POST",
            headers: { "Content-Type": "application/json", [IDEMPOTENCY_HEADER]: newIdempotencyKey() },
            body: JSON.stringify({ action: "study.reviews", source: nativeApp() ? "app" : "web", reviews: batch.map(({ userId: _user, ...r }) => r) }),
            signal: AbortSignal.timeout(30_000),
          });
        } catch {
          break;
        }
        let answer: { results?: { id: string }[] } | null;
        try {
          answer = await response.json();
        } catch {
          break;
        }
        // No connection, a busy server, signed out: the ratings wait. Only a
        // refusal of the batch itself (400: it does not fit the schema)
        // would never change – those go.
        if (!response.ok || !answer) {
          if (response.status === 400 && answer) await dropReviews(batch.map((r) => r.id));
          break;
        }
        await dropReviews((answer.results || []).map((r) => r.id));
        sent += answer.results?.length || 0;
        for (const pageId of new Set(batch.map((r) => r.pageId))) await refreshStoredDeck(pageId);
      }
    } finally {
      flushing = null;
    }
    return sent;
  })();
  return flushing;
}

// The waiting ratings of the person (of one deck, or all), kept current;
// `sync`: also send them once the connection is back.
export function useStudyPending(userId: string | undefined, pageId?: string, sync = false, onDecrease?: () => void) {
  const decreasedRef = useLiveRef(onDecrease);
  const store = useMemo(() => {
    const pending = { count: 0 };
    const subscribe = (notify: () => void) => {
      let live = true;
      const update = async () => {
        if (!userId) return 0;
        const list = await pendingReviews(userId, pageId);
        if (!live) return 0;
        if (list.length < pending.count) decreasedRef.current?.();
        if (pending.count !== list.length) {
          pending.count = list.length;
          notify();
        }
        return pending.count;
      };
      const send = async () => {
        if (userId && (await update()) && sync) {
          await flushStudyReviews(userId).catch((error) => console.warn("study: could not send offline ratings", error));
          await update();
        }
      };
      const report = (error: Error) => console.warn("study: could not sync ratings", error);
      const changed = () => update().catch(report);
      const online = () => { send().catch(report); };
      const target = userId ? window : null;
      online();
      target?.addEventListener(STUDY_PENDING, changed);
      target?.addEventListener("online", online);
      const timer = userId && sync ? setInterval(online, 30_000) : null;
      return () => {
        live = false;
        target?.removeEventListener(STUDY_PENDING, changed);
        target?.removeEventListener("online", online);
        if (timer) clearInterval(timer);
      };
    };
    return { subscribe, getSnapshot: () => pending.count };
  }, [userId, pageId, sync, decreasedRef]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => 0);
}

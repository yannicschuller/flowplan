"use client";
// The guest link of a meeting (#953, /meet/<token>): people without an
// account give their name, wait until a moderator lets them in, and then
// join the meeting's call – audio, video and screen sharing only – once it
// runs. A page shared through a share link shows beside it when a
// moderator chose one. A recording (#954) is asked for on this page like
// in the app: the guest agrees or declines, and joins a recorded call only
// agreeing – or not at all, then joins again later with the button.
// Nothing is kept in the browser: no cookie, no storage; the guest's key
// lives in this tab's memory only.
// The guest link of a running call (#974) opens here as well: no time, the
// call runs already, and the link ends with it.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useT } from "../i18n";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { activeCall, joinCall, serverActiveCall, subscribeActiveCall } from "../calls/call-store";
import { SIDE_DOCK_ROOT } from "../side-panel";
import { formatWhen } from "./meeting-format";
import "@/app/scheduling.css";

const CallScreen = dynamic(() => import("../calls/call-panel").then((m) => ({ default: m.CallScreen })), { ssr: false });

type Landing = { kind?: "meeting" | "call"; title: string; start: number | null; duration: number; timeZone: string; running: boolean; call: boolean; share: string | null };
type Me = { guest: string; key: string; name: string };
// "ended": the link no longer counts – the call ended, the link was withdrawn.
type State = "waiting" | "admitted" | "refused" | "incall" | "ended";

async function ask<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { status: r.status });
  return data;
}

export function GuestMeeting({ token }: { token: string }) {
  const t = useT();
  const [landing, setLanding] = useState<Landing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [callRuns, setCallRuns] = useState(false);
  const [busy, setBusy] = useState(false);
  // False after the guest left the call (or did not agree to its
  // recording): no joining again until they ask.
  const [wantCall, setWantCall] = useState(true);
  const joined = useRef(false);
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);

  useEffect(() => {
    ask<Landing>(`/api/meet/guest?t=${encodeURIComponent(token)}`)
      .then((l) => {
        setLanding(l);
        setCallRuns(l.call);
      })
      .catch((e) => setError((e as Error).message));
  }, [token]);

  const poll = useCallback(async () => {
    if (!me) return;
    try {
      const q = new URLSearchParams({ t: token, guest: me.guest, key: me.key });
      const s = await ask<{ state: State; call: boolean }>(`/api/meet/guest/wait?${q}`);
      setState(s.state);
      setCallRuns(s.call);
    } catch (e) {
      setState((e as { status?: number }).status === 404 ? "ended" : "refused");
      setError((e as Error).message);
    }
  }, [me, token]);
  useEffect(() => {
    if (!me) return;
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => window.clearInterval(timer);
  }, [me, poll]);
  // Let in and the call runs: join it (once per admission).
  useEffect(() => {
    if (!me || !wantCall || joined.current || (state !== "admitted" && state !== "incall") || !callRuns) return;
    joined.current = true;
    void joinCall({ kind: "meeting", id: me.guest }, { id: me.guest, name: me.name }, { base: "/api/meet/guest/call", extra: { t: token, guest: me.guest, key: me.key } });
  }, [me, state, callRuns, token, wantCall]);
  useEffect(() => {
    if (!active && joined.current) {
      joined.current = false;
      setWantCall(false);
    }
  }, [active]);
  // Leaving the page leaves the waiting room.
  useEffect(() => {
    if (!me) return;
    const bye = () => navigator.sendBeacon("/api/meet/guest/leave", new Blob([JSON.stringify({ t: token, guest: me.guest, key: me.key })], { type: "application/json" }));
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [me, token]);

  async function knock() {
    setBusy(true);
    setError(null);
    try {
      const answer = await ask<Me>("/api/meet/guest/knock", { t: token, name });
      setMe(answer);
      setState("waiting");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!landing)
    return (
      <main className="meet-public">
        <div className="meet-card">
          <h1>{t("Meeting", "Meeting")}</h1>
          <p role={error ? "alert" : "status"}>{error ?? t("Lädt …", "Loading …")}</p>
        </div>
      </main>
    );
  return (
    <main className="meet-public">
      <div className="meet-guest" data-share={landing.share && state && state !== "waiting" && state !== "refused" && state !== "ended" ? "true" : "false"}>
        <section className="meet-card" aria-labelledby="meet-title">
          <h1 id="meet-title">{landing.title || (landing.kind === "call" ? t("Anruf", "Call") : t("Meeting", "Meeting"))}</h1>
          {landing.start !== null && <p className="muted">{formatWhen(landing.start, landing.duration, landing.timeZone, LOCALE_TAG)} · {landing.timeZone}</p>}
          {!me && (
            <form
              className="meeting-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void knock();
              }}
            >
              <p>{t("Du nimmst als Gast teil: nur mit Ton, Kamera und Bildschirm. Wie sollen dich die anderen nennen?", "You join as a guest: with sound, camera and screen only. What should the others call you?")}</p>
              <label>
                <span>{t("Dein Name", "Your name")}</span>
                <input className="input" value={name} maxLength={60} required autoComplete="name" onChange={(e) => setName(e.target.value)} />
              </label>
              <button type="submit" className="button primary" disabled={busy || !name.trim()}>
                {t("In den Warteraum", "Enter the waiting room")}
              </button>
            </form>
          )}
          {me && state === "waiting" && <p role="status">{t("Du bist im Warteraum. Gleich lässt dich jemand herein.", "You are in the waiting room. Someone will let you in shortly.")}</p>}
          {me && (state === "admitted" || state === "incall") && !callRuns && <p role="status">{t("Du bist dabei. Der Anruf beginnt, sobald jemand aus dem Meeting ihn startet.", "You are in. The call begins as soon as someone from the meeting starts it.")}</p>}
          {me && (state === "admitted" || state === "incall") && callRuns && !wantCall && !active && (
            <button type="button" className="button primary" onClick={() => setWantCall(true)}>
              {t("Dem Anruf beitreten", "Join the call")}
            </button>
          )}
          {me && state === "refused" && <p role="alert">{t("Du wurdest nicht hereingelassen.", "You were not let in.")}</p>}
          {error && state !== "refused" && <p role="alert">{error}</p>}
          <div id={SIDE_DOCK_ROOT} className="meet-dock" />
          {active && <CallScreen self={{ id: me?.guest ?? "", name: me?.name ?? "" }} />}
        </section>
        {landing.share && me && state && state !== "waiting" && state !== "refused" && state !== "ended" && (
          <iframe className="meet-share-frame" src={`/share/${encodeURIComponent(landing.share)}`} title={t("Geteilte Seite", "Shared page")} sandbox="allow-scripts allow-same-origin allow-forms allow-popups" />
        )}
      </div>
    </main>
  );
}

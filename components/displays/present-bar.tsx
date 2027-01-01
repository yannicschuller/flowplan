"use client";
// What stays of the remote (present-remote.tsx) once it is left without
// ending the presentation: it tells the server that the presenter is still
// there, or the display would stop after two minutes, and leads back.
import { useCallback, useEffect, useRef, useState } from "react";
import { Monitor } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { api, showNotice } from "../ui";
import { ALIVE_MS, isEnded } from "./present-alive";
import "@/app/present-remote.css";

export function PresentBar({ id, onOpen, onEnded }: { id: string; onOpen: () => void; onEnded: () => void }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  const over = useRef(() => {});
  over.current = () => {
    showNotice(t("Die Präsentation auf dem Bildschirm ist beendet. Vielleicht präsentiert dort jetzt jemand anderes.", "The presentation on the display has ended. Maybe somebody else presents there now."));
    onEnded();
  };
  const alive = useCallback(
    async (on: { current: boolean }) => {
      try {
        await api(`/api/displays/present/${id}/alive`, {});
        if (on.current) setFailed(false);
      } catch (e) {
        if (!on.current) return;
        if (isEnded(e)) over.current();
        else setFailed(true);
      }
    },
    [id],
  );
  useEffect(() => {
    const on = { current: true };
    void alive(on);
    const timer = setInterval(() => void alive(on), ALIVE_MS);
    const back = () => document.visibilityState === "visible" && void alive(on);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      on.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [alive]);
  return (
    <div className="present-bar" role="region" aria-label={t("Laufende Präsentation", "Running presentation")}>
      <Monitor size={16} aria-hidden="true" />
      <span role="status">{failed ? t("Keine Verbindung. Es wird weiter versucht …", "No connection. Still trying …") : t("Du präsentierst gerade.", "You are presenting.")}</span>
      <button type="button" className="button compact" onClick={onOpen}>
        {t("Weiter steuern", "Go on controlling")}
      </button>
    </div>
  );
}

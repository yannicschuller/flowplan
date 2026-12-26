"use client";
// Flowplan's own editors for Word, Excel and PowerPoint files (#office/<file>):
// opens the file or the session others are in (lib/office-live.ts), shows the
// editor of its kind, who else is here and whether everything is saved, and
// saves: a few seconds after the last change, and before the file is left.
// Changes are on the server the moment they are made; saving writes them
// into the file itself. The editors are parts of their own
// (components/office/types.ts), loaded when a file of their kind opens.
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowClockwise, ArrowSquareOut, CheckCircle, CloudArrowUp, CloudSlash, DownloadSimple, FileDoc, FilePpt, FileXls, FolderOpen, WarningCircle, X } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Avatar, downloadBlob } from "../ui";
import { Button } from "../ui-kit";
import { OfficeChannel, openOffice, type ChannelStatus, type OfficePeer } from "@/lib/office-channel";
import { cursorColor } from "@/lib/cursor-protocol";
import { pageLocationHash } from "@/lib/page-location";
import { serverMessage } from "@/lib/server-message";
import type { OpenedOffice } from "@/lib/office-live";
import type { OfficeEditorHandle, OfficeEditorProps } from "./types";
import "@/app/office.css";

const EDITORS = {
  document: lazy(() => import("./document-editor")),
  sheet: lazy(() => import("./sheet-editor")),
  slides: lazy(() => import("./slides-editor")),
};
const ICONS = { document: FileDoc, sheet: FileXls, slides: FilePpt };
// Saved this long after the last change, or at the latest after a minute of
// changes without a pause.
const IDLE_MS = 4000,
  LONGEST_MS = 60_000;

type Loaded = { opened: OpenedOffice; channel: OfficeChannel; start: OfficeEditorProps["start"] };
type Saving = "saved" | "changed" | "saving" | "failed";

export default function OfficeScreen({ fileId, me, dark, onTitle }: { fileId: string; me: { id: string; name: string }; dark: boolean; onTitle?: (name: string | null, page: { id: string; title: string } | null) => void }) {
  // Opened anew: another version, or somebody else has begun to edit.
  const [round, setRound] = useState(0);
  return <OfficeFile key={`${fileId}:${round}`} fileId={fileId} me={me} dark={dark} onTitle={onTitle} reopen={() => setRound((n) => n + 1)} />;
}

function OfficeFile({ fileId, me, dark, onTitle, reopen }: { fileId: string; me: { id: string; name: string }; dark: boolean; onTitle?: (name: string | null, page: { id: string; title: string } | null) => void; reopen: () => void }) {
  const t = useT();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [peers, setPeers] = useState<OfficePeer[]>([]);
  const [status, setStatus] = useState<ChannelStatus>({ pending: 0, offline: false });
  const [saving, setSaving] = useState<Saving>("saved");
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState<"gone" | "revoked" | null>(null);
  const [losses, setLosses] = useState<string[]>([]);
  const handle = useRef<OfficeEditorHandle | null>(null);
  const saved = useRef(0);
  const changedAt = useRef(0);
  const running = useRef<Promise<void> | null>(null);
  const title = useRef(onTitle);
  useEffect(() => {
    title.current = onTitle;
  });

  // Everything of this window that is not in the file yet, now. The own
  // changes are on their way out first, so what is captured is exactly the
  // state up to the last update.
  const save = useCallback((): Promise<void> => {
    const channel = loaded?.channel;
    if (!channel?.editing) return Promise.resolve();
    return (running.current ??= (async () => {
      setSaving("saving");
      try {
        let editor = handle.current;
        for (let i = 0; editor && i < 50; i++) {
          editor.flush();
          if (!channel.pending) break;
          await channel.flush();
          editor = handle.current;
        }
        if (!editor || channel.pending || channel.seq <= saved.current) return setSaving(channel.pending ? "changed" : "saved");
        const seq = channel.seq,
          { state, file } = editor.capture();
        saved.current = Math.max(saved.current, await channel.store(seq, await state, await file()));
        setProblem(null);
        setSaving(channel.seq > saved.current || channel.pending ? "changed" : "saved");
      } catch (error) {
        setSaving("failed");
        setProblem(serverMessage(error instanceof Error ? error.message : String(error)));
      } finally {
        running.current = null;
      }
    })());
  }, [loaded]);

  useEffect(() => {
    let current = true,
      channel: OfficeChannel | null = null;
    void (async () => {
      try {
        const opened = await openOffice(fileId);
        if (!current) return;
        title.current?.(opened.file.name, opened.page);
        const edit = opened.mode === "edit";
        const made = (channel = new OfficeChannel(fileId, opened.room?.generation ?? null, edit));
        saved.current = opened.room?.savedSeq ?? 0;
        const state = await made.loadState();
        const start = state
          ? { state }
          : {
              file: await fetch(`/api/files/${fileId}?v=${opened.file.version}`, { credentials: "same-origin", cache: "no-store" }).then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.arrayBuffer();
              }),
            };
        if (current) setLoaded({ opened, channel: made, start });
      } catch (error) {
        if (current) setFailed(serverMessage(error instanceof Error ? error.message : String(error)));
      }
    })();
    return () => {
      current = false;
      channel?.close();
      title.current?.(null, null);
    };
  }, [fileId]);

  useEffect(() => {
    if (!loaded) return;
    const { channel } = loaded;
    const stops = [
      channel.on("peers", setPeers),
      channel.on("status", (next) => {
        setStatus(next);
        if (next.pending) setSaving((s) => (s === "saving" ? s : "changed"));
      }),
      channel.on("update", ({ mine }) => {
        if (mine) changedAt.current ||= Date.now();
        if (mine) setSaving((s) => (s === "saving" ? s : "changed"));
      }),
      channel.on("saved", (seq) => {
        saved.current = Math.max(saved.current, seq);
        if (channel.seq <= saved.current && !channel.pending) setSaving("saved");
      }),
      channel.on("refused", (message) => setProblem(message)),
      channel.on("gone", (why) => (why === "reload" ? reopen() : setOver(why))),
    ];
    return () => stops.forEach((stop) => stop());
  }, [loaded, reopen]);

  // Saves after a pause; the latest change starts the wait again.
  useEffect(() => {
    if (!loaded?.channel.editing || !shown) return;
    const { channel } = loaded;
    let last = channel.mySeq,
      since = Date.now();
    const timer = setInterval(() => {
      if (over || running.current) return;
      if (channel.mySeq !== last) {
        last = channel.mySeq;
        since = Date.now();
      }
      // What an earlier session left unsaved, too.
      const unsaved = channel.seq > saved.current && (channel.mySeq > saved.current || !peers.length);
      if (!unsaved) return void (changedAt.current = 0);
      if (Date.now() - since >= IDLE_MS || (changedAt.current && Date.now() - changedAt.current >= LONGEST_MS)) {
        changedAt.current = 0;
        since = Date.now();
        void save();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [loaded, shown, over, peers.length, save]);
  // Another tab, another app: saved while there is time.
  useEffect(() => {
    const hidden = () => document.visibilityState === "hidden" && void save();
    // Only what has not even reached the server would be lost.
    const leaving = (event: BeforeUnloadEvent) => {
      handle.current?.flush();
      if (loaded?.channel.pending) event.preventDefault();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", leaving);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", leaving);
    };
  }, [loaded, save]);

  const copy = useCallback(async () => {
    const editor = handle.current;
    if (!loaded) return;
    if (!editor) return void window.open(`/api/files/${fileId}?download=1`, "_self");
    try {
      downloadBlob(loaded.opened.file.name, await editor.capture().file());
    } catch (error) {
      setProblem(serverMessage(error instanceof Error ? error.message : String(error)));
    }
  }, [loaded, fileId]);

  const register = useCallback(
    (next: OfficeEditorHandle | null) => {
      // The editor goes with its screen: what it holds is captured now and
      // written behind the page that opens.
      const before = handle.current,
        channel = loaded?.channel;
      handle.current = next;
      if (next || !before || !channel?.editing || channel.pending || channel.seq <= saved.current) return;
      const seq = channel.seq,
        { state, file } = before.capture();
      void (async () => channel.store(seq, await state, await file()))().catch(() => {});
    },
    [loaded],
  );
  const ready = useCallback(() => {
    setShown(true);
    loaded?.channel.start().catch((error) => setProblem(serverMessage(error instanceof Error ? error.message : String(error))));
  }, [loaded]);
  const others = useMemo(() => [...new Map(peers.filter((p) => p.user.id !== me.id).map((p) => [p.user.id, p.user])).values()], [peers, me.id]);

  if (failed)
    return (
      <div className="office-screen">
        <div className="office-failed" role="alert">
          <WarningCircle size={24} aria-hidden />
          <p>{failed}</p>
          <div className="office-failed-actions">
            <a className="button" href={`/api/files/${fileId}?download=1`}>
              <DownloadSimple size={16} aria-hidden /> {t("Herunterladen", "Download")}
            </a>
            <Button variant="primary" onClick={reopen}>
              {t("Erneut versuchen", "Try again")}
            </Button>
          </div>
        </div>
      </div>
    );
  const opened = loaded?.opened;
  const Icon = opened ? ICONS[opened.file.kind] : FileDoc;
  const Editor = opened ? EDITORS[opened.file.kind] : null;
  const editing = opened?.mode === "edit" && !over;
  const state: [string, ReactNode] | null = !editing
    ? null
    : status.offline
      ? [t("Offline – Änderungen warten auf diesem Gerät", "Offline – changes are waiting on this device"), <CloudSlash key="i" size={16} aria-hidden />]
      : saving === "failed"
        ? [t("Nicht in der Datei gespeichert", "Not saved to the file"), <WarningCircle key="i" size={16} aria-hidden />]
        : saving === "saved" && !status.pending
          ? [t("Gespeichert", "Saved"), <CheckCircle key="i" size={16} aria-hidden />]
          : [t("Wird gespeichert …", "Saving …"), <CloudArrowUp key="i" size={16} aria-hidden />];
  return (
    <div className="office-screen" data-kind={opened?.file.kind} data-shown={shown || undefined} data-saving={editing ? saving : undefined}>
      <div className="office-bar">
        <Icon size={20} weight="duotone" aria-hidden />
        <h1>{opened?.file.name ?? t("Wird geöffnet …", "Opening …")}</h1>
        <span className="office-beta" title={t("Dieser Editor ist neu. Die Fassung von vorher bleibt in den Versionen der Datei.", "This editor is new. The version from before stays among the file's versions.")}>
          {t("Beta", "Beta")}
        </span>
        {opened && !editing && <span className="office-mode">{t("Nur ansehen", "View only")}</span>}
        {state && (
          <span className="office-state" role="status" data-state={status.offline ? "offline" : saving} title={state[0]}>
            {state[1]}
            <span>{state[0]}</span>
          </span>
        )}
        <span className="office-bar-end">
          {others.slice(0, 4).map((user) => (
            <span key={user.id} className="office-peer" ref={(el) => el?.style.setProperty("--peer", cursorColor(user.id))} title={user.name}>
              <Avatar name={user.name} userId={user.id} small />
            </span>
          ))}
          {others.length > 4 && <span className="office-peers-more">+{others.length - 4}</span>}
          {opened && (
            <a className="icon-button" href={pageLocationHash({ pageId: opened.page.id })} aria-label={t("Zum Ordner", "Go to the folder")} title={opened.page.title || t("Zum Ordner", "Go to the folder")}>
              <FolderOpen size={18} />
            </a>
          )}
          <button type="button" className="icon-button" onClick={() => void copy()} disabled={!opened} aria-label={t("Herunterladen", "Download")} title={t("Herunterladen", "Download")}>
            <DownloadSimple size={18} />
          </button>
        </span>
      </div>
      {opened?.busy && <p className="office-note">{serverMessage(opened.busy)}</p>}
      {editing && losses.length > 0 && (
        <div className="office-note" data-tone="warn" role="note">
          <WarningCircle size={18} aria-hidden />
          <span>
            {t(`Beim Speichern gehen verloren: ${losses.join(", ")}. Die Fassung von jetzt bleibt in den Versionen der Datei.`, `Saving loses: ${losses.join(", ")}. The current version stays among the file's versions.`)}
          </span>
          <button type="button" className="icon-button" onClick={() => setLosses([])} aria-label={t("Hinweis schließen", "Close this note")}>
            <X size={16} />
          </button>
        </div>
      )}
      {over && (
        <div className="office-note" data-tone="warn" role="alert">
          <WarningCircle size={18} aria-hidden />
          <span>
            {over === "gone"
              ? t("Von dieser Datei gibt es inzwischen eine neue Fassung. Öffne sie neu, um weiterzuarbeiten.", "There is a new version of this file now. Open it again to go on.")
              : t("Du hast keinen Zugriff mehr auf diese Datei.", "You no longer have access to this file.")}
          </span>
          {(status.pending > 0 || saving !== "saved") && (
            <Button onClick={() => void copy()}>{t("Meine Fassung herunterladen", "Download my version")}</Button>
          )}
          {over === "gone" && (
            <Button variant="primary" onClick={reopen}>
              {t("Neu öffnen", "Open again")}
            </Button>
          )}
        </div>
      )}
      {!over && problem && (
        <div className="office-note" data-tone="warn" role="alert">
          <WarningCircle size={18} aria-hidden />
          <span>{problem}</span>
          <Button onClick={() => void copy()}>{t("Kopie herunterladen", "Download a copy")}</Button>
          <Button
            variant="primary"
            onClick={() => {
              setProblem(null);
              loaded?.channel.retry();
              void save();
            }}
          >
            <ArrowClockwise size={16} aria-hidden /> {t("Erneut versuchen", "Try again")}
          </Button>
        </div>
      )}
      <div className="office-body">
        {loaded && Editor && (
          <Crashed
            fallback={
              <div className="office-failed" role="alert">
                <WarningCircle size={24} aria-hidden />
                <p>{t("Diese Datei lässt sich hier nicht darstellen. An ihr hat sich nichts geändert.", "This file cannot be shown here. Nothing about it has changed.")}</p>
                <a className="button" href={`/api/files/${fileId}?download=1`}>
                  <ArrowSquareOut size={16} aria-hidden /> {t("Herunterladen", "Download")}
                </a>
              </div>
            }
          >
            <Suspense fallback={null}>
              <Editor opened={loaded.opened} start={loaded.start} channel={loaded.channel} readOnly={!editing} dark={dark} me={me} register={register} ready={ready} onLosses={setLosses} onError={setProblem} />
            </Suspense>
          </Crashed>
        )}
        {!shown && (
          <div className="office-loading" role="status">
            <span className="office-loading-bar" aria-hidden />
            <span>{t("Editor wird geladen …", "Loading the editor …")}</span>
          </div>
        )}
      </div>
    </div>
  );
}

class Crashed extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

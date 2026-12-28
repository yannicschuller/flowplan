"use client";
// Flowplan's own editors for Word, Excel and PowerPoint files (#office/<file>):
// opens the file or the session others are in (modules/office/office-live.ts), shows the
// editor of its kind, who else is here and whether everything is saved, and
// saves: a few seconds after the last change, and before the file is left.
// Changes are on the server the moment they are made; saving writes them
// into the file itself, which only a browser can: a window that closes before
// that asks. The editors are parts of their own
// (modules/office/ui/types.ts), loaded when a file of their kind opens.
import { Component, lazy, Suspense, useCallback, useEffectEvent, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowClockwise, CheckCircle, CloudArrowUp, CloudSlash, DownloadSimple, FileDoc, FilePpt, FileXls, FolderOpen, WarningCircle, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar, downloadBlob } from "@/modules/ui/ui/ui";
import { useSubscription } from "@/modules/ui/ui/effects";
import { showToast } from "@/modules/ui/ui/toast";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { askToStay, isOffline, OfficeChannel, OfficeError, officeContent, openOffice, type ChannelStatus, type OfficePeer } from "@/modules/office/office-channel";
import { cursorColor } from "@/modules/document-model/cursor-protocol";
import { pageLocationHash } from "@/modules/ui/page-location";
import { serverMessage } from "@/modules/i18n/server-message";
import type { OfficeNow, OpenedOffice } from "@/modules/office/office-live";
import { DownloadMenu } from "./download";
import { Failed, Loading, Note } from "./frame";
import type { OfficeEditorHandle, OfficeEditorProps } from "./types";
import "@/modules/office/ui/office.css";

const EDITORS = {
  document: lazy(() => import("./document-editor")),
  sheet: lazy(() => import("./sheet-editor")),
  slides: lazy(() => import("./slides-editor")),
};
const ICONS = { document: FileDoc, sheet: FileXls, slides: FilePpt };
// Saved this long after the last change, or at the latest after a minute of
// changes without a pause.
const IDLE_MS = 4000,
  LONGEST_MS = 60_000,
  // Somebody else's changes nobody has saved for so long, and how often a
  // file is asked for again without a connection.
  LEFT_MS = 15_000,
  AGAIN_MS = 10_000;

type Loaded = { opened: OpenedOffice; channel: OfficeChannel; start: OfficeEditorProps["start"] };
// Why nothing more can be written here.
type Over = { why: "gone" | "revoked" | "readOnly"; reason?: string };
type Place = { name: string; page: { id: string; title: string } | null };
type Saving = "saved" | "changed" | "saving" | "failed";

export default function OfficeScreen({ fileId, me, dark, onTitle }: { fileId: string; me: { id: string; name: string }; dark: boolean; onTitle?: (name: string | null, page: { id: string; title: string } | null) => void }) {
  // Opened anew: another version, or somebody else has begun to edit.
  const [{ round, fresh }, setRound] = useState({ round: 0, fresh: false });
  const reopen = useCallback((fresh = false) => setRound(({ round }) => ({ round: round + 1, fresh })), []);
  return <OfficeFile key={`${fileId}:${round}`} fileId={fileId} fresh={fresh} me={me} dark={dark} onTitle={onTitle} reopen={reopen} />;
}

type Opening = {
  fileId: string;
  fresh: boolean;
  t: ReturnType<typeof useT>;
  entitle: (name: string | null, page: Place["page"]) => void;
  handle: RefObject<OfficeEditorHandle | null>;
  mounted: RefObject<OfficeChannel | null>;
  // Up to which change the file is saved.
  saved: RefObject<number>;
  setPlace: (place: Place) => void;
  setSaving: (saving: Saving) => void;
  setLoaded: (loaded: Loaded) => void;
  setWaiting: (waiting: boolean) => void;
  setFailed: (message: string) => void;
};
// Opens the file, or the session others are in; what comes back leaves it.
function openFile({ fileId, fresh, t, entitle, handle, mounted, saved, setPlace, setSaving, setLoaded, setWaiting, setFailed }: Opening): () => void {
  let current = true,
    channel: OfficeChannel | null = null;
  const open = async () => {
    try {
      const opened = await openOffice(fileId, fresh);
      if (!current) return;
      setPlace({ name: opened.file.name, page: opened.page });
      entitle(opened.file.name, opened.page);
      const edit = opened.mode === "edit";
      const made = (channel = new OfficeChannel(fileId, opened.room?.generation ?? null, edit, opened.file.version));
      saved.current = opened.room?.savedSeq ?? 0;
      const state = await made.loadState();
      const start = state
        ? { state }
        : { file: await (await officeContent(opened.file)).arrayBuffer() };
      if (!current) return;
      // Of an earlier session, in the state but not in the file.
      if (edit && made.seq > saved.current) setSaving("changed");
      setLoaded({ opened, channel: made, start });
    } catch (error) {
      if (!current) return;
      setWaiting(isOffline(error));
      setFailed(serverMessage(error instanceof Error ? error.message : String(error)));
    }
  };
  open().catch(console.error);
  return () => {
    current = false;
    mounted.current = null;
    // What is still on its way goes on without the editor.
    const editor = handle.current,
      left = channel;
    left?.on("refused", (message) => showToast({ tone: "error", text: serverMessage(message) }));
    // Another version came first: this one joins the earlier ones.
    left?.on("gone", () => {
      if (!editor || !left.pending) return;
      const keepOwn = async () => {
        let kept = false;
        try {
          kept = await left.keep(await editor.copy());
        } catch (error) {
          console.error(error);
        }
        if (kept) showToast({ text: t("Von dieser Datei gibt es inzwischen eine neue Fassung. Deine steht jetzt unter ihren Versionen.", "There is a new version of this file now. Yours is among its versions.") });
        else showToast({ tone: "error", text: t("Deine letzten Eingaben in der Office-Datei konnten nicht gespeichert werden.", "Your last changes to the Office file could not be saved.") });
      };
      keepOwn().catch(console.error);
    });
    left?.close();
    entitle(null, null);
  };
}

function OfficeFile({ fileId, fresh, me, dark, onTitle, reopen }: { fileId: string; fresh: boolean; me: { id: string; name: string }; dark: boolean; onTitle?: (name: string | null, page: { id: string; title: string } | null) => void; reopen: (fresh?: boolean) => void }) {
  const t = useT();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Without a connection: opened as soon as there is one.
  const [waiting, setWaiting] = useState(false);
  const [crashed, setCrashed] = useState(false);
  // The changes of an earlier session cannot be made a file of here.
  const [left, setLeft] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [shown, setShown] = useState(false);
  const [peers, setPeers] = useState<OfficePeer[]>([]);
  const [status, setStatus] = useState<ChannelStatus>({ pending: 0, offline: false });
  const [saving, setSaving] = useState<Saving>("saved");
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  // This window's version stands among the earlier ones.
  const [kept, setKept] = useState(false);
  const [losses, setLosses] = useState<string[]>([]);
  const handle = useRef<OfficeEditorHandle | null>(null);
  const saved = useRef(0);
  const changedAt = useRef(0);
  const running = useRef<Promise<void> | null>(null);
  const heard = useRef(0);
  const mounted = useRef<OfficeChannel | null>(null);
  const entitle = useEffectEvent((name: string | null, page: Place["page"]) => onTitle?.(name, page));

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
        if (!editor || channel.pending || channel.seq <= saved.current) return setSaving(channel.pending || channel.seq > saved.current ? "changed" : "saved");
        const seq = channel.seq,
          { state, file } = editor.capture();
        const stored = await channel.store(seq, await state, await file());
        saved.current = Math.max(saved.current, stored.savedSeq);
        if (stored.kept) setKept(true);
        setProblem(null);
        setSaving(channel.seq > saved.current || channel.pending ? "changed" : "saved");
      } catch (error) {
        // Tried again with the next round.
        if (isOffline(error)) return setSaving("changed");
        setSaving("failed");
        setProblem(serverMessage(error instanceof Error ? error.message : String(error)));
      } finally {
        running.current = null;
      }
    })());
  }, [loaded]);

  useSubscription(() => openFile({ fileId, fresh, t, entitle: (name, page) => entitle(name, page), handle, mounted, saved, setPlace, setSaving, setLoaded, setWaiting, setFailed }), [fileId, fresh, t]);
  useSubscription(() => {
    if (!waiting) return () => {};
    const again = () => navigator.onLine && reopen(fresh);
    const timer = setInterval(again, AGAIN_MS);
    window.addEventListener("online", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", again);
    };
  }, [waiting, fresh, reopen]);

  // Another version took the file's place: what this window has that is not
  // in the file joins the earlier versions. Whoever has something of their
  // own first; the download is there in any case.
  const keep = useCallback(async () => {
    const channel = loaded?.channel,
      editor = handle.current;
    if (!channel?.editing || !editor || (channel.seq <= saved.current && !channel.pending)) return;
    try {
      const file = await editor.copy();
      if (!channel.pending) await new Promise((done) => setTimeout(done, 500 + Math.random() * 1000));
      if (await channel.keep(file)) setKept(true);
    } catch (error) {
      console.warn(error);
    }
  }, [loaded]);

  useSubscription(() => {
    if (!loaded) return () => {};
    const { channel, opened } = loaded;
    // What somebody is just writing counts, too: is there anything that will
    // not get to the server any more?
    const stuck = () => {
      if (channel.editing) handle.current?.flush(true);
      return channel.pending > 0;
    };
    let name = opened.file.name,
      page: OfficeNow["page"] = opened.page;
    const stops = [
      channel.on("peers", setPeers),
      channel.on("status", (next) => {
        setStatus(next);
        if (next.pending) setSaving((s) => (s === "saving" ? s : "changed"));
      }),
      channel.on("update", ({ mine }) => {
        heard.current = Date.now();
        if (mine) changedAt.current ||= Date.now();
        if (channel.seq > saved.current) setSaving((s) => (s === "saving" ? s : "changed"));
      }),
      channel.on("saved", (seq) => {
        saved.current = Math.max(saved.current, seq);
        if (channel.seq <= saved.current && !channel.pending) setSaving("saved");
      }),
      channel.on("refused", (message) => setProblem(message)),
      channel.on("here", (now) => {
        if (now.name !== name || now.page?.id !== page?.id || now.page?.title !== page?.title) {
          name = now.name;
          page = now.page;
          setPlace({ name, page });
          entitle(name, page);
        }
        // Free again: to be written in.
        if (opened.busy && now.canEdit && now.free) reopen();
        if (!channel.editing || now.canEdit) return;
        if (stuck()) setOver({ why: "readOnly" });
        else reopen();
      }),
      channel.on("gone", (why, reason) => {
        // Another window was faster with what was left.
        if (opened.rescue) return reopen();
        const left = stuck();
        if ((why === "reload" && !left) || (why === "gone" && opened.busy)) return reopen();
        setOver({ why: why === "reload" ? "gone" : why, reason });
        if (why === "gone") keep().catch(console.error);
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [loaded, reopen, keep]);

  // Saves after a pause; the latest change starts the wait again.
  useSubscription(() => {
    if (!loaded?.channel.editing || !shown) return () => {};
    const { channel } = loaded;
    let last = channel.mySeq,
      since = Date.now();
    const timer = setInterval(() => {
      if (over || running.current) return;
      if (channel.mySeq !== last) {
        last = channel.mySeq;
        since = Date.now();
      }
      // What an earlier session left unsaved, too, and what the others did
      // not save.
      const unsaved = channel.seq > saved.current && (channel.mySeq > saved.current || !peers.length || Date.now() - heard.current >= LEFT_MS);
      if (!unsaved) {
        changedAt.current = 0;
        return;
      }
      if (Date.now() - since >= IDLE_MS || (changedAt.current && Date.now() - changedAt.current >= LONGEST_MS)) {
        changedAt.current = 0;
        since = Date.now();
        save().catch(console.error);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [loaded, shown, over, peers.length, save]);
  // Another tab, another app: saved while there is time.
  useSubscription(() => {
    const channel = loaded?.channel;
    if (!channel) return () => {};
    const hidden = () => {
      if (document.visibilityState !== "hidden") return;
      handle.current?.flush(true);
      save().catch(console.error);
    };
    // What has not reached the server would be lost, and what is not in the
    // file yet would be missing there until somebody opens it again.
    const leaving = (event: BeforeUnloadEvent) => {
      if (!channel.editing || kept) return;
      handle.current?.flush(true);
      if (!channel.pending && (over || channel.seq <= saved.current || (channel.mySeq <= saved.current && peers.length))) return;
      channel.asking();
      askToStay(event);
      if (!over) save().catch(console.error);
    };
    const gone = () => {
      handle.current?.flush(true);
      channel.leave();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", leaving);
    window.addEventListener("pagehide", gone);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", leaving);
      window.removeEventListener("pagehide", gone);
    };
  }, [loaded, save, over, kept, peers.length]);

  const copy = useCallback(async () => {
    const editor = handle.current;
    if (!loaded) return;
    if (!editor) {
      window.open(`/api/files/${fileId}?download=1`, "_self");
      return;
    }
    try {
      // Everything they see, whether or not it has reached the server.
      editor.flush(true);
      downloadBlob(place?.name ?? loaded.opened.file.name, await editor.copy());
    } catch (error) {
      setProblem(serverMessage(error instanceof Error ? error.message : String(error)));
    }
  }, [loaded, fileId, place]);

  const register = useCallback(
    (next: OfficeEditorHandle | null) => {
      // The editor goes with its screen: what it holds is captured now, or
      // once its last changes are on the server, and written behind the page
      // that opens.
      const before = handle.current,
        channel = loaded?.channel;
      handle.current = next;
      if (next || !before || !channel?.editing) return;
      const write = async () => {
        if (channel.seq <= saved.current) return;
        const seq = channel.seq,
          { state, file } = before.capture();
        await channel.store(seq, await state, await file());
      };
      (channel.pending ? channel.flush().then(write) : write()).catch((error) => console.warn("The last changes are not in the file yet", error));
    },
    [loaded],
  );
  // Changes of a session that is over and in no file: this window makes one
  // of them, without showing it, and opens the file as it is now.
  const rescue = useCallback(
    async (channel: OfficeChannel) => {
      const gone = () => mounted.current !== channel;
      mounted.current = channel;
      try {
        await channel.read();
        // A text document only shows once its first update is there.
        for (let i = 0; !handle.current && !gone() && i < 240; i++) await new Promise((done) => setTimeout(done, 250));
        if (gone()) return;
        await handle.current!.capture().state;
        const kept = await channel.keep(await handle.current!.capture().file());
        if (gone()) return;
        if (kept) return reopen();
        // No versions are kept here: only as a download.
        setShown(true);
        setOver({ why: "gone" });
      } catch (error) {
        if (gone()) return;
        if (error instanceof OfficeError && error.gone) return reopen();
        if (!(error instanceof OfficeError)) return setLeft(true);
        setWaiting(isOffline(error));
        setFailed(serverMessage(error.message));
      }
    },
    [reopen],
  );
  const ready = useCallback(() => {
    if (loaded?.opened.rescue) {
      rescue(loaded.channel).catch(console.error);
      return;
    }
    setShown(true);
    loaded?.channel.start().catch((error) => setProblem(serverMessage(error instanceof Error ? error.message : String(error))));
  }, [loaded, rescue]);
  const others = useMemo(() => [...new Map(peers.filter((p) => p.user.id !== me.id).map((p) => [p.user.id, p.user])).values()], [peers, me.id]);

  if (failed || left)
    return (
      <div className="office-screen flex h-full min-h-0 flex-col bg-background text-foreground">
        <Failed
          actions={
            <>
              <DownloadLink fileId={fileId} />
              {left && <Button onClick={() => reopen(true)}>{t("Ohne diese Änderungen öffnen", "Open without these changes")}</Button>}
              <Button variant="primary" onClick={() => reopen(fresh)}>
                {t("Erneut versuchen", "Try again")}
              </Button>
            </>
          }
        >
          {waiting ? t("Keine Verbindung. Die Datei öffnet sich, sobald du wieder online bist.", "No connection. The file opens as soon as you are online again.") : (failed ?? t("In dieser Datei fehlen Änderungen aus dem Editor: Eine neue Fassung kam, bevor sie gespeichert waren. Sie lassen sich hier gerade nicht als Version sichern.", "This file lacks changes from the editor: a new version came before they were saved. They cannot be kept as a version here right now."))}
        </Failed>
      </div>
    );
  const opened = loaded?.opened;
  const Icon = opened ? ICONS[opened.file.kind] : FileDoc;
  const Editor = opened ? EDITORS[opened.file.kind] : null;
  const editing = opened?.mode === "edit" && !over;
  const state: [string, ReactNode] | null = !editing || crashed
    ? null
    : status.offline
      ? [t("Offline – Änderungen warten auf diesem Gerät", "Offline – changes are waiting on this device"), <CloudSlash key="i" size={16} aria-hidden />]
      : saving === "failed"
        ? [t("Nicht in der Datei gespeichert", "Not saved to the file"), <WarningCircle key="i" size={16} aria-hidden />]
        : saving === "saved" && !status.pending
          ? [t("Gespeichert", "Saved"), <CheckCircle key="i" size={16} aria-hidden />]
          : [t("Wird gespeichert …", "Saving …"), <CloudArrowUp key="i" size={16} aria-hidden />];
  return (
    <div className="office-screen flex h-full min-h-0 flex-col bg-background text-foreground" data-kind={opened?.file.kind} data-shown={shown || undefined} data-saving={editing ? saving : undefined}>
      <div className="office-bar flex min-h-11 flex-none items-center gap-2 border-b border-border ps-4 pe-3 max-phone:ps-3 max-phone:pe-2">
        <Icon size={20} weight="duotone" className="flex-none text-primary" aria-hidden />
        <h1 className="m-0 min-w-0 truncate text-base font-semibold">{place?.name ?? t("Wird geöffnet …", "Opening …")}</h1>
        <span className="flex-none rounded-full border border-border px-2 text-sm text-secondary-text max-phone:hidden" title={t("Dieser Editor ist neu. Die Fassung von vorher bleibt in den Versionen der Datei.", "This editor is new. The version from before stays among the file's versions.")}>
          {t("Beta", "Beta")}
        </span>
        {opened && !editing && <span className="office-mode flex-none rounded-full border border-border px-2 text-sm text-secondary-text">{t("Nur ansehen", "View only")}</span>}
        {state && (
          <span className="office-state flex min-w-0 items-center gap-1 text-sm whitespace-nowrap text-muted-foreground data-[state=failed]:text-warn data-[state=offline]:text-warn [&>svg]:flex-none" role="status" data-state={status.offline ? "offline" : saving} title={state[0]}>
            {state[1]}
            {/* On a phone the symbol says it; the words are its title. */}
            <span className={status.offline ? "truncate" : "truncate max-phone:hidden"}>{state[0]}</span>
          </span>
        )}
        <span className="ms-auto flex flex-none items-center gap-1">
          {others.slice(0, 4).map((user) => (
            <span key={user.id} className="flex rounded-full outline-2 outline-solid [&+&]:ms-1" ref={(el) => el?.style.setProperty("outline-color", cursorColor(user.id))} title={user.name}>
              <Avatar name={user.name} userId={user.id} small />
            </span>
          ))}
          {others.length > 4 && <span className="text-sm text-secondary-text">+{others.length - 4}</span>}
          {place?.page && (
            <a className="ui-icon-button ui-size-md" href={pageLocationHash({ pageId: place.page.id })} aria-label={t("Zum Ordner", "Go to the folder")} title={place.page.title || t("Zum Ordner", "Go to the folder")}>
              <FolderOpen size={18} />
            </a>
          )}
          <DownloadMenu file={opened && place ? { ...opened.file, name: place.name } : undefined} editor={() => handle.current} copy={copy} />
        </span>
      </div>
      {opened?.busy && <Note>{serverMessage(opened.busy)}</Note>}
      {opened?.note && <Note>{serverMessage(opened.note)}</Note>}
      {editing && !crashed && losses.length > 0 && (
        <Note warn role="note" actions={<IconButton size="sm" className="tasks-field-touch:size-11" icon={<X />} label={t("Hinweis schließen", "Close this note")} onClick={() => setLosses([])} />}>
          {t(`Beim Speichern gehen verloren: ${losses.join(", ")}. Die Fassung von jetzt bleibt in den Versionen der Datei.`, `Saving loses: ${losses.join(", ")}. The current version stays among the file's versions.`)}
        </Note>
      )}
      {over && (
        <Note
          warn
          role="alert"
          actions={
            <>
              {(status.pending > 0 || saving !== "saved") && <Button onClick={copy}>{t("Meine Fassung herunterladen", "Download my version")}</Button>}
              {over.why !== "revoked" && (
                <Button variant="primary" onClick={() => reopen(opened?.rescue)}>
                  {t("Neu öffnen", "Open again")}
                </Button>
              )}
            </>
          }
        >
          {over.why === "gone" && kept
            ? t("Von dieser Datei gibt es inzwischen eine neue Fassung. Deine steht jetzt unter ihren Versionen.", "There is a new version of this file now. Yours is among its versions.")
            : over.why === "gone"
              ? t("Von dieser Datei gibt es inzwischen eine neue Fassung. Öffne sie neu, um weiterzuarbeiten.", "There is a new version of this file now. Open it again to go on.")
              : over.why === "readOnly"
                ? t("Du kannst diese Datei nur noch ansehen.", "You can only view this file now.")
                : over.reason
                  ? serverMessage(over.reason)
                  : t("Du hast keinen Zugriff mehr auf diese Datei.", "You no longer have access to this file.")}
        </Note>
      )}
      {!over && problem && (
        <Note
          warn
          role="alert"
          actions={
            <>
              <Button onClick={copy}>{t("Kopie herunterladen", "Download a copy")}</Button>
              <Button
                variant="primary"
                icon={<ArrowClockwise aria-hidden />}
                onClick={() => {
                  setProblem(null);
                  loaded?.channel.retry();
                  save().catch(console.error);
                }}
              >
                {t("Erneut versuchen", "Try again")}
              </Button>
            </>
          }
        >
          {problem}
        </Note>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {loaded && Editor && (
          <Crashed
            onCrash={() => (loaded.opened.rescue ? setLeft(true) : setCrashed(true))}
            fallback={
              <Failed actions={<DownloadLink fileId={fileId} />}>{t("Diese Datei lässt sich hier nicht darstellen. An ihr hat sich nichts geändert.", "This file cannot be shown here. Nothing about it has changed.")}</Failed>
            }
          >
            <Suspense fallback={null}>
              <Editor opened={loaded.opened} start={loaded.start} channel={loaded.channel} readOnly={!editing} dark={dark} me={me} register={register} ready={ready} onLosses={setLosses} onError={setProblem} />
            </Suspense>
          </Crashed>
        )}
        {!shown && !crashed && <Loading>{t("Editor wird geladen …", "Loading the editor …")}</Loading>}
      </div>
    </div>
  );
}

function DownloadLink({ fileId }: { fileId: string }) {
  const t = useT();
  return (
    <a className="ui-button ui-button-secondary ui-size-md no-underline" href={`/api/files/${fileId}?download=1`}>
      <DownloadSimple aria-hidden /> <span className="ui-button-label">{t("Herunterladen", "Download")}</span>
    </a>
  );
}

class Crashed extends Component<{ fallback: ReactNode; children: ReactNode; onCrash: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(cause: unknown) {
    console.error(cause);
    this.props.onCrash();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

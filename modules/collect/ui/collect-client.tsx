"use client";
// The upload page of a link to collect files (#1661): who is sending, when
// the link asks; the files with their progress, several at a time; and the
// step that says it is done. It knows only the link's own texts and limits
// and what this visit sent. The visit's key stays in this tab
// (sessionStorage), so a reload goes on where it was.
import { useCallback, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent } from "react";
import { ArrowClockwise, CheckCircle, SpinnerGap, UploadSimple, WarningCircle, X } from "@phosphor-icons/react";
import { acceptOf, COLLECT_EMAIL_DAYS, COLLECT_TEXTS, COLLECT_TYPE_NAMES, extensionOf, typeOfName, type CollectPage, type CollectSent } from "@/modules/collect/collect-config";
import { CollectError, collectVisit, isOffline, sendFile } from "@/modules/collect/collect-queue";
import { serverMessage } from "@/modules/i18n/server-message";
import { sizeText } from "@/modules/shared/size-text";
import { FormHoneypot, useFormProof } from "@/modules/forms/ui/form-proof";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { errorMessage } from "@/modules/platform/error-message";
import { cn } from "@/modules/ui/cn";
import { nodeOf } from "@/modules/ui/dom-target";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { COLLECT_FIELD, COLLECT_FIELD_NOTE, COLLECT_NOTE, COLLECT_PROBLEM, COLLECT_TEXT, COLLECT_TITLE } from "./styles";

type Item = {
  key: string;
  name: string;
  size: number;
  file?: File;
  // "refused": the same file would be refused again.
  state: "waiting" | "sending" | "sent" | "failed" | "refused";
  progress: number;
  error?: string;
};
const AT_ONCE = 2;
const stopped = (item: Item) => item.state === "failed" || item.state === "refused";

// The end in the visitor's own time zone, known once the page runs there.
const never = () => () => {};
const unknownDay = () => "";

export function CollectClient({ token, page }: { token: string; page: CollectPage }) {
  const t = useT();
  const locale = useLocale();
  const asks = page.name !== "off" || page.email !== "off";
  const first = asks ? "who" : "files";
  const [visit] = useState(() => collectVisit(token));
  const { api } = visit;
  const [phase, setPhase] = useState<"loading" | "who" | "files" | "done">("loading"),
    [visiting, setVisiting] = useState(false),
    [items, setItems] = useState<Item[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [over, setOver] = useState(false);
  // What is true now; the state above only draws it.
  const current = useRef<Item[]>([]);
  const running = useRef(new Map<string, AbortController>());
  const starting = useRef<Promise<void> | null>(null);
  const honeypot = useRef<HTMLInputElement>(null),
    input = useRef<HTMLInputElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const { proof, done: proofUsed } = useFormProof(`collect:${token}`, phase !== "loading" && !visiting, `${api.base}/challenge`);

  const update = useCallback((next: Item[]) => {
    current.current = next;
    setItems(next);
  }, []);
  const change = useCallback((key: string, patch: Partial<Item>) => update(current.current.map((i) => (i.key === key ? { ...i, ...patch } : i))), [update]);
  const say = useCallback(
    (cause: unknown) => (isOffline(cause) ? t("Keine Verbindung. Prüfe dein Netz und versuche es noch einmal.", "No connection. Check your network and try again.") : serverMessage(errorMessage(cause)) || serverMessage(COLLECT_TEXTS.again)),
    [t],
  );
  const lastDay = () => (page.expiresAt ? new Date(page.expiresAt).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) : "");
  const until = useSyncExternalStore(never, lastDay, unknownDay);

  // Back after a reload: what this visit has sent.
  const readVisit = useCallback(async (signal: AbortSignal) => (visit.restore() ? await visit.api.call<{ files: CollectSent[] }>("GET", "visit", undefined, signal) : null), [visit]);
  useAbortableTask(readVisit, {
    onSuccess: (kept) => {
      if (!kept) return setPhase(first);
      update(kept.files.map((f) => ({ key: f.id, name: f.name, size: f.size, state: "sent", progress: f.size })));
      setVisiting(true);
      setPhase("files");
    },
    onError: (cause) => {
      if (!isOffline(cause)) visit.forget();
      setVisiting(!!visit.key());
      setPhase(visit.key() ? "files" : first);
    },
  });
  // Leaving would cut off what is on its way.
  const sending = items.some((i) => i.state === "sending" || i.state === "waiting");
  useEventListener(sending ? globalThis.window : null, "beforeunload", (e) => e.preventDefault());
  // Each step is announced and read from its start.
  const shown = useRef(phase);
  useLayoutSync(() => {
    if (shown.current !== "loading" && shown.current !== phase) heading.current?.focus();
    shown.current = phase;
  }, [phase]);

  // One visit, however many files ask for it at once.
  const start = useCallback(
    (who: { name?: string; email?: string } = {}) => {
      if (visit.key()) return Promise.resolve();
      return (starting.current ??= (async () => {
        const used = await proof();
        const { visit: key } = await api.call<{ visit: string }>("POST", "visit", { ...who, proof: used, website: honeypot.current?.value || undefined });
        proofUsed(used);
        visit.keep(key);
        setVisiting(true);
      })().finally(() => {
        starting.current = null;
      }));
    },
    [api, proof, proofUsed, visit],
  );

  const pump = useCallback(() => {
    const send = async (key: string, file: File, controller: AbortController) => {
      try {
        await start();
        const stored = await sendFile(api, file, { signal: controller.signal, progress: (bytes) => change(key, { progress: bytes }) });
        change(key, { state: "sent", size: stored.size, name: stored.name, progress: stored.size, file: undefined });
      } catch (e) {
        if (controller.signal.aborted) return;
        const status = e instanceof CollectError ? e.status : 0;
        change(key, { state: status === 413 || status === 415 ? "refused" : "failed", error: say(e) });
      } finally {
        running.current.delete(key);
        next();
      }
    };
    const next = () => {
      while (running.current.size < AT_ONCE) {
        const item = current.current.find((i) => i.state === "waiting" && i.file);
        if (!item?.file) return;
        const controller = new AbortController();
        running.current.set(item.key, controller);
        change(item.key, { state: "sending", progress: 0, error: undefined });
        send(item.key, item.file, controller).catch(console.error);
      }
    };
    next();
  }, [api, change, say, start]);

  const add = (files: File[]) => {
    if (!files.length) return;
    setError("");
    const before = current.current.filter((i) => i.state !== "refused" && i.state !== "failed");
    let count = before.length,
      bytes = before.reduce((sum, i) => sum + i.size, 0);
    const added = files.map((file): Item => {
      const type = typeOfName(file.name);
      const problem = !file.size
        ? COLLECT_TEXTS.empty
        : file.size > page.fileBytes
          ? COLLECT_TEXTS.large
          : page.types.length && extensionOf(file.name) && !(type && page.types.includes(type))
            ? COLLECT_TEXTS.type
            : count + 1 > page.files || bytes + file.size > page.bytes
              ? COLLECT_TEXTS.visit
              : null;
      const item = { key: crypto.randomUUID(), name: file.name, size: file.size, progress: 0 };
      if (problem) return { ...item, state: "refused", error: serverMessage(problem) };
      count++;
      bytes += file.size;
      return { ...item, file, state: "waiting" };
    });
    update([...current.current, ...added]);
    pump();
  };
  const remove = (item: Item) => {
    running.current.get(item.key)?.abort();
    update(current.current.filter((i) => i.key !== item.key));
    input.current?.focus();
  };
  const retry = (item: Item) => {
    change(item.key, { state: "waiting", error: undefined, progress: 0 });
    pump();
  };

  const submitWho = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await start({ name: String(data.get("name") || ""), email: String(data.get("email") || "") });
      setPhase("files");
    } catch (problem) {
      setError(say(problem));
    } finally {
      setBusy(false);
    }
  };
  const finish = async () => {
    setBusy(true);
    setError("");
    try {
      await api.call("POST", "done", {});
      setPhase("done");
    } catch (problem) {
      setError(say(problem));
    } finally {
      setBusy(false);
    }
  };

  const drops = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(nodeOf(e.relatedTarget))) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setOver(false);
      // A folder dropped along is no file: it can't be sent from here.
      const entries = [...e.dataTransfer.items].filter((i) => i.kind === "file");
      const files = entries.filter((i) => !i.webkitGetAsEntry()?.isDirectory).map((i) => i.getAsFile());
      add(files.filter((f): f is File => !!f));
      if (files.length < entries.length) setError(t("Ordner lassen sich hier nicht schicken. Wähle die Dateien darin.", "Folders can't be sent here. Choose the files in them."));
    },
  };

  const sent = items.filter((i) => i.state === "sent").length;
  const arrived = sent === 1 ? t("1 Datei ist angekommen", "1 file has arrived") : t(`${sent} Dateien sind angekommen`, `${sent} files have arrived`);
  const problem = error && (
    <p role="alert" className={COLLECT_PROBLEM}>
      {error}
    </p>
  );
  const names = COLLECT_TYPE_NAMES.filter(([type]) => page.types.includes(type)).map(([, de, en]) => t(de, en));
  const rules = [
    page.files === 1 ? t("1 Datei", "1 file") : t(`Bis zu ${page.files} Dateien`, `Up to ${page.files} files`),
    t(`je höchstens ${sizeText(page.fileBytes, locale)}`, `${sizeText(page.fileBytes, locale)} each at most`),
    ...(names.length ? [names.join(", ")] : []),
    ...(until ? [t(`offen bis ${until}`, `open until ${until}`)] : []),
  ].join(" · ");

  if (phase === "done")
    return (
      <div className="flex min-w-0 flex-col items-start gap-3">
        <CheckCircle size={28} className="text-ok" aria-hidden />
        <h1 ref={heading} tabIndex={-1} className={COLLECT_TITLE}>
          {t("Danke, alles ist da", "Thank you, everything is there")}
        </h1>
        <p className={COLLECT_TEXT}>{arrived}. {t("Du kannst die Seite schließen.", "You can close this page.")}</p>
        <button type="button" className="button mt-2 min-h-11" onClick={() => setPhase("files")}>
          {t("Noch etwas schicken", "Send something else")}
        </button>
      </div>
    );
  return (
    <>
      <header className="flex min-w-0 flex-col gap-2">
        <h1 ref={heading} tabIndex={-1} className={COLLECT_TITLE}>
          {page.title}
        </h1>
        {page.intro && <p className={COLLECT_TEXT}>{page.intro}</p>}
      </header>
      {phase === "who" ? (
        <form className="display-grid grid-cols-[minmax(0,1fr)] gap-4" method="post" action="/api/auth/no-script" onSubmit={submitWho}>
          {page.name !== "off" && (
            <label className={COLLECT_FIELD}>
              {page.name === "required" ? t("Dein Name", "Your name") : t("Dein Name (freiwillig)", "Your name (optional)")}
              <input className="min-h-11 w-full" name="name" autoComplete="name" required={page.name === "required"} maxLength={120} />
            </label>
          )}
          {page.email !== "off" && (
            <label className={COLLECT_FIELD}>
              {page.email === "required" ? t("Deine E-Mail-Adresse", "Your e-mail address") : t("Deine E-Mail-Adresse (freiwillig)", "Your e-mail address (optional)")}
              <input className="min-h-11 w-full" name="email" type="email" autoComplete="email" required={page.email === "required"} maxLength={254} />
              <small className={COLLECT_FIELD_NOTE}>{t(`Wird ${COLLECT_EMAIL_DAYS} Tage nach deiner letzten Datei gelöscht.`, `Deleted ${COLLECT_EMAIL_DAYS} days after your last file.`)}</small>
            </label>
          )}
          <FormHoneypot inputRef={honeypot} />
          {problem}
          <button className="button primary min-h-11 w-full" disabled={busy}>
            {busy && <SpinnerGap className="animate-spinner" aria-hidden />}
            {t("Weiter zu den Dateien", "On to the files")}
          </button>
        </form>
      ) : phase === "loading" && asks ? null : (
        // Until the tab was asked for an earlier visit, neither step flashes.
        <>
          <div className={cn("flex min-w-0 flex-col items-center gap-2 rounded-[0.75rem] border border-dashed px-4 py-8 text-center", over ? "border-primary bg-blue-light" : "border-border")} aria-busy={phase === "loading"} {...drops}>
            <UploadSimple size={24} className="text-muted-foreground" aria-hidden />
            <label className="button primary collect-pick relative m-0 min-h-11 cursor-pointer flex-row justify-center focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary">
              <input
                ref={input}
                type="file"
                multiple
                className="sr-only"
                disabled={phase === "loading"}
                accept={page.types.length ? acceptOf(page.types) : undefined}
                aria-describedby="collect-rules"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  add(files);
                }}
              />
              {t("Dateien auswählen", "Choose files")}
            </label>
            <p className="m-0 text-md text-muted-foreground hover-none:pointer-coarse:hidden">{t("oder hierher ziehen", "or drag them here")}</p>
            <p id="collect-rules" className={COLLECT_NOTE}>
              {rules}
            </p>
          </div>
          {!asks && <FormHoneypot inputRef={honeypot} />}
          {problem}
          {items.length > 0 && (
            <ul className="collect-files m-0 flex list-none flex-col gap-1 p-0" aria-label={t("Deine Dateien", "Your files")}>
              {items.map((item) => (
                <li key={item.key} data-state={item.state} className="flex min-h-11 min-w-0 items-center gap-3">
                  <span className={cn("inline-flex flex-none text-muted-foreground", item.state === "sent" && "text-ok", stopped(item) && "text-danger")} aria-hidden>
                    {item.state === "sent" ? <CheckCircle size={20} weight="fill" /> : stopped(item) ? <WarningCircle size={20} weight="fill" /> : <SpinnerGap size={20} className="animate-spinner" />}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="collect-file-name text-md wrap-anywhere">{item.name}</span>
                    <small className={cn("text-sm", stopped(item) ? "text-danger" : "text-muted-foreground")}>
                      {sizeText(item.size, locale)}
                      {" · "}
                      {item.state === "sent"
                        ? t("angekommen", "arrived")
                        : item.state === "waiting"
                          ? t("wartet", "waiting")
                          : item.state === "sending"
                            ? `${Math.floor((item.progress / Math.max(1, item.size)) * 100)} %`
                            : item.error}
                    </small>
                    {item.state === "sending" && <progress className="h-1 w-full accent-primary" max={item.size} value={item.progress} aria-label={t(`${item.name} wird geschickt`, `Sending ${item.name}`)} />}
                  </span>
                  {item.state === "failed" && (
                    <button type="button" className="icon-button flex-none hover-none:min-h-11 hover-none:min-w-11" aria-label={t(`${item.name} noch einmal schicken`, `Send ${item.name} again`)} title={t("Noch einmal", "Try again")} onClick={() => retry(item)}>
                      <ArrowClockwise size={18} />
                    </button>
                  )}
                  {item.state !== "sent" && (
                    <button
                      type="button"
                      className="icon-button flex-none hover-none:min-h-11 hover-none:min-w-11"
                      aria-label={stopped(item) ? t(`${item.name} aus der Liste nehmen`, `Take ${item.name} off the list`) : t(`${item.name} abbrechen`, `Cancel ${item.name}`)}
                      title={stopped(item) ? t("Aus der Liste nehmen", "Take off the list") : t("Abbrechen", "Cancel")}
                      onClick={() => remove(item)}
                    >
                      <X size={18} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p role="status" className="sr-only">
            {sent > 0 && !sending ? arrived : ""}
          </p>
          {sent > 0 && (
            <button type="button" className="button primary min-h-11 w-full" disabled={busy || sending} onClick={() => { finish().catch(console.error); }}>
              {sending ? t("Wird noch geschickt …", "Still sending …") : t("Fertig", "Done")}
            </button>
          )}
        </>
      )}
      <p className={COLLECT_NOTE}>
        {t("Was du schickst und angibst, sieht, wer dir den Link gegeben hat. Aus Fotos wird der Aufnahmeort entfernt.", "What you send and enter is seen by whoever gave you the link. The place a photo was taken is removed.")}
      </p>
    </>
  );
}

"use client";
// The upload page of a link to collect files (#1661): who is sending, when
// the link asks; the files with their progress, several at a time; and the
// step that says it is done. It knows only the link's own texts and limits
// and what this visit sent. The visit's key stays in this tab
// (sessionStorage), so a reload goes on where it was.
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { ArrowClockwise, CheckCircle, SpinnerGap, UploadSimple, WarningCircle, X } from "@phosphor-icons/react";
import { acceptOf, COLLECT_EMAIL_DAYS, COLLECT_TEXTS, COLLECT_TYPE_NAMES, extensionOf, typeOfName, type CollectPage, type CollectSent } from "@/lib/collect-config";
import { collectApi, CollectError, isOffline, sendFile } from "@/lib/collect-queue";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import { sizeText } from "@/lib/size-text";
import { FormHoneypot, useFormProof } from "./form-proof";
import { useLocale, useT } from "./i18n";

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

export function CollectClient({ token, page }: { token: string; page: CollectPage }) {
  const t = useT();
  const locale = useLocale();
  const asks = page.name !== "off" || page.email !== "off";
  const store = `flowplan-collect:${token}`;
  const [phase, setPhase] = useState<"loading" | "who" | "files" | "done">("loading"),
    [items, setItems] = useState<Item[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [over, setOver] = useState(false),
    [until, setUntil] = useState("");
  // What is true now; the state above only draws it.
  const current = useRef<Item[]>([]);
  const running = useRef(new Map<string, AbortController>());
  const visit = useRef<string | null>(null);
  const starting = useRef<Promise<void> | null>(null);
  const honeypot = useRef<HTMLInputElement>(null),
    input = useRef<HTMLInputElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const [api] = useState(() => collectApi(token, { visit: () => visit.current }));
  const { proof, done: proofUsed } = useFormProof(`collect:${token}`, phase !== "loading" && !visit.current, `${api.base}/challenge`);

  const update = useCallback((next: Item[]) => {
    current.current = next;
    setItems(next);
  }, []);
  const change = useCallback((key: string, patch: Partial<Item>) => update(current.current.map((i) => (i.key === key ? { ...i, ...patch } : i))), [update]);
  const say = useCallback(
    (e: unknown) => (isOffline(e) ? t("Keine Verbindung. Prüfe dein Netz und versuche es noch einmal.", "No connection. Check your network and try again.") : serverMessage((e as Error).message) || serverMessage(COLLECT_TEXTS.again)),
    [t],
  );

  useEffect(() => {
    if (page.expiresAt) setUntil(new Date(page.expiresAt).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "long", year: "numeric" }));
  }, [page.expiresAt]);
  // Back after a reload: what this visit has sent.
  useEffect(() => {
    let kept: string | null = null;
    try {
      kept = sessionStorage.getItem(store);
    } catch {}
    const first = asks ? "who" : "files";
    if (!kept) return setPhase(first);
    visit.current = kept;
    let gone = false;
    void api
      .call<{ files: CollectSent[] }>("GET", "visit")
      .then(({ files }) => {
        if (gone) return;
        update(files.map((f) => ({ key: f.id, name: f.name, size: f.size, state: "sent", progress: f.size })));
        setPhase("files");
      })
      .catch((e) => {
        if (gone) return;
        if (!isOffline(e)) {
          visit.current = null;
          try {
            sessionStorage.removeItem(store);
          } catch {}
        }
        setPhase(visit.current ? "files" : first);
      });
    return () => {
      gone = true;
    };
  }, [api, asks, store, update]);
  // Leaving would cut off what is on its way.
  const sending = items.some((i) => i.state === "sending" || i.state === "waiting");
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sending]);
  // Each step is announced and read from its start.
  const shown = useRef(phase);
  useEffect(() => {
    if (shown.current !== "loading" && shown.current !== phase) heading.current?.focus();
    shown.current = phase;
  }, [phase]);

  // One visit, however many files ask for it at once.
  const start = useCallback(
    (who: { name?: string; email?: string } = {}) => {
      if (visit.current) return Promise.resolve();
      return (starting.current ??= (async () => {
        const used = await proof();
        const { visit: key } = await api.call<{ visit: string }>("POST", "visit", { ...who, proof: used, website: honeypot.current?.value || undefined });
        proofUsed(used);
        visit.current = key;
        try {
          sessionStorage.setItem(store, key);
        } catch {}
      })().finally(() => {
        starting.current = null;
      }));
    },
    [api, proof, proofUsed, store],
  );

  const pump = useCallback(() => {
    while (running.current.size < AT_ONCE) {
      const item = current.current.find((i) => i.state === "waiting" && i.file);
      if (!item) return;
      const { key, file } = item;
      const controller = new AbortController();
      running.current.set(key, controller);
      change(key, { state: "sending", progress: 0, error: undefined });
      void (async () => {
        try {
          await start();
          const stored = await sendFile(api, file!, { signal: controller.signal, progress: (bytes) => change(key, { progress: bytes }) });
          change(key, { state: "sent", size: stored.size, name: stored.name, progress: stored.size, file: undefined });
        } catch (e) {
          if (controller.signal.aborted) return;
          const status = e instanceof CollectError ? e.status : 0;
          change(key, { state: status === 413 || status === 415 ? "refused" : "failed", error: say(e) });
        } finally {
          running.current.delete(key);
          pump();
        }
      })();
    }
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
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setOver(false);
      // A folder dropped along is no file: it can't be sent from here.
      const entries = [...e.dataTransfer.items].filter((i) => i.kind === "file");
      const files = entries.filter((i) => !i.webkitGetAsEntry?.()?.isDirectory).map((i) => i.getAsFile());
      add(files.filter((f): f is File => !!f));
      if (files.length < entries.length) setError(t("Ordner lassen sich hier nicht schicken. Wähle die Dateien darin.", "Folders can't be sent here. Choose the files in them."));
    },
  };

  const sent = items.filter((i) => i.state === "sent").length;
  const arrived = sent === 1 ? t("1 Datei ist angekommen", "1 file has arrived") : t(`${sent} Dateien sind angekommen`, `${sent} files have arrived`);
  // Said as soon as it is known, before the others have arrived.
  const lost = items.filter((i) => i.state === "refused" || i.state === "failed");
  const missing = lost.length
    ? `${lost.length === 1 ? t("Eine Datei ist nicht angekommen", "One file did not arrive") : t(`${lost.length} Dateien sind nicht angekommen`, `${lost.length} files did not arrive`)}: ${lost.map((i) => `${i.name} – ${i.error}`).join(" ")}`
    : "";
  const problem = error && (
    <p role="alert" className="field-error">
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
      <div className="collect-done">
        <CheckCircle size={40} weight="fill" aria-hidden />
        <h1 ref={heading} tabIndex={-1}>
          {t("Danke, alles ist da", "Thank you, everything is there")}
        </h1>
        <p>{arrived}. {t("Du kannst die Seite schließen.", "You can close this page.")}</p>
        <button type="button" className="button" onClick={() => setPhase("files")}>
          {t("Noch etwas schicken", "Send something else")}
        </button>
      </div>
    );
  return (
    <>
      <header className="collect-head">
        <h1 ref={heading} tabIndex={-1}>
          {page.title}
        </h1>
        {page.intro && <p className="collect-intro">{page.intro}</p>}
      </header>
      {phase === "who" ? (
        <form className="collect-who" method="post" action="/api/auth/no-script" onSubmit={(e) => void submitWho(e)}>
          {page.name !== "off" && (
            <label>
              {page.name === "required" ? t("Dein Name", "Your name") : t("Dein Name (freiwillig)", "Your name (optional)")}
              <input name="name" autoComplete="name" required={page.name === "required"} maxLength={120} />
            </label>
          )}
          {page.email !== "off" && (
            <label>
              {page.email === "required" ? t("Deine E-Mail-Adresse", "Your e-mail address") : t("Deine E-Mail-Adresse (freiwillig)", "Your e-mail address (optional)")}
              <input name="email" type="email" autoComplete="email" required={page.email === "required"} maxLength={254} />
              <small className="muted">{t(`Wird ${COLLECT_EMAIL_DAYS} Tage nach deiner letzten Datei gelöscht.`, `Deleted ${COLLECT_EMAIL_DAYS} days after your last file.`)}</small>
            </label>
          )}
          <FormHoneypot inputRef={honeypot} />
          {problem}
          <button className="button primary" disabled={busy}>
            {busy && <SpinnerGap className="spin" aria-hidden />}
            {t("Weiter zu den Dateien", "On to the files")}
          </button>
        </form>
      ) : phase === "loading" && asks ? null : (
        // Until the tab was asked for an earlier visit, neither step flashes.
        <>
          <div className={`collect-drop${over ? " is-over" : ""}`} aria-busy={phase === "loading"} {...drops}>
            <UploadSimple size={28} aria-hidden />
            <label className="button primary collect-pick">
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
            <p className="collect-drag muted">{t("oder hierher ziehen", "or drag them here")}</p>
            <p id="collect-rules" className="muted">
              {rules}
            </p>
          </div>
          {!asks && <FormHoneypot inputRef={honeypot} />}
          {problem}
          {items.length > 0 && (
            <ul className="collect-files" aria-label={t("Deine Dateien", "Your files")}>
              {items.map((item) => (
                <li key={item.key} data-state={item.state}>
                  <span className="collect-file-icon" aria-hidden>
                    {item.state === "sent" ? <CheckCircle size={20} weight="fill" /> : item.state === "failed" || item.state === "refused" ? <WarningCircle size={20} weight="fill" /> : <SpinnerGap size={20} className="spin" />}
                  </span>
                  <span className="collect-file">
                    <span className="collect-file-name">{item.name}</span>
                    <small className="muted">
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
                    {item.state === "sending" && <progress max={item.size} value={item.progress} aria-label={t(`${item.name} wird geschickt`, `Sending ${item.name}`)} />}
                  </span>
                  {item.state === "failed" && (
                    <button type="button" className="icon-button" aria-label={t(`${item.name} noch einmal schicken`, `Send ${item.name} again`)} title={t("Noch einmal", "Try again")} onClick={() => retry(item)}>
                      <ArrowClockwise size={18} />
                    </button>
                  )}
                  {item.state !== "sent" && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={item.state === "failed" || item.state === "refused" ? t(`${item.name} aus der Liste nehmen`, `Take ${item.name} off the list`) : t(`${item.name} abbrechen`, `Cancel ${item.name}`)}
                      title={item.state === "failed" || item.state === "refused" ? t("Aus der Liste nehmen", "Take off the list") : t("Abbrechen", "Cancel")}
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
            {[missing, sent > 0 && !sending ? arrived : ""].filter(Boolean).join(" ")}
          </p>
          {sent > 0 && (
            <button type="button" className="button primary collect-finish" disabled={busy || sending} onClick={() => void finish()}>
              {sending ? t("Wird noch geschickt …", "Still sending …") : t("Fertig", "Done")}
            </button>
          )}
        </>
      )}
      <p className="muted collect-note">
        {t("Was du schickst und angibst, sieht, wer dir den Link gegeben hat. Aus Fotos wird der Aufnahmeort entfernt.", "What you send and enter is seen by whoever gave you the link. The place a photo was taken is removed.")}
      </p>
    </>
  );
}

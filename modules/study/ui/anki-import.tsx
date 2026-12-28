"use client";
// "Aus Anki importieren" (docs/specs/flashcards.md §8.1): an Anki package
// (.apkg, .colpkg) becomes one flashcard database per top-level deck, its
// sub-decks as values of the property "Deck" or, chosen here (#341), as
// databases of their own below the top-level deck's page. The
// file goes up once (modules/import-export/importers/upload.ts, a background job with
// progress, modules/import-export/ui/import-client.ts); the preview shows decks, notes,
// media and per note type what its fields become – card type, reverse card
// and each field's side, as suggested by the server from Anki's templates –
// and the import then uses the kept upload with the mapping chosen here.
// Optionally the person's own learning state comes along (Anki's review log
// replayed through FSRS, for them only; suspended cards stay suspended).
import { useId, useRef, useState } from "react";
import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import { FileArrowUp, Warning } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, needsConnection, offlineNotice } from "@/modules/ui/ui/ui";
import { ChoiceCards, DialogFooter, SettingsBlock, SettingsGroup, SettingsRow, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import { Select } from "@/modules/ui/ui/select";
import { sendImport, waitForJob, warningText } from "@/modules/files/ui/import-client";
import { browserZone } from "@/modules/shared/date-values";
import { parseClozeText } from "@/modules/study/study-cloze";
import { ANKI_MAX_DATABASES, ANKI_ROLES, type AnkiPreview, type AnkiRole, type NotetypeMapping } from "@/modules/study/anki-mapping";
import type { Space } from "@/modules/shared/types";
import { IMPORT_BODY, IMPORT_COLUMN, IMPORT_ERRORS, IMPORT_ERRORS_LINE, IMPORT_ERRORS_LIST, IMPORT_FILE, IMPORT_MAPPING, IMPORT_MAPPING_LABEL, IMPORT_SAMPLE } from "./import-parts";

const cardTypes = ["basic", "typed", "cloze", "occlusion"] as const;
const ankiPreview = z.object({
  format: z.enum(["anki2", "anki21", "anki21b"]),
  notes: z.number(), cards: z.number(), reviews: z.number(), suspended: z.number(), suspendedNew: z.number(), databases: z.number(),
  media: z.object({ files: z.number(), bytes: z.number(), missing: z.number(), skipped: z.number() }),
  decks: z.array(z.object({ name: z.string(), notes: z.number(), subdecks: z.array(z.string()), rich: z.boolean(), reverse: z.boolean() })),
  notetypes: z.array(z.object({
    id: z.string(), name: z.string(), notes: z.number(),
    kind: z.enum(["basic", "reversed", "optional", "typed", "cloze", "occlusion", "custom"]),
    fields: z.array(z.object({ name: z.string(), sample: z.string() })),
    mapping: z.object({ type: z.enum(cardTypes), reverse: z.boolean(), roles: z.array(z.enum(ANKI_ROLES)) }),
    samples: z.array(z.object({ front: z.string(), back: z.string() })),
  })),
}) satisfies z.ZodType<AnkiPreview>;
const importJob = z.object({ job: z.string() });
const previewResult = z.object({ warnings: z.array(z.string()), upload: z.string().optional(), anki: ankiPreview });
const importResult = z.object({ rootIds: z.array(z.string()), rows: z.number(), reviews: z.number().optional(), report: z.object({ pageId: z.string(), total: z.number() }).optional() });
type Preview = z.infer<typeof previewResult>;
type Outcome = z.infer<typeof importResult> & { decks: number };

// Sizes as the media library shows them: KB below a megabyte (a no-break
// space before the unit, so "KB" never stands alone on a phone).
const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString()}\u00a0KB` : `${(bytes / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })}\u00a0MB`;

// A field's example as the card shows it: Anki's cloze syntax
// ({{c1::answer::hint}}) as a gap ("[…]" or "[hint]") or, revealed, as the
// marked answer; an image occlusion mask as "Maske 1". The examples are cut
// at 80 characters, so a gap left open at the end still counts.
function ClozeSample({ text, reveal }: { text: string; reveal: boolean }) {
  const t = useT();
  if (!text.includes("{{c")) return <>{text}</>;
  const closed = /\{\{c\d{1,2}::(?:(?!\}\})[\s\S])*$/.test(text) ? `${text}}}` : text;
  return (
    <>
      {parseClozeText(closed).map((s, i) =>
        s.type === "text" ? (
          s.text
        ) : s.answer.startsWith("image-occlusion") ? (
          <span key={i} className="cloze-gap">
            {t(`Maske ${s.n}`, `Mask ${s.n}`)}
          </span>
        ) : reveal ? (
          <span key={i} className="cloze-answer">
            {s.answer}
          </span>
        ) : (
          <span key={i} className="cloze-gap">
            {s.hint ? `[${s.hint}]` : "[…]"}
          </span>
        ),
      )}
    </>
  );
}

export function StudyAnkiImport({
  open,
  onClose,
  workspaceId,
  spaces,
  spaceId,
  onOpenPage,
  initialFile,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  spaces: Pick<Space, "id" | "name">[];
  // A fixed target space (the import settings choose it themselves).
  spaceId?: string;
  onOpenPage?: (pageId: string) => void;
  // A package chosen already (the import assistant, modules/import-export/ui/import-
  // wizard.tsx): checked right away.
  initialFile?: File | null;
}) {
  const t = useT();
  const ids = useId();
  const [space, setSpace] = useState(spaceId || spaces[0]?.id || ""),
    [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [mapping, setMapping] = useState<Record<string, NotetypeMapping>>({}),
    [state, setState] = useState(false),
    [subdecks, setSubdecks] = useState<"property" | "databases">("property"),
    [progress, setProgress] = useState<{ phase: "upload" | "work"; share: number | null } | null>(null),
    [error, setError] = useState(""),
    [done, setDone] = useState<Outcome | null>(null);
  const upload = useRef<string | undefined>(undefined);
  const discard = () => {
    if (upload.current) {
      sendImport(new URLSearchParams({ upload: upload.current, discard: "1" }), null, () => {}).catch((error) => {
        console.warn("study: could not discard Anki upload", error);
      });
    }
    upload.current = undefined;
  };
  const close = () => {
    if (!done) discard();
    onClose();
  };
  const run = async (query: URLSearchParams, body: File | null) => {
    // The import is the server's (modules/offline/offline-actions.ts onlineOnlyRequests).
    if (needsConnection()) throw new Error(offlineNotice());
    query.set("background", "1");
    setProgress(body ? { phase: "upload", share: 0 } : { phase: "work", share: null });
    try {
      const response = await sendImport(query, body, (share) => setProgress(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share }));
      const { job } = importJob.parse(response);
      setProgress({ phase: "work", share: null });
      return await waitForJob(job, (share) => setProgress({ phase: "work", share }));
    } finally {
      setProgress(null);
    }
  };
  const check = async (chosen: File) => {
    discard();
    setFile(chosen);
    setPreview(null);
    setError("");
    try {
      const result = previewResult.parse(await run(new URLSearchParams({ workspaceId, spaceId: space, source: "anki", name: chosen.name, dryRun: "1" }), chosen));
      upload.current = result.upload;
      setPreview(result);
      setMapping(Object.fromEntries(result.anki.notetypes.map((n) => [n.id, n.mapping])));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message === "network" ? t("Keine Verbindung zum Server.", "No connection to the server.") : message);
    }
  };
  const checked = useRef<File | null>(null);
  const checkInitial = (input: HTMLInputElement | null) => {
    if (!input || !open || !initialFile || checked.current === initialFile) return;
    checked.current = initialFile;
    check(initialFile).catch((error) => setError(error instanceof Error ? error.message : String(error)));
  };
  const start = async () => {
    if (!preview || !file) return;
    setError("");
    try {
      const query = new URLSearchParams({ workspaceId, spaceId: space, source: "anki", name: file.name, anki: JSON.stringify({ notetypes: mapping, state, subdecks: separate ? "databases" : "property" }), zone: browserZone() });
      if (upload.current) query.set("upload", upload.current);
      const result = importResult.parse(await run(query, upload.current ? null : file));
      upload.current = undefined;
      setDone({ ...result, decks: separate ? preview.anki.databases : preview.anki.decks.length });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message === "network" ? t("Keine Verbindung zum Server.", "No connection to the server.") : message);
    }
  };
  const busy = !!progress;
  const roleNames = {
    front: t("Vorderseite", "Front"),
    back: t("Rückseite", "Back||card"),
    hint: t("Hinweis", "Hint"),
    extra: t("Zusatz (nach dem Aufdecken)", "Extra (after revealing)"),
    skip: t("— nicht übernehmen —", "— skip —"),
  } satisfies Record<AnkiRole, string>;
  const kindNames = {
    basic: t("Vorder-/Rückseite", "Front/back"),
    reversed: t("mit Rückwärtskarte", "with reverse card"),
    optional: t("Rückwärtskarte optional", "optional reverse card"),
    typed: t("Antwort eintippen", "Type the answer"),
    cloze: t("Lückentext", "Cloze"),
    occlusion: t("Bildverdeckung", "Image occlusion"),
    custom: t("eigener Notiztyp", "own note type"),
  } satisfies Record<string, string>;
  // Counts with their singular ("1 Notiz", not "1 Notizen").
  const notes = (n: number) => (n === 1 ? t("1 Notiz", "1 note") : t(`${n} Notizen`, `${n} notes`));
  const anki = preview?.anki;
  const cards = anki?.decks.reduce((n, d) => n + d.notes, 0) || 0;
  const hasSubdecks = !!anki?.decks.some((d) => d.subdecks.length);
  const tooMany = !!anki && anki.databases > ANKI_MAX_DATABASES;
  const separate = hasSubdecks && !tooMany && subdecks === "databases";
  const deckCount = anki ? (separate ? anki.databases : anki.decks.length) : 0;
  return (
    <Modal open={open} onClose={close} title={t("Aus Anki importieren", "Import from Anki")} wide sheet className="study-import study-anki-import">
      <div className={`${IMPORT_BODY} [&_.sd-row:not(.wide)>.sd-row-control>.fp-select]:min-w-55`}>
        {done ? (
          <div className="study-anki-done" role="status">
            <p className="mx-0 mt-0 mb-2">
              {done.rows === 1
                ? t("1 Notiz importiert.", "1 note imported.")
                : done.decks === 1
                  ? t(`${done.rows} Notizen in einen Stapel importiert.`, `${done.rows} notes imported into one deck.`)
                  : t(`${done.rows} Notizen in ${done.decks} Stapeln importiert.`, `${done.rows} notes imported into ${done.decks} decks.`)}
              {done.reviews !== undefined && ` ${t(`${done.reviews} Wiederholungen als dein Lernstand übernommen.`, `${done.reviews} reviews taken over as your learning state.`)}`}
            </p>
            {done.report && onOpenPage && (
              <button type="button" className="button compact" onClick={() => onOpenPage(done.report!.pageId)}>
                {t(`${done.report.total} Hinweise im Importbericht`, `${done.report.total} notes in the import report`)}
              </button>
            )}
          </div>
        ) : (
          <>
            <p className="muted">
              {t(
                "Exportiere in Anki einen Stapel („Datei → Exportieren …“, Format „Anki-Stapelpaket (.apkg)“) oder die ganze Sammlung (.colpkg). Jeder oberste Stapel wird eine Lernkarten-Datenbank; Unterstapel kommen in die Eigenschaft „Deck“ oder werden eigene Datenbanken. Bilder und Töne kommen mit.",
                "In Anki, export a deck (“File → Export …”, format “Anki Deck Package (.apkg)”) or the whole collection (.colpkg). Every top-level deck becomes a flashcard database; sub-decks go into the property “Deck” or become databases of their own. Images and sounds come along.",
              )}
            </p>
            <SettingsGroup>
              {spaceId === undefined && spaces.length > 1 && (
                <SettingsRow label={t("Zielbereich", "Target space")} htmlFor={`${ids}-space`}>
                  <Select id={`${ids}-space`} value={space} onChange={(e) => setSpace(e.target.value)} disabled={busy || !!preview}>
                    {spaces.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </SettingsRow>
              )}
              <SettingsRow
                label={t("Anki-Paket", "Anki package")}
                hint={file ? <span className="wrap-anywhere">{file.name}</span> : t("Eine Datei im Format .apkg oder .colpkg", "A file in the format .apkg or .colpkg")}
              >
                <label className={`button compact ${IMPORT_FILE}${busy ? " disabled" : ""}${file ? "" : " primary"}`}>
                  <FileArrowUp aria-hidden /> {file ? t("Andere Datei wählen …", "Choose another file …") : t("Anki-Datei wählen …", "Choose an Anki file …")}
                  <input
                    ref={checkInitial}
                    type="file"
                    accept=".apkg,.colpkg"
                    className="sr-only"
                    disabled={busy}
                    aria-label={t("Anki-Datei", "Anki file")}
                    onChange={(e) => {
                      const chosen = e.target.files?.[0];
                      e.target.value = "";
                      if (chosen) return check(chosen);
                    }}
                  />
                </label>
              </SettingsRow>
            </SettingsGroup>
          </>
        )}
        {progress && (
          <p className="muted" role="status" aria-live="polite">
            {progress.phase === "upload"
              ? t(`Wird hochgeladen … ${Math.round((progress.share || 0) * 100)} %`, `Uploading … ${Math.round((progress.share || 0) * 100)} %`)
              : progress.share !== null
                ? t(`Wird verarbeitet … ${Math.round(progress.share * 100)} %`, `Processing … ${Math.round(progress.share * 100)} %`)
                : t("Wird verarbeitet …", "Processing …")}
          </p>
        )}
        {anki && !done && (
          <>
            <SettingsGroup title={t("Inhalt des Pakets", "Contents of the package")}>
              <SettingsBlock>
                <section aria-label={t("Inhalt des Pakets", "Contents of the package")}>
                  <p className="mx-0 mt-0 mb-1.5">
                    {notes(anki.notes)} · {anki.cards === 1 ? t("1 Karte in Anki", "1 card in Anki") : t(`${anki.cards} Karten in Anki`, `${anki.cards} cards in Anki`)}
                    {anki.media.files > 0 &&
                      ` · ${anki.media.files === 1 ? t(`1 Mediendatei\u00a0(${size(anki.media.bytes)})`, `1 media file\u00a0(${size(anki.media.bytes)})`) : t(`${anki.media.files} Mediendateien\u00a0(${size(anki.media.bytes)})`, `${anki.media.files} media files\u00a0(${size(anki.media.bytes)})`)}`}
                  </p>
                  <ul className="study-anki-decks m-0 pl-5 display-grid gap-0.5 text-base wrap-anywhere">
                    {anki.decks.map((d) => (
                      <li key={d.name}>
                        <strong>{d.name}</strong>
                        {"\u00a0· "}
                        {notes(d.notes)}
                        {d.subdecks.length > 0 && <span className="muted"> · {t(`Unterstapel: ${d.subdecks.join(", ")}`, `Sub-decks: ${d.subdecks.join(", ")}`)}</span>}
                        {d.rich && <span className="muted"> · {t("Seiten mit Bildern oder Formeln kommen ins Dokument des Eintrags", "sides with images or formulas go into the record's document")}</span>}
                      </li>
                    ))}
                  </ul>
                </section>
              </SettingsBlock>
            </SettingsGroup>
            {hasSubdecks && (
              <SettingsGroup title={t("Unterstapel", "Sub-decks")} labelled>
                <SettingsBlock>
                  <ChoiceCards
                    name={`${ids}-subdecks`}
                    label={t("Unterstapel", "Sub-decks")}
                    value={separate ? "databases" : "property"}
                    disabled={busy}
                    onPick={(v) => setSubdecks(v)}
                    options={[
                      {
                        value: "property",
                        title: t("In die Eigenschaft „Deck“", "Into the property “Deck”"),
                        hint: t(
                          "Eine Datenbank je oberstem Stapel; in der Lernen-Ansicht filterst du nach Unterstapeln.",
                          "One database per top-level deck; in the study view you filter by sub-deck.",
                        ),
                      },
                      {
                        value: "databases",
                        disabled: tooMany,
                        title: t("Als eigene Datenbanken", "As databases of their own"),
                        hint: tooMany
                          ? t(`Geht nur bis ${ANKI_MAX_DATABASES} Stapel – dieses Paket hat ${anki.databases}.`, `Only up to ${ANKI_MAX_DATABASES} decks – this package has ${anki.databases}.`)
                          : t(
                              `${anki.databases} Stapel, jeder Unterstapel unter der Seite des Stapels darüber – mit eigenen Grenzen und eigener Statistik.`,
                              `${anki.databases} decks, every sub-deck below the page of the deck above it – with limits and statistics of its own.`,
                            ),
                      },
                    ]}
                  />
                </SettingsBlock>
              </SettingsGroup>
            )}
            {anki.notetypes.map((nt) => {
              const m = mapping[nt.id] || nt.mapping;
              const set = (next: Partial<NotetypeMapping>) => setMapping((all) => ({ ...all, [nt.id]: { ...m, ...next } }));
              const sample = (role: AnkiRole) =>
                nt.fields
                  .map((f, i) => (m.roles[i] === role ? f.sample : ""))
                  .filter(Boolean)
                  .join(" · ");
              // Cloze and occlusion cards have no reverse card; a cloze card
              // asks its text with gaps and reveals the same text.
              const gaps = m.type === "cloze" || m.type === "occlusion";
              return (
                <SettingsGroup
                  key={nt.id}
                  className="study-anki-notetype [&_.sd-group-title]:text-foreground [&_.sd-group-title]:text-md-plus [&_.sd-group-title]:[letter-spacing:normal] [&_.sd-group-title]:normal-case [&_.sd-group-title]:wrap-anywhere"
                  title={
                    <>
                      {nt.name} <span className="text-muted-foreground font-normal">({kindNames[nt.kind] || nt.kind}{"\u00a0· "}{notes(nt.notes)})</span>
                    </>
                  }
                >
                  <SettingsRow label={t("Kartentyp", "Card type")}>
                    <Select value={m.type} onChange={(e) => { if (isOneOf(cardTypes, e.target.value)) set({ type: e.target.value }); }} aria-label={t(`Kartentyp für ${nt.name}`, `Card type for ${nt.name}`)}>
                      <option value="basic">{t("Vorder-/Rückseite", "Front/back")}</option>
                      <option value="typed">{t("Antwort eintippen", "Type the answer")}</option>
                      <option value="cloze">{t("Lückentext", "Cloze")}</option>
                      {nt.kind === "occlusion" && <option value="occlusion">{t("Bildverdeckung (mit Masken)", "Image occlusion (with masks)")}</option>}
                    </Select>
                  </SettingsRow>
                  {!gaps && <SettingsToggle label={t("Auch umgekehrt abfragen", "Also ask in reverse")} checked={m.reverse} onChange={(on) => set({ reverse: on })} />}
                  <SettingsBlock>
                    <div className={IMPORT_MAPPING} role="group" aria-label={t(`Felder von ${nt.name}`, `Fields of ${nt.name}`)}>
                      {nt.fields.map((f, i) => (
                        <label key={i} className={IMPORT_MAPPING_LABEL}>
                          <span className={IMPORT_COLUMN}>
                            {f.name}
                            {f.sample && (
                              <small className={IMPORT_SAMPLE}>
                                <ClozeSample text={f.sample} reveal />
                              </small>
                            )}
                          </span>
                          <Select
                            value={m.roles[i] || "skip"}
                            aria-label={t(`Ziel für ${f.name}`, `Target for ${f.name}`)}
                            onChange={(e) => {
                              const role = e.target.value;
                              if (isOneOf(ANKI_ROLES, role)) set({ roles: nt.fields.map((_, j) => (j === i ? role : m.roles[j] || "skip")) });
                            }}
                          >
                            {ANKI_ROLES.map((role) => (
                              <option key={role} value={role}>
                                {roleNames[role]}
                              </option>
                            ))}
                          </Select>
                        </label>
                      ))}
                    </div>
                    {(sample("front") || sample("back")) && (
                      <p className="study-anki-sample m-0 text-md text-secondary-text wrap-anywhere">
                        <span>{sample("front") ? <ClozeSample text={sample("front")} reveal={false} /> : "–"}</span>
                        <span aria-hidden> → </span>
                        <span>
                          {m.type === "cloze" && sample("front") ? (
                            <>
                              <ClozeSample text={sample("front")} reveal />
                              {sample("back") && ` · ${sample("back")}`}
                            </>
                          ) : (
                            sample("back") || "–"
                          )}
                        </span>
                      </p>
                    )}
                    {!m.roles.includes("front") && <p className="study-error">{t("Kein Feld auf der Vorderseite: Diese Notizen ergeben keine Karten.", "No field on the front: these notes give no cards.")}</p>}
                  </SettingsBlock>
                </SettingsGroup>
              );
            })}
            {(anki.reviews > 0 || anki.suspendedNew > 0) && (
              <SettingsGroup>
                <SettingsToggle
                  label={t("Meinen Lernstand übernehmen", "Take over my learning state")}
                  hint={[
                    anki.reviews > 0
                      ? t(`${anki.reviews} Wiederholungen, nur für dich – mit FSRS nachgerechnet.`, `${anki.reviews} reviews, only for you – recalculated with FSRS.`)
                      : t("Nur für dich.", "Only for you."),
                    anki.suspended > 0
                      ? anki.suspended === 1
                        ? t("1 ausgesetzte Karte bleibt ausgesetzt.", "1 suspended card stays suspended.")
                        : t(`${anki.suspended} ausgesetzte Karten bleiben ausgesetzt.`, `${anki.suspended} suspended cards stay suspended.`)
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  checked={state}
                  onChange={setState}
                />
              </SettingsGroup>
            )}
            {!cards && (
              <p className="py-2 px-2.5 rounded-[0.5rem] [background:var(--surface)] text-foreground" role="status">
                {t(
                  "In diesem Paket sind keine Notizen, die K-Note übernehmen kann. Exportiere in Anki einen Stapel mit Karten und wähle die Datei hier erneut.",
                  "This package has no notes K-Note can take over. In Anki, export a deck with cards and choose the file here again.",
                )}
              </p>
            )}
            {preview.warnings.length > 0 && (
              <div className={IMPORT_ERRORS} role="status">
                <p className={IMPORT_ERRORS_LINE}>
                  <Warning aria-hidden /> {t("Hinweise", "Notes||hints")}
                </p>
                <ul className={IMPORT_ERRORS_LIST}>
                  {preview.warnings.map((w) => (
                    <li key={w}>{warningText(w)}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        {error && (
          <p className="study-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <DialogFooter className="[&_.sd-footer]:flex-wrap">
        {done ? (
          <>
            {done.rootIds[0] && onOpenPage && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  onClose();
                  onOpenPage(done.rootIds[0]);
                }}
              >
                {t("Stapel öffnen", "Open the deck")}
              </button>
            )}
            <button type="button" className="button primary" onClick={onClose}>
              {t("Fertig", "Done")}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="button" onClick={close} disabled={busy}>
              {t("Abbrechen", "Cancel")}
            </button>
            {/* Only once there is something to import: before, the file
                button is the main action; an empty package is explained. */}
            {anki && cards > 0 && (
              <button type="button" className="button primary" disabled={busy} onClick={start}>
                {busy && preview
                  ? t("Importiere …", "Importing …")
                  : deckCount === 1
                    ? cards === 1
                      ? t("1 Notiz importieren", "Import 1 note")
                      : t(`${cards} Notizen importieren`, `Import ${cards} notes`)
                    : t(`${notes(cards)} in ${deckCount} Stapel importieren`, `Import ${notes(cards)} into ${deckCount} decks`)}
              </button>
            )}
          </>
        )}
      </DialogFooter>
    </Modal>
  );
}
export default StudyAnkiImport;

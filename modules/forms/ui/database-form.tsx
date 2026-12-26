"use client";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Fragment, useId, useRef, useState } from "react";
import { formSuggestSource } from "./form-suggest-input";
import { Article, ChartBar, Copy, Info, ListBullets, QrCode, Rows, SlidersHorizontal, Trash } from "@phosphor-icons/react";
import { FormQrDialog } from "@/modules/ui/ui/form-qr";
import { formLink } from "@/modules/forms/form-paths";
import { PublicSharingNote, usePublicSharing } from "@/modules/publishing/ui/public-sharing-note";
import { Modal, requireConnection } from "@/modules/ui/ui/ui";
import { FormFlow, FormThanks } from "./form-flow";
import { holdsFiles } from "./form-draft";
import { FormConditionEditor, FormFollowUpSettings, fieldTarget, type ConditionTarget } from "./form-logic-editor";
import { validRedirect } from "@/modules/database-model/form-logic";
import {
  cleanSuggestionList,
  SUGGESTION_LIST_ITEM_MAX,
  SUGGESTION_LIST_MAX,
  suggestionListProblem,
} from "@/modules/database-model/form-suggestion-list";
import {
  byFieldOrder,
  formConfigSchema,
  formRedirect,
  localizedFormTexts,
  publicFormFields,
  type FormBlock,
  type FormConfig,
  questionStyles,
  formSuggestionsAllowed,
  portalVisible,
  protectedForm,
  suggestible,
  type SuggestionScope,
  withRequiredProperties,
} from "@/modules/database-model/form-settings";
import { isRequired } from "@/modules/database-model/field-required";
import { newItemId } from "@/modules/database-model/survey";
import type { Field, Page, Row } from "@/modules/shared/types";
import { SurveyBuilder } from "./survey-builder";
import { SurveyRunner } from "./survey-runner";
import { FormText } from "@/modules/ui/ui/inline-text";
import { FormTextInput } from "./form-text-input";
import { FormSpamSettings } from "./form-spam-settings";
import type { FormSettings } from "@/modules/forms/forms";
import type { BlockedAnswers } from "@/modules/forms/form-protection";
import { plainRichAnswers, type RichTarget } from "@/modules/database-model/form-rich-text";
import { cn } from "@/modules/ui/cn";
import { FORM_CARD, FORM_HEADING, FORM_HEADING_TEXT, TEXT_LABEL } from "./survey-parts";

// The two design actions under the form's title, side by side, the same size.
const HEADING_ACTION = "button m-0 inline-flex items-center gap-2";
// A field with the small formatted-text editor (a description, a hint).
// A question or block in the designer (`.form-field-design`, a hook of the
// browser specs): its labels small.
const FIELD_DESIGN = "form-field-design border-b border-b-border px-0 py-3.5 [&_label]:text-sm";
// A label beside its selection ("Fragetyp", "Vorschläge aus"), on the line of the switches.
const INLINE_LABEL = "m-0 flex flex-row items-center gap-2 [&_:is(select,.fp-select)]:w-auto";
// Refused anonymous answers of the last seven days (#847) come along for
// those who may change the form (modules/forms/form-protection.ts, withBlockedAnswers).
type Form = (FormSettings & { blocked?: BlockedAnswers }) | null;
export default function DatabaseForm({
  page,
  fields,
  form,
  editable,
  act,
  members = [],
  related = {},
  upload,
  rows = [],
  version = 0,
}: {
  rows?: Row[];
  version?: number;
  members?: { id: string; name: string }[];
  related?: Record<string, { id: string; cells: { title: string } }[]>;
  upload?: (file: File) => Promise<string>;
  page: Page;
  fields: Field[];
  form: Form;
  editable: boolean;
  act: (body: Parameters<CommandRunner>[1]) => ReturnType<CommandRunner>;
}) {
  const t = useT();
  const config = form?.config || formConfigSchema.parse({});
  const texts = localizedFormTexts(config, t);
  const [sent, setSent] = useState<Row["cells"] | null>(null),
    [done, setDone] = useState(false),
    [design, setDesign] = useState(false),
    [qr, setQr] = useState(false),
    [builder, setBuilder] = useState(false),
    [draft, setDraft] = useState(config),
    [busy, setBusy] = useState(false);
  const [sharingPending, setSharingPending] = useState<Partial<
    Record<"enabled" | "internal" | "anonymous", boolean>
  > | null>(null);
  // Who may share publicly (#819): a form not public yet says when it can be.
  const publicNow = !!form?.enabled && form.internal === 0;
  const sharing = usePublicSharing(editable && !publicNow);
  async function updateSharing(
    key: "enabled" | "internal" | "anonymous",
    value: boolean,
  ) {
    setSharingPending({ [key]: value });
    const work = async () => {
      await act({ action: "form.update", [key]: value });
    };
    await work().finally(() => {
      setSharingPending(null);
    });
  }
  // Earlier answers need a members-only form that records who answered
  // (#385): one step from the designer, which stays open.
  async function membersOnly() {
    setSharingPending({ internal: true, anonymous: false });
    const work = async () => {
      await act({ action: "form.update", internal: true, anonymous: false });
    };
    await work().finally(() => {
      setSharingPending(null);
    });
  }
  const portalCandidates = fields.filter(portalVisible);
  const [portalBusy, setPortalBusy] = useState(false);
  async function updatePortal(change: Partial<FormConfig>) {
    const next = { ...config, ...change };
    // Switching it on shows a status property right away, if there is one.
    if (change.portal && !config.portalFields.length) {
      const status = portalCandidates.find((f) => f.type === "select" && /status|stand/i.test(f.name))
        || portalCandidates.find((f) => f.type === "select");
      if (status) next.portalFields = [status.id];
    }
    setPortalBusy(true);
    const work = async () => {
      await act({ action: "form.update", config: next });
    };
    await work().finally(() => {
      setPortalBusy(false);
    });
  }
  const designFields = [...publicFormFields(fields, !!form?.internal)].sort(byFieldOrder(draft.fieldOrder));
  function moveField(index: number, delta: number) {
    const order = designFields.map((f) => f.id);
    [order[index], order[index + delta]] = [order[index + delta], order[index]];
    setDraft({ ...draft, fieldOrder: order });
  }
  // Conditions may look at shown questions before the item.
  const targetsBefore = (index: number) =>
    designFields
      .slice(0, index)
      .filter((f) => !draft.hiddenFields.includes(f.id))
      .map((f) => fieldTarget(f))
      .filter((x): x is ConditionTarget => !!x);
  const addBlock = (kind: "text" | "page", before: string) =>
    setDraft({
      ...draft,
      blocks: [...draft.blocks, { id: newItemId(), kind, before, title: kind === "text" ? t("Abschnitt", "Section") : "", body: "" }].slice(0, 100),
    });
  const updateBlock = (id: string, patch: Partial<FormBlock>) => setDraft({ ...draft, blocks: draft.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
  const removeBlock = (id: string) => setDraft({ ...draft, blocks: draft.blocks.filter((b) => b.id !== id) });
  // The preview asks required properties (#443) as the form does.
  const asked = withRequiredProperties(fields, config);
  const survey = asked.survey?.enabled ? asked.survey : null;
  // Fixed suggestion lists (#385): cleaned on saving; too long ones block it.
  const listsInvalid = Object.values(draft.suggestionLists || {}).some((lines) => !!suggestionListProblem(cleanSuggestionList(lines)));
  // Earlier answers (#374) only in members-only forms that record who
  // answered; a form never saved is members-only by default.
  const suggestionsAllowed = formSuggestionsAllowed({ internal: form ? form.internal : 1, anonymous: form?.anonymous ?? 0 });
  // Why earlier answers are off: one notice above the questions (#385);
  // after switching to members only, the focus moves to the first switch
  // that can now be used instead of getting lost with the button.
  const lockedNoticeId = useId();
  const designRef = useRef<HTMLFormElement>(null);
  const [focusRequest, requestFocus] = useState(0);
  const focused = useRef(0);
  useLayoutSync(() => {
    if (focused.current === focusRequest || !suggestionsAllowed) return;
    designRef.current?.querySelector<HTMLInputElement>(".form-suggest-design input[type=checkbox]:not(:disabled)")?.focus();
    focused.current = focusRequest;
  }, [focusRequest, suggestionsAllowed]);
  const suggestToken = form?.enabled && suggestionsAllowed ? form.token : undefined;
  const suggest = (suggestToken !== undefined && Object.keys(config.suggestions || {}).length ? formSuggestSource(suggestToken) : undefined);
  const builderModal = (
    <Modal sheet open={builder} onClose={() => setBuilder(false)} title={t("Umfrage bauen", "Build survey")} wide className="above-sheet:w-[min(70rem,calc(100vw-2rem))] above-sheet:max-w-[calc(100vw-var(--safe-left)-var(--safe-right)-2*var(--modal-margin))]">
      {builder && <SurveyBuilder pageTitle={page.title} fields={fields} version={version} form={form} rows={rows} editable={editable} act={act} members={members} onForm={() => setBuilder(false)} />}
    </Modal>
  );
  if (survey)
    return (
      <div className={cn(FORM_CARD, "display-grid gap-4")}>
        <div className="flex flex-wrap items-center gap-2">
          <button className="button primary" onClick={() => setBuilder(true)}>
            <SlidersHorizontal /> {editable ? t("Umfrage bearbeiten", "Edit survey") : t("Umfrage ansehen", "View survey")}
          </button>
          <span className="muted">
            {t(`${rows.length} Antworten`, `${rows.length} answers`)} · {form?.enabled ? t("geöffnet", "open") : t("nicht geöffnet", "not open")}
          </span>
        </div>
        <SurveyRunner
          key={done ? "again" : "first"}
          survey={survey}
          fields={fields}
          texts={{ title: config.title || page.title, description: config.description, ...texts }}
          onSubmit={async (answers) => {
            if (Object.values(answers).some(holdsFiles)) throw new Error(t("Dateien lassen sich nur über den Link der Umfrage hochladen.", "Files can only be uploaded through the survey link."));
            // An answer is checked by the server (#333): offline the note.
            requireConnection();
            if (!(await act({ action: "form.submit", cells: answers }))) throw new Error(t("Antwort konnte nicht gespeichert werden. Versuche es noch einmal.", "The answer could not be saved. Try again."));
          }}
          after={
            <button className="button" onClick={() => setDone((d) => !d)}>
              {t("Weitere Antwort", "Another answer")}
            </button>
          }
        />
        {builderModal}
      </div>
    );
  return (
    <div className={FORM_CARD}>
      {builderModal}
      <div className={FORM_HEADING}>
        <h2>{config.title || page.title}</h2>
        <p className={cn("form-description", FORM_HEADING_TEXT)}>
          {config.description ? <FormText value={config.description} /> : t("Deine Antworten werden als neuer Eintrag gespeichert.", "Your answers are saved as a new record.")}
        </p>
        {editable && (
          <div className="no-select mt-3.5 flex flex-wrap items-stretch gap-2">
            <button
              className={HEADING_ACTION}
              onClick={() => {
                setDraft(config);
                setDesign(true);
              }}
            >
              <SlidersHorizontal />
              {t("Formular gestalten", "Design form")}
            </button>
            <button className={HEADING_ACTION} onClick={() => setBuilder(true)}>
              <ChartBar />
              {t("Als Umfrage gestalten", "Turn into a survey")}
            </button>
          </div>
        )}
      </div>
      {sent ? (
        <FormThanks heading="h3" title={texts.successTitle} message={texts.successMessage} fields={fields} values={sent} redirect={formRedirect(config)} preview>
          <button className="button" onClick={() => setSent(null)}>
            {t("Weitere Antwort", "Another answer")}
          </button>
        </FormThanks>
      ) : (
        <FormFlow
          key={JSON.stringify([config.logic, config.blocks, config.fieldOrder, config.hiddenFields])}
          internal
          members={members}
          related={related}
          upload={upload}
          fields={fields}
          config={asked}
          disabled={!editable}
          suggest={suggest}
          submitLabel={texts.submitLabel}
          onSubmit={async (values) => {
            requireConnection();
            if (!(await act({ action: "form.submit", cells: values }))) throw new Error(t("Antwort konnte nicht gespeichert werden. Versuche es noch einmal.", "The answer could not be saved. Try again."));
            // The thank-you placeholders read formatted answers as text (#1269).
            setSent(plainRichAnswers(fields, asked, values));
          }}
        />
      )}
      {editable && (
        <div className="mt-7.5 border-t border-t-border pt-5">
          <h3>{t("Formular teilen", "Share form")}</h3>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={sharingPending?.enabled ?? !!form?.enabled}
              disabled={sharingPending !== null}
              onChange={(e) => updateSharing("enabled", e.target.checked)}
            />
            {t("Formular aktivieren", "Enable form")}
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={sharingPending?.internal ?? form?.internal !== 0}
              disabled={sharingPending !== null}
              onChange={(e) => updateSharing("internal", e.target.checked)}
            />
            {t("Nur für Mitglieder", "Members only")}
          </label>
          {!publicNow && <PublicSharingNote status={sharing} />}
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={sharingPending?.anonymous ?? !!form?.anonymous}
              disabled={sharingPending !== null}
              onChange={(e) => updateSharing("anonymous", e.target.checked)}
            />
            {t("Anonyme Antworten", "Anonymous answers")}
          </label>
          {!!form && protectedForm(form) && (
            <FormSpamSettings
              limits={config.answerLimits}
              blocked={form.blocked}
              disabled={portalBusy}
              onSave={(answerLimits) => updatePortal({ answerLimits })}
            />
          )}
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={config.portal}
              disabled={portalBusy}
              onChange={(e) => updatePortal({ portal: e.target.checked })}
            />
            {t("Kundenportal: Einsendende sehen den Stand ihrer Anfrage", "Customer portal: senders see the status of their request")}
          </label>
          {config.portal && (
            <fieldset className="mx-0 mt-1 mb-2 display-grid gap-1.5 rounded-md border border-border px-3 py-2.5">
              <legend className="px-1 py-0 text-md font-semibold">{t("Im Kundenportal sichtbar", "Visible in the customer portal")}</legend>
              <p className="muted mx-0 mt-0 mb-1 text-sm-plus">
                {t(
                  "Wer das Formular absendet, bekommt einen privaten Link (per E-Mail, wenn eine E-Mail-Frage beantwortet wurde) und kann dort dem Team antworten. Antworten gebt ihr im Eintrag.",
                  "Whoever sends the form gets a private link (by e-mail if an e-mail question was answered) and can reply to the team there. You answer in the record.",
                )}
              </p>
              {portalCandidates.map((f) => (
                <label className="checkbox-label" key={f.id}>
                  <input
                    type="checkbox"
                    checked={config.portalFields.includes(f.id)}
                    disabled={portalBusy}
                    onChange={(e) =>
                      updatePortal({
                        portalFields: e.target.checked
                          ? [...config.portalFields, f.id]
                          : config.portalFields.filter((id) => id !== f.id),
                      })
                    }
                  />
                  {f.name}
                </label>
              ))}
            </fieldset>
          )}
          {!!form?.enabled && (
            <div className="no-select flex flex-wrap gap-2">
              <button
                className="button"
                onClick={() =>
                  navigator.clipboard.writeText(formLink(form.token, !form.internal))
                }
              >
                <Copy />
                {t("Formularlink kopieren", "Copy form link")}
              </button>
              <button className="button" onClick={() => setQr(true)}>
                <QrCode />
                {t("QR-Code", "QR code")}
              </button>
              {qr && (
                <FormQrDialog
                  open
                  onClose={() => setQr(false)}
                  url={formLink(form.token, !form.internal)}
                  title={config.title || page.title}
                />
              )}
            </div>
          )}
        </div>
      )}
      <Modal sheet
        open={design}
        onClose={() => setDesign(false)}
        title={t("Formular gestalten", "Design form")}
      >
        <form
          ref={designRef}
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const work = async () => {
              const suggestionLists = Object.fromEntries(
                Object.entries(draft.suggestionLists || {})
                  .map(([id, lines]) => [id, cleanSuggestionList(lines)] as const)
                  .filter(([, list]) => list.length),
              );
              if (await act({ action: "form.update", config: { ...draft, suggestionLists } }))
                setDesign(false);
            };
            await work().finally(() => {
              setBusy(false);
            });
          }}
        >
          <label>
            {t("Formulartitel", "Form title")}
            <input
              value={draft.title}
              maxLength={200}
              placeholder={page.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <div className={cn("field-group", TEXT_LABEL)}>
            <span>{t("Beschreibung", "Description")}</span>
            <FormTextInput
              label={t("Beschreibung", "Description")}
              value={draft.description}
              maxLength={3000}
              onChange={(description) => setDraft((d) => ({ ...d, description }))}
            />
          </div>
          <h3>{t("Fragen", "Questions")}</h3>
          {!suggestionsAllowed && designFields.some((f) => suggestible(f, draft) && !draft.hiddenFields.includes(f.id)) && (
            <div className="mx-0 mt-1 mb-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-[0.5rem] border border-border bg-hover px-3 py-2.5 text-md leading-body text-secondary-text">
              <Info aria-hidden className="size-4.5 flex-none text-secondary-text" />
              <p id={lockedNoticeId} className="m-0 flex-[1_1_15rem]">
                {t(
                  "Frühere Antworten vorschlagen geht nur in Formularen „Nur für Mitglieder“ ohne anonyme Antworten – sonst könnte jede Person mit dem Link fremde Antworten lesen. Feste Vorschlagslisten gehen in jedem Formular.",
                  "Suggesting earlier answers only works in “Members only” forms without anonymous answers – otherwise anyone with the link could read other people's answers. Fixed suggestion lists work in every form.",
                )}
              </p>
              {form && (
                <button
                  type="button"
                  className="button compact"
                  disabled={sharingPending !== null}
                  onClick={async () => {
                    await membersOnly();
                    requestFocus((request) => request + 1);
                  }}
                >
                  {t("Auf „Nur für Mitglieder“ umstellen", "Switch to “Members only”")}
                </button>
              )}
            </div>
          )}
          {designFields.map((f, index) => (
            <Fragment key={f.id}>
            {draft.blocks.filter((b) => b.before === f.id).map((b) => (
              <BlockDesign key={b.id} block={b} targets={targetsBefore(index)} onChange={(patch) => updateBlock(b.id, patch)} onRemove={() => removeBlock(b.id)} />
            ))}
            <section className={FIELD_DESIGN}>
              <div className="property-order">
                <strong className="flex-1">{f.name}</strong>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t(`${f.name} nach oben`, `${f.name} up`)}
                  disabled={index === 0}
                  onClick={() => moveField(index, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t(`${f.name} nach unten`, `${f.name} down`)}
                  disabled={index === designFields.length - 1}
                  onClick={() => moveField(index, 1)}
                >
                  ↓
                </button>
              </div>
              <div className="mb-2.5 flex flex-wrap items-center gap-x-6 gap-y-2">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={!draft.hiddenFields.includes(f.id)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        hiddenFields: e.target.checked
                          ? draft.hiddenFields.filter((id) => id !== f.id)
                          : [...draft.hiddenFields, f.id],
                      })
                    }
                  />
                  {t("Sichtbar", "Visible")}
                </label>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    aria-label={t(`${f.name} ist Pflichtfeld`, `${f.name} is required`)}
                    // A required property of the database (#443) is a
                    // required question wherever it is asked.
                    title={isRequired(f) ? t("Pflichtfeld der Datenbank", "Required in the database") : undefined}
                    disabled={draft.hiddenFields.includes(f.id) || isRequired(f)}
                    checked={draft.requiredFields.includes(f.id) || isRequired(f)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        requiredFields: e.target.checked
                          ? [...draft.requiredFields, f.id]
                          : draft.requiredFields.filter((id) => id !== f.id),
                      })
                    }
                  />
                  {t("Pflichtfeld", "Required")}
                </label>
                {questionStyles(f).length > 0 && (
                  <label className={INLINE_LABEL}>
                    {t("Fragetyp", "Question type")}
                    <Select
                      aria-label={t(`Fragetyp für ${f.name}`, `Question type for ${f.name}`)}
                      value={draft.questionStyles?.[f.id] || ""}
                      onChange={(e) => {
                        const next = { ...draft.questionStyles };
                        const style = questionStyles(f).find((candidate) => candidate === e.target.value);
                        if (style) next[f.id] = style;
                        else delete next[f.id];
                        // A question that becomes long text takes
                        // formatting and pictures (#1269); forms saved
                        // before keep their plain text field.
                        const richText = { ...draft.richText };
                        if (next[f.id] === "long" && draft.questionStyles?.[f.id] !== "long") richText[f.id] = "property";
                        if (next[f.id] !== "long") delete richText[f.id];
                        setDraft({ ...draft, questionStyles: next, richText });
                      }}
                    >
                      <option value="">{t("Standard", "Default")}</option>
                      {questionStyles(f).map((style) => (
                        <option key={style} value={style}>
                          {
                            {
                              long: t("Langer Text", "Long text"),
                              buttons: t("Auswahlknöpfe", "Radio buttons"),
                              scale: t("Lineare Skala 1–10", "Linear scale 1–10"),
                            }[style]
                          }
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
              </div>
              {draft.questionStyles?.[f.id] === "long" && f.type === "text" && !draft.hiddenFields.includes(f.id) && (
                <RichTextDesign
                  field={f}
                  title={f.id === fields[0]?.id}
                  target={draft.richText?.[f.id]}
                  onChange={(target) => {
                    const richText = { ...draft.richText };
                    if (target) richText[f.id] = target;
                    else delete richText[f.id];
                    setDraft({ ...draft, richText });
                  }}
                />
              )}
              {suggestible(f, draft) && !draft.hiddenFields.includes(f.id) && (
                <SuggestionDesign
                  field={f}
                  scope={draft.suggestions?.[f.id]}
                  allowed={suggestionsAllowed}
                  lockedNoticeId={lockedNoticeId}
                  lines={draft.suggestionLists?.[f.id] || []}
                  onLines={(lines) =>
                    setDraft((d) => ({ ...d, suggestionLists: { ...d.suggestionLists, [f.id]: lines } }))
                  }
                  onChange={(scope) => {
                    const suggestions = { ...draft.suggestions };
                    if (scope) suggestions[f.id] = scope;
                    else delete suggestions[f.id];
                    setDraft({ ...draft, suggestions });
                  }}
                />
              )}
              <div className={cn("field-group", TEXT_LABEL)}>
                <span>
                  {t("Hinweis zu", "Hint for")}{" "}{f.name}
                </span>
                <FormTextInput
                  label={`${t("Hinweis zu", "Hint for")} ${f.name}`}
                  maxLength={1000}
                  value={draft.descriptions[f.id] || ""}
                  onChange={(text) => setDraft((d) => ({ ...d, descriptions: { ...d.descriptions, [f.id]: text } }))}
                />
              </div>
              {!draft.hiddenFields.includes(f.id) && (
                <FormConditionEditor
                  condition={draft.logic[f.id]}
                  targets={targetsBefore(index)}
                  onChange={(c) => {
                    const logic = { ...draft.logic };
                    if (c) logic[f.id] = c;
                    else delete logic[f.id];
                    setDraft({ ...draft, logic });
                  }}
                />
              )}
              <div className="mt-1.5 flex flex-wrap gap-3">
                <button type="button" className="text-button" onClick={() => addBlock("text", f.id)}>
                  <Article aria-hidden /> {t("Textblock davor", "Text block before")}
                </button>
                {index > 0 && (
                  <button type="button" className="text-button" onClick={() => addBlock("page", f.id)}>
                    <Rows aria-hidden /> {t("Neue Seite ab hier", "New page from here")}
                  </button>
                )}
              </div>
            </section>
            </Fragment>
          ))}
          {draft.blocks.filter((b) => !designFields.some((f) => f.id === b.before)).map((b) => (
            <BlockDesign key={b.id} block={b} targets={targetsBefore(designFields.length)} onChange={(patch) => updateBlock(b.id, patch)} onRemove={() => removeBlock(b.id)} />
          ))}
          <div className="mt-1.5 flex flex-wrap gap-3">
            <button type="button" className="text-button" onClick={() => addBlock("text", "")}>
              <Article aria-hidden /> {t("Textblock am Ende", "Text block at the end")}
            </button>
          </div>
          {draft.blocks.some((b) => b.kind === "page") && (
            <label className="checkbox-label">
              <input type="checkbox" checked={draft.progress} onChange={(e) => setDraft({ ...draft, progress: e.target.checked })} />
              {t("Fortschrittsbalken bei mehreren Seiten", "Progress bar for several pages")}
            </label>
          )}
          <label>
            {t("Beschriftung der Senden-Schaltfläche", "Submit button label")}
            <input
              required
              maxLength={80}
              value={draft.submitLabel}
              onChange={(e) =>
                setDraft({ ...draft, submitLabel: e.target.value })
              }
            />
          </label>
          <label>
            {t("Titel nach dem Absenden", "Title after submitting")}
            <input
              required
              maxLength={200}
              value={draft.successTitle}
              onChange={(e) =>
                setDraft({ ...draft, successTitle: e.target.value })
              }
            />
          </label>
          <label>
            {t("Bestätigungstext", "Confirmation text")}
            <textarea
              maxLength={3000}
              aria-label={t("Bestätigungstext", "Confirmation text")}
              value={draft.successMessage}
              onChange={(e) =>
                setDraft({ ...draft, successMessage: e.target.value })
              }
            />
          </label>
          <FormFollowUpSettings
            value={draft}
            members={members}
            anonymous={!!form?.anonymous}
            onChange={(patch) => setDraft({ ...draft, ...patch })}
          />
          <button className="button primary" disabled={busy || listsInvalid || !validRedirect(draft.redirectUrl)}>
            {busy ? t("Wird gespeichert …", "Saving …") : t("Formular speichern", "Save form")}
          </button>
        </form>
      </Modal>
    </div>
  );
}

// Suggestions for a text question. A fixed list (#385) the author types
// in works in every form. Earlier answers (#374) are off by default: the
// person's own answers or all they may read, and only in members-only
// forms that record who answered – otherwise anyone with the link could
// read other people's answers. Then the reason stands next to the switch,
// with a button that makes the form members-only.
function SuggestionDesign({
  field,
  scope,
  allowed,
  lockedNoticeId,
  lines,
  onLines,
  onChange,
}: {
  field: Field;
  scope?: SuggestionScope;
  allowed: boolean;
  // The one notice above the questions that says why earlier answers are off.
  lockedNoticeId: string;
  lines: string[];
  onLines: (lines: string[]) => void;
  onChange: (scope: SuggestionScope | undefined) => void;
}) {
  const t = useT();
  const id = useId();
  const on = allowed && !!scope;
  const list = cleanSuggestionList(lines);
  const problem = suggestionListProblem(list);
  const [listOpen, setListOpen] = useState(list.length > 0);
  return (
    <div className="form-suggest-design mx-0 my-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <label className="checkbox-label m-0">
        <input
          type="checkbox"
          aria-label={t(`Frühere Antworten für ${field.name} vorschlagen`, `Suggest earlier answers for ${field.name}`)}
          aria-describedby={allowed ? `${id}-earlier` : lockedNoticeId}
          checked={on}
          disabled={!allowed}
          onChange={(e) => onChange(e.target.checked ? scope || "own" : undefined)}
        />
        {t("Frühere Antworten vorschlagen", "Suggest earlier answers")}
      </label>
      {on && (
        <label className={INLINE_LABEL}>
          {t("Vorschläge aus", "Suggestions from")}
          <Select
            aria-label={t(`Vorschläge für ${field.name} aus`, `Suggestions for ${field.name} from`)}
            value={scope}
            onChange={(e) => {
              const scope = e.target.value;
              if (scope === "own" || scope === "all") onChange(scope);
            }}
          >
            <option value="own">{t("Nur eigene Antworten", "Own answers")}</option>
            <option value="all">{t("Alle Antworten", "All answers")}</option>
          </Select>
        </label>
      )}
      {allowed
        ? on && (
            <p className="muted small m-0 basis-full" id={`${id}-earlier`}>
              {t(
                "Ab zwei Buchstaben erscheinen bis zu acht frühere Antworten – nur aus Einträgen, die die antwortende Person sehen darf.",
                "From two letters on, up to eight earlier answers appear – only from records the person answering may see.",
              )}
            </p>
          )
        : null}
      {listOpen ? (
        <div className="flex basis-full flex-col gap-1">
          <label className="m-0" htmlFor={`${id}-list`}>{t("Feste Vorschläge, einer pro Zeile", "Fixed suggestions, one per line")}</label>
          <textarea
            className="min-h-21 w-full resize-y"
            id={`${id}-list`}
            rows={4}
            aria-label={t(`Feste Vorschläge für ${field.name}`, `Fixed suggestions for ${field.name}`)}
            aria-describedby={`${id}-list-hint`}
            aria-invalid={problem ? true : undefined}
            value={lines.join("\n")}
            onChange={(e) => onLines(e.target.value.split(/\r?\n/))}
          />
          <p className={cn(problem ? "error small" : "muted small", "m-0")} id={`${id}-list-hint`}>
            {problem === "count"
              ? t(`Höchstens ${SUGGESTION_LIST_MAX} Vorschläge – es sind ${list.length}.`, `At most ${SUGGESTION_LIST_MAX} suggestions – there are ${list.length}.`)
              : problem === "length"
                ? t(`Ein Vorschlag darf höchstens ${SUGGESTION_LIST_ITEM_MAX} Zeichen lang sein.`, `A suggestion may be at most ${SUGGESTION_LIST_ITEM_MAX} characters long.`)
                : t(
                    `Erscheinen beim Tippen in jedem Formular, auch in öffentlichen – zuerst, vor früheren Antworten. ${list.length} von ${SUGGESTION_LIST_MAX}.`,
                    `Appear while typing in every form, public ones too – first, before earlier answers. ${list.length} of ${SUGGESTION_LIST_MAX}.`,
                  )}
          </p>
        </div>
      ) : (
        <button type="button" className="text-button" aria-label={t(`Feste Vorschläge für ${field.name} eingeben`, `Enter fixed suggestions for ${field.name}`)} onClick={() => setListOpen(true)}>
          <ListBullets aria-hidden /> {t("Feste Vorschläge eingeben", "Enter fixed suggestions")}
        </button>
      )}
    </div>
  );
}

// A text block or page break between the questions, with its condition.
function BlockDesign({
  block,
  targets,
  onChange,
  onRemove,
}: {
  block: FormBlock;
  targets: ConditionTarget[];
  onChange: (patch: Partial<FormBlock>) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const page = block.kind === "page";
  const name = page ? t("Seitenumbruch", "Page break") : t("Textblock", "Text block");
  return (
    <section className={cn(FIELD_DESIGN, "border-l-3 border-l-border pl-3")}>
      <div className="property-order">
        <strong className="flex-1">
          {page ? <Rows aria-hidden /> : <Article aria-hidden />} {name}
        </strong>
        <button type="button" className="icon-button" aria-label={t(`${name} entfernen`, `Remove ${name}`)} onClick={onRemove}>
          <Trash />
        </button>
      </div>
      <label>
        {page ? t("Titel der neuen Seite (optional)", "Title of the new page (optional)") : t("Überschrift", "Heading")}
        <input value={block.title} maxLength={300} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      {!page && (
        <label>
          {t("Text", "Text")}
          <textarea rows={3} value={block.body} maxLength={5000} onChange={(e) => onChange({ body: e.target.value })} />
        </label>
      )}
      <FormConditionEditor
        condition={block.showIf}
        targets={targets}
        label={page ? t("Seite nur zeigen, wenn …", "Only show this page if …") : undefined}
        onChange={(c) => onChange({ showIf: c })}
      />
    </section>
  );
}

// "Formatierung und Bilder" of a long text question (#1269): on, the
// answer takes formatting and pictures and goes into the question's
// property or the record's document (modules/database-model/form-rich-text.ts).
function RichTextDesign({ field, title, target, onChange }: { field: Field; title: boolean; target?: RichTarget; onChange: (target: RichTarget | undefined) => void }) {
  const t = useT();
  const hint = useId();
  return (
    <div className="my-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={!!target}
          aria-label={t(`Formatierung und Bilder bei ${field.name}`, `Formatting and pictures for ${field.name}`)}
          aria-describedby={hint}
          onChange={(e) => onChange(e.target.checked ? "property" : undefined)}
        />
        {t("Formatierung und Bilder", "Formatting and pictures")}
      </label>
      {target && (
        <label className={INLINE_LABEL}>
          {t("Antwort speichern in", "Save the answer in")}
          <Select
            aria-label={t(`Antwort von ${field.name} speichern in`, `Save the answer of ${field.name} in`)}
            value={target}
            onChange={(e) => onChange(e.target.value === "document" ? "document" : "property")}
          >
            <option value="property">{t(`Eigenschaft „${field.name}“`, `Property “${field.name}”`)}</option>
            <option value="document">{t("Dokument des Eintrags", "The record's document")}</option>
          </Select>
        </label>
      )}
      <small className="muted basis-full" id={hint}>
        {!target
          ? t("Aus: ein einfaches Textfeld.", "Off: a plain text field.")
          : target === "document"
            ? t(
                "Die Antwort steht mit Listen und Bildern im Dokument des Eintrags; die Eigenschaft bleibt leer.",
                "The answer appears with its lists and pictures in the record's document; the property stays empty.",
              )
            : title
              ? t("Der Titel nimmt nur Text auf: Formatierung und Bilder fallen weg.", "The title holds plain text only: formatting and pictures are dropped.")
              : t(
                  "Fett, kursiv, Code und Links bleiben; Listen werden Zeilen, Bilder Links zu ihren Dateien.",
                  "Bold, italic, code and links stay; lists become lines, pictures links to their files.",
                )}
      </small>
    </div>
  );
}

"use client";
import { serverUpload } from "@/lib/server-fetch";
import { serverMessage } from "@/lib/server-message";
import { useT } from "./i18n";
import { useMemo, useRef, useState } from "react";
import { formSuggestSource } from "./form-suggest-input";
import { api } from "./ui";
import { PublicBrand, type BrandHead } from "./public-brand";
import { SurveyRunner } from "./survey-runner";
import { FormText } from "./inline-text";
import { NoScriptNote } from "./no-script-note";
import { FormFlow, FormThanks, useFormDraft } from "./form-flow";
import { FormHoneypot, useFormProof } from "./form-proof";
import { UploadLines, useUploadLines } from "./upload-lines";
import { formRedirect, formSuggestionsAllowed, localizedFormTexts, type FormConfig } from "@/lib/form-settings";
import type { Field } from "@/lib/types";
import { takePictures } from "./form-rich-images";
import { plainRichAnswers } from "@/lib/form-rich-text";
export default function FormClient({
  token,
  title,
  fields,
  anonymous,
  config,
  internal = false,
  members = [],
  related = {},
  closed = "",
  prefill,
  brand,
}: {
  brand: BrandHead;
  // Answers filled in ahead (#846, lib/feedback.ts formPrefill): only
  // without a saved draft, which always wins.
  prefill?: Record<string, string>;
  // Why a survey takes no answers (closed, full), already in the reader's language.
  closed?: string;
  internal?: boolean;
  members?: { id: string; name: string }[];
  related?: Record<string, { id: string; cells: { title: string } }[]>;
  token: string;
  title: string;
  fields: Field[];
  anonymous: boolean;
  config: FormConfig;
}) {
  const t = useT();
  const texts = localizedFormTexts(config, t);
  // The answers sent (for the thank-you placeholders); null before sending.
  const [done, setDone] = useState<Record<string, unknown> | null>(null),
    // Customer portal: the private link to the request.
    [ticket, setTicket] = useState<{ url: string; mailed: boolean } | null>(null);
  // Signed-in people (forms that are not anonymous) can continue later.
  const draft = useFormDraft(token, !anonymous && !closed);
  const redirect = formRedirect(config);
  const initial = draft.draft ?? (prefill && Object.keys(prefill).length ? { cells: prefill, page: 0 } : null);
  // Earlier answers (#374): only members-only forms that record who answered.
  const suggest = useMemo(
    () => (formSuggestionsAllowed({ internal, anonymous }) && Object.keys(config.suggestions || {}).length ? formSuggestSource(token) : undefined),
    [internal, anonymous, config.suggestions, token],
  );
  // Anonymous public forms (#847): a proof-of-work solved in the
  // background and a honeypot field go with each answer.
  const guarded = anonymous && !internal;
  const spam = useFormProof(token, guarded && !closed);
  const honeypot = useRef<HTMLInputElement>(null);
  // Files on a slow line: the share above the button, and a way to stop.
  const uploads = useUploadLines();
  const sending = <UploadLines of={uploads} />;
  // Sends the answers (with files as multipart) and returns the reply.
  const send = async (given: Record<string, unknown>) => {
    const proof = guarded ? await spam.proof() : null;
    const extra = guarded ? { proof: proof ?? undefined, honeypot: honeypot.current?.value || "" } : {};
    // Pictures in formatted answers (#1269) go as `image:<question>` parts.
    const { answers, files: pictures } = takePictures(given);
    const files = Object.entries(answers).filter(([, v]) => Array.isArray(v) && v.some((x) => x instanceof File));
    if (!files.length && !pictures.length) {
      const result = await api<{ ticket?: string; mailed?: boolean }>(`/api/forms/${token}`, { cells: answers, ...extra });
      if (result) spam.done(proof);
      return result;
    }
    const body = new FormData();
    body.set("payload", JSON.stringify({ cells: Object.fromEntries(Object.entries(answers).filter(([key]) => !files.some(([id]) => id === key))), ...extra }));
    for (const [key, list] of files) for (const file of list as File[]) body.append(`file:${key}`, file);
    for (const [key, list] of pictures) for (const file of list) body.append(`image:${key}`, file);
    const sent = [...body.values()].filter((part) => part instanceof File);
    const name = sent.length === 1 ? sent[0].name : t(`${sent.length} Dateien`, `${sent.length} files`);
    const size = sent.reduce((sum, file) => sum + file.size, 0);
    const response = await uploads.run(name, size, (watch) => serverUpload(t, `/api/forms/${token}`, body, watch));
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(serverMessage(data.error) || t("Antwort konnte nicht gespeichert werden. Versuche es noch einmal.", "The answer could not be saved. Try again."));
    spam.done(proof);
    return data as { ticket?: string; mailed?: boolean };
  };
  const submit = async (answers: Record<string, unknown>) => {
    const result = await send(answers);
    if (!result) throw new Error(t("Antwort konnte nicht gespeichert werden. Versuche es noch einmal.", "The answer could not be saved. Try again."));
    if (result.ticket) setTicket({ url: `/ticket/${result.ticket}`, mailed: !!result.mailed });
    // The thank-you page's placeholders read formatted answers as text.
    setDone(plainRichAnswers(fields, config, answers));
  };
  const ticketLink = ticket && (
    <div className="ticket-link">
      <p>
        {ticket.mailed
          ? t(
              "Unter diesem Link siehst du den Stand deiner Anfrage und kannst antworten. Wir haben ihn dir auch per E-Mail geschickt.",
              "At this link you can see the status of your request and reply. We also sent it to you by e-mail.",
            )
          : t(
              "Unter diesem Link siehst du den Stand deiner Anfrage und kannst antworten. Speichere ihn dir.",
              "At this link you can see the status of your request and reply. Save it.",
            )}
      </p>
      <a className="button primary" href={ticket.url}>
        {t("Anfrage ansehen", "View request")}
      </a>
    </div>
  );
  // Surveys: their own flow (pages, conditions, welcome and thank-you).
  if (config.survey?.enabled)
    return (
      <main className="public-page survey-page">
        <PublicBrand brand={brand} />
        <div className="form-preview">
          {closed ? (
            <div className="survey-done">
              <h1>{title}</h1>
              <p>{closed}</p>
            </div>
          ) : (
            <>
              {!config.survey.welcome.enabled && (
                <div className="form-heading">
                  <h1>{title}</h1>
                  {config.description && <p className="form-description"><FormText value={config.description} /></p>}
                </div>
              )}
              {guarded && <FormHoneypot inputRef={honeypot} />}
              <NoScriptNote />
              {draft.loaded ? (
                <SurveyRunner
                  titled
                  survey={config.survey}
                  fields={fields}
                  texts={{ title, description: config.description, ...texts }}
                  after={ticketLink}
                  redirect={redirect}
                  initial={initial}
                  draft={draft.enabled ? draft : undefined}
                  sending={sending}
                  onSubmit={async (answers) => {
                    const result = await send(answers);
                    if (result?.ticket) setTicket({ url: `/ticket/${result.ticket}`, mailed: !!result.mailed });
                  }}
                />
              ) : (
                <p className="muted">{t("Wird geladen …", "Loading …")}</p>
              )}
              <p className="muted small survey-privacy">
                {anonymous
                  ? t("Diese Umfrage erfasst keine Benutzeridentität.", "This survey does not record who you are.")
                  : t("Deine Antwort wird deinem angemeldeten Konto zugeordnet.", "Your answer is linked to your signed-in account.")}
              </p>
            </>
          )}
        </div>
      </main>
    );
  return (
    <main className="public-page">
      <PublicBrand brand={brand} />
      <div className="form-preview">
        <div className="form-heading">
          <h1>{title}</h1>
          {config.description && <p className="form-description"><FormText value={config.description} /></p>}
          <p className="muted">
            {anonymous
              ? t("Dieses Formular erfasst keine Benutzeridentität.", "This form does not record who you are.")
              : t("Deine Antwort wird deinem angemeldeten Konto zugeordnet.", "Your answer is linked to your signed-in account.")}
          </p>
        </div>
        {guarded && !done && <FormHoneypot inputRef={honeypot} />}
        <NoScriptNote />
        {done ? (
          <FormThanks title={texts.successTitle} message={texts.successMessage} fields={fields} values={done} redirect={redirect} stay={!!ticket}>
            {ticketLink}
          </FormThanks>
        ) : draft.loaded ? (
          <FormFlow
            fields={fields}
            config={config}
            internal={internal}
            members={members}
            related={related}
            submitLabel={texts.submitLabel}
            initial={initial}
            draft={draft.enabled ? draft : undefined}
            suggest={suggest}
            sending={sending}
            onSubmit={submit}
          />
        ) : (
          <p className="muted">{t("Wird geladen …", "Loading …")}</p>
        )}
      </div>
    </main>
  );
}

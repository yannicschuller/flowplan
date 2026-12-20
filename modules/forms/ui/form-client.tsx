"use client";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { useRef, useState } from "react";
import { formSuggestSource } from "./form-suggest-input";
import { idempotencyHeaders, newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { classifyError, describeError } from "@/modules/shared/error-kinds";
import { api } from "@/modules/ui/ui/ui";
import { SurveyRunner } from "./survey-runner";
import { FormText } from "@/modules/ui/ui/inline-text";
import { FormFlow, FormThanks } from "./form-flow";
import { holdsFiles, useFormDraft } from "./form-draft";
import { FormHoneypot, useFormProof } from "./form-proof";
import { formRedirect, formSuggestionsAllowed, localizedFormTexts, protectedForm, type FormConfig } from "@/modules/database-model/form-settings";
import type { Field, Row } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";
import { formApiPath, ticketPath } from "@/modules/forms/form-paths";
import { FORM_CARD, FORM_HEADING, FORM_HEADING_TEXT, FORM_TITLE, WELCOME } from "./survey-parts";
import { takePictures } from "./form-rich-images";
import { plainRichAnswers } from "@/modules/database-model/form-rich-text";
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
}: {
  // Answers filled in ahead (#846, modules/app-shell/feedback.ts formPrefill): only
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
  const [done, setDone] = useState<Row["cells"] | null>(null),
    // Customer portal: the private link to the request.
    [ticket, setTicket] = useState<{ url: string; mailed: boolean } | "unavailable" | null>(null);
  // Signed-in people (forms that are not anonymous) can continue later.
  const draft = useFormDraft(token, !anonymous && !closed);
  const redirect = ticket === "unavailable" ? undefined : formRedirect(config);
  const initial = draft.draft ?? (prefill && Object.keys(prefill).length ? { cells: prefill, page: 0 } : null);
  // Earlier answers (#374): only members-only forms that record who answered.
  const suggest = (formSuggestionsAllowed({ internal, anonymous }) && Object.keys(config.suggestions || {}).length ? formSuggestSource(token) : undefined);
  // Anonymous public forms (#847): a proof-of-work solved in the
  // background and a honeypot field go with each answer.
  const guarded = protectedForm({ anonymous, internal });
  const spam = useFormProof(token, guarded && !closed);
  const honeypot = useRef<HTMLInputElement>(null);
  // Retain one attempt in memory until confirmed. Compare the original
  // File objects, not just names or sizes. A refreshed proof is not an edit.
  const pending = useRef<{ key: string; values: string; files: File[] } | null>(null);
  const send = async (given: Row["cells"]) => {
    const proof = guarded ? await spam.proof() : null;
    const extra = guarded ? { proof: proof ?? undefined, honeypot: honeypot.current?.value || "" } : {};
    // Pictures in formatted answers (#1269) go as `image:<question>` parts.
    const { answers, files: pictures } = takePictures(given);
    const files = Object.entries(answers).flatMap(([key, value]) => Array.isArray(value) && holdsFiles(value) ? [[key, value] as const] : []);
    const attachments = [...files.flatMap(([, list]) => list), ...pictures.flatMap(([, list]) => list)];
    const values = JSON.stringify([token, answers]);
    const prior = pending.current;
    if (!prior || prior.values !== values || attachments.some((file, i) => file !== prior.files[i])) {
      pending.current = { key: newIdempotencyKey(), values, files: attachments };
    }
    const headers = idempotencyHeaders(pending.current!.key);
    type Reply = { ok: boolean; ticket?: string; mailed?: boolean; error?: string };
    const attempt = async () => {
      let result: Reply | null;
      if (files.length || pictures.length) {
        const body = new FormData();
        body.set("payload", JSON.stringify({ cells: Object.fromEntries(Object.entries(answers).filter(([, v]) => !holdsFiles(v))), ...extra }));
        for (const [key, list] of files) for (const file of list) body.append(`file:${key}`, file);
        for (const [key, list] of pictures) for (const file of list) body.append(`image:${key}`, file);
        const response = await fetch(formApiPath(token), { method: "POST", headers, body });
        try {
          result = await response.json();
        } catch {
          result = null;
        }
        if (!response.ok && result?.error) throw new Error(serverMessage(result.error));
        if (!response.ok) result = null;
      } else {
        result = await api<Reply>(formApiPath(token), { cells: answers, ...extra }, headers);
      }
      if (!result?.ok) throw new Error(t("Antwort konnte nicht gespeichert werden. Versuche es noch einmal.", "The answer could not be saved. Try again."));
      pending.current = null;
      spam.done(proof);
      if (result.ticket) setTicket({ url: ticketPath(result.ticket), mailed: !!result.mailed });
      else if (config.portal) setTicket("unavailable");
    };
    try {
      await attempt();
    } catch (error) {
      const classified = classifyError(error);
      if (classified.kind !== "offline") throw error;
      // The server might already have consumed this proof.
      spam.done(proof);
      throw new Error(describeError(classified, t).title);
    }
  };
  const submit = async (answers: Row["cells"]) => {
    await send(answers);
    // The thank-you page's placeholders read formatted answers as text.
    setDone(plainRichAnswers(fields, config, answers));
  };
  const ticketLink = ticket === "unavailable" ? (
    <p className="text-center text-foreground">
      {t(
        "Deine Anfrage wurde gespeichert. Der private Link kann nicht erneut angezeigt werden. Bitte sende die Anfrage nicht noch einmal.",
        "Your request was saved. We can’t show the private link again. Please don’t resubmit your request.",
      )}
    </p>
  ) : ticket && (
    <div className="display-grid justify-items-center gap-2.5 text-center text-foreground">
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
  if (config.survey?.enabled)
    return (
      <FormPage className="max-w-180">
        {closed ? (
          <div className={WELCOME}>
            <h1>{title}</h1>
            <p>{closed}</p>
          </div>
        ) : (
          <>
            {!config.survey.welcome.enabled && <FormHeading title={title} description={config.description} />}
            {guarded && <FormHoneypot inputRef={honeypot} />}
            {draft.loaded ? (
              <SurveyRunner
                titled
                survey={config.survey}
                fields={fields}
                texts={{ title, description: config.description, ...texts }}
                after={ticketLink}
                redirect={redirect}
                initial={initial}
                draft={draft.controls}
                onSubmit={send}
              />
            ) : (
              <p className="muted">{t("Wird geladen …", "Loading …")}</p>
            )}
            <p className="muted small mt-4.5">
              {anonymous
                ? t("Diese Umfrage erfasst keine Benutzeridentität.", "This survey does not record who you are.")
                : t("Deine Antwort wird deinem angemeldeten Konto zugeordnet.", "Your answer is linked to your signed-in account.")}
            </p>
          </>
        )}
      </FormPage>
    );
  return (
    <FormPage>
      <FormHeading title={title} description={config.description}>
        <p className={cn("muted", FORM_HEADING_TEXT)}>
          {anonymous
            ? t("Dieses Formular erfasst keine Benutzeridentität.", "This form does not record who you are.")
            : t("Deine Antwort wird deinem angemeldeten Konto zugeordnet.", "Your answer is linked to your signed-in account.")}
        </p>
      </FormHeading>
      {guarded && !done && <FormHoneypot inputRef={honeypot} />}
      {done ? (
        <FormThanks title={texts.successTitle} message={texts.successMessage} fields={fields} values={done} redirect={redirect}>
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
          draft={draft.controls}
          suggest={suggest}
          onSubmit={submit}
        />
      ) : (
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      )}
    </FormPage>
  );
}

function FormPage({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <main className="public-page">
      <a href="/" className="public-brand flex items-center gap-fixed-8 font-bold">
        K-Note
      </a>
      <div className={cn(FORM_CARD, "mt-5", className)}>{children}</div>
    </main>
  );
}

function FormHeading({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <div className={FORM_HEADING}>
      <h1 className={FORM_TITLE}>{title}</h1>
      {description && <p className={cn("form-description", FORM_HEADING_TEXT)}><FormText value={description} /></p>}
      {children}
    </div>
  );
}

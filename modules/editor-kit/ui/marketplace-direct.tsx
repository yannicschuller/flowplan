"use client";
// Submitting straight from the publish dialog (#1542; modules/ui/marketplace-connect.ts):
// the connection with the marketplace – made once in a small window of the
// marketplace –, the licence and the rights confirmation, and the result.
// modules/editor-kit/ui/marketplace.tsx holds the dialog and the older ways.
import { useCallback, useRef, useState } from "react";
import { CheckCircle, PlugsConnected } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { trustedSource } from "@/modules/shared/marketplace-handover";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { armDesktopMarketplace, marketplacePublishWay } from "@/modules/ui/native-app";
import {
  CONNECT_WINDOW,
  LICENSES,
  LICENSE_URLS,
  connectAddress,
  connectDone,
  connectRequest,
  forgetGrant,
  isConnectReady,
  newState,
  offersDirect,
  parseConnectAnswer,
  readGrant,
  revokeGrant,
  saveGrant,
  type Finding,
  type Grant,
  type License,
  type SubmitProblem,
} from "@/modules/ui/marketplace-connect";

type T = (de: string, en: string) => string;

// Shared with the dialog (marketplace.tsx). marketplace-error, last:
// [class$="-error"] of app/globals.css keeps the text selectable.
export const ERROR = "m-0 text-md text-marketplace-error dark:text-marketplace-error-dark marketplace-error";
export const STATUS = "m-0 text-md text-secondary-text";
const PANEL = "display-grid gap-3 min-w-0 p-4 border border-border rounded-[0.75rem] bg-surface text-md";
const PANEL_HEADING = "m-0 text-base";
// A choice with its text beside it, not above as in a form field's label.
const CHOICE = "display-grid grid-cols-[1rem_minmax(0,1fr)] items-start gap-2 m-0 text-md font-normal text-foreground";
const CHOICE_INPUT = "size-4 mt-[calc((1lh-1rem)/2)] mx-0 mb-0 accent-primary";

// Marketplaces that turned out not to take direct submissions (an older one,
// or this instance's address is not accepted): the dialog offers the older
// ways only, until the app is loaded again.
const withoutDirect = new Set<string>();

export type ConnectState = "idle" | "connecting" | "declined" | "silent" | "blocked" | "address";
// `fallback` goes on with the older ways: in the window that was opened (an
// older marketplace) or, with null, without one (the browser blocked it).
// False when the form isn't filled in yet, so nothing was handed over.
export function useMarketplaceConnection(origin: string, personId: string | null, fallback: (win: Window | null) => boolean) {
  const [grant, setGrant] = useState<Grant | null>(() => (personId ? readGrant(personId, origin) : null));
  const [state, setState] = useState<ConnectState>("idle");
  const [offered, setOffered] = useState(() => !!personId && !withoutDirect.has(origin) && marketplacePublishWay() === "handover");
  const stop = useRef<() => void>(() => {});
  const old = useLiveRef(fallback);
  useSubscription(() => () => stop.current(), []);

  // Opened in the click (popup blockers). Only messages of that window and
  // of the configured marketplace count, and only with this request's state.
  function connect() {
    if (!personId) return;
    stop.current();
    armDesktopMarketplace(origin);
    const win = window.open(connectAddress(origin), "_blank", CONNECT_WINDOW);
    if (!win) {
      setState(old.current?.(null) ? "idle" : "blocked");
      return;
    }
    setState("connecting");
    const secret = newState();
    const end = (next: ConnectState) => {
      stop.current();
      setState(next);
    };
    const onMessage = (event: MessageEvent) => {
      if (!trustedSource(event, origin, win)) return;
      if (isConnectReady(event.data)) {
        // Each time: signing in there loads the page again.
        window.clearTimeout(silent);
        win.postMessage(connectRequest(secret), origin);
        return;
      }
      const answer = parseConnectAnswer(event.data, secret, origin);
      if (!answer) return;
      if (answer.type === "refused") {
        if (answer.reason === "origin") {
          withoutDirect.add(origin);
          setOffered(false);
        }
        end(answer.reason === "origin" ? "address" : "declined");
        return;
      }
      saveGrant(personId, answer.grant);
      setGrant(answer.grant);
      win.postMessage(connectDone(secret), origin);
      end("idle");
    };
    window.addEventListener("message", onMessage);
    const closed = window.setInterval(() => win.closed && end("idle"), 700);
    const silent = window.setTimeout(() => setState("silent"), 12_000);
    let live = true;
    stop.current = () => {
      live = false;
      window.removeEventListener("message", onMessage);
      window.clearInterval(closed);
      window.clearTimeout(silent);
    };
    offersDirect(origin)
      .then((yes) => {
        if (yes || !live) return;
        withoutDirect.add(origin);
        setOffered(false);
        end("idle");
        old.current?.(win);
      })
      .catch(() => {
        if (live) end("silent");
      });
  }
  // The connection ended on the marketplace's side.
  const drop = useCallback(() => {
    if (personId) forgetGrant(personId);
    setGrant(null);
    setState("idle");
  }, [personId]);
  function disconnect() {
    if (grant) revokeGrant(grant);
    drop();
  }
  return { grant, state, offered, connect, disconnect, drop };
}
export type MarketplaceConnection = ReturnType<typeof useMarketplaceConnection>;

export function ConnectionNote({ state }: { state: ConnectState }) {
  const t = useT();
  if (state === "idle") return null;
  if (state === "connecting")
    return (
      <p className={STATUS} role="status">
        {t("Weiter geht es im Fenster des Marketplace: anmelden und erlauben.", "Continue in the marketplace's window: sign in and allow it.")}
      </p>
    );
  return (
    <p className={ERROR} role="alert">
      {state === "declined"
        ? t("Du hast die Verbindung abgelehnt.", "You declined the connection.")
        : state === "blocked"
          ? t("Dein Browser hat das neue Fenster blockiert. Erlaube es für diese Seite oder lade die Vorlage als Datei herunter.", "Your browser blocked the new window. Allow it for this page or download the template as a file.")
          : state === "address"
            ? t("Direkt einreichen geht nur aus einem K-Note mit https-Adresse. Öffne stattdessen den Marketplace.", "Submitting directly only works from a K-Note with an https address. Open the marketplace instead.")
            : t("Der Marketplace hat sich nicht gemeldet. Versuch es noch einmal oder öffne ihn unten.", "The marketplace didn't answer. Try again or open it below.")}
    </p>
  );
}

// Before connecting: what it is and what it allows.
export function ConnectIntro({ host }: { host: string }) {
  const t = useT();
  return (
    <div className={PANEL}>
      <h3 className={PANEL_HEADING}>{t("Direkt von hier einreichen", "Submit straight from here")}</h3>
      <p className="m-0">
        {t(
          `Verbinde dieses K-Note einmal mit ${host}: Du meldest dich dort an und erlaubst es. Danach wählst du hier die Lizenz und reichst ein.`,
          `Connect this K-Note with ${host} once: you sign in there and allow it. After that you choose the licence here and submit.`,
        )}
      </p>
      <p className="muted m-0">
        {t(
          "Die Erlaubnis gilt nur zum Einreichen, 90 Tage, in diesem Browser. Der Marketplace erfährt dabei die Adresse dieses K-Note.",
          "The permission is for submitting only, for 90 days, in this browser. The marketplace learns the address of this K-Note with it.",
        )}
      </p>
    </div>
  );
}

// Connected: the account, the licence and the rights. The wording of the
// licences and of the confirmation is the marketplace's own
// (flowplan-marketplace components/submit-form.tsx): change it only there
// first, and here with it.
export function SubmitTerms({
  origin,
  grant,
  license,
  onLicense,
  rights,
  onRights,
  onDisconnect,
  busy,
}: {
  origin: string;
  grant: Grant;
  license: License;
  onLicense: (license: License) => void;
  rights: boolean;
  onRights: (rights: boolean) => void;
  onDisconnect: () => void;
  busy: boolean;
}) {
  const t = useT();
  const licenses = {
    "CC-BY-4.0": ["CC BY 4.0", t("– andere dürfen sie nutzen und anpassen, wenn sie dich nennen (Standard).", "– others may use and adapt it if they credit you (default).")],
    "CC0-1.0": [t("CC0 (gemeinfrei)", "CC0 (public domain)"), t("– ohne Bedingungen, du verzichtest auf deine Rechte.", "– no conditions, you waive your rights.")],
    MIT: ["MIT", t("– freizügig, mit Lizenzhinweis; üblich für Code und Workflows.", "– permissive, with the licence notice; common for code and workflows.")],
  } satisfies Record<License, [string, string]>;
  return (
    <div className={PANEL}>
      <div className="flex items-center gap-2 min-w-0">
        <PlugsConnected className="flex-none size-4.5 text-primary" aria-hidden />
        <span className="flex-1 min-w-0 wrap-anywhere">
          {t("Verbunden als", "Connected as")} <strong>{grant.name}</strong>
        </span>
        <button type="button" className="button compact" disabled={busy} onClick={onDisconnect}>
          {t("Trennen", "Disconnect")}
        </button>
      </div>
      <fieldset className="display-grid gap-2 min-w-0 m-0 p-0 [border:0]" disabled={busy}>
        <legend className="mb-2 p-0 font-semibold">{t("Lizenz", "License")}</legend>
        {LICENSES.map((id) => (
          <label key={id} className={CHOICE}>
            <input className={CHOICE_INPUT} type="radio" name="marketplace-license" value={id} checked={license === id} onChange={() => onLicense(id)} />
            <span>
              <strong>{licenses[id][0]}</strong> {licenses[id][1]}{" "}
              <a href={LICENSE_URLS[id]} target="_blank" rel="noopener noreferrer">
                {t("Lizenztext", "License text")}
              </a>
            </span>
          </label>
        ))}
      </fieldset>
      <label className={CHOICE}>
        <input className={CHOICE_INPUT} type="checkbox" checked={rights} disabled={busy} onChange={(e) => onRights(e.target.checked)} required />
        <span>
          {t(
            "Ich habe die Rechte an Inhalt, Bildern und Schriften und veröffentliche sie unter der gewählten Lizenz. Es sind keine persönlichen Daten oder Zugangsdaten enthalten.",
            "I hold the rights to the content, images and fonts and publish them under the chosen licence. No personal data or credentials are included.",
          )}{" "}
          <a href={`${origin}/nutzungsbedingungen`} target="_blank" rel="noopener noreferrer">
            {t("Nutzungsbedingungen", "Terms of use")}
          </a>
        </span>
      </label>
      <p className="muted m-0">{t("Dein Name steht an der Vorlage. Jede Einreichung wird geprüft, bevor sie im Marketplace erscheint.", "Your name is shown on the template. Every submission is reviewed before it appears in the marketplace.")}</p>
    </div>
  );
}

export function FindingList({ findings }: { findings: Finding[] }) {
  // The marketplace writes its findings in German and English.
  const german = useLocale() === "de";
  return (
    <ul className="mt-1 mx-0 mb-0 pl-4.5 display-grid gap-1 text-md wrap-anywhere">
      {findings.map((f, i) => (
        <li key={i}>
          {german ? f.de : f.en}
          {f.at && (
            <>
              {" "}
              <code>{f.at}</code>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export const problemText = (problem: SubmitProblem, t: T) =>
  ({
    disconnected: t("Die Verbindung ist abgelaufen oder wurde entfernt. Verbinde dich noch einmal – deine Angaben bleiben hier stehen.", "The connection has run out or was removed. Connect again – what you entered stays here."),
    refused: t("Das Paket hat die Prüfung nicht bestanden.", "The package did not pass the checks."),
    form: t("Der Marketplace nimmt die Angaben so nicht an. Prüfe Titel, Kurzbeschreibung und Tags.", "The marketplace doesn't accept the details like this. Check the titles, summaries and tags."),
    too_large: t("Das Paket ist größer als 25 MB.", "The package is larger than 25 MB."),
    rate_limited: t("Heute schon viele Einreichungen – bitte morgen weiter.", "Lots of submissions today already – please continue tomorrow."),
    unreachable: t("Der Marketplace ist gerade nicht erreichbar. Versuch es gleich noch einmal.", "The marketplace can't be reached right now. Please try again in a moment."),
    failed: t("Das hat nicht geklappt.", "That didn't work."),
  })[problem];

export function Submitted({ url, title, findings, onClose }: { url: string; title: string; findings: Finding[]; onClose: () => void }) {
  const t = useT();
  const notes = findings.filter((f) => f.level === "warning");
  return (
    <div className="display-grid gap-3">
      <div className="display-grid justify-items-center gap-2 px-0 py-5 text-center" role="status">
        <CheckCircle className="size-10 text-ok" weight="fill" aria-hidden />
        <h3 className="m-0 text-lg">{t("Zur Prüfung eingereicht", "Submitted for review")}</h3>
        <p className="m-0">{t(`„${title}“ ist beim Marketplace angekommen. Nach der Prüfung ist die Vorlage öffentlich.`, `“${title}” has arrived at the marketplace. The template becomes public after the review.`)}</p>
      </div>
      {notes.length > 0 && (
        <>
          <p className="m-0">{t("Hinweise aus der automatischen Prüfung:", "Notes from the automatic check:")}</p>
          <FindingList findings={notes} />
        </>
      )}
      <div className="modal-actions flex-wrap max-sm:[&>.button]:flex-[1_1_100%] max-sm:[&>.button]:justify-center">
        <a className="button" href={url} target="_blank" rel="noopener noreferrer">
          {t("Einreichung ansehen", "View the submission")}
        </a>
        <button type="button" className="button primary" autoFocus onClick={onClose}>
          {t("Schließen", "Close")}
        </button>
      </div>
    </div>
  );
}

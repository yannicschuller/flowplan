"use client";
// Submitting straight from the publish dialog (#1542; lib/marketplace-connect.ts):
// the connection with the marketplace – made once in a small window of the
// marketplace –, the licence and the rights confirmation, and the result.
// components/marketplace.tsx holds the dialog and the older ways.
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle, PlugsConnected } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { trustedSource } from "@/lib/marketplace-handover";
import { armDesktopMarketplace, marketplacePublishWay } from "@/lib/native-app";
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
} from "@/lib/marketplace-connect";

type T = (de: string, en: string) => string;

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
  const old = useRef(fallback);
  useEffect(() => {
    old.current = fallback;
  });
  useEffect(() => () => stop.current(), []);

  // Opened in the click (popup blockers). Only messages of that window and
  // of the configured marketplace count, and only with this request's state.
  function connect() {
    if (!personId) return;
    stop.current();
    armDesktopMarketplace(origin);
    const win = window.open(connectAddress(origin), "_blank", CONNECT_WINDOW);
    if (!win) {
      setState(old.current(null) ? "idle" : "blocked");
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
    void offersDirect(origin).then((yes) => {
      if (yes || !live) return;
      withoutDirect.add(origin);
      setOffered(false);
      end("idle");
      old.current(win);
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
      <p className="marketplace-status" role="status">
        {t("Weiter geht es im Fenster des Marketplace: anmelden und erlauben.", "Continue in the marketplace's window: sign in and allow it.")}
      </p>
    );
  return (
    <p className="marketplace-error" role="alert">
      {state === "declined"
        ? t("Du hast die Verbindung abgelehnt.", "You declined the connection.")
        : state === "blocked"
          ? t("Dein Browser hat das neue Fenster blockiert. Erlaube es für diese Seite oder lade die Vorlage als Datei herunter.", "Your browser blocked the new window. Allow it for this page or download the template as a file.")
          : state === "address"
            ? t("Direkt einreichen geht nur aus einem Flowplan mit https-Adresse. Öffne stattdessen den Marketplace.", "Submitting directly only works from a Flowplan with an https address. Open the marketplace instead.")
            : t("Der Marketplace hat sich nicht gemeldet. Versuch es noch einmal oder öffne ihn unten.", "The marketplace didn't answer. Try again or open it below.")}
    </p>
  );
}

// Before connecting: what it is and what it allows.
export function ConnectIntro({ host }: { host: string }) {
  const t = useT();
  return (
    <div className="marketplace-direct">
      <h3>{t("Direkt von hier einreichen", "Submit straight from here")}</h3>
      <p>
        {t(
          `Verbinde dieses Flowplan einmal mit ${host}: Du meldest dich dort an und erlaubst es. Danach wählst du hier die Lizenz und reichst ein.`,
          `Connect this Flowplan with ${host} once: you sign in there and allow it. After that you choose the licence here and submit.`,
        )}
      </p>
      <p className="muted">
        {t(
          "Die Erlaubnis gilt nur zum Einreichen, 90 Tage, in diesem Browser. Der Marketplace erfährt dabei die Adresse dieses Flowplan.",
          "The permission is for submitting only, for 90 days, in this browser. The marketplace learns the address of this Flowplan with it.",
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
  const licenses: Record<License, [string, string]> = {
    "CC-BY-4.0": ["CC BY 4.0", t("– andere dürfen sie nutzen und anpassen, wenn sie dich nennen (Standard).", "– others may use and adapt it if they credit you (default).")],
    "CC0-1.0": [t("CC0 (gemeinfrei)", "CC0 (public domain)"), t("– ohne Bedingungen, du verzichtest auf deine Rechte.", "– no conditions, you waive your rights.")],
    MIT: ["MIT", t("– freizügig, mit Lizenzhinweis; üblich für Code und Workflows.", "– permissive, with the licence notice; common for code and workflows.")],
  };
  return (
    <div className="marketplace-direct">
      <div className="marketplace-account">
        <PlugsConnected aria-hidden />
        <span>
          {t("Verbunden als", "Connected as")} <strong>{grant.name}</strong>
        </span>
        <button type="button" className="button compact" disabled={busy} onClick={onDisconnect}>
          {t("Trennen", "Disconnect")}
        </button>
      </div>
      <fieldset disabled={busy}>
        <legend>{t("Lizenz", "Licence")}</legend>
        {LICENSES.map((id) => (
          <label key={id} className="marketplace-choice">
            <input type="radio" name="marketplace-license" value={id} checked={license === id} onChange={() => onLicense(id)} />
            <span>
              <strong>{licenses[id][0]}</strong> {licenses[id][1]}{" "}
              <a href={LICENSE_URLS[id]} target="_blank" rel="noopener noreferrer">
                {t("Lizenztext", "Licence text")}
              </a>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="marketplace-choice">
        <input type="checkbox" checked={rights} disabled={busy} onChange={(e) => onRights(e.target.checked)} required />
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
      <p className="muted">{t("Dein Name steht an der Vorlage. Jede Einreichung wird geprüft, bevor sie im Marketplace erscheint.", "Your name is shown on the template. Every submission is reviewed before it appears in the marketplace.")}</p>
    </div>
  );
}

export function FindingList({ findings }: { findings: Finding[] }) {
  // The marketplace writes its findings in German and English.
  const german = useLocale() === "de";
  return (
    <ul className="marketplace-findings">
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
    <div className="marketplace-submitted">
      <div role="status">
        <CheckCircle weight="fill" aria-hidden />
        <h3>{t("Zur Prüfung eingereicht", "Submitted for review")}</h3>
        <p>{t(`„${title}“ ist beim Marketplace angekommen. Nach der Prüfung ist die Vorlage öffentlich.`, `“${title}” has arrived at the marketplace. The template becomes public after the review.`)}</p>
      </div>
      {notes.length > 0 && (
        <>
          <p>{t("Hinweise aus der automatischen Prüfung:", "Notes from the automatic check:")}</p>
          <FindingList findings={notes} />
        </>
      )}
      <div className="modal-actions marketplace-actions">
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

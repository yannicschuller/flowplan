"use client";
// "Eigene Domain einrichten": a publication's custom domain
// (modules/publishing/custom-domains.ts) step by step, on the step dialog
// (modules/ui/ui/step-dialog.tsx), opened from the share dialog's "Web" tab
// while the publication has no domain. The row there stays for checking or
// removing it afterwards.
//
//   1 Domain     the host name, checked as the server checks it
//                (modules/publishing/domain-setup.ts). "Nur eintragen" adds it and closes
//                (the quick way, as the row did); "Weiter einrichten" adds
//                it and goes on – the TXT record needs the domain added
//   2 DNS        the records to set with copy buttons: TXT (the proof) and
//                CNAME – or A/AAAA for an apex – to this instance; one line
//                per common registrar
//   3 Prüfen     the check of the TXT record (/api/domains/verify), its
//                state in words, again as often as needed
//   4 HTTPS      the certificate: the reverse proxy fetches it on the first
//                visit once the domain is confirmed (Caddy asks
//                /api/domains/allowed)
//   5 Seite      what the domain serves: this publication and its
//                published sub-pages
//   6 Zusammenfassung
//
// Everything through the commands of the row (domain.add, domain.remove,
// /api/domains/verify) – the same checks of the page's rights and of the
// instance's switch. A domain added and not confirmed is removed after 7
// days; the wizard says so when it is closed early.
import { useRef, useState, type RefObject } from "react";
import { ArrowSquareOut, Globe, LockSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { REGISTRARS, dnsRecords, domainInput, domainProblem, domainStage, zoneOf, type DnsRecord, type Registrar } from "@/modules/publishing/domain-setup";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { publishingError, usePublishingAction } from "./publishing-action";
import { api } from "@/modules/ui/ui/ui";
import { StepDialog, type StepDialogStep } from "@/modules/ui/ui/step-dialog";
import { showToast } from "@/modules/ui/ui/toast";
import { CopyValue, SetupNote, SetupSummary, type SummaryRow } from "@/modules/settings-kit/ui/setup-wizard-parts";

type T = (de: string, en: string) => string;
export type DomainState = {
  enabled: boolean;
  appHost?: string;
  domain: {
    host: string;
    verified: boolean;
    checkedAt: number | null;
    lastError: string | null;
    record: { type: string; name: string; value: string };
  } | null;
};

function registrarLine(t: T, registrar: Registrar) {
  return {
    cloudflare: t("Cloudflare: Website → DNS → Datensätze → „Datensatz hinzufügen“; beim CNAME „Nur DNS“ (graue Wolke) wählen.", "Cloudflare: website → DNS → Records → “Add record”; for the CNAME choose “DNS only” (grey cloud)."),
    hetzner: t("Hetzner: Hetzner Console → DNS → Zone → „Eintrag hinzufügen“.", "Hetzner: Hetzner Console → DNS → zone → “Add record”."),
    ionos: t("IONOS: Domains & SSL → Domain → DNS → „Record hinzufügen“.", "IONOS: Domains & SSL → domain → DNS → “Add record”."),
    strato: t("Strato: Domains → Domainverwaltung → Zahnrad → DNS → TXT- und CNAME-Record verwalten.", "Strato: Domains → domain management → gear → DNS → manage TXT and CNAME records."),
    inwx: t("INWX: Domains → Nameserver → „Eintrag hinzufügen“.", "INWX: Domains → Nameservers → “Add record”."),
    namecheap: t("Namecheap: Domain List → Manage → Advanced DNS → „Add new record“.", "Namecheap: Domain List → Manage → Advanced DNS → “Add new record”."),
    godaddy: t("GoDaddy: Meine Produkte → Domain → DNS → „Hinzufügen“.", "GoDaddy: My Products → domain → DNS → “Add”."),
  }[registrar];
}

export function DomainWizard({
  pageId,
  title,
  pages,
  initial,
  onChange,
  onClose,
}: {
  pageId: string;
  // The publication's title and how many pages it publishes.
  title: string;
  pages: number;
  initial: DomainState;
  // The state after every change (the row in the share dialog follows).
  onChange: (state: DomainState) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [state, setState] = useState<DomainState>(initial);
  const [host, setHost] = useState(initial.domain?.host ?? "");
  const [step, setStep] = useState(initial.domain ? 1 : 0);
  const { begin, finish } = usePublishingAction(pageId);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [touched, setTouched] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const appHost = state.appHost || globalThis.window?.location.hostname || "";
  const parsed = domainInput(host, appHost);
  const domain = state.domain;
  const update = (next: DomainState) => {
    setState(next);
    onChange(next);
  };
  const call = async (key: string, url: string, body: { pageId: string; action?: "domain.add"; host?: string }) => {
    const signal = begin();
    if (!signal) return null;
    setBusy(key);
    setError("");
    try {
      const next = await api<DomainState>(url, body);
      if (signal.aborted) return null;
      update(next);
      return next;
    } catch (e) {
      if (!signal.aborted) setError(publishingError(e, state.domain?.record.value ?? ""));
      return null;
    } finally {
      finish(signal);
      setBusy("");
    }
  };
  // Adds the domain (or the changed one); true when it stands.
  const add = async () => {
    setTouched(true);
    if (!("host" in parsed)) {
      field.current?.focus();
      return false;
    }
    if (domain?.host === parsed.host) return true;
    return !!(await call("add", "/api/command", { action: "domain.add", pageId, host: parsed.host }));
  };
  const verify = () => call("verify", "/api/domains/verify", { pageId });
  const steps: StepDialogStep[] = [
    {
      id: "domain",
      label: t("Domain", "Domain"),
      canContinue: "host" in parsed,
      content: (
        <DomainStep
          host={host}
          setHost={(h) => {
            setHost(h);
            setError("");
          }}
          parsed={parsed}
          touched={touched}
          field={field}
          error={error}
        />
      ),
    },
    { id: "dns", label: t("DNS-Einträge", "DNS records"), content: <DnsStep domain={domain} appHost={appHost} /> },
    {
      id: "check",
      label: t("Prüfen", "Check"),
      skippable: true,
      content: <CheckStep domain={domain} busy={busy} error={error} onVerify={async () => !!(await verify())?.domain?.verified} />,
    },
    { id: "https", label: "HTTPS", skippable: true, content: <HttpsStep domain={domain} /> },
    { id: "page", label: t("Seite", "Page"), content: <PageStep domain={domain} title={title} pages={pages} /> },
    { id: "summary", label: t("Zusammenfassung", "Summary"), content: <SummaryStep domain={domain} title={title} pages={pages} appHost={appHost} /> },
  ];
  return (
    <StepDialog
      title={t("Eigene Domain einrichten", "Set up a custom domain")}
      className="setup-wizard domain-wizard"
      steps={steps}
      step={step}
      onStepChange={async (next) => {
        setError("");
        // Leaving the first step adds the domain: the TXT record needs it.
        if (step === 0 && next > 0 && !(await add())) return;
        setStep(next);
      }}
      firstFocus={field}
      quick={{ continueLabel: t("Weiter einrichten", "Continue setting up"), submitLabel: t("Nur eintragen", "Just add it") }}
      submitLabel={t("Fertig", "Done")}
      busy={!!busy}
      busyLabel={busy === "add" ? t("Wird eingetragen …", "Adding …") : busy === "verify" ? t("Wird geprüft …", "Checking …") : undefined}
      dirty={!domain && !!host.trim()}
      onSubmit={async () => {
        if (step === 0) {
          if (await add()) {
            showToast({ text: t("Die Domain ist eingetragen – erstelle jetzt den TXT-Eintrag.", "The domain is added – now create the TXT record.") });
            onClose();
          }
          return;
        }
        onClose();
      }}
      onClose={onClose}
      note={
        domain && !domain.verified && step > 0 ? (
          <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]" role="status">
            {t(
              "Die Domain ist eingetragen, aber noch nicht bestätigt. Du kannst den Dialog schließen und später unter „Eigene Domain“ prüfen – unbestätigt wird sie nach 7 Tagen wieder entfernt.",
              "The domain is added but not verified yet. You can close the dialog and check later under “Custom domain” – unverified, it is removed again after 7 days.",
            )}
          </p>
        ) : undefined
      }
    />
  );
}

function DomainStep({
  host,
  setHost,
  parsed,
  touched,
  field,
  error,
}: {
  host: string;
  setHost: (h: string) => void;
  parsed: ReturnType<typeof domainInput>;
  touched: boolean;
  field: RefObject<HTMLInputElement | null>;
  error: string;
}) {
  const t = useT();
  const problem = "problem" in parsed ? parsed.problem : null;
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <label className="setup-field">
        {t("Domain", "Domain")}
        <input ref={field} autoFocus value={host} spellCheck={false} autoComplete="off" inputMode="url" placeholder="docs.example.org" onChange={(e) => setHost(e.target.value)} />
        <small>
          {t(
            "Am einfachsten eine Subdomain wie docs.example.org. Eine Hauptdomain (example.org) geht auch, braucht aber A/AAAA-Einträge statt CNAME.",
            "Easiest is a subdomain such as docs.example.org. A main domain (example.org) works too but needs A/AAAA records instead of a CNAME.",
          )}
        </small>
      </label>
      {touched && problem && problem !== "empty" && (
        <p className="setup-field-error" role="status">
          {problem === "own" ? t("Das ist die Adresse dieser Instanz selbst.", "That is this instance's own address.") : t("Das ist kein gültiger Domainname (keine IP-Adressen, keine lokalen Namen).", "That is not a valid domain name (no IP addresses, no local names).")}
        </p>
      )}
      {error && <SetupNote tone="error" title={error} />}
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t("„Nur eintragen“ trägt die Domain ein – den TXT-Eintrag siehst du dann in der Zeile „Eigene Domain“. „Weiter einrichten“ führt durch DNS, Prüfung und HTTPS.", "“Just add it” adds the domain – you then see the TXT record in the “Custom domain” row. “Continue setting up” guides you through DNS, the check and HTTPS.")}
      </p>
    </div>
  );
}

function RecordView({ record }: { record: DnsRecord }) {
  const t = useT();
  return (
    <div className="setup-record display-grid gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--surface)]" data-type={record.type}>
      <span className="setup-record-type [align-self:start] [justify-self:start] p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-6)] rounded-control [background:var(--blue-light)] text-primary [font-family:var(--font-mono)] [font-size:var(--text-sm)] [font-weight:600]">{record.type}</span>
      <div className="setup-record-rows display-grid gap-fixed-6 min-w-[0]">
        <CopyValue label={t("Name", "Name")} value={record.short} copyLabel={t(`Name des ${record.type}-Eintrags kopieren`, `Copy the name of the ${record.type} record`)} />
        <CopyValue label={t("Wert", "Value")} value={record.value} copyLabel={t(`Wert des ${record.type}-Eintrags kopieren`, `Copy the value of the ${record.type} record`)} />
        <small>
          {record.purpose === "verify"
            ? t(`Beweist, dass dir die Domain gehört. Vollständiger Name: ${record.name}`, `Proves the domain is yours. Full name: ${record.name}`)
            : record.type === "CNAME"
              ? t("Leitet die Domain auf diese Instanz.", "Points the domain at this instance.")
              : t(
                  `Eine Hauptdomain kann keinen CNAME tragen: Trage die IP-Adressen von ${record.value} als A- (IPv4) und AAAA-Eintrag (IPv6) ein – oder ALIAS/ANAME, wenn dein Anbieter das kennt.`,
                  `A main domain cannot carry a CNAME: enter the IP addresses of ${record.value} as A (IPv4) and AAAA (IPv6) records – or ALIAS/ANAME if your provider offers it.`,
                )}
        </small>
      </div>
    </div>
  );
}

function DnsStep({ domain, appHost }: { domain: DomainState["domain"]; appHost: string }) {
  const t = useT();
  if (!domain) return <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Trag zuerst die Domain ein.", "Add the domain first.")}</p>;
  const records = dnsRecords(domain.host, appHost, domain.record);
  const { zone } = zoneOf(domain.host);
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          `Erstelle diese zwei Einträge bei dem Anbieter, der die DNS-Zone ${zone} verwaltet. Die Namen stehen hier ohne „.${zone}“ – so wollen es die meisten Anbieter; wer den vollen Namen will, bekommt ihn unten.`,
          `Create these two records at the provider that manages the DNS zone ${zone}. The names are shown without “.${zone}” – as most providers want them; the full name is below.`,
        )}
      </p>
      <div className="setup-records display-grid gap-fixed-8">
        {records.map((r) => (
          <RecordView key={r.type} record={r} />
        ))}
      </div>
      <details className="setup-registrars">
        <summary>{t("Wo trage ich das ein?", "Where do I enter this?")}</summary>
        <ul className="setup-list m-[0] pl-fixed-18 display-grid gap-fixed-5 [font-size:var(--text-sm-plus)] [line-height:1.45]">
          {REGISTRARS.map((r) => (
            <li key={r}>{registrarLine(t, r)}</li>
          ))}
        </ul>
      </details>
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Neue Einträge brauchen oft ein paar Minuten, manchmal bis zu einer Stunde, bis sie überall sichtbar sind.", "New records often take a few minutes, sometimes up to an hour, until they are visible everywhere.")}</p>
    </div>
  );
}

function CheckStep({ domain, busy, error, onVerify }: { domain: DomainState["domain"]; busy: string; error: string; onVerify: () => Promise<boolean> }) {
  const t = useT();
  if (!domain) return <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Trag zuerst die Domain ein.", "Add the domain first.")}</p>;
  const stage = domainStage(domain);
  const problem = domainProblem(domain.lastError);
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("K-Note sucht den TXT-Eintrag. Erst wenn er gefunden ist, zeigt die Domain die Veröffentlichung.", "K-Note looks for the TXT record. Only once it is found does the domain show the publication.")}</p>
      <div className="setup-inline flex flex-wrap items-center gap-fixed-8">
        <ConfirmButton className="button primary" disabled={!!busy || stage === "verified"} icon={<MagnifyingGlass size={16} aria-hidden />} done={t("Bestätigt", "Verified")} onClick={onVerify}>
          {stage === "failed" ? t("Erneut prüfen", "Check again") : t("Jetzt prüfen", "Check now")}
        </ConfirmButton>
      </div>
      {error && <SetupNote tone="error" title={error} />}
      {stage === "verified" ? (
        <SetupNote tone="ok" title={t(`${domain.host} ist bestätigt.`, `${domain.host} is verified.`)}>
          <p>{t("Der TXT-Eintrag darf bleiben; nötig ist er jetzt nicht mehr.", "The TXT record may stay; it is no longer needed now.")}</p>
        </SetupNote>
      ) : stage === "failed" ? (
        <SetupNote tone="warn" title={t("Noch nicht bestätigt", "Not verified yet")}>
          <p>
            {problem === "dns"
              ? t("Die DNS-Abfrage ist fehlgeschlagen – meist kurz nach dem Erstellen oder bei einer Störung beim Anbieter. Versuch es in ein paar Minuten noch einmal.", "The DNS lookup failed – usually right after creating the record or during an outage at the provider. Try again in a few minutes.")
              : t(
                  "Der TXT-Eintrag ist noch nicht zu finden. Prüfe Name und Wert (ohne Anführungszeichen) und warte ein paar Minuten – neue Einträge brauchen Zeit.",
                  "The TXT record cannot be found yet. Check name and value (without quotation marks) and wait a few minutes – new records take time.",
                )}
          </p>
          {domain.lastError && (
            <p>
              <code>{domain.lastError}</code>
            </p>
          )}
        </SetupNote>
      ) : (
        <SetupNote tone="info" title={t("Noch nicht geprüft", "Not checked yet")} />
      )}
    </div>
  );
}

function HttpsStep({ domain }: { domain: DomainState["domain"] }) {
  const t = useT();
  const verified = !!domain?.verified;
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <SetupNote tone={verified ? "ok" : "info"} title={verified ? t("Das Zertifikat kommt beim ersten Aufruf.", "The certificate comes with the first visit.") : t("Erst nach der Bestätigung", "Only after the verification")}>
        <p>
          {verified
            ? t(
                "Der Reverse Proxy vor K-Note (z. B. Caddy mit „on demand TLS“) holt das Zertifikat, sobald die Domain zum ersten Mal aufgerufen wird. Das dauert ein paar Sekunden.",
                "The reverse proxy in front of K-Note (e.g. Caddy with “on demand TLS”) fetches the certificate the first time the domain is visited. That takes a few seconds.",
              )
            : t(
                "Der Reverse Proxy holt ein Zertifikat nur für bestätigte Domains – vorher fragt er K-Note (/api/domains/allowed) und bekommt ein Nein.",
                "The reverse proxy fetches a certificate only for verified domains – it asks K-Note first (/api/domains/allowed) and gets a no until then.",
              )}
        </p>
      </SetupNote>
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "K-Note selbst sieht das Zertifikat nicht. Klappt der Aufruf nicht, liegt es meist am Proxy: Er muss Anfragen für fremde Domains an K-Note weitergeben und Zertifikate bei Bedarf holen (siehe Anleitung „Eigene Domains“).",
          "K-Note itself does not see the certificate. If the visit fails, it is usually the proxy: it must pass requests for other domains on to K-Note and fetch certificates on demand (see the “Custom domains” guide).",
        )}
      </p>
      {verified && domain && (
        <div className="setup-inline flex flex-wrap items-center gap-fixed-8">
          <a className="button" href={`https://${domain.host}/`} target="_blank" rel="noopener noreferrer">
            <LockSimple size={16} aria-hidden /> {t(`https://${domain.host} öffnen`, `Open https://${domain.host}`)} <ArrowSquareOut size={14} aria-hidden />
          </a>
        </div>
      )}
    </div>
  );
}

function PageStep({ domain, title, pages }: { domain: DomainState["domain"]; title: string; pages: number }) {
  const t = useT();
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <SetupNote tone="info" title={t(`Die Domain zeigt „${title}“`, `The domain shows “${title}”`)}>
        <p>
          {pages === 1
            ? t("Nur diese veröffentlichte Seite – unter der Domain gibt es nichts anderes aus K-Note.", "Only this published page – nothing else from K-Note is reachable under the domain.")
            : t(`Diese Veröffentlichung mit ihren ${pages} Seiten – unter der Domain gibt es nichts anderes aus K-Note.`, `This publication with its ${pages} pages – nothing else from K-Note is reachable under the domain.`)}
        </p>
        {domain && <p>{t(`Startseite: https://${domain.host}/ · dazu sitemap.xml und robots.txt.`, `Start page: https://${domain.host}/ · plus sitemap.xml and robots.txt.`)}</p>}
      </SetupNote>
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "Eine andere Seite unter einer eigenen Domain? Öffne dort „Teilen“ → „Web“ und richte die Domain dort ein – jede Veröffentlichung hat höchstens eine. Mit Passwort geschützte Veröffentlichungen gehen nicht.",
          "Another page under a custom domain? Open “Share” → “Web” there and set up the domain there – each publication has at most one. Publications protected by a password do not work.",
        )}
      </p>
    </div>
  );
}

function SummaryStep({ domain, title, pages, appHost }: { domain: DomainState["domain"]; title: string; pages: number; appHost: string }) {
  const t = useT();
  const stage = domainStage(domain);
  const rows: SummaryRow[] = domain
    ? [
        { label: t("Domain", "Domain"), value: domain.host, state: "ok" },
        { label: t("DNS-Einträge", "DNS records"), value: dnsRecords(domain.host, appHost, domain.record).map((r) => `${r.type} ${r.short}`).join(" · "), state: "ok" },
        {
          label: t("Bestätigung", "Verification"),
          value: stage === "verified" ? t("Bestätigt", "Verified") : t("Noch offen – später unter „Eigene Domain“ prüfen", "Still open – check later under “Custom domain”"),
          state: stage === "verified" ? "ok" : "warn",
        },
        { label: "HTTPS", value: stage === "verified" ? t("Beim ersten Aufruf", "With the first visit") : t("Nach der Bestätigung", "After the verification"), state: stage === "verified" ? "ok" : "todo" },
        { label: t("Seite", "Page"), value: pages === 1 ? title : t(`${title} (${pages} Seiten)`, `${title} (${pages} pages)`), state: "ok" },
      ]
    : [{ label: t("Domain", "Domain"), value: t("Nicht eingetragen", "Not added"), state: "warn" }];
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <SetupSummary rows={rows} />
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        <Globe size={14} aria-hidden />{" "}
        {t("Gespeichert ist die Domain schon; „Fertig“ schließt nur. Entfernen kannst du sie jederzeit unter „Eigene Domain“.", "The domain is saved already; “Done” only closes. You can remove it at any time under “Custom domain”.")}
      </p>
    </div>
  );
}

"use client";
import { GitFork, GithubLogo, GitlabLogo } from "@phosphor-icons/react";
import { ISSUE_PROVIDERS, type IssueProvider } from "@/modules/shared/issue-types";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { CONTROL } from "@/modules/ui/ui/form-primitives";


// The providers as the settings and the database dialog name them.
export const ISSUE_PROVIDER_NAMES = { github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo / Gitea" } satisfies Record<IssueProvider, string>;

export function IssueProviderLogo({ provider }: { provider: IssueProvider }) {
  if (provider === "github") return <GithubLogo aria-hidden />;
  if (provider === "gitlab") return <GitlabLogo aria-hidden />;
  return <GitFork aria-hidden />;
}

// The provider and its server, for a connection of the issue sync and the
// access token of the Git connection. Forgejo/Gitea has no public server:
// its address is needed.
export function ProviderServerFields({
  provider,
  baseUrl,
  allowedHosts,
  busy,
  onChange,
}: {
  provider: IssueProvider;
  baseUrl: string;
  allowedHosts: string[];
  busy: boolean;
  onChange: (patch: { provider?: IssueProvider; baseUrl?: string }) => void;
}) {
  const t = useT();
  const forgejo = provider === "forgejo";
  return (
    <>
      <label>
        {t("Anbieter", "Provider")}
        <Select className={CONTROL.md} value={provider} onChange={(e) => {
          const selected = ISSUE_PROVIDERS.find((value) => value === e.target.value);
          if (selected) onChange({ provider: selected });
        }} disabled={busy}>
          {ISSUE_PROVIDERS.map((value) => (
            <option key={value} value={value}>
              {ISSUE_PROVIDER_NAMES[value]}
            </option>
          ))}
        </Select>
      </label>
      <label>
        {forgejo ? t("Server (z. B. https://codeberg.org)", "Server (e.g. https://codeberg.org)") : t("Server (leer für github.com bzw. gitlab.com)", "Server (empty for github.com or gitlab.com)")}
        <input
          className={CONTROL.lg}
          type="url"
          value={baseUrl}
          onChange={(e) => onChange({ baseUrl: e.target.value })}
          placeholder={forgejo ? "https://codeberg.org" : "https://gitlab.example.org"}
          maxLength={500}
          disabled={busy}
          required={forgejo}
          autoComplete="off"
        />
        <small className="muted">
          {allowedHosts.length
            ? `${t("Erlaubte eigene Server:", "Allowed own servers:")} ${allowedHosts.join(", ")}`
            : t("Eigene Server gibt die Administration mit ISSUE_SYNC_ALLOWED_HOSTS frei.", "The administrators allow own servers with ISSUE_SYNC_ALLOWED_HOSTS.")}
        </small>
      </label>
    </>
  );
}

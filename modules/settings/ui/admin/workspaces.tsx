"use client";
// Administration → Arbeitsbereiche: every workspace with its owners, members,
// pages, storage used and its own quota (saved when the field is left). A
// table on wide screens, a list on phones; pages of 25, 50 or 100 rows with
// the users' pager (#738).
import { useState } from "react";
import { MagnifyingGlass, Stack } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { EmptyState, ResponsiveTable, SaveState } from "@/modules/ui/ui/form-primitives";
import { useAdminData, type AdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { useAdminSave, AdminStatus, FixLink, NumberInput, Pager } from "./parts";
import { mb } from "./format";

// From this share of its quota a workspace counts as nearly full (as the
// tile and the storage alert).
const NEARLY_FULL = 0.9;
type Row = AdminData["workspaces"][number] & {
  bytes: number;
  quotaMb: number | null;
  effective: number;
  share: number;
};

export default function WorkspacesSection() {
  const t = useT();
  const { data } = useAdminData();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1),
    [perPage, setPerPage] = useState(25);
  if (!data) return <AdminLoading />;
  const rows: Row[] = data.workspaces.map((w) => {
    const usage = data.usage.find((u) => u.id === w.id);
    const effective = usage?.effectiveQuotaMb || 0;
    const bytes = usage?.bytes || 0;
    return {
      ...w,
      bytes,
      quotaMb: usage?.quotaMb ?? null,
      effective,
      share: effective ? bytes / (effective * 1024 * 1024) : 0,
    };
  });
  const full = rows.filter((r) => r.share >= NEARLY_FULL).length;
  const needle = query.trim().toLocaleLowerCase();
  // By name or by an owner's name or address.
  const found = rows.filter(
    (w) =>
      !needle ||
      w.name.toLocaleLowerCase().includes(needle) ||
      w.owners.some((o) => o.name.toLocaleLowerCase().includes(needle) || (o.email || "").toLocaleLowerCase().includes(needle)),
  );
  const pages = Math.max(1, Math.ceil(found.length / perPage));
  const current = Math.min(page, pages);
  const first = (current - 1) * perPage;
  const shown = found.slice(first, first + perPage);
  const quota = data.metrics.defaultQuotaMb;
  return (
    <>
      <AdminStatus
        items={[
          {
            tone: "ok",
            label: rows.length === 1 ? t("1 Arbeitsbereich", "1 workspace") : t(`${rows.length} Arbeitsbereiche`, `${rows.length} workspaces`),
          },
          full
            ? {
                tone: "warn",
                label: t(`${full} fast voll`, `${full} nearly full`),
              }
            : {
                tone: "ok",
                label: t("Kein Kontingent knapp", "No quota running low"),
              },
          {
            tone: quota ? "info" : "off",
            label: quota ? t(`Standard ${quota} MB`, `Default ${quota} MB`) : t("Standard unbegrenzt", "Default unlimited"),
          },
        ]}
        action={<FixLink href="#settings/instance/limits/storage-limits">{t("Standard ändern", "Change default")}</FixLink>}
      >
        {t("Ein eigenes Kontingent gilt statt des Standards; leer = Standard, 0 = unbegrenzt.", "An own quota applies instead of the default; empty = default, 0 = unlimited.")}
      </AdminStatus>
      <section className="admin-list-card" aria-labelledby="admin-workspaces-title">
        <header className="admin-users-head flex flex-wrap items-center justify-between gap-[theme(--spacing-fixed-10)_theme(--spacing-fixed-16)]">
          <h2 id="admin-workspaces-title">
            {t("Arbeitsbereiche", "Workspaces")} <span className="muted">· {rows.length}</span>
          </h2>
          <span className="admin-search inline-flex items-center gap-fixed-8 p-[0_theme(--spacing-fixed-10)] [background:var(--bg)] text-muted-foreground">
            <MagnifyingGlass size={16} aria-hidden />
            <input
              type="search"
              aria-label={t("Arbeitsbereiche suchen", "Search workspaces")}
              placeholder={t("Arbeitsbereich oder Besitzer suchen …", "Search workspace or owner …")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </span>
        </header>
        <ResponsiveTable
          label={t("Arbeitsbereiche", "Workspaces")}
          rows={shown}
          rowKey={(w) => w.id}
          empty={<EmptyState icon={<Stack size={18} />} title={t("Kein Arbeitsbereich gefunden", "No workspace found")} />}
          columns={[
            {
              key: "name",
              header: t("Arbeitsbereich", "Workspace"),
              primary: true,
              render: (w) => w.name,
            },
            {
              key: "owners",
              header: t("Besitzer", "Owner"),
              render: (w) =>
                w.owners.length ? (
                  <span className="admin-owners display-grid gap-fixed-4">
                    {w.owners.map((o) => (
                      <span key={o.id} className="admin-owner display-grid min-w-[0]" title={o.email ? `${o.name} · ${o.email}` : o.name}>
                        <span>{o.name}</span>
                        {o.email && <span className="muted">{o.email}</span>}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="muted">{t("Kein Besitzer", "No owner")}</span>
                ),
            },
            {
              key: "members",
              header: t("Mitglieder", "Members"),
              align: "end",
              render: (w) => w.members,
            },
            {
              key: "pages",
              header: t("Seiten", "Pages"),
              align: "end",
              render: (w) =>
                w.days ? (
                  <span title={t(`${w.pages} Seiten · ${w.days} Journaltage`, `${w.pages} pages · ${w.days} journal days`)}>
                    {w.pages}
                    <small className="muted admin-day-count block whitespace-nowrap">{t(`${w.days} Journaltage`, `${w.days} journal days`)}</small>
                  </span>
                ) : (
                  w.pages
                ),
            },
            {
              key: "usage",
              header: t("Belegung", "Usage"),
              render: (w) => (
                <span className={`admin-usage display-grid gap-fixed-4 [font-variant-numeric:tabular-nums]${w.share >= NEARLY_FULL ? " full" : ""}`}>
                  <span>
                    {mb(w.bytes)}
                    {w.effective ? ` / ${w.effective} MB` : ""}
                  </span>
                  {w.effective > 0 && (
                    <span
                      className="admin-usage-bar block rounded-[theme(--spacing-fixed-999)] [background:var(--hover)] overflow-hidden"
                      role="meter"
                      aria-label={t(`Belegung ${w.name}`, `Usage ${w.name}`)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(Math.min(1, w.share) * 100)}
                    >
                      <span
                        style={{
                          width: `${Math.max(2, Math.min(1, w.share) * 100)}%`,
                        }}
                      />
                    </span>
                  )}
                </span>
              ),
            },
            {
              key: "quota",
              header: t("Eigenes Kontingent", "Own quota"),
              align: "end",
              render: (w) => <Quota row={w} fallback={quota} />,
            },
          ]}
        />
        {found.length > 0 && (
          <Pager
            total={found.length}
            first={first}
            shown={shown.length}
            page={current}
            pages={pages}
            perPage={perPage}
            label={t("Seiten der Arbeitsbereiche", "Workspace pages")}
            onPage={setPage}
            onPerPage={(n) => (setPerPage(n), setPage(1))}
          />
        )}
      </section>
    </>
  );
}

function Quota({ row, fallback }: { row: Row; fallback: number }) {
  const t = useT();
  const { mutate, load } = useAdminData();
  const [status, run] = useAdminSave();
  return (
    <span className="admin-quota inline-flex items-center justify-end gap-fixed-8">
      <SaveState status={status} />
      <NumberInput
        label={t(`Kontingent ${row.name}`, `Quota ${row.name}`)}
        disabled={status.state === "saving"}
        value={row.quotaMb}
        unit="MB"
        placeholder={fallback ? t(`Standard ${fallback}`, `Default ${fallback}`) : t("unbegrenzt", "unlimited")}
        onCommit={(quotaMb) =>
          run(async () => {
            await mutate({
              action: "admin.quota",
              workspaceId: row.id,
              quotaMb,
            });
            await load();
          })
        }
      />
    </span>
  );
}

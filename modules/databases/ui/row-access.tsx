"use client";
import type { Hosts } from "@/modules/ui/host-slots";
import { useDatabaseAction } from "./database-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useState } from "react";
import {
  rowAccessLabels,
  rowAccessModes,
  type RowAccessMode,
} from "@/modules/shared/row-access-modes";
import type { Row, MemberProfile } from "@/modules/shared/types";

type Grant = { userId?: string; groupId?: string; role: "viewer" | "editor" };

// Record permissions: read-only or private records with exceptions for
// people and groups. Shown to database owners and the record's creator.
export const rowAccessSummary = (row: Row, t: (de: string, en: string) => string = (de) => de) =>
  (row.access || "inherit") === "inherit"
    ? t("Rechte wie Datenbank", "Same as database")
    : row.access === "private"
      ? t("Privater Eintrag", "Private record")
      : t("Schreibgeschützter Eintrag", "Read-only record");

// The panel; the button that opens it sits in the record's header.
export function RowAccess({
  row,
  members,
  groups,
  act,
}: {
  row: Row;
  members: MemberProfile[];
  groups: { id: string; name: string }[];
  act: Parameters<Hosts["databaseView"]["default"]>[0]["mutate"];
}) {
  const t = useT();
  const { busy, run } = useDatabaseAction();
  const [access, setAccess] = useState<RowAccessMode>(row.access || "inherit"),
    [grants, setGrants] = useState<Grant[]>(
      (row.grants || []).map((g) => ({
        ...(g.user_id ? { userId: g.user_id } : { groupId: g.group_id }),
        role: g.role,
      })),
    ),
    [saved, setSaved] = useState<{ access: RowAccessMode; grants: Grant[] } | null>(null);
  const key = (g: Grant) => (g.userId ? `u:${g.userId}` : `g:${g.groupId}`);
  const name = (g: Grant) =>
    g.userId
      ? members.find((m) => m.id === g.userId)?.name || t("Unbekannt", "Unknown")
      : t(`Gruppe ${groups.find((x) => x.id === g.groupId)?.name || "?"}`, `Group ${groups.find((x) => x.id === g.groupId)?.name || "?"}`);
  const candidates = [
    ...members
      .filter((m) => !grants.some((g) => g.userId === m.id))
      .map((m) => ({ value: `u:${m.id}`, label: m.name })),
    ...groups
      .filter((x) => !grants.some((g) => g.groupId === x.id))
      .map((x) => ({ value: `g:${x.id}`, label: t(`Gruppe ${x.name}`, `Group ${x.name}`) })),
  ];
  async function save() {
    setSaved(null);
    const result = await run(() => act({
      action: "row.access",
      rowId: row.id,
      access,
      grants: access === "inherit" ? [] : grants,
    }));
    if (result) setSaved({ access, grants });
  }
  return (
    <div className="row-access">
      {(
        <div
          className="row-access-panel display-grid gap-fixed-8 max-w-fixed-560 p-fixed-12"
          role="group"
          aria-label={t("Eintragsrechte", "Record permissions")}
        >
          <label>
            {t("Zugriff", "Access")}
            <Select
              value={access}
              disabled={busy}
              onChange={(e) => {
                const mode = rowAccessModes.find((item) => item === e.target.value);
                if (mode) setAccess(mode);
              }}
            >
              {rowAccessModes.map((mode) => (
                <option key={mode} value={mode}>
                  {t(rowAccessLabels[mode])}
                </option>
              ))}
            </Select>
          </label>
          {access !== "inherit" && (
            <>
              <p className="muted">
                {access === "private"
                  ? t("Nur Besitzer der Datenbank, wer den Eintrag angelegt hat und die Freigaben unten sehen ihn.", "Only the database's owners, whoever created the record and the shares below see it.")
                  : t("Alle mit Zugriff auf die Datenbank sehen den Eintrag; ändern dürfen ihn nur Besitzer, wer ihn angelegt hat und Freigaben mit „Bearbeiten“.", "Everyone with access to the database sees the record; only owners, whoever created it and shares with “Edit” may change it.")}{" "}
                {t("Freigaben gehen nie über die Rechte an der Datenbank hinaus.", "Shares never go beyond the permissions on the database.")}
              </p>
              {grants.map((g) => (
                <div className="row-access-grant flex flex-wrap items-center gap-fixed-8" key={key(g)}>
                  <span>{name(g)}</span>
                  <Select
                    aria-label={t(`Recht für ${name(g)}`, `Permission for ${name(g)}`)}
                    value={g.role}
                    disabled={busy}
                    onChange={(e) => {
                      const role = e.target.value;
                      if (role === "viewer" || role === "editor")
                        setGrants(grants.map((x) => key(x) === key(g) ? { ...x, role } : x));
                    }}
                  >
                    <option value="viewer">{t("Ansehen", "View||role")}</option>
                    <option value="editor">{t("Bearbeiten", "Edit")}</option>
                  </Select>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    aria-label={t(`Freigabe für ${name(g)} entfernen`, `Remove share for ${name(g)}`)}
                    onClick={() =>
                      setGrants(grants.filter((x) => key(x) !== key(g)))
                    }
                  >
                    {t("Entfernen", "Remove")}
                  </button>
                </div>
              ))}
              {candidates.length > 0 && (
                <Select
                  aria-label={t("Person oder Gruppe freigeben", "Share with a person or group")}
                  value=""
                  disabled={busy}
                  onChange={(e) => {
                    const [kind, value] = e.target.value.split(":");
                    if (value)
                      setGrants([
                        ...grants,
                        kind === "u"
                          ? { userId: value, role: "viewer" }
                          : { groupId: value, role: "viewer" },
                      ]);
                  }}
                >
                  <option value="">{t("Person oder Gruppe hinzufügen …", "Add person or group …")}</option>
                  {candidates.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              )}
            </>
          )}
          <div className="row-access-actions flex items-center gap-fixed-10">
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={save}
            >
              {t("Rechte speichern", "Save permissions")}
            </button>
            {saved?.access === access && saved.grants === grants && <span role="status">{t("Rechte gespeichert", "Permissions saved")}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

"use client";
// The space dialog's "Wer hat Zugriff" (#816): the groups and people with
// rights of their own in the space, with add, change and remove right
// there – the same commands and permissions as Settings → Gruppen &
// Rechte → Zugriff auf Bereiche (grant.set, workspace owners). Only who
// can see a private space gives rights on it (#473, space.access
// `canGrant`); removing stays open to every owner. Loaded with the dialog,
// for workspace owners only.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Crown, User, Users, X } from "@phosphor-icons/react";
import type { SpaceAccessInfo } from "@/lib/workspace-groups";
import { useT } from "./i18n";
import { Select } from "./select";
import { api } from "./ui";
import { GrantRoleOptions } from "./grant-roles";

type Role = "viewer" | "editor";

export default function SpaceAccess({ spaceId, spaceName, visibility, onError }: { spaceId: string; spaceName: string; visibility: "team" | "private"; onError: (message: string) => void }) {
  const t = useT();
  const [info, setInfo] = useState<SpaceAccessInfo | null>(null),
    [busy, setBusy] = useState(false),
    [adding, setAdding] = useState(""),
    [addRole, setAddRole] = useState<Role>("viewer");
  const load = useCallback(async () => setInfo(await api<SpaceAccessInfo>("/api/command", { action: "space.access", spaceId })), [spaceId]);
  useEffect(() => {
    load().catch((e) => onError((e as Error).message));
  }, [load, onError]);
  const set = async (target: { groupId?: string; userId?: string }, role: Role | "remove") => {
    setBusy(true);
    try {
      await api("/api/command", { action: "grant.set", resourceId: spaceId, ...target, role });
      await load();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const heading = (
    <h3 className="space-access-title" id={`space-access-${spaceId}`}>
      {t("Wer hat Zugriff", "Who has access")}
    </h3>
  );
  if (!info)
    return (
      <section className="space-access" aria-labelledby={`space-access-${spaceId}`} aria-busy="true">
        {heading}
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      </section>
    );
  const groups = info.groups.filter((g) => g.role);
  const openGroups = info.groups.filter((g) => !g.role);
  const row = (key: string, icon: ReactNode, name: string, detail: string, role: Role, target: { groupId?: string; userId?: string }) => (
    <li key={key} className="space-access-row">
      <span className="space-access-icon" aria-hidden>
        {icon}
      </span>
      <span className="space-access-name">
        {name}
        <small>{detail}</small>
      </span>
      <Select
        className="space-access-role"
        aria-label={t(`Rechte von ${name} in ${spaceName}`, `Permissions of ${name} in ${spaceName}`)}
        value={role}
        disabled={busy || !info.canGrant}
        onChange={(e) => void set(target, e.target.value as Role)}
      >
        <GrantRoleOptions none={false} />
      </Select>
      <button type="button" className="icon-button" disabled={busy} aria-label={t(`${name} entfernen`, `Remove ${name}`)} title={t("Entfernen", "Remove")} onClick={() => void set(target, "remove")}>
        <X aria-hidden />
      </button>
    </li>
  );
  return (
    <section className="space-access" aria-labelledby={`space-access-${spaceId}`}>
      {heading}
      <p className="muted space-access-note">
        {visibility === "private"
          ? t("Nur wer hier steht, sieht den Bereich.", "Only those listed here see the space.")
          : t("Alle Mitglieder sehen den Bereich. Gruppen und Personen hier bekommen die gewählten Rechte zusätzlich.", "All members see the space. Groups and people here get the chosen permissions on top.")}
        {!info.canGrant && ` ${t("Rechte vergibt nur, wer den Bereich selbst sehen darf – entfernen kannst du sie.", "Only someone who can see the space gives permissions – you can remove them.")}`}
      </p>
      <ul className="space-access-list" aria-label={t("Wer hat Zugriff", "Who has access")}>
        {info.owner && (
          <li className="space-access-row">
            <span className="space-access-icon" aria-hidden>
              <Crown />
            </span>
            <span className="space-access-name">
              {info.owner.name}
              <small>{t("Besitzer des Bereichs", "Owner of the space")}</small>
            </span>
          </li>
        )}
        {groups.map((g) => row(`g:${g.id}`, <Users />, g.name, g.members === 1 ? t("Gruppe · 1 Mitglied", "Group · 1 member") : t(`Gruppe · ${g.members} Mitglieder`, `Group · ${g.members} members`), g.role!, { groupId: g.id }))}
        {info.people.map((p) => row(`u:${p.id}`, <User />, p.name, p.email, p.role, { userId: p.id }))}
      </ul>
      {!groups.length && !info.people.length && <p className="muted space-access-empty">{t("Noch keine Gruppen oder Personen mit eigenen Rechten.", "No groups or people with permissions of their own yet.")}</p>}
      {info.canGrant && (openGroups.length > 0 || info.members.length > 0) && (
        <div className="space-access-add">
          <Select className="space-access-who" aria-label={t("Gruppe oder Person hinzufügen", "Add a group or person")} value={adding} disabled={busy} onChange={(e) => setAdding(e.target.value)}>
            <option value="">{t("Gruppe oder Person wählen …", "Choose a group or person …")}</option>
            {openGroups.length > 0 && (
              <optgroup label={t("Gruppen", "Groups")}>
                {openGroups.map((g) => (
                  <option key={g.id} value={`g:${g.id}`}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
            )}
            {info.members.length > 0 && (
              <optgroup label={t("Personen", "People")}>
                {info.members.map((m) => (
                  <option key={m.id} value={`u:${m.id}`}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
          <Select className="space-access-role" aria-label={t("Rechte der Hinzugefügten", "Permissions of the one added")} value={addRole} disabled={busy} onChange={(e) => setAddRole(e.target.value as Role)}>
            <GrantRoleOptions none={false} />
          </Select>
          <button
            type="button"
            className="button"
            disabled={busy || !adding}
            onClick={async () => {
              const [kind, target] = [adding.slice(0, 1), adding.slice(2)];
              if (await set(kind === "g" ? { groupId: target } : { userId: target }, addRole)) setAdding("");
            }}
          >
            {t("Hinzufügen", "Add")}
          </button>
        </div>
      )}
    </section>
  );
}

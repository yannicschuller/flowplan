"use client";
// Settings → Gruppen & Rechte → a group: rename and delete it (#816,
// modules/workspaces/workspace-groups.ts). Before deleting, a dialog lists where the
// group is used (group.usage) and asks to confirm. Loaded when the group's
// dialog opens.
import { useState } from "react";
import { z } from "zod";
import { PencilSimple, Trash } from "@phosphor-icons/react";
import type { GroupUsage } from "@/modules/workspaces/workspace-groups";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { CONTROL } from "@/modules/ui/ui/form-primitives";
import { settingsHandler, useUserSettings } from "../user-context";

// Group permissions (#1318, modules/flowlets/flowlets.ts): what members of the group
// may do beyond their role – for now "Flowlets erstellen".
const rightsOf = (raw: string | undefined) => {
  try {
    const list = JSON.parse(raw || "[]");
    return Array.isArray(list) ? list.filter((r): r is string => typeof r === "string") : [];
  } catch {
    return [];
  }
};

export default function GroupEdit({ group, onDeleted }: { group: { id: string; name: string; rights?: string }; onDeleted: () => void }) {
  const t = useT();
  const { boot, mutate, reload, onError } = useUserSettings();
  const [name, setName] = useState(group.name),
    [busy, setBusy] = useState(false),
    [usage, setUsage] = useState<GroupUsage | null>(null);
  const changed = !!name.trim() && name.trim() !== group.name;
  const [rights, setRights] = useState(() => rightsOf(group.rights));
  const run = settingsHandler(async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }, onError);
  const role = (r: string) => (r === "editor" ? t("Bearbeiten", "Edit") : t("Ansehen", "View||role"));
  const items: string[] = [];
  if (usage) {
    const u = usage;
    if (u.group.members) items.push(u.group.members === 1 ? t("1 Mitglied", "1 member") : t(`${u.group.members} Mitglieder`, `${u.group.members} members`));
    if (u.spaces.length)
      items.push(`${t("Zugriff auf Bereiche", "Access to spaces")}: ${u.spaces.map((s) => `${s.name ?? t("Privater Bereich", "Private space")} (${role(s.role)})`).join(", ")}`);
    if (u.pages.length)
      items.push(`${t("Freigaben von Seiten und Datenbanken", "Shares of pages and databases")}: ${u.pages.map((p) => `${p.title ?? t("Private Seite", "Private page")} (${role(p.role)})`).join(", ")}`);
    if (u.records) items.push(u.records === 1 ? t("Rechte auf 1 Eintrag", "Permissions on 1 record") : t(`Rechte auf ${u.records} Einträge`, `Permissions on ${u.records} records`));
    if (u.fields)
      items.push(
        u.fields === 1
          ? t("Sichtbarkeit von Eigenschaften in 1 Datenbank – danach nur noch für die Besitzer", "Property visibility in 1 database – afterwards for its owners only")
          : t(`Sichtbarkeit von Eigenschaften in ${u.fields} Datenbanken – danach nur noch für die Besitzer`, `Property visibility in ${u.fields} databases – afterwards for their owners only`),
      );
    if (u.sso.length) items.push(`${t("SSO-Gruppen-Zuordnungen", "SSO group mappings")}: ${u.sso.map((s) => (s.scim ? `${s.ssoGroup} (SCIM)` : s.ssoGroup)).join(", ")}`);
    if (u.aiQuota || u.aiModel) items.push(t("KI-Regeln der Instanz (Kontingent oder Modell)", "The instance's AI rules (quota or model)"));
    if (u.limits) items.push(t("Grenzen der Instanz für die Gruppe", "The instance's limits for the group"));
  }
  return (
    <div className="group-edit">
      <form
        className="group-edit-rename"
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed) return;
          run(async () => {
            const result = await mutate({ workspaceId: boot.workspace.id, action: "group.rename", groupId: group.id, name: name.trim() });
            await reload();
            showToast({
              text: z.util.isObject(result) && result.limitsFile
                ? t("Gruppe umbenannt. Eine exportierte Grenzen-Datei nennt sie noch beim alten Namen – exportiere sie neu.", "Group renamed. An exported limits file still names it by its old name – export it again.")
                : t("Gruppe umbenannt.", "Group renamed."),
            });
          });
        }}
      >
        <label htmlFor={`group-name-${group.id}`}>{t("Name der Gruppe", "Group name")}</label>
        <div className="group-edit-row flex flex-wrap items-center gap-fixed-8">
          <input id={`group-name-${group.id}`} className={CONTROL.md} required maxLength={200} value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
          <button className="button" disabled={busy || !changed}>
            <PencilSimple aria-hidden />
            {t("Umbenennen", "Rename")}
          </button>
          <button
            type="button"
            className="button danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                setUsage(await api<GroupUsage>("/api/command", { action: "group.usage", groupId: group.id }));
              })
            }
          >
            <Trash aria-hidden />
            {t("Gruppe löschen …", "Delete group …")}
          </button>
        </div>
      </form>
      <fieldset className="group-edit-rights">
        <legend>{t("Rechte der Gruppe", "Group permissions")}</legend>
        <label className="ws-check">
          <input
            type="checkbox"
            disabled={busy}
            checked={rights.includes("flowlets.create")}
            onChange={(e) => {
              const next = e.target.checked ? [...rights, "flowlets.create"] : rights.filter((r) => r !== "flowlets.create");
              void run(async () => {
                await mutate({ workspaceId: boot.workspace.id, action: "group.rights", groupId: group.id, rights: next });
                setRights(next);
                await reload();
              });
            }}
          />
          <span>{t("Flowlets erstellen", "Create Flowlets")}</span>
        </label>
        <small className="muted">{t("Mitglieder der Gruppe dürfen Flowlets hochladen und ihre eigenen verwalten.", "Members of the group may upload Flowlets and manage their own.")}</small>
      </fieldset>
      <Modal sheet open={!!usage} onClose={() => !busy && setUsage(null)} title={t(`Gruppe „${group.name}“ löschen?`, `Delete group “${group.name}”?`)}>
        <p>
          {t(
            "Was die Gruppe gewährt hat, fällt weg. Personen behalten den Zugriff, den sie auf anderem Weg haben – eigene Freigaben, andere Gruppen oder einen Bereich für das ganze Team.",
            "What the group granted goes. People keep the access they have in other ways – their own shares, other groups or a space for the whole team.",
          )}
        </p>
        {items.length ? (
          <>
            <p className="group-edit-used m-[theme(--spacing-fixed-12)_0_theme(--spacing-fixed-6)] [font-weight:600]">{t("Die Gruppe wird hier verwendet:", "The group is used here:")}</p>
            <ul className="group-edit-usage m-[0_0_theme(--spacing-fixed-12)] pl-fixed-20 wrap-anywhere" aria-label={t("Verwendung der Gruppe", "Where the group is used")}>
              {items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">{t("Die Gruppe wird nirgends verwendet.", "The group is not used anywhere.")}</p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={() => setUsage(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            type="button"
            className="button danger-solid"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await mutate({ workspaceId: boot.workspace.id, action: "group.delete", groupId: group.id, confirmName: group.name });
                setUsage(null);
                onDeleted();
                await reload();
                showToast({ text: t(`Gruppe „${group.name}“ gelöscht.`, `Group “${group.name}” deleted.`) });
              })
            }
          >
            {t("Gruppe löschen", "Delete group")}
          </button>
        </div>
      </Modal>
    </div>
  );
}

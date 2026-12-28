"use client";
// Settings → Arbeitsbereich → Import & Export → "Slack-Export importieren"
// (#951, modules/chat/chat-slack-import.ts), for the workspace's owners while chat is
// on: the ZIP goes up (POST /api/import/slack, the raw file), the preview
// lists the conversations and Slack's people with the member each matched
// by e-mail – changeable here, or "Ohne Konto" (shown as "Name (Slack)") –,
// then the import runs as a background job with its progress and a summary.
import { useState } from "react";
import { z } from "zod";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { UploadSimple } from "@phosphor-icons/react";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { serverMessage } from "@/modules/i18n/server-message";
import type { SlackImportSummary, SlackPreview } from "@/modules/chat/chat-slack-import";
import { useT } from "@/modules/i18n/ui/i18n";
import { importClientFailure, importMessage } from "@/modules/import-export/ui/action-error";
import { waitForJob } from "@/modules/files/ui/import-client";
import { api, ApiError, needsConnection } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL } from "@/modules/ui/ui/form-primitives";
import { settingsError, useUserSettings } from "../user-context";

const NONE = "";
type Step =
  | { kind: "idle" }
  | { kind: "upload"; share: number | null }
  | { kind: "preview"; upload: string; preview: SlackPreview }
  | { kind: "running"; share: number | null }
  | { kind: "done"; summary: SlackImportSummary }
  | { kind: "error"; text: string };

const uploadPreview = z.object({
  upload: z.string().min(1),
  users: z.array(z.object({ id: z.string(), name: z.string(), bot: z.boolean(), deleted: z.boolean(), email: z.boolean(), match: z.string().nullable() })),
  conversations: z.array(z.object({
    id: z.string(), name: z.string(), kind: z.enum(["public", "private", "dm", "mpim"]),
    members: z.array(z.string()), days: z.number(), archived: z.boolean(),
  })),
});
const importSummary = z.object({
  conversations: z.object({ created: z.number(), existing: z.number(), skipped: z.number() }),
  messages: z.number(), replies: z.number(), reactions: z.number(), files: z.number(), again: z.number(),
  skipped: z.object({ messages: z.number(), reactions: z.number(), retention: z.number() }),
});
const uploadFailure = z.object({ error: z.string() });

function sendZip(workspaceId: string, file: File, onShare: (share: number | null) => void) {
  return new Promise<{ upload: string } & SlackPreview>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/import/slack?${new URLSearchParams({ workspaceId, name: file.name.slice(0, 300) })}`);
    request.setRequestHeader("Content-Type", "application/zip");
    request.responseType = "json";
    request.upload.onprogress = (e) => e.lengthComputable && onShare(e.loaded >= e.total ? null : e.loaded / e.total);
    request.upload.onload = () => onShare(null);
    request.onload = () => {
      const data = request.response;
      if (request.status >= 200 && request.status < 300 && data?.upload) {
        const preview = uploadPreview.safeParse(data);
        if (preview.success) resolve(preview.data);
        else reject(preview.error);
      } else reject(new ApiError(serverMessage(uploadFailure.safeParse(data).data?.error) || "", request.status));
    };
    request.onerror = () => reject(new ApiError("network", 0));
    request.send(file);
  });
}

export function SlackImportRow() {
  const t = useT();
  const { boot, owner, onRefresh, onError } = useUserSettings();
  const chatOn = moduleShownIn(useHiddenModules(), "chat");
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [spaceId, setSpaceId] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<Record<string, string>>({});
  const aliveRef = useLiveRef(true);
  if (!owner || !chatOn) return null;
  const workspaceId = boot.workspace.id;
  const members = boot.members.filter((m) => !m.guest);
  const target = spaceId || boot.spaces[0]?.id || "";
  const busy = step.kind === "upload" || step.kind === "running";

  const fail = (cause: unknown) => {
    if (aliveRef.current) setStep({ kind: "error", text: cause instanceof ApiError ? (cause.status === 0 ? t("Die Verbindung ist abgebrochen.", "The connection was lost.") : settingsError(cause)) : importMessage(cause, null) });
  };
  const choose = async (file: File) => {
    if (needsConnection()) return;
    setStep({ kind: "upload", share: 0 });
    const { upload, ...preview } = await sendZip(workspaceId, file, (share) => aliveRef.current && setStep({ kind: "upload", share }));
    if (!aliveRef.current) return;
    setChosen(new Set(preview.conversations.map((c) => c.id)));
    setPeople(Object.fromEntries(preview.users.map((u) => [u.id, u.match ?? NONE])));
    setStep({ kind: "preview", upload, preview });
  };
  const discard = (upload: string) => {
    api("/api/import/slack", { action: "discard", upload }).catch((cause) => {
      if (aliveRef.current) onError(settingsError(cause));
    });
    setStep({ kind: "idle" });
  };
  const start = async (upload: string, preview: SlackPreview) => {
    setStep({ kind: "running", share: null });
    const users = Object.fromEntries(preview.users.map((u) => [u.id, people[u.id] || null]));
    const { job } = await api<{ job: string }>("/api/import/slack", {
      action: "import",
      upload,
      workspaceId,
      spaceId: target,
      users,
      conversations: preview.conversations.filter((c) => chosen.has(c.id)).map((c) => c.id),
    });
    // Asks on when an answer does not come (#1819), like the other imports.
    const result = await waitForJob(job, (share) => aliveRef.current && setStep({ kind: "running", share }), () => !aliveRef.current).catch(importClientFailure);
    if (!aliveRef.current || !result) return;
    setStep({ kind: "done", summary: importSummary.parse(result) });
    await onRefresh().catch((cause) => onError(settingsError(cause)));
  };

  const kindLabel = (kind: SlackPreview["conversations"][number]["kind"]) =>
    kind === "public" ? t("Kanal", "Channel") : kind === "private" ? t("Privater Kanal", "Private channel") : kind === "dm" ? t("Direktnachricht", "Direct message") : t("Gruppennachricht", "Group message");
  const nameOf = (preview: SlackPreview, slackId: string) => preview.users.find((u) => u.id === slackId)?.name ?? slackId;

  return (
    <SettingRow
      anchor="slack"
      wide={step.kind === "preview"}
      label={t("Slack-Export importieren", "Import a Slack export")}
      description={t(
        "Der ZIP-Export eines Slack-Workspaces wird zum Chat: Kanäle werden Kanäle im gewählten Bereich, private Kanäle private Kanäle, Direkt- und Gruppennachrichten Direktnachrichten, wenn alle Beteiligten zugeordnet sind. Personen werden über ihre E-Mail-Adresse Mitgliedern zugeordnet; wer kein Konto hat, erscheint als „Name (Slack)“. Threads, Reaktionen, Zeiten und Formatierung bleiben, Dateien kommen als Links. Ein zweiter Import bringt nur Neues. Nur für Eigentümer des Arbeitsbereichs, höchstens 500 MB (vom Betreiber einstellbar).",
        "A Slack workspace's ZIP export becomes chat: channels become channels in the chosen space, private channels private channels, direct and group messages direct messages when everyone in them is matched. People are matched to members by e-mail address; whoever has no account shows as “Name (Slack)”. Threads, reactions, times and formatting are kept, files come as links. A second import brings in only what is new. Workspace owners only, at most 500 MB (adjustable by the operator).",
      )}
    >
      <div className="ws-stack display-grid gap-fixed-6 slack-import">
        {(step.kind === "idle" || step.kind === "error" || step.kind === "done") && (
          <label className={`button file-label ws-file${busy ? " disabled" : ""}`}>
            <UploadSimple aria-hidden />
            {t("ZIP auswählen", "Choose ZIP")}
            <input
              type="file"
              accept=".zip,application/zip"
              hidden
              aria-label={t("Slack-Export auswählen", "Choose Slack export")}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (file) choose(file).catch(fail);
              }}
            />
          </label>
        )}
        {(step.kind === "upload" || step.kind === "running") && (
          <div className="import-sources-progress flex items-center gap-fixed-10 text-muted-foreground" role="status">
            <progress max={1} value={step.share ?? undefined} />
            <span>
              {step.kind === "upload"
                ? step.share === null
                  ? t("Wird geprüft …", "Checking …")
                  : t(`Hochladen … ${Math.round(step.share * 100)} %`, `Uploading … ${Math.round(step.share * 100)} %`)
                : t("Import läuft …", "Importing …")}
            </span>
          </div>
        )}
        {step.kind === "preview" && (
          <>
            <label className="slack-import-field display-grid gap-fixed-4">
              <span>{t("Zielbereich", "Target space")}</span>
              <Select className={CONTROL.md} value={target} onChange={(e) => setSpaceId(e.target.value)}>
                {boot.spaces.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name}
                  </option>
                ))}
              </Select>
            </label>
            <fieldset className="slack-import-list display-grid gap-fixed-4 max-h-fixed-320 overflow-auto m-[0] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)]">
              <legend>{t(`Unterhaltungen (${step.preview.conversations.length})`, `Conversations (${step.preview.conversations.length})`)}</legend>
              {step.preview.conversations.map((c) => (
                <label key={c.id} className="chat-check items-start">
                  <input
                    type="checkbox"
                    checked={chosen.has(c.id)}
                    onChange={(e) => {
                      const next = new Set(chosen);
                      if (e.target.checked) next.add(c.id);
                      else next.delete(c.id);
                      setChosen(next);
                    }}
                  />
                  <span>
                    {c.kind === "public" || c.kind === "private" ? `#${c.name}` : c.members.map((m) => nameOf(step.preview, m)).join(", ")}
                    <small className="muted">
                      {kindLabel(c.kind)} · {t(`${c.days} Tage mit Nachrichten`, `${c.days} days with messages`)}
                      {c.archived ? ` · ${t("archiviert", "archived")}` : ""}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
            <details className="slack-import-list display-grid gap-fixed-4 max-h-fixed-320 overflow-auto m-[0] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)]">
              <summary>
                {t(
                  `Personen zuordnen (${step.preview.users.filter((u) => people[u.id]).length} von ${step.preview.users.length} zugeordnet)`,
                  `Match people (${step.preview.users.filter((u) => people[u.id]).length} of ${step.preview.users.length} matched)`,
                )}
              </summary>
              <table className="slack-import-people w-full border-collapse">
                <tbody>
                  {step.preview.users.map((u) => (
                    <tr key={u.id}>
                      <th scope="row">
                        {u.name}
                        {u.bot ? <small className="muted"> · {t("Bot", "Bot")}</small> : null}
                      </th>
                      <td>
                        <Select className={CONTROL.md} aria-label={t(`${u.name} zuordnen`, `Match ${u.name}`)} value={people[u.id] ?? NONE} onChange={(e) => setPeople({ ...people, [u.id]: e.target.value })}>
                          <option value={NONE}>{t("Ohne Konto – „Name (Slack)“", "No account – “Name (Slack)”")}</option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
            <div className="ws-buttons flex flex-wrap gap-fixed-8">
              <button type="button" className="button primary" disabled={!chosen.size || !target} onClick={() => { start(step.upload, step.preview).catch(fail); }}>
                {t("Importieren", "Import")}
              </button>
              <button type="button" className="button" onClick={() => discard(step.upload)}>
                {t("Verwerfen", "Discard")}
              </button>
            </div>
          </>
        )}
        <p role="status" className={`ws-result${step.kind === "error" ? " error" : ""}`} hidden={step.kind !== "done" && step.kind !== "error"}>
          {step.kind === "error" && step.text}
          {step.kind === "done" &&
            t(
              `${step.summary.conversations.created} Unterhaltungen erstellt, ${step.summary.conversations.existing} ergänzt; ${step.summary.messages} Nachrichten, ${step.summary.replies} Antworten, ${step.summary.reactions} Reaktionen und ${step.summary.files} Dateien importiert. Übersprungen: ${step.summary.conversations.skipped} Unterhaltungen, ${step.summary.skipped.messages + step.summary.skipped.retention} Nachrichten, ${step.summary.skipped.reactions} Reaktionen; ${step.summary.again} waren schon da.`,
              `${step.summary.conversations.created} conversations created, ${step.summary.conversations.existing} added to; ${step.summary.messages} messages, ${step.summary.replies} replies, ${step.summary.reactions} reactions and ${step.summary.files} files imported. Skipped: ${step.summary.conversations.skipped} conversations, ${step.summary.skipped.messages + step.summary.skipped.retention} messages, ${step.summary.skipped.reactions} reactions; ${step.summary.again} were there already.`,
            )}
        </p>
      </div>
    </SettingRow>
  );
}

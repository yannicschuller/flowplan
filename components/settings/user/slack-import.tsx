"use client";
// Settings → Arbeitsbereich → Import & Export → "Slack-Export importieren"
// (#951, lib/chat-slack-import.ts), for the workspace's owners while chat is
// on: the ZIP goes up (POST /api/import/slack, the raw file), the preview
// lists the conversations and Slack's people with the member each matched
// by e-mail – changeable here, or "Ohne Konto" (shown as "Name (Slack)") –,
// then the import runs as a background job with its progress and a summary.
import { useEffect, useRef, useState } from "react";
import { UploadSimple } from "@phosphor-icons/react";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { serverMessage } from "@/lib/server-message";
import type { SlackImportSummary, SlackPreview } from "@/lib/chat-slack-import";
import { useT } from "../../i18n";
import { api, needsConnection } from "../../ui";
import { Select } from "../../select";
import { CONTROL, SettingRow } from "../../settings-ui";
import { useUserSettings } from "../user-context";

const NONE = "";
type Step =
  | { kind: "idle" }
  | { kind: "upload"; share: number | null }
  | { kind: "preview"; upload: string; preview: SlackPreview }
  | { kind: "running"; share: number | null }
  | { kind: "done"; summary: SlackImportSummary }
  | { kind: "error"; text: string };

function sendZip(workspaceId: string, file: File, onShare: (share: number | null) => void) {
  return new Promise<{ upload: string } & SlackPreview>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/import/slack?${new URLSearchParams({ workspaceId, name: file.name.slice(0, 300) })}`);
    request.setRequestHeader("Content-Type", "application/zip");
    request.responseType = "json";
    request.upload.onprogress = (e) => e.lengthComputable && onShare(e.loaded >= e.total ? null : e.loaded / e.total);
    request.upload.onload = () => onShare(null);
    request.onload = () => {
      const data = request.response as ({ upload: string; error?: string } & SlackPreview) | null;
      if (request.status >= 200 && request.status < 300 && data?.upload) resolve(data);
      else reject(new Error(serverMessage(data?.error) || String(request.status)));
    };
    request.onerror = () => reject(new Error("network"));
    request.send(file);
  });
}

export function SlackImportRow() {
  const t = useT();
  const { boot, owner, onRefresh } = useUserSettings();
  const chatOn = moduleShownIn(useHiddenModules(), "chat");
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [spaceId, setSpaceId] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<Record<string, string>>({});
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  if (!owner || !chatOn) return null;
  const workspaceId = boot.workspace.id;
  const members = boot.members.filter((m) => !m.guest);
  const target = spaceId || boot.spaces[0]?.id || "";
  const busy = step.kind === "upload" || step.kind === "running";

  const choose = async (file: File) => {
    if (needsConnection()) return;
    setStep({ kind: "upload", share: 0 });
    try {
      const { upload, ...preview } = await sendZip(workspaceId, file, (share) => alive.current && setStep({ kind: "upload", share }));
      if (!alive.current) return;
      setChosen(new Set(preview.conversations.map((c) => c.id)));
      setPeople(Object.fromEntries(preview.users.map((u) => [u.id, u.match ?? NONE])));
      setStep({ kind: "preview", upload, preview });
    } catch (e) {
      if (alive.current) setStep({ kind: "error", text: (e as Error).message === "network" ? t("Die Verbindung ist abgebrochen.", "The connection was lost.") : (e as Error).message });
    }
  };
  const discard = (upload: string) => {
    void api("/api/import/slack", { action: "discard", upload }).catch(() => {});
    setStep({ kind: "idle" });
  };
  const start = async (upload: string, preview: SlackPreview) => {
    setStep({ kind: "running", share: null });
    try {
      const users = Object.fromEntries(preview.users.map((u) => [u.id, people[u.id] || null]));
      const { job } = await api<{ job: string }>("/api/import/slack", {
        action: "import",
        upload,
        workspaceId,
        spaceId: target,
        users,
        conversations: preview.conversations.filter((c) => chosen.has(c.id)).map((c) => c.id),
      });
      for (;;) {
        await new Promise((done) => setTimeout(done, 1000));
        if (!alive.current) return;
        const state = await api<{ status: string; progress?: number | null; result?: SlackImportSummary; error?: string }>(`/api/import/source/job?id=${job}`);
        if (state.status === "running") setStep({ kind: "running", share: state.progress ?? null });
        else if (state.status === "done" && state.result) {
          setStep({ kind: "done", summary: state.result });
          await onRefresh();
          return;
        } else throw new Error(serverMessage(state.error) || t("Import fehlgeschlagen.", "Import failed."));
      }
    } catch (e) {
      if (alive.current) setStep({ kind: "error", text: (e as Error).message });
    }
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
      <div className="ws-stack slack-import">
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
                if (file) void choose(file);
              }}
            />
          </label>
        )}
        {(step.kind === "upload" || step.kind === "running") && (
          <div className="import-sources-progress" role="status">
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
            <label className="slack-import-field">
              <span>{t("Zielbereich", "Target space")}</span>
              <Select className={CONTROL.md} value={target} onChange={(e) => setSpaceId(e.target.value)}>
                {boot.spaces.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name}
                  </option>
                ))}
              </Select>
            </label>
            <fieldset className="slack-import-list">
              <legend>{t(`Unterhaltungen (${step.preview.conversations.length})`, `Conversations (${step.preview.conversations.length})`)}</legend>
              {step.preview.conversations.map((c) => (
                <label key={c.id} className="chat-check">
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
            <details className="slack-import-list">
              <summary>
                {t(
                  `Personen zuordnen (${step.preview.users.filter((u) => people[u.id]).length} von ${step.preview.users.length} zugeordnet)`,
                  `Match people (${step.preview.users.filter((u) => people[u.id]).length} of ${step.preview.users.length} matched)`,
                )}
              </summary>
              <table className="slack-import-people">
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
            <div className="ws-buttons">
              <button type="button" className="button primary" disabled={!chosen.size || !target} onClick={() => void start(step.upload, step.preview)}>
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
              `${step.summary.conversations.created} Unterhaltungen angelegt, ${step.summary.conversations.existing} ergänzt; ${step.summary.messages} Nachrichten, ${step.summary.replies} Antworten, ${step.summary.reactions} Reaktionen und ${step.summary.files} Dateien importiert. Übersprungen: ${step.summary.conversations.skipped} Unterhaltungen, ${step.summary.skipped.messages + step.summary.skipped.retention} Nachrichten, ${step.summary.skipped.reactions} Reaktionen; ${step.summary.again} waren schon da.`,
              `${step.summary.conversations.created} conversations created, ${step.summary.conversations.existing} added to; ${step.summary.messages} messages, ${step.summary.replies} replies, ${step.summary.reactions} reactions and ${step.summary.files} files imported. Skipped: ${step.summary.conversations.skipped} conversations, ${step.summary.skipped.messages + step.summary.skipped.retention} messages, ${step.summary.skipped.reactions} reactions; ${step.summary.again} were there already.`,
            )}
        </p>
      </div>
    </SettingRow>
  );
}

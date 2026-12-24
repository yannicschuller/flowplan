"use client";
// Settings → Webhooks (modules/notifications/webhooks.ts): addresses that receive events as
// signed JSON or as chat messages for Slack, Matrix, Microsoft Teams or
// Discord, with message templates, a live preview, a daily digest of due
// records and a test message. The section lists the webhooks; each one has
// its own page (#settings/webhooks/<id>, a new one #settings/webhooks/new).
import { DatePart } from "@/modules/ui/ui/date-part";
import { displayDateTime } from "@/modules/shared/display-date";
import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Copy, PaperPlaneTilt, PencilSimple, Plus, WebhooksLogo } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api, ApiError, friendlyError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { Select } from "@/modules/ui/ui/select";
import { DangerZone, SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, EmptyState, StatusBadge, Switch } from "@/modules/ui/ui/form-primitives";
import { cn } from "@/modules/ui/cn";

// The list and one webhook's page (Tailwind, unit U4+). `webhook-actions`,
// `webhook-editor-head` and `webhook-editor-actions` stay for the rule they
// share with other settings (a.button, app/globals.css). At 700px and below
// (settings-narrow) the buttons take a row of their own; below 860px
// (webhook-touch) the address is a 44px touch target.
const URL_LINK = "text-foreground text-md-plus font-[550] no-underline wrap-anywhere hover:text-primary hover:underline webhook-touch:flex webhook-touch:items-center webhook-touch:min-h-11";
const SMALL = "text-muted-foreground text-sm-plus wrap-anywhere";
const WIDE_NARROW = "settings-narrow:flex-[1_1_100%]";
const BAR_NARROW = "settings-narrow:flex-[1_1_8.75rem]";
const PREVIEW_CARD = "display-grid gap-1.5 px-3 py-2.5 border-l-3 border-l-primary rounded-[0.375rem] bg-hover text-md wrap-anywhere [&_blockquote]:m-0 [&_blockquote]:pl-2 [&_blockquote]:border-l-2 [&_blockquote]:border-l-border [&_blockquote]:text-secondary-text [&_ul]:m-0 [&_ul]:pl-4.5";
import { FreshSecret } from "@/modules/settings-kit/ui/fresh-secret";
import { tr } from "@/modules/i18n/locale-tag";
import { isLocale, LANGUAGES, LOCALES, type Locale } from "@/modules/i18n/i18n";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import {
  chatFormats,
  defaultTemplate,
  eventLabel,
  messageMarkdown,
  noticeEvents,
  placeholders,
  renderPayload,
  sampleNotice,
  SLACK_POST_MESSAGE,
  TEMPLATE_MAX,
  toMatrixHtml,
  type ChatFormat,
  type HookConfig,
  type NoticeEvent,
  type Templates,
} from "@/modules/notifications/notification-templates";

type Hook = {
  id: string;
  url: string;
  events: NoticeEvent[];
  page_id: string | null;
  created_at: number;
  format: ChatFormat;
  templates: Templates;
  config: HookConfig;
  credentials: { token: boolean; signingSecret: boolean };
  repliesUrl: string | null;
  last: { status: number | null; error: string | null; delivered_at: number | null } | null;
  lastError: { error: string; at: number } | null;
};
type Page = { id: string; title: string; kind: string };
const when = (ms: number | null) =>
  ms ? displayDateTime(new Date(ms)) : tr("nie", "never");
const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin";
  } catch {
    return "Europe/Berlin";
  }
};
const formatName = (format: ChatFormat) =>
  ({ json: "JSON", slack: "Slack", matrix: "Matrix", teams: "Microsoft Teams", discord: "Discord" })[format];
// The address of the list and of one webhook's page.
export const webhookHash = (anchor?: string) => settingsHash({ area: "settings", section: "webhooks", anchor });

type Draft = {
  url: string;
  events: NoticeEvent[];
  pageId: string;
  format: ChatFormat;
  templates: Templates;
  language: Locale;
  digestTime: string;
  timeZone: string;
  matrixRoom: string;
  slackChannel: string;
  // Released for the "Chat message" node of workflows (#168).
  workflows: boolean;
  token: string;
  signingSecret: string;
  dropCredentials: boolean;
};
const emptyDraft = (language: Locale): Draft => ({
  url: "",
  events: ["row.created"],
  pageId: "",
  format: "json",
  templates: {},
  language,
  digestTime: "08:00",
  timeZone: localZone(),
  matrixRoom: "",
  slackChannel: "",
  workflows: false,
  token: "",
  signingSecret: "",
  dropCredentials: false,
});
const draftOf = (hook: Hook): Draft => ({
  url: hook.url,
  events: hook.events,
  pageId: hook.page_id || "",
  format: hook.format,
  templates: hook.templates,
  language: hook.config.language,
  digestTime: hook.config.digestTime,
  timeZone: hook.config.timeZone,
  matrixRoom: hook.config.matrixRoom || "",
  slackChannel: hook.config.slackChannel || "",
  workflows: hook.config.workflows === true,
  token: "",
  signingSecret: "",
  dropCredentials: false,
});

// The state of the last delivery as a badge.
function deliveryFailure(status: number | null) {
  return Number.isInteger(status) && status && status >= 100 && status < 600 ? `HTTP ${status}` : friendlyError(null);
}

function Delivery({ hook }: { hook: Hook }) {
  const t = useT();
  if (!hook.last) return <StatusBadge tone="off">{t("Noch nichts gesendet", "Nothing sent yet")}</StatusBadge>;
  if (hook.last.delivered_at) return <StatusBadge tone="ok">{t(`Zugestellt ${when(hook.last.delivered_at)}`, `Delivered ${when(hook.last.delivered_at)}`)}</StatusBadge>;
  return <StatusBadge tone="error">{t(`Fehler: ${deliveryFailure(hook.last.status)}`, `Error: ${deliveryFailure(hook.last.status)}`)}</StatusBadge>;
}

type WebhookProps = {
  workspaceId: string;
  pages: Page[];
  onError: (message: string) => void;
  view: string | null;
};

export function WebhookSettings(props: WebhookProps) {
  return <WorkspaceWebhooks key={props.workspaceId} {...props} />;
}

type CreatedWebhook = { id: string; secret: string };
type RunAction = (action: () => Promise<void>) => Promise<void>;

function WorkspaceWebhooks({ workspaceId, pages, onError, view }: WebhookProps) {
  const t = useT();
  const locale = useLocale();
  const [hooks, setHooks] = useState<Hook[] | null>(null);
  const [stale, setStale] = useState(false);
  const [tests, setTests] = useState<Record<string, string>>({});
  const [secrets, setSecrets] = useState<CreatedWebhook[]>([]);
  const activeViewRef = useLiveRef(view ?? "");
  const [previousView, setPreviousView] = useState(view);
  if (previousView !== view) {
    setPreviousView(view);
    if (stale) setHooks(null);
    if (!previousView && view) setSecrets([]);
  }
  const [reload, setReload] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<"idle" | "running" | "denied">("idle");
  const load = useCallback((signal: AbortSignal) =>
    api<{ webhooks: Hook[] }>(`/api/webhooks?workspace=${encodeURIComponent(workspaceId)}`, undefined, {}, signal), [workspaceId]);
  useAbortableTask(load, {
    reload,
    onSuccess(result) {
      setHooks(result.webhooks);
      setStale(false);
    },
    onError(error) {
      if (error instanceof ApiError && (error.status === 403 || error.status === 401)) {
        if (pending.current === "running") pending.current = "denied";
        setSecrets([]);
        setHooks(null);
        setTests({});
      }
      setFailed(true);
      onError(friendlyError(null));
    },
  });
  const refresh = () => {
    setFailed(false);
    setReload((n) => n + 1);
  };
  const checkAccess = (error: ApiError) => {
    if (error.status === 403 || error.status === 401) setSecrets([]);
    if (error.status === 403 || error.status === 404) refresh();
  };
  const retry = failed && (
    <p role="alert">
      {t("Konnte nicht geladen werden. Bitte noch einmal versuchen.", "Could not load. Please try again.")}{" "}
      <button type="button" className="button" onClick={refresh}>{t("Erneut versuchen", "Try again")}</button>
    </p>
  );
  const run: RunAction = async (action) => {
    if (pending.current !== "idle") return;
    pending.current = "running";
    setBusy(true);
    const work = async () => {
      await action();
    };
    await work().finally(() => {
      pending.current = "idle";
      setBusy(false);
    });
  };
  const sendTest = (hook: Hook) => run(async () => {
    setTests((s) => ({ ...s, [hook.id]: t("Wird gesendet …", "Sending …") }));
    try {
      const r = await api<{ ok: boolean; status: number | null }>("/api/webhooks/test", { workspaceId, id: hook.id });
      const result = r.ok && Number.isInteger(r.status)
        ? t(`Testnachricht zugestellt (HTTP ${r.status}).`, `Test message delivered (HTTP ${r.status}).`)
        : t(`Fehler: ${deliveryFailure(r.status)}`, `Error: ${deliveryFailure(r.status)}`);
      setTests((s) => ({ ...s, [hook.id]: result }));
      refresh();
    } catch (error) {
      if (error instanceof ApiError) checkAccess(error);
      setTests((s) => ({ ...s, [hook.id]: friendlyError(null) }));
    }
  });

  if (view) {
    if (!hooks && failed) return retry;
    if (!hooks)
      return (
        <p className="settings-loading" role="status">
          {t("Wird geladen …", "Loading …")}
        </p>
      );
    const hook = view === "new" ? null : hooks.find((h) => h.id === view);
    if (hook === undefined)
      return (
        <EmptyState icon={<WebhooksLogo size={20} />} title={t("Diesen Webhook gibt es nicht mehr", "This webhook no longer exists")} action={<a className="button" href={webhookHash()}>{t("Alle Webhooks", "All webhooks")}</a>} />
      );
    return (
      <WebhookEditor
        key={view}
        anchor={view}
        hook={hook}
        workspaceId={workspaceId}
        pages={pages}
        locale={locale}
        test={tests[view]}
        onTest={sendTest}
        busy={busy}
        run={run}
        retry={retry}
        checkAccess={checkAccess}
        onDone={(current, created) => {
          if (activeViewRef.current === null || pending.current === "denied") return;
          if (!activeViewRef.current || current || (view !== "new" && activeViewRef.current === view)) setHooks(null);
          else if (view !== "new") setStale(true);
          if (created) setSecrets((previous) => [...previous, created]);
          if (current) location.hash = webhookHash();
          setTests({});
          refresh();
        }}
      />
    );
  }

  return (
    <SettingGroup
      id="list"
      title={t("Webhooks des Arbeitsbereichs", "Webhooks of the workspace")}
      description={
        <>
          {t("K-Note schickt bei den gewählten Ereignissen ein JSON per POST an die Adresse. Die Kopfzeile", "On the chosen events K-Note sends a JSON POST to the address. The header")} <code>X-Flowplan-Signature</code> {t("enthält", "contains")} <code>sha256=</code>{" "}
          {t("und die HMAC-Signatur des Inhalts mit dem geheimen Schlüssel des Webhooks. Fehlgeschlagene Zustellungen werden wiederholt.", "and the HMAC signature of the content with the webhook's secret key. Failed deliveries are retried.")}{" "}
          {t("Für Slack, Matrix, Microsoft Teams und Discord kommt stattdessen eine fertige Chatnachricht an.", "For Slack, Matrix, Microsoft Teams and Discord a ready chat message arrives instead.")}
        </>
      }
      actions={
        hooks?.length ? (
          <a className="button primary" href={webhookHash("new")}>
            <Plus size={16} aria-hidden /> {t("Webhook erstellen", "Create webhook")}
          </a>
        ) : undefined
      }
    >
      {secrets.map(({ id, secret }) => (
        <div key={`webhook-${id}`} className="setting-row wide">
          <FreshSecret label={t("Geheimer Schlüssel des Webhooks", "Webhook secret key") + (secrets.length > 1 ? ` · ${id}` : "")} value={secret} />
        </div>
      ))}
      {retry}
      {!hooks ? failed ? null : (
        <p className="setting-note settings-loading" role="status">
          {t("Wird geladen …", "Loading …")}
        </p>
      ) : !hooks.length ? (
        <div className="setting-row wide">
          <EmptyState
            icon={<WebhooksLogo size={20} />}
            title={t("Noch keine Webhooks", "No webhooks yet")}
            action={
              <a className="button primary" href={webhookHash("new")}>
                <Plus size={16} aria-hidden /> {t("Webhook erstellen", "Create webhook")}
              </a>
            }
          >
            {t("Zum Beispiel für n8n, Home Assistant oder einen Chat-Kanal.", "For example for n8n, Home Assistant or a chat channel.")}
          </EmptyState>
        </div>
      ) : (
        <ul className="display-grid m-0 p-0 list-none">
          {hooks.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-5.5 py-3.5 border-t border-t-border">
              <div className="display-grid flex-[1_1_17.5rem] gap-1.25 min-w-0">
                <a className={URL_LINK} href={webhookHash(h.id)}>
                  {h.url}
                </a>
                <span className="flex flex-wrap gap-1.5">
                  <StatusBadge tone="info">{formatName(h.format)}</StatusBadge>
                  <Delivery hook={h} />
                </span>
                <small className={SMALL}>{h.events.map((e) => eventLabel(e, locale)).join(" · ")}</small>
                {h.lastError && h.last?.delivered_at && <small className={cn("error", SMALL, "text-danger")}>{t(`Letzter Fehler (${when(h.lastError.at)}): ${friendlyError(null)}`, `Last error (${when(h.lastError.at)}): ${friendlyError(null)}`)}</small>}
                {tests[h.id] && <small className={SMALL} role="status">{tests[h.id]}</small>}
              </div>
              <div className="webhook-actions flex flex-wrap gap-2 settings-narrow:flex-[1_1_100%]">
                <button type="button" className={cn("button", WIDE_NARROW)} disabled={busy} onClick={() => sendTest(h)}>
                  <PaperPlaneTilt size={15} aria-hidden /> {t("Testnachricht senden", "Send test message")}
                </button>
                <a className={cn("button", WIDE_NARROW)} href={webhookHash(h.id)} aria-label={t(`Webhook ${h.url} bearbeiten`, `Edit webhook ${h.url}`)}>
                  <PencilSimple size={15} aria-hidden /> {t("Bearbeiten", "Edit")}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingGroup>
  );
}

// One webhook's page: target, events, message, preview, delivery and – for
// an existing one – deleting it.
function WebhookEditor({
  anchor,
  hook,
  workspaceId,
  pages,
  locale,
  test,
  onTest,
  busy,
  run,
  retry,
  checkAccess,
  onDone,
}: {
  anchor: string;
  hook: Hook | null;
  workspaceId: string;
  pages: Page[];
  locale: Locale;
  test?: string;
  onTest: (hook: Hook) => Promise<void>;
  busy: boolean;
  run: RunAction;
  retry: React.ReactNode;
  checkAccess: (error: ApiError) => void;
  onDone: (current: boolean, created?: CreatedWebhook) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Draft>(() => (hook ? draftOf(hook) : emptyDraft(locale))),
    [templateEvent, setTemplateEvent] = useState<NoticeEvent>("row.created"),
    [copyFailed, setCopyFailed] = useState(false),
    [error, setError] = useState("");
  const mountedRef = useLiveRef(true);
  const editor = useRef<HTMLTextAreaElement | null>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const chat = draft.format !== "json";
  const storedToken = !!hook?.credentials.token && !draft.dropCredentials;
  const hasToken = !!draft.token || storedToken;
  const slackBot = draft.format === "slack" && hasToken;
  const matrixApi = draft.format === "matrix" && hasToken;
  const origin = globalThis.location?.origin ?? "";

  // The live preview: a sample event rendered with the current settings.
  const preview = useMemo(() => {
    const notice = sampleNotice(templateEvent, draft.language, origin || undefined);
    const options = { templates: draft.templates, config: { language: draft.language, timeZone: draft.timeZone } };
    if (draft.format === "json")
      return {
        html: "",
        raw: { event: templateEvent, id: "…", createdAt: notice.at, workspaceId, data: { pageId: "…", rowId: "…", cells: {} } },
      };
    const { markdown, structured } = messageMarkdown(notice, options);
    return {
      html: toMatrixHtml(markdown),
      changes: structured ? notice.changes : [],
      header: eventLabel(templateEvent, draft.language),
      context: `${notice.actor} · ${displayDateTime(new Date(notice.at))}`,
      raw: renderPayload(draft.format, notice, options),
    };
  }, [draft.format, draft.language, draft.templates, draft.timeZone, templateEvent, origin, workspaceId]);

  const templateValue = draft.templates[templateEvent] ?? defaultTemplate(templateEvent, draft.language);
  const insert = (name: string) => {
    const area = editor.current;
    const token = `{${name}}`;
    const start = area?.selectionStart ?? templateValue.length,
      end = area?.selectionEnd ?? templateValue.length;
    const next = (templateValue.slice(0, start) + token + templateValue.slice(end)).slice(0, TEMPLATE_MAX);
    set("templates", { ...draft.templates, [templateEvent]: next });
    requestAnimationFrame(() => {
      area?.focus();
      area?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    return run(save);
  };
  const save = async () => {
    // Only templates that differ from the default are stored.
    const templates: Templates = {};
    for (const event of noticeEvents) {
      const text = draft.templates[event];
      if (text?.trim() && text !== defaultTemplate(event, draft.language)) templates[event] = text;
    }
    const credentials = {
      ...(draft.token.trim() && { token: draft.token.trim() }),
      ...(draft.signingSecret.trim() && { signingSecret: draft.signingSecret.trim() }),
    };
    const body = {
      workspaceId,
      url: slackBot ? SLACK_POST_MESSAGE : draft.url,
      events: draft.events,
      pageId: draft.pageId || null,
      format: draft.format,
      templates: chat ? templates : {},
      config: {
        language: draft.language,
        digestTime: draft.digestTime,
        timeZone: draft.timeZone,
        ...(draft.format === "matrix" && !!draft.matrixRoom.trim() && { matrixRoom: draft.matrixRoom.trim() }),
        ...(draft.format === "slack" && !!draft.slackChannel.trim() && { slackChannel: draft.slackChannel.trim() }),
        ...(draft.workflows && { workflows: true }),
      },
    };
    setError("");
    try {
      if (hook) {
        await api("/api/webhooks/update", {
          ...body,
          id: hook.id,
          ...(draft.dropCredentials ? { credentials: null } : Object.keys(credentials).length ? { credentials } : {}),
        });
        onDone(!!mountedRef.current);
      } else {
        const r = await api<CreatedWebhook>("/api/webhooks", { ...body, ...(Object.keys(credentials).length > 0 && { credentials }) });
        onDone(!!mountedRef.current, r);
      }
    } catch (error) {
      if (error instanceof ApiError) checkAccess(error);
      setError(friendlyError(null));
    }
  };
  const remove = () => run(async () => {
    setError("");
    try {
      if (!hook || !(await confirmDanger(t("Webhook löschen? Es werden keine Ereignisse mehr an die Adresse gesendet.", "Delete the webhook? No more events are sent to the address."), t("Löschen", "Delete"))) || !mountedRef.current) return;
      await api("/api/command", { action: "webhook.delete", workspaceId, id: hook.id });
      onDone(!!mountedRef.current);
    } catch (error) {
      if (error instanceof ApiError) checkAccess(error);
      setError(friendlyError(null));
    }
  });
  const copy = async () => {
    if (!hook?.repliesUrl) return;
    try {
      await navigator.clipboard.writeText(hook.repliesUrl);
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  };

  const addressLabel =
    draft.format === "slack"
      ? t("Adresse des Incoming Webhooks (https://hooks.slack.com/services/…)", "Incoming Webhook address (https://hooks.slack.com/services/…)")
      : draft.format === "matrix"
        ? matrixApi
          ? t("Adresse des Homeservers (https://matrix.example.org)", "Homeserver address (https://matrix.example.org)")
          : t("Adresse des Raum-Webhooks (z. B. hookshot)", "Room webhook address (e.g. hookshot)")
        : draft.format === "teams"
          ? t("Adresse des Teams-Webhooks oder Workflows", "Teams webhook or workflow address")
          : draft.format === "discord"
            ? t("Adresse des Discord-Webhooks (https://discord.com/api/webhooks/…)", "Discord webhook address (https://discord.com/api/webhooks/…)")
            : t("Adresse des Webhooks", "Webhook address");

  return (
    <div id={anchor}>
      <div className="webhook-editor-head flex flex-wrap items-center gap-x-3.5 gap-y-2 mb-4">
        <a className="button" href={webhookHash()}>
          <ArrowLeft size={16} aria-hidden /> {t("Alle Webhooks", "All webhooks")}
        </a>
        <h2 className="flex-[1_1_12.5rem] min-w-0 m-0 text-lg wrap-anywhere">{hook ? hook.url : t("Neuer Webhook", "New webhook")}</h2>
      </div>
      {retry}
      <form
        method="post"
        action="/api/auth/no-script"
        inert={busy}
        onSubmit={submit}
      >
        <SettingGroup id="target" title={t("Ziel", "Target")} description={t("Wohin K-Note die Ereignisse schickt und in welchem Format.", "Where K-Note sends the events and in which format.")}>
          <SettingRow id="webhook-format" label={t("Format", "Format")}>
            <Select id="webhook-format" className={CONTROL.lg} value={draft.format} onChange={(e) => {
              const format = chatFormats.find((value) => value === e.target.value);
              if (format) set("format", format);
            }}>
              {chatFormats.map((f) => (
                <option key={f} value={f}>
                  {f === "json" ? t("JSON (n8n, Home Assistant, eigene Dienste)", "JSON (n8n, Home Assistant, own services)") : formatName(f)}
                </option>
              ))}
            </Select>
          </SettingRow>
          {!slackBot && (
            <SettingRow id="webhook-url" label={t("Adresse", "Address")} description={addressLabel}>
              <input id="webhook-url" className={CONTROL.lg} required type="url" value={draft.url} onChange={(e) => set("url", e.target.value)} placeholder={draft.format === "json" ? "https://n8n.example.com/webhook/…" : "https://…"} />
            </SettingRow>
          )}
          <SettingRow id="webhook-page" label={t("Nur für Datenbank", "Only for database")} description={t("Ohne Auswahl: Ereignisse aller Seiten und Datenbanken.", "Without a choice: events of all pages and databases.")}>
            <Select id="webhook-page" className={CONTROL.lg} value={draft.pageId} onChange={(e) => set("pageId", e.target.value)}>
              <option value="">{t("Alle Seiten und Datenbanken", "All pages and databases")}</option>
              {pages
                .filter((p) => p.kind === "database")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {t("Nur", "Only")} {p.title || t("Ohne Titel", "Untitled")}
                  </option>
                ))}
            </Select>
          </SettingRow>
          {(draft.format === "slack" || draft.format === "matrix") && (
            <>
              <SettingRow
                id="webhook-token"
                label={draft.format === "slack" ? t("Bot-Token", "Bot token") : t("Zugriffstoken", "Access token")}
                description={
                  draft.format === "slack"
                    ? t("Optional: Slack-App mit Bot-Token (Antworten im Thread werden Kommentare)", "Optional: Slack app with a bot token (thread replies become comments)")
                    : t("Optional: Matrix-Client-API mit Zugriffstoken", "Optional: Matrix client API with an access token")
                }
              >
                <input
                  id="webhook-token"
                  className={CONTROL.lg}
                  type="password"
                  autoComplete="off"
                  value={draft.token}
                  onChange={(e) => set("token", e.target.value)}
                  placeholder={storedToken ? t("gespeichert – leer lassen zum Behalten", "stored – leave empty to keep") : draft.format === "slack" ? "xoxb-…" : ""}
                />
              </SettingRow>
              {draft.format === "slack" && hasToken && (
                <>
                  <SettingRow id="webhook-channel" label={t("Kanal-ID", "Channel ID")} description={t("Zum Beispiel C0123456789.", "For example C0123456789.")}>
                    <input id="webhook-channel" className={CONTROL.lg} required value={draft.slackChannel} onChange={(e) => set("slackChannel", e.target.value)} />
                  </SettingRow>
                  <SettingRow id="webhook-signing" label={t("Signing Secret", "Signing secret")} description={t("Für Antworten aus Slack.", "For replies from Slack.")}>
                    <input
                      id="webhook-signing"
                      className={CONTROL.lg}
                      type="password"
                      autoComplete="off"
                      value={draft.signingSecret}
                      onChange={(e) => set("signingSecret", e.target.value)}
                      placeholder={hook?.credentials.signingSecret && !draft.dropCredentials ? t("gespeichert – leer lassen zum Behalten", "stored – leave empty to keep") : ""}
                    />
                  </SettingRow>
                </>
              )}
              {draft.format === "matrix" && hasToken && (
                <SettingRow id="webhook-room" label={t("Raum", "Room")} description={t("!id:server oder #alias:server", "!id:server or #alias:server")}>
                  <input id="webhook-room" className={CONTROL.lg} required value={draft.matrixRoom} onChange={(e) => set("matrixRoom", e.target.value)} placeholder="!raum:example.org" />
                </SettingRow>
              )}
              {hook?.credentials.token && <SwitchRow label={t("Gespeicherte Zugangsdaten entfernen", "Remove stored credentials")} checked={draft.dropCredentials} onChange={(on) => set("dropCredentials", on)} />}
            </>
          )}
        </SettingGroup>

        <SettingGroup id="events" title={t("Ereignisse", "Events")} description={t("Bei welchen Ereignissen eine Nachricht kommt. Mindestens eines.", "Which events send a message. At least one.")}>
          {noticeEvents.map((id) => (
            <div className="setting-row settings-narrow:grid-cols-[minmax(0,1fr)_auto]" key={id}>
              <div className="setting-text display-grid min-w-0">
                <span className="setting-label">{eventLabel(id, locale)}</span>
                <small>
                  <code>{id}</code>
                  {id === "booking.created" && <> {t("Bei Buchungen: nur deine eigenen und die der Team-Buchungsseiten, die du verwaltest.", "For bookings: only your own and those of the team booking pages you manage.")}</>}
                  {id === "digest.due" && draft.events.includes(id) && (
                    <span className="inline-flex items-center gap-1.5 ml-2">
                      {" "}
                      {t("täglich um", "daily at")} <DatePart type="time" className="min-h-8" value={draft.digestTime} onChange={(e) => set("digestTime", e.target.value || "08:00")} aria-label={t("Uhrzeit der Übersicht", "Digest time")} /> {draft.timeZone}
                    </span>
                  )}
                </small>
              </div>
              <div className="setting-control min-w-0">
                <Switch label={eventLabel(id, locale)} checked={draft.events.includes(id)} onChange={(on) => set("events", on ? [...draft.events, id] : draft.events.filter((x) => x !== id))} />
              </div>
            </div>
          ))}
        </SettingGroup>

        <SettingGroup id="workflows" title={t("Workflows", "Workflows")} description={t("Workflows des Arbeitsbereichs dürfen mit dem Knoten „Chat-Nachricht“ hierher posten.", "Workflows of the workspace may post here with the “Chat message” node.")}>
          <div className="setting-row">
            <div className="setting-text display-grid min-w-0">
              <span className="setting-label">{t("Für Workflows freigeben", "Release for workflows")}</span>
              <small>{t("Jede Person, die einen Workflow bearbeiten darf, kann dann Nachrichten an diesen Webhook schicken.", "Everyone who may edit a workflow can then send messages to this webhook.")}</small>
            </div>
            <div className="setting-control min-w-0">
              <Switch label={t("Für Workflows freigeben", "Release for workflows")} checked={draft.workflows} onChange={(on) => set("workflows", on)} />
            </div>
          </div>
        </SettingGroup>

        {chat && (
          <SettingGroup id="message" title={t("Nachricht", "Message")} description={t("Der Text je Ereignis, mit Platzhaltern. Ohne Änderung gilt der Standardtext.", "The text per event, with placeholders. Unchanged, the default text applies.")}>
            <SettingRow id="webhook-template-event" label={t("Vorlage für Ereignis", "Template for event")}>
              <Select id="webhook-template-event" className={CONTROL.md} value={templateEvent} onChange={(e) => {
                const event = noticeEvents.find((value) => value === e.target.value);
                if (event) setTemplateEvent(event);
              }}>
                {noticeEvents.map((id) => (
                  <option key={id} value={id}>
                    {eventLabel(id, locale)}
                  </option>
                ))}
              </Select>
            </SettingRow>
            <SettingRow id="webhook-language" label={t("Sprache der Nachrichten", "Language of the messages")}>
              <Select id="webhook-language" className={CONTROL.md} value={draft.language} onChange={(e) => { if (isLocale(e.target.value)) set("language", e.target.value); }}>
                {LOCALES.map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGES[l].name}
                  </option>
                ))}
              </Select>
            </SettingRow>
            <SettingRow
              wide
              id="webhook-template"
              label={t("Vorlage der Nachricht", "Message template")}
              description={t("Markdown: **fett**, _kursiv_, `Code`, [Text](Adresse), Zeilen mit „- “ als Liste und „> “ als Zitat.", "Markdown: **bold**, _italic_, `code`, [text](address), lines starting with “- ” as a list and “> ” as a quote.")}
            >
              <div className="display-grid gap-2">
                <textarea id="webhook-template" className="w-full min-h-18 [font-family:var(--font-mono)] text-sm resize-y" ref={editor} rows={3} maxLength={TEMPLATE_MAX} value={templateValue} onChange={(e) => set("templates", { ...draft.templates, [templateEvent]: e.target.value })} />
                <div>
                  {placeholders.map((p) => (
                    <button key={p} type="button" className="button compact" onClick={() => insert(p)}>
                      {`{${p}}`}
                    </button>
                  ))}
                  {draft.templates[templateEvent] !== undefined && (
                    <button
                      type="button"
                      className="button compact"
                      onClick={() => {
                        const next = { ...draft.templates };
                        delete next[templateEvent];
                        set("templates", next);
                      }}
                    >
                      {t("Standardtext", "Default text")}
                    </button>
                  )}
                </div>
              </div>
            </SettingRow>
          </SettingGroup>
        )}

        <SettingGroup id="preview" title={`${t("Vorschau", "Preview")} · ${eventLabel(templateEvent, locale)}`}>
          <div className="setting-row wide" aria-live="polite">
            {chat && "header" in preview && (
              <div className={PREVIEW_CARD}>
                <strong>{preview.header}</strong>
                {/* Built by modules/notifications/notification-templates.ts: every text is escaped, links are http(s) only. */}
                <div dangerouslySetInnerHTML={{ __html: preview.html }} />
                {!!preview.changes?.length && (
                  <dl className="display-grid grid-cols-[repeat(auto-fill,minmax(8.75rem,1fr))] gap-1.5 m-0">
                    {preview.changes.map((c) => (
                      <div key={c.name}>
                        <dt className="font-semibold">{c.name}</dt>
                        <dd className="m-0">{c.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <small className="muted">{preview.context}</small>
              </div>
            )}
            <details open={!chat}>
              <summary>{t("Gesendeter Inhalt", "Sent content")}</summary>
              <pre className="mcp-config max-h-65 overflow-auto">{JSON.stringify(preview.raw, null, 2)}</pre>
            </details>
          </div>
        </SettingGroup>

        {hook && (
          <SettingGroup id="delivery" title={t("Zustellung", "Delivery")}>
            <SettingRow label={t("Letzte Zustellung", "Last delivery")} description={test || (hook.lastError && hook.last?.delivered_at ? t(`Letzter Fehler (${when(hook.lastError.at)}): ${friendlyError(null)}`, `Last error (${when(hook.lastError.at)}): ${friendlyError(null)}`) : undefined)}>
              <Delivery hook={hook} />
              <button type="button" className="button" disabled={busy} onClick={() => onTest(hook)}>
                <PaperPlaneTilt size={15} aria-hidden /> {t("Testnachricht senden", "Send test message")}
              </button>
            </SettingRow>
            {hook.repliesUrl && (
              <SettingRow label={t("Request URL für Slack-Events", "Request URL for Slack events")} description={<code>{hook.repliesUrl}</code>}>
                {copyFailed && <span role="alert">{friendlyError(null)}</span>}
                <button type="button" className="button" onClick={copy}>
                  <Copy size={14} aria-hidden /> {t("Adresse kopieren", "Copy address")}
                </button>
              </SettingRow>
            )}
          </SettingGroup>
        )}

        <div className="webhook-editor-actions position-sticky bottom-0 z-2 flex flex-wrap items-center justify-end gap-2 mx-0 mt-0 mb-5.5 px-4 py-3 border border-border rounded-[0.875rem] bg-background shadow-bar-up">
          {error && (
            <span role="alert" className="save-state gap-fixed-6 min-h-fixed-20 error mr-auto">
              {error}
            </span>
          )}
          <a className={cn("button", BAR_NARROW)} href={webhookHash()}>
            {t("Abbrechen", "Cancel")}
          </a>
          <button className={cn("button primary", BAR_NARROW)} disabled={!draft.events.length || busy}>
            {hook ? t("Änderungen speichern", "Save changes") : t("Webhook erstellen", "Create webhook")}
          </button>
        </div>
      </form>

      {hook && (
        <DangerZone id="delete">
          <SettingRow label={t("Webhook löschen", "Delete webhook")} description={t("Es werden keine Ereignisse mehr an diese Adresse gesendet.", "No more events are sent to this address.")}>
            <button type="button" className="button danger" disabled={busy} onClick={remove}>
              {t("Webhook löschen …", "Delete webhook …")}
            </button>
          </SettingRow>
        </DangerZone>
      )}
    </div>
  );
}

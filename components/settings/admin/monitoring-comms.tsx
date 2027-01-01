"use client";
// Administration → Überwachung → Chat & Anrufe (#settings/instance/
// monitoring/chat-calls): what runs now – calls, the people in them, peer
// to peer or through the media server, recordings, captions, chat – with
// the health of the media server, TURN and the local Whisper, and the
// history per day, week or month (one year kept). Numbers only, never a
// name or content (lib/comms-stats.ts, /api/admin/monitoring?view=comms,
// every 30 s while visible). Loaded once the card is near the screen
// (monitoring.tsx): the dashboard's JavaScript budget is tight.
import { useState, type ReactNode } from "react";
import { ChatsCircle, CheckCircle, Info, Microphone, ShareNetwork, VideoCamera, WarningCircle, XCircle, type Icon } from "@phosphor-icons/react";
import type { CommsBucket, CommsRange, CommsStats } from "@/lib/comms-stats";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../../i18n";
import { BarChart, ChartTable, Legend, LineChart } from "../../charts";
import { EmptyState, type Tone } from "../../settings-ui";
import { Select } from "../../select";
import { Kpi, LiveBadge } from "./live";
import { useLive } from "./use-live";
import { ago, bytes, clock, compact, dayAt, longDay, ms, num, percent, shortDay } from "./monitoring-format";

type T = (de: string, en: string) => string;
const TONE_ICON: Record<Tone, Icon> = { ok: CheckCircle, warn: WarningCircle, error: XCircle, info: Info, off: Info };
const CALLS_SETTINGS = "#settings/instance/general/calls-media";

const monthLabel = (key: string, long = false) => new Date(`${key}-15T12:00:00`).toLocaleDateString(LOCALE_TAG, long ? { month: "long", year: "numeric" } : { month: "short" });
// A bucket's label on the axis and in the tooltip / table.
function labels(range: CommsRange, b: CommsBucket, t: T) {
  if (range === "month") return { short: monthLabel(b.key), long: monthLabel(b.key, true) };
  if (range === "week") return { short: shortDay(b.key), long: t(`Woche ab ${longDay(b.key)}`, `Week of ${longDay(b.key)}`) };
  return { short: shortDay(b.key), long: longDay(b.key) };
}
const shareText = (n: number | null) => (n === null ? "–" : percent(n));

export function CommsCard() {
  const t = useT();
  const [range, setRange] = useState<CommsRange>("day");
  const live = useLive<CommsStats>(`/api/admin/monitoring?view=comms&range=${range}`, 30_000);
  const s = live.data;
  return (
    <section className="setting-group mon-card mon-comms" id="chat-calls" aria-labelledby="chat-calls-title">
      <header>
        <div>
          <h2 id="chat-calls-title">{t("Chat & Anrufe", "Chat & calls")}</h2>
          <p>{t("Was gerade läuft und wie es sich entwickelt – nur Zahlen, nie Namen oder Inhalte.", "What runs now and how it develops – numbers only, never names or content.")}</p>
        </div>
        <div className="setting-group-actions">
          <LiveBadge state={live.state} label={live.updatedAt ? t(`aktualisiert ${clock(live.updatedAt)}`, `updated ${clock(live.updatedAt)}`) : undefined} />
        </div>
      </header>
      <div className="mon-card-body">
        {!s ? (
          live.state === "error" ? (
            <EmptyState icon={<WarningCircle size={20} />} title={t("Die Zahlen sind gerade nicht erreichbar.", "The numbers are not reachable right now.")} action={<button type="button" className="button" onClick={() => void live.reload()}>{t("Erneut versuchen", "Try again")}</button>}>
              {live.error}
            </EmptyState>
          ) : (
            <p className="settings-loading" role="status">
              {t("Wird geladen …", "Loading …")}
            </p>
          )
        ) : (
          <>
            <CommsHealth s={s} />
            <h3 className="mon-subhead">{t("Jetzt", "Now")}</h3>
            <LiveNumbers s={s} />
            <div className="mon-comms-head">
              <h3 className="mon-subhead">{t("Verlauf", "History")}</h3>
              <label className="mon-range">
                <span>{t("Ansicht", "View")}</span>
                <Select value={range} onChange={(e) => setRange(e.target.value as CommsRange)}>
                  <option value="day">{t("Tage (30)", "Days (30)")}</option>
                  <option value="week">{t("Wochen (26)", "Weeks (26)")}</option>
                  <option value="month">{t("Monate (12)", "Months (12)")}</option>
                </Select>
              </label>
            </div>
            {!s.collecting.enabled && (
              <p className="mon-note">
                <Info size={16} aria-hidden />
                <span>
                  {t("Die Nutzungsstatistik ist ausgeschaltet – Anrufe und Nachrichten werden nicht gezählt. Die Zahlen von jetzt oben gelten trotzdem.", "Usage statistics are switched off – calls and messages are not counted. The numbers of now above still apply.")}{" "}
                  <a href="#settings/instance/monitoring/metrics">{t("Statistik", "Statistics")}</a>
                </span>
              </p>
            )}
            <History s={s} range={range} />
          </>
        )}
      </div>
    </section>
  );
}

function CommsHealth({ s }: { s: CommsStats }) {
  const t = useT();
  const h = s.health;
  const lk = h.livekit;
  const turn = h.turn;
  const w = h.whisper;
  const tiles: { key: string; title: string; tone: Tone; detail: string; icon: Icon }[] = [
    {
      key: "livekit",
      title: t("Medienserver (LiveKit)", "Media server (LiveKit)"),
      tone: !lk.configured ? "off" : lk.reachable ? "ok" : "error",
      detail: !lk.configured
        ? t("nicht eingerichtet – Anrufe laufen Peer-to-Peer", "not set up – calls run peer to peer")
        : lk.reachable
          ? [lk.version ? `v${lk.version}` : null, ms(lk.ms), (lk.rooms ?? 0) === 1 ? t("1 Raum", "1 room") : t(`${num(lk.rooms ?? 0)} Räume`, `${num(lk.rooms ?? 0)} rooms`)].filter(Boolean).join(" · ")
          : t("nicht erreichbar", "not reachable"),
      icon: VideoCamera,
    },
    {
      key: "turn",
      title: "TURN",
      tone: turn.configured ? (turn.failed7d ? "warn" : "ok") : turn.failed7d ? "warn" : "off",
      detail: [
        turn.configured ? t("eingerichtet", "set up") : t("nicht eingerichtet", "not set up"),
        turn.lastRelayAt ? t(`zuletzt genutzt ${ago(turn.lastRelayAt, t)}`, `last used ${ago(turn.lastRelayAt, t)}`) : turn.configured ? t("noch nicht genutzt", "not used yet") : null,
        turn.failed7d ? (turn.failed7d === 1 ? t("1 Verbindung gescheitert (7 Tage)", "1 connection failed (7 days)") : t(`${num(turn.failed7d)} Verbindungen gescheitert (7 Tage)`, `${num(turn.failed7d)} connections failed (7 days)`)) : null,
      ]
        .filter(Boolean)
        .join(" · "),
      icon: ShareNetwork,
    },
    {
      key: "whisper",
      title: t("Whisper (lokal)", "Whisper (local)"),
      tone: !w.configured ? "off" : w.reachable ? "ok" : "error",
      detail: !w.configured
        ? w.transcription === "external"
          ? t("nicht eingerichtet – Transkripte über einen externen Dienst", "not set up – transcripts through an external service")
          : t("nicht eingerichtet – keine Untertitel", "not set up – no captions")
        : w.reachable
          ? t(`erreichbar · ${ms(w.ms)}`, `reachable · ${ms(w.ms)}`)
          : t("nicht erreichbar", "not reachable"),
      icon: Microphone,
    },
  ];
  const word = (tone: Tone) => ({ ok: t("in Ordnung", "fine"), warn: t("Hinweis", "notice"), error: t("Fehler", "error"), info: t("Information", "information"), off: t("aus", "off") })[tone];
  return (
    <div className="mon-health mon-comms-health" role="group" aria-label={t("Zustand der Dienste für Anrufe", "Health of the services for calls")}>
      <ul>
        {tiles.map((tile) => {
          const ToneIcon = TONE_ICON[tile.tone];
          return (
            <li key={tile.key}>
              <a className={`mon-health-tile ${tile.tone}`} href={CALLS_SETTINGS}>
                <span className="mon-health-icon" aria-hidden>
                  {tile.tone === "ok" || tile.tone === "off" ? <tile.icon size={18} /> : <ToneIcon size={18} weight="bold" />}
                </span>
                <span className="mon-health-text">
                  <strong>
                    {tile.title}
                    <span className="sr-only">: {word(tile.tone)}</span>
                  </strong>
                  <small>{tile.detail}</small>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function LiveNumbers({ s }: { s: CommsStats }) {
  const t = useT();
  const l = s.live;
  return (
    <div className="ai-stats-totals mon-comms-live" role="group" aria-label={t("Jetzt", "Now")}>
      <Kpi label={t("Laufende Anrufe", "Running calls")} value={num(l.calls)} note={l.calls ? t(`${num(l.peerToPeer)} Peer-to-Peer · ${num(l.mediaServer)} über den Medienserver`, `${num(l.peerToPeer)} peer to peer · ${num(l.mediaServer)} through the media server`) : undefined} />
      <Kpi label={t("Personen in Anrufen", "People in calls")} value={num(l.people)} note={l.guests ? (l.guests === 1 ? t("davon 1 Gast", "of which 1 guest") : t(`davon ${num(l.guests)} Gäste`, `of which ${num(l.guests)} guests`)) : undefined} />
      <Kpi label={t("Aufzeichnungen laufen", "Recordings running")} value={num(l.recordings)} note={l.recordingBytes ? t(`${bytes(l.recordingBytes)} gespeichert`, `${bytes(l.recordingBytes)} stored`) : undefined} />
      <Kpi label={t("Untertitel an", "Captions on")} value={num(l.captions)} note={t("in laufenden Anrufen", "in running calls")} />
      <Kpi label={t("Nachrichten (1 Std.)", "Messages (1 h)")} value={num(l.chatLastHour)} />
      <Kpi label={t("Aktive Unterhaltungen heute", "Active conversations today")} value={num(l.activeChannelsToday)} note={t("Kanäle und Direktnachrichten", "channels and direct messages")} />
    </div>
  );
}

function History({ s, range }: { s: CommsStats; range: CommsRange }) {
  const t = useT();
  const h = s.history;
  const b = h.buckets;
  const tot = h.total;
  if (!h.since)
    return (
      <EmptyState icon={<ChatsCircle size={20} />} title={t("Noch nichts gezählt.", "Nothing counted yet.")}>
        {t("Sobald Anrufe enden und Nachrichten geschrieben werden, erscheint hier der Verlauf (ein Jahr lang).", "As soon as calls end and messages are written, the history appears here (for one year).")}
      </EmptyState>
    );
  const lab = b.map((x) => labels(range, x, t));
  const per = range === "month" ? t("je Monat", "per month") : range === "week" ? t("je Woche", "per week") : t("je Tag", "per day");
  const span = range === "month" ? t("12 Monate", "12 months") : range === "week" ? t("26 Wochen", "26 weeks") : t("30 Tage", "30 days");
  const x = b.map((v) => dayAt(range === "month" ? `${v.key}-15` : v.key));
  const chart = (title: string, description: string, node: ReactNode) => (
    <div className="mon-comms-chart">
      <h4>{title}</h4>
      <p className="muted mon-small">{description}</p>
      {node}
    </div>
  );
  return (
    <>
      <div className="ai-stats-totals mon-comms-totals" role="group" aria-label={t(`Summe, ${span}`, `Total, ${span}`)}>
        <Kpi label={t("Anrufe", "Calls")} value={num(tot.calls)} note={span} />
        <Kpi label={t("Gesprächsminuten", "Call minutes")} value={compact(tot.minutes)} note={tot.calls ? t(`im Mittel ${num(tot.minutes / tot.calls, 0)} Min.`, `${num(tot.minutes / tot.calls, 0)} min on average`) : undefined} />
        <Kpi label={t("Personen je Anruf", "People per call")} value={tot.avgSize === null ? "–" : num(tot.avgSize, 1)} note={tot.guests ? (tot.guests === 1 ? t("1 Gast", "1 guest") : t(`${num(tot.guests)} Gäste`, `${num(tot.guests)} guests`)) : t("im Mittel, größte Zahl gleichzeitig", "on average, most at once")} />
        <Kpi label={t("Über den Medienserver", "Through the media server")} value={shareText(tot.mediaServerShare)} note={t("der Anrufe", "of the calls")} />
        <Kpi label={t("Über TURN-Relay", "Over a TURN relay")} value={shareText(tot.relayShare)} note={tot.callsReported ? (tot.callsReported === 1 ? t("von 1 gemeldeten Anruf", "of 1 reported call") : t(`von ${num(tot.callsReported)} gemeldeten Anrufen`, `of ${num(tot.callsReported)} reported calls`)) : t("noch keine Meldung der Browser", "no report from the browsers yet")} />
        <Kpi label={t("Chat-Nachrichten", "Chat messages")} value={compact(tot.chatMessages)} note={span} />
      </div>
      <div className="mon-comms-charts">
        {chart(
          t("Anrufe", "Calls"),
          t(`Beendete Anrufe ${per}, ${span}.`, `Calls that ended ${per}, ${span}.`),
          <>
            <Legend
              items={[
                { label: t("Peer-to-Peer", "Peer to peer"), color: 0 },
                { label: t("Medienserver", "Media server"), color: 2 },
              ]}
            />
            <BarChart
              title={t(`Anrufe ${per}`, `Calls ${per}`)}
              description={t(`Beendete Anrufe ${per}, Peer-to-Peer und über den Medienserver.`, `Calls that ended ${per}, peer to peer and through the media server.`)}
              labels={lab.map((l) => l.short)}
              tips={lab.map((l) => l.long)}
              series={[
                { key: "p2p", label: t("Peer-to-Peer", "Peer to peer"), values: b.map((v) => v.calls - Math.round((v.mediaServerShare ?? 0) * v.calls)), color: 0 },
                { key: "server", label: t("Medienserver", "Media server"), values: b.map((v) => Math.round((v.mediaServerShare ?? 0) * v.calls)), color: 2 },
              ]}
              formatY={(n) => num(n)}
            />
          </>,
        )}
        {chart(
          t("Gesprächsminuten", "Call minutes"),
          t(`Dauer der beendeten Anrufe ${per}.`, `Duration of the calls that ended ${per}.`),
          <BarChart
            title={t(`Gesprächsminuten ${per}`, `Call minutes ${per}`)}
            description={t(`Minuten der beendeten Anrufe ${per}, ${span}.`, `Minutes of the calls that ended ${per}, ${span}.`)}
            labels={lab.map((l) => l.short)}
            tips={lab.map((l) => l.long)}
            series={[{ key: "minutes", label: t("Minuten", "Minutes"), values: b.map((v) => v.minutes), color: 0 }]}
            formatY={(n) => compact(n)}
            total={false}
          />,
        )}
        {chart(
          t("Gleichzeitig (Spitze)", "At once (peak)"),
          t("Die meisten Anrufe und Personen zur selben Zeit, jede Minute gemessen.", "The most calls and people at the same time, measured every minute."),
          <>
            <Legend
              items={[
                { label: t("Anrufe", "Calls"), color: 0, line: true },
                { label: t("Personen", "People"), color: 3, line: true },
              ]}
            />
            <LineChart
              title={t("Gleichzeitige Anrufe und Personen (Spitze)", "Concurrent calls and people (peak)")}
              description={t(`Höchstwerte ${per}, ${span}.`, `Highest values ${per}, ${span}.`)}
              x={x}
              series={[
                { key: "calls", label: t("Anrufe", "Calls"), values: b.map((v) => v.peakCalls), color: 0 },
                { key: "people", label: t("Personen", "People"), values: b.map((v) => v.peakPeople), color: 3 },
              ]}
              formatX={(at) => lab[x.indexOf(at)]?.short ?? ""}
              formatTip={(at) => lab[x.indexOf(at)]?.long ?? ""}
              formatY={(n) => num(n)}
              maxY={4}
              height={170}
            />
          </>,
        )}
        {chart(
          t("Chat", "Chat"),
          t(`Gesendete Nachrichten ${per}.`, `Messages sent ${per}.`),
          <BarChart
            title={t(`Chat-Nachrichten ${per}`, `Chat messages ${per}`)}
            description={t(`Gesendete Nachrichten in Kanälen und Direktnachrichten ${per}, ${span}.`, `Messages sent in channels and direct messages ${per}, ${span}.`)}
            labels={lab.map((l) => l.short)}
            tips={lab.map((l, i) => `${l.long} · ${b[i].activeChannels === 1 ? t("1 aktive Unterhaltung", "1 active conversation") : t(`${num(b[i].activeChannels)} aktive Unterhaltungen`, `${num(b[i].activeChannels)} active conversations`)}`)}
            series={[{ key: "messages", label: t("Nachrichten", "Messages"), values: b.map((v) => v.chatMessages), color: 4 }]}
            formatY={(n) => compact(n)}
            total={false}
          />,
        )}
        {chart(
          t("Aufzeichnungen & Transkription", "Recordings & transcription"),
          t(`Aufgezeichnete Anrufe und transkribierte Minuten ${per}.`, `Recorded calls and transcribed minutes ${per}.`),
          <>
            <Legend
              items={[
                { label: t("Aufzeichnungen", "Recordings"), color: 2 },
                { label: t("Transkription (Min.)", "Transcription (min)"), color: 3 },
              ]}
            />
            <BarChart
              title={t(`Aufzeichnungen und Transkriptionsminuten ${per}`, `Recordings and transcription minutes ${per}`)}
              description={t(`Aufzeichnungen und Minuten Audio, die die Spracherkennung verarbeitet hat, ${per}, ${span}.`, `Recordings and minutes of audio the speech recognition processed, ${per}, ${span}.`)}
              labels={lab.map((l) => l.short)}
              tips={lab.map((l, i) => `${l.long}${b[i].recordingBytes ? ` · ${bytes(b[i].recordingBytes)}` : ""}`)}
              series={[
                { key: "recordings", label: t("Aufzeichnungen", "Recordings"), values: b.map((v) => v.recordings), color: 2 },
                { key: "transcription", label: t("Transkription (Min.)", "Transcription (min)"), values: b.map((v) => v.transcriptionMinutes), color: 3 },
              ]}
              formatY={(n) => compact(n)}
              total={false}
            />
          </>,
        )}
      </div>
      <ChartTable
        caption={t(`Chat und Anrufe ${per}`, `Chat and calls ${per}`)}
        head={[
          range === "month" ? t("Monat", "Month") : range === "week" ? t("Woche", "Week") : t("Tag", "Day"),
          t("Anrufe", "Calls"),
          t("Minuten", "Minutes"),
          t("Spitze Anrufe", "Peak calls"),
          t("Spitze Personen", "Peak people"),
          t("Personen je Anruf", "People per call"),
          t("Medienserver", "Media server"),
          t("TURN-Relay", "TURN relay"),
          t("Untertitel", "Captions"),
          t("Aufzeichnungen", "Recordings"),
          t("Speicher", "Storage"),
          t("Transkription (Min.)", "Transcription (min)"),
          t("Nachrichten", "Messages"),
          t("Aktive Unterhaltungen", "Active conversations"),
        ]}
        rows={[...b].reverse().map((v, i) => [
          lab[b.length - 1 - i].long,
          num(v.calls),
          num(v.minutes),
          num(v.peakCalls),
          num(v.peakPeople),
          v.avgSize === null ? "–" : num(v.avgSize, 1),
          shareText(v.mediaServerShare),
          shareText(v.relayShare),
          shareText(v.captionsShare),
          num(v.recordings),
          v.recordingBytes ? bytes(v.recordingBytes) : "–",
          num(v.transcriptionMinutes),
          num(v.chatMessages),
          num(v.activeChannels),
        ])}
      />
      <p className="muted mon-small">
        {t(
          `Gezählt seit ${longDay(h.since)}, ein Jahr lang aufbewahrt. Ein Anruf zählt am Tag seines Endes; „Aktive Unterhaltungen“ einer Woche oder eines Monats ist der höchste Tageswert. TURN-Relay: wie die Browser es einmal je Anruf melden.`,
          `Counted since ${longDay(h.since)}, kept for one year. A call counts on the day it ended; “Active conversations” of a week or month is the highest daily value. TURN relay: as the browsers report it once per call.`,
        )}
      </p>
    </>
  );
}

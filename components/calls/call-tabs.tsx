"use client";
// The tabs below the call's stage (components/calls/call-panel.tsx):
// "Personen" (who is in the call, raised hands, the waiting room), "Chat",
// "Werkzeuge" (recording, captions, polls, sharing a page, breakout rooms,
// webinar, the guest link) and, in a webinar, "Fragen". Badges count the
// unread messages, who waits and the raised hands. The chosen tab is kept
// for this browser tab only (sessionStorage). A panel is mounted when it is
// first shown and then stays (a half-written poll survives a look at the
// chat). In the full view the tabs are a column beside the stage.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChatText, HandPalm, Question, SidebarSimple, UserCirclePlus, Users, Wrench } from "@phosphor-icons/react";
import { useT } from "../i18n";
import type { CallSession, SessionView } from "./call-session";
import type { useCallWaitingRoom } from "./call-guests";
import { CallGuestLinkTool } from "./call-guests";
import { CallTools, QuestionList } from "./call-extras";
import { CallFeatureTools } from "./call-features";
import { CallPeople, raisedHands } from "./call-people";

export type CallTab = "people" | "chat" | "tools" | "questions";
const KEY = "flowplan-call-tab";
const TABS: CallTab[] = ["people", "chat", "tools", "questions"];

function readTab(): CallTab {
  try {
    const v = sessionStorage.getItem(KEY) as CallTab | null;
    return v && TABS.includes(v) ? v : "people";
  } catch {
    return "people";
  }
}
// The chosen tab, kept for this browser tab.
export function useCallTab() {
  const [tab, setTab] = useState<CallTab>(() => (typeof window === "undefined" ? "people" : readTab()));
  const choose = (next: CallTab) => {
    setTab(next);
    try {
      sessionStorage.setItem(KEY, next);
    } catch {}
  };
  return [tab, choose] as const;
}

export function waitingCount(room: ReturnType<typeof useCallWaitingRoom>) {
  return room.on ? room.guests.filter((g) => g.state === "waiting").length : 0;
}

export function CallTabs({
  view,
  session,
  admin,
  room,
  tab: chosen,
  onTab,
  chat,
  onCollapse,
}: {
  view: SessionView;
  session: CallSession;
  admin: boolean;
  room: ReturnType<typeof useCallWaitingRoom>;
  tab: CallTab;
  onTab: (tab: CallTab) => void;
  chat: (active: boolean) => ReactNode;
  // The full view: the column can be put away.
  onCollapse?: () => void;
}) {
  const t = useT();
  const webinar = !!view.call?.webinar;
  const shown: CallTab[] = webinar ? TABS : TABS.filter((x) => x !== "questions");
  const tab = shown.includes(chosen) ? chosen : "people";
  // Panels once shown stay mounted.
  const [seen, setSeen] = useState<Set<CallTab>>(() => new Set([tab]));
  useEffect(() => {
    setSeen((s) => (s.has(tab) ? s : new Set([...s, tab])));
  }, [tab]);
  const waiting = waitingCount(room);
  const hands = view.right === "speak" ? raisedHands(view) : 0;
  const unread = tab === "chat" ? 0 : view.unread;
  const refs = useRef(new Map<CallTab, HTMLButtonElement>());
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = shown.indexOf(tab);
    const next = e.key === "ArrowRight" ? (at + 1) % shown.length : e.key === "ArrowLeft" ? (at - 1 + shown.length) % shown.length : e.key === "Home" ? 0 : e.key === "End" ? shown.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    onTab(shown[next]);
    refs.current.get(shown[next])?.focus();
  };
  const people = [
    waiting ? (waiting === 1 ? t("1 wartet", "1 waiting") : t(`${waiting} warten`, `${waiting} waiting`)) : null,
    hands ? (hands === 1 ? t("1 Hand gehoben", "1 hand raised") : t(`${hands} Hände gehoben`, `${hands} hands raised`)) : null,
  ].filter(Boolean);
  const label: Record<CallTab, string> = {
    people: people.length ? `${t("Personen", "People")} (${people.join(", ")})` : t("Personen", "People"),
    chat: unread ? t(`Chat (${unread} neu)`, `Chat (${unread} new)`) : t("Chat", "Chat"),
    tools: t("Werkzeuge", "Tools"),
    questions: t("Fragen", "Questions"),
  };
  const icon: Record<CallTab, ReactNode> = {
    people: <Users size={16} aria-hidden />,
    chat: <ChatText size={16} aria-hidden />,
    tools: <Wrench size={16} aria-hidden />,
    questions: <Question size={16} aria-hidden />,
  };
  const text: Record<CallTab, string> = { people: t("Personen", "People"), chat: t("Chat", "Chat"), tools: t("Werkzeuge", "Tools"), questions: t("Fragen", "Questions") };
  return (
    <section className="call-tabs" aria-label={t("Personen, Chat und Werkzeuge", "People, chat and tools")}>
      <div className="call-tab-strip">
        <div className="call-tab-list" role="tablist" aria-label={t("Personen, Chat und Werkzeuge", "People, chat and tools")} onKeyDown={key}>
          {shown.map((x) => (
            <button
              key={x}
              ref={(el) => {
                if (el) refs.current.set(x, el);
                else refs.current.delete(x);
              }}
              type="button"
              role="tab"
              id={`call-tab-${x}`}
              className="call-tab"
              aria-selected={tab === x}
              aria-controls={`call-tabpanel-${x}`}
              aria-label={label[x]}
              tabIndex={tab === x ? 0 : -1}
              onClick={() => onTab(x)}
            >
              {icon[x]}
              <span className="call-tab-text">{text[x]}</span>
              {x === "people" && waiting > 0 && (
                <span className="call-tab-badge warn" aria-hidden>
                  <UserCirclePlus size={12} weight="fill" /> {waiting}
                </span>
              )}
              {x === "people" && hands > 0 && (
                <span className="call-tab-badge hand" aria-hidden>
                  <HandPalm size={12} weight="fill" /> {hands}
                </span>
              )}
              {x === "chat" && unread > 0 && (
                <span className="call-tab-badge" aria-hidden>
                  {unread}
                </span>
              )}
            </button>
          ))}
        </div>
        {onCollapse && (
          <button type="button" className="icon-button call-tab-collapse" title={t("Seitenleiste ausblenden", "Hide the side column")} aria-label={t("Seitenleiste ausblenden", "Hide the side column")} onClick={onCollapse}>
            <SidebarSimple size={16} />
          </button>
        )}
      </div>
      {shown.map((x) =>
        seen.has(x) || x === tab ? (
          <div key={x} role="tabpanel" id={`call-tabpanel-${x}`} aria-labelledby={`call-tab-${x}`} className={`call-tabpanel call-tabpanel-${x}`} hidden={tab !== x}>
            {x === "people" && <CallPeople view={view} session={session} room={room} />}
            {x === "chat" && chat(tab === "chat")}
            {x === "tools" && (
              <div className="call-tools-tab">
                <CallFeatureTools view={view} session={session} />
                <CallGuestLinkTool view={view} />
                <CallTools view={view} session={session} admin={admin} />
              </div>
            )}
            {x === "questions" && <QuestionList view={view} session={session} />}
          </div>
        ) : null,
      )}
    </section>
  );
}

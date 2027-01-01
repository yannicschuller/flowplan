"use client";
// Choosing people (the chat's direct messages and private channels, a
// meeting's invitees): the chosen ones as removable chips in one bordered
// field with the search, below it the workspace's members – picture with
// presence, name, status emoji, e-mail – filtered as one types. ↑/↓ move,
// Enter adds or removes, Backspace in the empty field removes the last chip
// (a combobox with a multi-select listbox).
//
// With `externals` (meetings) an e-mail address typed into the field and
// confirmed with Enter or a comma becomes a chip of its own – someone
// without an account, invited by e-mail – but only while the instance can
// send e-mail (`allowed`); otherwise the address is offered disabled, with
// the reason.
import { useEffect, useId, useRef, useState, type ClipboardEvent } from "react";
import { Check, EnvelopeSimple, X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Avatar } from "./ui";
import { matchPeople } from "@/lib/chat-client";
import { PresenceDot, usePresence } from "./chat/presence";
import "@/app/people-picker.css";

export type PickerPerson = { id: string; name: string; email?: string };
export type ExternalInvitee = { email: string; name?: string };

// "name@example.org" or "Ada Lovelace <ada@example.org>" – null for
// anything else. Loose on purpose: the server checks the address again.
const ADDRESS = /^[^\s@<>,;"()]+@[^\s@<>,;"()]+\.[^\s@<>,;"()]{2,}$/;
export function parseInvitee(text: string): ExternalInvitee | null {
  const line = text.trim();
  const m = /^(.*?)\s*<([^>]+)>$/.exec(line);
  const email = (m ? m[2] : line).trim();
  if (email.length > 254 || !ADDRESS.test(email)) return null;
  const name = m ? m[1].replace(/^"|"$/g, "").trim().slice(0, 120) : "";
  return name ? { email, name } : { email };
}

type Option = { kind: "person" | "unavailable"; person: PickerPerson } | { kind: "external"; invitee: ExternalInvitee };

export function PeoplePicker({
  people,
  chosen,
  onChange,
  max,
  label,
  hint,
  full,
  workspaceId,
  autoFocus = false,
  hideLabel = false,
  listOnFocus = false,
  externals,
  unavailable,
}: {
  people: readonly PickerPerson[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  max: number;
  label: string;
  // Below the field; `full` replaces it once `max` people are chosen.
  hint?: string;
  full: string;
  // Shows who is online (components/chat/presence.tsx).
  workspaceId?: string;
  autoFocus?: boolean;
  // The label for screen readers only (a form that names its fields by
  // their icons).
  hideLabel?: boolean;
  // The list only while the field has the focus (a long form), not all the
  // time (a dialog that is only about choosing people).
  listOnFocus?: boolean;
  externals?: {
    list: ExternalInvitee[];
    onChange: (list: ExternalInvitee[]) => void;
    allowed: boolean;
    // Why addresses cannot be invited (shown when one is typed).
    reason: string;
    max: number;
  };
  // People one may look for who cannot be chosen here: listed last, with
  // the reason, and below the list what helps (`hint`).
  unavailable?: { people: readonly PickerPerson[]; reason: string; hint: string };
}) {
  const t = useT();
  const id = useId();
  // Opened to choose someone: what holds now, not the sidebar's copy.
  const presence = usePresence(workspaceId ?? null, { fresh: true });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const open = !listOnFocus || focused;
  // By name first, then by the start of the e-mail address.
  const q = query.trim().toLocaleLowerCase();
  const matching = (from: readonly PickerPerson[]) => {
    const byName = matchPeople(from, query, 200);
    return q ? [...byName, ...from.filter((p) => !byName.includes(p) && p.email?.toLocaleLowerCase().startsWith(q))] : byName;
  };
  const matches = matching(people);
  const others = unavailable ? matching(unavailable.people) : [];
  // A whole address that is nobody's here: offered first, so Enter invites it.
  const typed = externals && query.includes("@") ? parseInvitee(query) : null;
  const member = typed && people.find((p) => p.email?.toLocaleLowerCase() === typed.email.toLocaleLowerCase());
  const offer = typed && !member ? typed : null;
  const external = externals?.list ?? [];
  const externalsFull = !!externals && external.length >= externals.max;
  const offerBlocked = !!offer && (!externals?.allowed || externalsFull);
  const options: Option[] = [...(offer ? [{ kind: "external" as const, invitee: offer }] : []), ...matches.map((person) => ({ kind: "person" as const, person })), ...others.map((person) => ({ kind: "unavailable" as const, person }))];
  const shown = open ? options : [];
  const current = Math.min(active, shown.length - 1);
  const reached = chosen.length >= max;
  const picked = chosen.map((c) => people.find((p) => p.id === c)).filter((p): p is PickerPerson => !!p);
  useEffect(() => {
    list.current?.querySelector(".active")?.scrollIntoView?.({ block: "nearest" });
  }, [current]);
  const clear = () => {
    setQuery("");
    setActive(0);
  };
  const toggle = (person: PickerPerson | undefined) => {
    if (!person) return;
    const on = chosen.includes(person.id);
    // One person at most (My tasks' "Zuweisen …", #1089): another replaces them.
    if (!on && reached && max === 1) {
      onChange([person.id]);
      if (query) clear();
      return;
    }
    if (!on && reached) return;
    onChange(on ? chosen.filter((x) => x !== person.id) : [...chosen, person.id]);
    if (query) clear();
  };
  // Addresses (typed, confirmed or pasted): members by their address,
  // everyone else as an external invitee. False when nothing could be added.
  const addAddresses = (found: ExternalInvitee[]) => {
    if (!externals || !found.length) return false;
    let ids = chosen;
    let next = external;
    for (const invitee of found) {
      const known = people.find((p) => p.email?.toLocaleLowerCase() === invitee.email.toLocaleLowerCase());
      if (known) {
        if (!ids.includes(known.id) && ids.length < max) ids = [...ids, known.id];
      } else if (externals.allowed && next.length < externals.max && !next.some((e) => e.email.toLocaleLowerCase() === invitee.email.toLocaleLowerCase())) {
        next = [...next, invitee];
      }
    }
    if (ids === chosen && next === external) return false;
    if (ids !== chosen) onChange(ids);
    if (next !== external) externals.onChange(next);
    return true;
  };
  const choose = (option: Option | undefined) => {
    if (!option) return;
    if (option.kind === "person") toggle(option.person);
    else if (option.kind === "external" && !offerBlocked && addAddresses([option.invitee])) clear();
  };
  const remove = (person: PickerPerson) => {
    onChange(chosen.filter((x) => x !== person.id));
    input.current?.focus();
  };
  const removeExternal = (invitee: ExternalInvitee) => {
    externals?.onChange(external.filter((e) => e !== invitee));
    input.current?.focus();
  };
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (!externals) return;
    const text = e.clipboardData.getData("text");
    if (!/[,;\n]/.test(text) || !text.includes("@")) return;
    const parts = text.split(/[\n,;]+/).map((part) => part.trim()).filter(Boolean);
    const found = parts.map(parseInvitee).filter((x): x is ExternalInvitee => !!x);
    if (!found.length) return;
    e.preventDefault();
    addAddresses(found);
    // What was no address stays in the field, to be corrected.
    setQuery(parts.filter((part) => !parseInvitee(part)).join(", "));
    setActive(0);
  };
  const emptyText = () => {
    if (!query.trim()) return t("Hier ist noch niemand sonst, den du auswählen kannst.", "There's nobody else here to choose yet.");
    if (externals && query.includes("@"))
      return externals.allowed
        ? t("Gib die ganze Adresse ein, um jemanden ohne Konto einzuladen.", "Type the whole address to invite someone without an account.")
        : externals.reason;
    return t("Niemand gefunden.", "Nobody found.");
  };
  const placeholder = picked.length || external.length ? "" : externals?.allowed ? t("Name oder E-Mail-Adresse", "Name or e-mail address") : t("Name suchen", "Search names");
  return (
    <div
      ref={box}
      className="people-picker"
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <label className={hideLabel ? "sr-only" : "people-picker-label"} htmlFor={`${id}-q`}>
        {label}
      </label>
      {/* A click beside the chips puts the caret into the search. */}
      <div className="people-picker-field" onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          input.current?.focus();
        }}>
        {picked.map((p) => (
          <span key={p.id} className="people-picker-chip">
            <Avatar name={p.name} userId={p.id} small />
            <span className="people-picker-chip-name">{p.name}</span>
            <button type="button" className="people-picker-chip-remove" aria-label={t(`${p.name} entfernen`, `Remove ${p.name}`)} onClick={() => remove(p)}>
              <X size={12} weight="bold" aria-hidden />
            </button>
          </span>
        ))}
        {external.map((e) => (
          <span key={e.email} className={`people-picker-chip external${externals?.allowed ? "" : " off"}`} title={externals?.allowed ? e.email : externals?.reason}>
            <EnvelopeSimple size={16} aria-hidden />
            <span className="people-picker-chip-name">{e.name || e.email}</span>
            <span className="people-picker-tag">{t("extern", "external")}</span>
            <button type="button" className="people-picker-chip-remove" aria-label={t(`${e.name || e.email} entfernen`, `Remove ${e.name || e.email}`)} onClick={() => removeExternal(e)}>
              <X size={12} weight="bold" aria-hidden />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={`${id}-q`}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={current >= 0 ? `${id}-${current}` : undefined}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          autoFocus={autoFocus}
          value={query}
          placeholder={placeholder}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onPaste={paste}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!focused) setFocused(true);
              if (shown.length) setActive((current + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
            } else if (e.key === "Enter") {
              // Never submits the surrounding form ("Kanal erstellen", "Einladen").
              e.preventDefault();
              choose(shown[current]);
            } else if ((e.key === "," || e.key === ";") && typed) {
              e.preventDefault();
              if (member) toggle(member);
              else if (!offerBlocked && addAddresses([typed])) clear();
            } else if (e.key === "Backspace" && !query && (picked.length || external.length)) {
              e.preventDefault();
              if (external.length) externals?.onChange(external.slice(0, -1));
              else onChange(chosen.slice(0, -1));
            }
          }}
        />
      </div>
      <p id={`${id}-hint`} className={`people-picker-hint${reached ? " full" : ""}`} aria-live="polite">
        {reached ? full : hint}
      </p>
      <ul ref={list} id={`${id}-list`} className="people-picker-list" role="listbox" aria-multiselectable aria-label={label} hidden={!shown.length}>
        {shown.map((option, index) => {
          if (option.kind === "external") {
            const e = option.invitee;
            return (
              <li
                key={`@${e.email}`}
                id={`${id}-${index}`}
                role="option"
                aria-selected={false}
                aria-disabled={offerBlocked || undefined}
                className={`people-picker-option${index === current ? " active" : ""}${offerBlocked ? " unavailable" : ""}`}
                onMouseDown={(ev) => ev.preventDefault()}
                onMouseMove={() => index !== current && setActive(index)}
                onClick={() => {
                  setActive(index);
                  choose(option);
                  input.current?.focus();
                }}
              >
                <span className="people-picker-mail" aria-hidden="true">
                  <EnvelopeSimple size={16} />
                </span>
                <span className="people-picker-text">
                  <span className="people-picker-name">
                    <span>{e.name ? `${e.name} <${e.email}>` : e.email}</span>
                  </span>
                  <span className={`people-picker-sub${offerBlocked ? " warn" : ""}`}>
                    {!externals?.allowed
                      ? t("Geht erst, wenn die Instanz E-Mails verschicken kann (SMTP).", "Needs the instance to send e-mail (SMTP).")
                      : externalsFull
                        ? t(`Höchstens ${externals.max} Adressen.`, `At most ${externals.max} addresses.`)
                        : t("Per E-Mail einladen (extern) – Enter oder Komma", "Invite by e-mail (external) – Enter or comma")}
                  </span>
                </span>
                <span className="people-picker-check" aria-hidden="true" />
              </li>
            );
          }
          const p = option.person;
          const away = option.kind === "unavailable";
          const on = chosen.includes(p.id);
          const blocked = away || (!on && reached && max !== 1);
          const status = presence[p.id]?.status?.emoji;
          return (
            <li
              key={p.id}
              id={`${id}-${index}`}
              role="option"
              aria-selected={on}
              aria-disabled={blocked || undefined}
              className={`people-picker-option${index === current ? " active" : ""}${away ? " unavailable" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => index !== current && setActive(index)}
              onClick={() => {
                setActive(index);
                choose(option);
                input.current?.focus();
              }}
            >
              <span className="chat-avatar-presence">
                <Avatar name={p.name} userId={p.id} />
                {workspaceId && <PresenceDot presence={presence[p.id]} />}
              </span>
              <span className="people-picker-text">
                <span className="people-picker-name">
                  <span>{p.name}</span>
                  {status && (
                    <span className="chat-status-emoji" aria-hidden="true">
                      {status}
                    </span>
                  )}
                </span>
                {away ? <span className="people-picker-sub">{unavailable?.reason}</span> : p.email && <span className="people-picker-sub">{p.email}</span>}
              </span>
              <span className="people-picker-check" aria-hidden="true">
                {on && <Check size={16} weight="bold" />}
              </span>
            </li>
          );
        })}
      </ul>
      {open && !shown.length && <p className="people-picker-empty">{emptyText()}</p>}
      {open && others.length > 0 && <p className="people-picker-hint">{unavailable?.hint}</p>}
    </div>
  );
}

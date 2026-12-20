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
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useId, useRef, useState, type ClipboardEvent } from "react";
import { Check, EnvelopeSimple, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar } from "@/modules/ui/ui/ui";
import { matchPeople } from "@/modules/chat/chat-client";
import { PresenceDot, usePresence } from "./presence";
import { cn } from "@/modules/ui/cn";
import { AVATAR_DOT, AVATAR_PRESENCE, STATUS_EMOJI } from "./chat-classes";

// A chosen person: picture or envelope, name, "extern", ×. no-select: the old
// classes (people-picker-chip…) matched the chrome rule [class*="-chip"].
const CHIP = cn("no-select inline-flex h-7 max-w-full min-w-0 items-center gap-1.25 rounded-control bg-hover py-0 pr-0.5 pl-0.75 text-sm [&_.avatar.small]:size-5.5");
const CHIP_NAME = cn("no-select min-w-0 truncate");
const CHIP_REMOVE = cn("no-select size-5.5 flex-none rounded-control p-0 text-secondary-text hover:[background:var(--border)] hover:text-foreground");
const OPTION = cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-control px-1.5 py-1.25 aria-disabled:cursor-not-allowed aria-disabled:opacity-(--disabled-opacity)");
const TEXT = cn("display-grid min-w-0 flex-1 leading-[1.3]");
const NAME = cn("flex min-w-0 items-center gap-1.5 [&>span:first-child]:truncate");
const SUB = cn("truncate text-sm text-muted-foreground");
const SUB_WARN = cn("overflow-hidden text-sm text-ellipsis text-danger");
const CHECK = cn("inline-flex w-4.5 flex-none text-primary");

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

type Option = { kind: "person"; person: PickerPerson } | { kind: "external"; invitee: ExternalInvitee };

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
}: {
  people: readonly PickerPerson[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  max: number;
  label: string;
  // Below the field; `full` replaces it once `max` people are chosen.
  hint?: string;
  full: string;
  // Shows who is online (modules/chat/ui/presence.tsx).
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
  const open = !listOnFocus || focused;
  // By name first, then by the start of the e-mail address.
  const byName = matchPeople(people, query, 200);
  const q = query.trim().toLocaleLowerCase();
  const matches = q ? [...byName, ...people.filter((p) => !byName.includes(p) && p.email?.toLocaleLowerCase().startsWith(q))] : byName;
  // A whole address that is nobody's here: offered first, so Enter invites it.
  const typed = externals && query.includes("@") ? parseInvitee(query) : null;
  const member = typed && people.find((p) => p.email?.toLocaleLowerCase() === typed.email.toLocaleLowerCase());
  const offer = typed && !member ? typed : null;
  const external = externals?.list ?? [];
  const externalsFull = !!externals && external.length >= externals.max;
  const offerBlocked = !!offer && (!externals?.allowed || externalsFull);
  const options: Option[] = [...(offer ? [{ kind: "external" as const, invitee: offer }] : []), ...matches.map((person) => ({ kind: "person" as const, person }))];
  const shown = open ? options : [];
  const current = Math.min(active, shown.length - 1);
  const reached = chosen.length >= max;
  const picked = chosen.map((c) => people.find((p) => p.id === c)).filter((p): p is PickerPerson => !!p);
  useLayoutSync(() => {
    // The highlighted option is found by its id: its class list holds only utilities.
    document.getElementById(`${id}-${current}`)?.scrollIntoView?.({ block: "nearest" });
  }, [id, current]);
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
    else if (!offerBlocked && addAddresses([option.invitee])) clear();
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
      className="flex min-w-0 flex-col gap-1.5"
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <label className={hideLabel ? "sr-only" : "m-0 block text-sm font-semibold text-secondary-text"} htmlFor={`${id}-q`}>
        {label}
      </label>
      {/* A click beside the chips puts the caret into the search. */}
      <div className="flex min-h-10 cursor-text flex-wrap items-center gap-1 rounded-control border border-border bg-background px-1.5 py-1 focus-within:border-ring focus-within:shadow-field-focus" onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          input.current?.focus();
        }}>
        {picked.map((p) => (
          <span key={p.id} className={CHIP}>
            <Avatar name={p.name} userId={p.id} small />
            <span className={CHIP_NAME}>{p.name}</span>
            <button type="button" className={CHIP_REMOVE} aria-label={t(`${p.name} entfernen`, `Remove ${p.name}`)} onClick={() => remove(p)}>
              <X size={12} weight="bold" aria-hidden />
            </button>
          </span>
        ))}
        {external.map((e) => (
          <span key={e.email} className={cn(CHIP, "[&>svg]:ms-1 [&>svg]:flex-none [&>svg]:text-secondary-text", !externals?.allowed && "opacity-60")} title={externals?.allowed ? e.email : externals?.reason}>
            <EnvelopeSimple size={16} aria-hidden />
            <span className={CHIP_NAME}>{e.name || e.email}</span>
            <span className="flex-none rounded-control bg-background px-1.5 text-xs leading-4.5 text-muted-foreground">{t("extern", "external")}</span>
            <button type="button" className={CHIP_REMOVE} aria-label={t(`${e.name || e.email} entfernen`, `Remove ${e.name || e.email}`)} onClick={() => removeExternal(e)}>
              <X size={12} weight="bold" aria-hidden />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={`${id}-q`}
          className="min-w-[8em] flex-[1_1_8em] rounded-none [border:0] [background:transparent] px-1.25 py-1 focus:shadow-off"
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
      <p id={`${id}-hint`} className={cn("m-0 text-sm text-muted-foreground empty:hidden", reached && "text-foreground")} aria-live="polite">
        {reached ? full : hint}
      </p>
      <div id={`${id}-list`} className="-mx-1.5 my-0 display-grid max-h-[min(20rem,42dvh)] list-none gap-px overflow-auto overscroll-contain p-0 [&[hidden]]:hidden" role="listbox" aria-multiselectable aria-label={label} hidden={!shown.length}>
        {shown.map((option, index) => {
          if (option.kind === "external") {
            const e = option.invitee;
            return (
              <div
                key={`@${e.email}`}
                id={`${id}-${index}`}
                role="option"
                aria-selected={false}
                aria-disabled={offerBlocked || undefined}
                className={cn(OPTION, index === current && "bg-hover")}
                onMouseDown={(ev) => ev.preventDefault()}
                onMouseMove={() => index !== current && setActive(index)}
                onClick={() => {
                  setActive(index);
                  choose(option);
                  input.current?.focus();
                }}
              >
                <span className={cn("inline-flex size-7.5 flex-none items-center justify-center rounded-[50%] bg-hover text-secondary-text", index === current && "bg-background")} aria-hidden="true">
                  <EnvelopeSimple size={16} />
                </span>
                <span className={TEXT}>
                  <span className={NAME}>
                    <span>{e.name ? `${e.name} <${e.email}>` : e.email}</span>
                  </span>
                  <span className={offerBlocked ? SUB_WARN : SUB}>
                    {!externals?.allowed
                      ? t("Geht erst, wenn die Instanz E-Mails verschicken kann (SMTP).", "Needs the instance to send e-mail (SMTP).")
                      : externalsFull
                        ? t(`Höchstens ${externals.max} Adressen.`, `At most ${externals.max} addresses.`)
                        : t("Per E-Mail einladen (extern) – Enter oder Komma", "Invite by e-mail (external) – Enter or comma")}
                  </span>
                </span>
                <span className={CHECK} aria-hidden="true" />
              </div>
            );
          }
          const p = option.person;
          const on = chosen.includes(p.id);
          const blocked = !on && reached && max !== 1;
          const status = presence[p.id]?.status?.emoji;
          return (
            <div
              key={p.id}
              id={`${id}-${index}`}
              role="option"
              aria-selected={on}
              aria-disabled={blocked || undefined}
              className={cn(OPTION, index === current && "bg-hover")}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => index !== current && setActive(index)}
              onClick={() => {
                setActive(index);
                toggle(p);
                input.current?.focus();
              }}
            >
              <span className={AVATAR_PRESENCE}>
                <Avatar name={p.name} userId={p.id} />
                {workspaceId && <PresenceDot presence={presence[p.id]} className={AVATAR_DOT} />}
              </span>
              <span className={TEXT}>
                <span className={NAME}>
                  <span>{p.name}</span>
                  {status && (
                    <span className={STATUS_EMOJI} aria-hidden="true">
                      {status}
                    </span>
                  )}
                </span>
                {p.email && <span className={SUB}>{p.email}</span>}
              </span>
              <span className={CHECK} aria-hidden="true">
                {on && <Check size={16} weight="bold" />}
              </span>
            </div>
          );
        })}
      </div>
      {open && !shown.length && <p className="m-0 px-0 pt-3.5 pb-1.5 text-center text-muted-foreground">{emptyText()}</p>}
    </div>
  );
}

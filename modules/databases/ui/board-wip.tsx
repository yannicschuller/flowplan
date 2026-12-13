"use client";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, useState } from "react";
import { Lock } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import type { View } from "@/modules/shared/types";

type Limits = NonNullable<View["wip"]>;

// Work-in-progress limits per board column: a number marks the column when
// it holds more; "lock" refuses further records.
export function BoardWipSettings({
  columns,
  wip,
  disabled,
  onChange,
}: {
  columns: { key: string; label: string }[];
  wip: Limits;
  disabled: boolean;
  onChange: (wip: Limits | undefined) => void;
}) {
  const t = useT();
  const set = (key: string, next: { max: number; lock?: boolean } | null) => {
    const all = { ...wip };
    if (next) all[key] = next;
    else delete all[key];
    onChange(Object.keys(all).length ? all : undefined);
  };
  // Typed limits not saved yet. Enter and leaving the field save them; when
  // the panel closes while a field still has focus (it unmounts without a
  // blur), the pending values are saved on unmount (#131).
  const drafts = useRef(new Map<string, string>());
  function commit(only?: string) {
    const all = { ...wip };
    let changed = false;
    for (const [key, value] of drafts.current) {
      if (only !== undefined && key !== only) continue;
      drafts.current.delete(key);
      const max = Math.round(Number(value));
      if (!value.trim()) {
        if (all[key]) {
          delete all[key];
          changed = true;
        }
      } else if (max >= 1 && max <= 999 && max !== all[key]?.max) {
        all[key] = { max, lock: all[key]?.lock };
        changed = true;
      }
    }
    if (changed) onChange(Object.keys(all).length ? all : undefined);
  }
  const commitOnClose = useEffectEvent(commit);
  useSubscription(() => {
    const pending = drafts.current;
    return () => {
      if (pending.size) commitOnClose();
    };
  }, []);
  // What a field shows (#720): its typed text until it is saved, then the
  // saved limit – a refused value (0, 1000) goes back, and a limit changed
  // elsewhere shows.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const save = (key: string) => {
    commit(key);
    setTyped(({ [key]: _done, ...rest }) => rest);
  };
  return (
    <fieldset className="board-wip">
      <legend>{t("WIP-Limits", "WIP limits")}</legend>
      <p className="muted">{t("Höchstzahl je Spalte; leer heißt ohne Limit.", "Maximum per column; empty means no limit.")}</p>
      {columns.map((c) => (
        <div className="board-wip-row display-grid grid-cols-[minmax(0,_1fr)_theme(--spacing-fixed-72)_auto] items-center gap-fixed-8" key={c.key}>
          <span>{c.label}</span>
          <input
            type="number"
            min={1}
            max={999}
            inputMode="numeric"
            aria-label={t(`Limit für ${c.label}`, `Limit for ${c.label}`)}
            disabled={disabled}
            value={typed[c.key] ?? String(wip[c.key]?.max ?? "")}
            onChange={(e) => {
              const value = e.target.value;
              drafts.current.set(c.key, value);
              setTyped((all) => ({ ...all, [c.key]: value }));
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              save(c.key);
            }}
            onBlur={() => save(c.key)}
          />
          <label className="checkbox-label">
            <input
              type="checkbox"
              disabled={disabled || !wip[c.key]}
              checked={!!wip[c.key]?.lock}
              onChange={(e) => wip[c.key] && set(c.key, { ...wip[c.key], lock: e.target.checked || undefined })}
            />
            {t("sperren", "lock")}
          </label>
        </div>
      ))}
    </fieldset>
  );
}

// "3/3" in a column header, marked when over the limit.
export function WipCount({ count, limit }: { count: number; limit?: { max: number; lock?: boolean } }) {
  const t = useT();
  if (!limit) return <span className="muted">{count}</span>;
  const over = count > limit.max,
    full = count >= limit.max;
  return (
    <span
      className={`wip-count${over ? " over" : full ? " full" : ""}`}
      title={
        over
          ? t(`Mehr als ${limit.max} – über dem WIP-Limit`, `More than ${limit.max} – over the WIP limit`)
          : limit.lock && full
            ? t("Voll: weitere Einträge werden abgelehnt", "Full: further records are refused")
            : t(`WIP-Limit ${limit.max}`, `WIP limit ${limit.max}`)
      }
    >
      {count}/{limit.max}
      {limit.lock && full && (
        <>
          {" "}
          <Lock className="wip-lock" size={11} weight="bold" role="img" aria-label={t("gesperrt", "locked")} />
        </>
      )}
    </span>
  );
}

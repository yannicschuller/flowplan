"use client";
// The entries of a card's menu (#811): in the focus mode ("…" above the
// card, ./focus-core.tsx) and on a row of the card list (./card-list.tsx).
// Edit, card info, bury, suspend, the flags (a level of their own), the due
// date and reset – each with its key in the focus mode. Rendered inside a
// Content of ../page-menu.tsx.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ArrowCounterClockwise, CalendarBlank, Flag, Info, PauseCircle, PencilSimple, PlayCircle, MoonStars, SunHorizon } from "@phosphor-icons/react";
import * as PageMenu from "../page-menu";
import { useT } from "../i18n";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { FLAGS, FLAG_NAMES, type CardOp } from "@/lib/study-actions";

export type CardOpRequest = {
  op: CardOp;
  flag?: number;
  due?: { days: number } | { date: string };
};
export type MenuCard = {
  studied: boolean;
  flag: number;
  suspended?: boolean;
  buried?: boolean;
};

export function CardMenuItems({
  card,
  run,
  onInfo,
  onEdit,
  onDue,
  offline = false,
  withKeys = false,
}: {
  card: MenuCard;
  run: (request: CardOpRequest) => void;
  onInfo: () => void;
  onEdit?: () => void;
  onDue: () => void;
  // Without a connection: the actions wait for one (only the record and
  // the information need none of them either – they are off too).
  offline?: boolean;
  // The focus mode's keys next to the entries.
  withKeys?: boolean;
}) {
  const t = useT();
  const hints = useKeyboardHints();
  const key = (combo: string) => (withKeys && hints.keys(combo) ? <small className="dropdown-hint">{hints.keys(combo)}</small> : null);
  return (
    <>
      <PageMenu.First>
        {offline && <Dropdown.Label className="menu-label study-menu-offline">{t("Ohne Verbindung nicht verfügbar", "Not available without a connection")}</Dropdown.Label>}
        {onEdit && (
          <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={onEdit}>
            <PencilSimple aria-hidden /> <span>{t("Eintrag bearbeiten", "Edit record")}</span>
            {key("E")}
          </Dropdown.Item>
        )}
        <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={onInfo}>
          <Info aria-hidden /> <span>{t("Karteninfo", "Card info")}</span>
          {key("I")}
        </Dropdown.Item>
        <Dropdown.Separator className="dropdown-separator" />
        {card.buried ? (
          <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={() => run({ op: "unbury" })}>
            <SunHorizon aria-hidden /> <span>{t("Zurückholen", "Unbury")}</span>
          </Dropdown.Item>
        ) : (
          <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={() => run({ op: "bury" })}>
            <MoonStars aria-hidden /> <span>{t("Bis morgen zurückstellen", "Bury until tomorrow")}</span>
            {key("-")}
          </Dropdown.Item>
        )}
        {card.suspended ? (
          <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={() => run({ op: "unsuspend" })}>
            <PlayCircle aria-hidden /> <span>{t("Wieder aufnehmen", "Unsuspend")}</span>
          </Dropdown.Item>
        ) : (
          <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={() => run({ op: "suspend" })}>
            <PauseCircle aria-hidden /> <span>{t("Aussetzen", "Suspend")}</span>
            {key("@")}
          </Dropdown.Item>
        )}
        <Dropdown.Separator className="dropdown-separator" />
      </PageMenu.First>
      <PageMenu.Sub
        label={t("Markierung", "Flag")}
        icon={card.flag > 0 ? <Flag aria-hidden weight="fill" className={`study-flag flag-${card.flag}`} /> : <Flag aria-hidden />}
        blocked={offline ? <></> : undefined}
      >
        {FLAGS.map((flag) => (
          <Dropdown.CheckboxItem key={flag} className="dropdown-item" checked={card.flag === flag} onSelect={() => run({ op: "flag", flag: card.flag === flag ? 0 : flag })}>
            <Flag aria-hidden weight="fill" className={`study-flag flag-${flag}`} /> <span>{t(FLAG_NAMES[flag].de, FLAG_NAMES[flag].en)}</span>
            {key(`Mod+${flag}`)}
          </Dropdown.CheckboxItem>
        ))}
        {card.flag > 0 && (
          <Dropdown.Item className="dropdown-item" onSelect={() => run({ op: "flag", flag: 0 })}>
            <Flag aria-hidden /> <span>{t("Markierung entfernen", "Remove flag")}</span>
          </Dropdown.Item>
        )}
      </PageMenu.Sub>
      {card.studied && (
        <PageMenu.First>
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={onDue}>
            <CalendarBlank aria-hidden /> <span>{t("Fälligkeit festlegen …", "Set due date …")}</span>
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" disabled={offline} onSelect={() => run({ op: "reset" })}>
            <ArrowCounterClockwise aria-hidden /> <span>{t("Zurücksetzen (wieder neu)", "Reset (new again)")}</span>
          </Dropdown.Item>
        </PageMenu.First>
      )}
    </>
  );
}

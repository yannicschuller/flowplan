"use client";
// The one menu of a record (#2032): its entries are written here once, in
// one order and with one wording, for the right click in every view, the ⋯
// of a phone's card, the ⋯ in the open record's head and its sheet on phones
// (PhoneRecordMenu, components/database-phone.tsx). A place leaves out what
// does not apply there; it never renames or reorders. The first level holds
// what one does with a record, "Mehr" the rest, and what moves it to the
// trash comes last.
import { useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  ArrowSquareOut,
  ArrowsDownUp,
  ArrowsLeftRight,
  ArrowsOutLineHorizontal,
  BellRinging,
  BookOpen,
  CalendarX,
  Check,
  CheckCircle,
  CheckSquare,
  CircleHalf,
  Copy,
  CopySimple,
  DotsThree,
  Image as ImageIcon,
  NotePencil,
  PencilSimple,
  QrCode,
  SlidersHorizontal,
  Smiley,
  Sparkle,
  SquaresFour,
  Trash,
  TreeStructure,
  UsersThree,
} from "@phosphor-icons/react";
import { useT } from "./i18n";
import * as Menu from "./page-menu";
import { openAsItems } from "./open-as-menu";
import { useRecordExports, type RecordExports } from "./record-export";
import { safeCollisionPadding } from "./safe-area";
import { useMedia } from "./use-media";
import { markFocus, returnFocus } from "./dialog-focus";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import type { PageOpenPref } from "@/lib/page-open-pref";

export type RecordMenuEntry = {
  id: string;
  icon: ReactNode;
  label: string;
  run: () => void;
  title?: string;
  disabled?: boolean;
  danger?: boolean;
  // What is on: a panel that is open, or (`toggle`) a setting.
  checked?: boolean;
  toggle?: boolean;
  // A submenu (the ways to open it) instead of `run`.
  entries?: RecordMenuEntry[];
};
type Panel = { on: boolean; run: () => void };

// What a place can do with its record; what is missing is left out.
export type RecordMenuActions = {
  // More than one: a selection. Only what works for several is offered.
  count?: number;
  // Not for the open record.
  open?: (mode: PageOpenPref) => void;
  // On a phone a record opens one way, across the screen.
  opensOneWay?: boolean;
  // A phone's card: ticking off and the status without opening it.
  done?: { label: string; run: () => void };
  status?: { label: string; run: () => void };
  // The sheet of the open record: what has a button in its head elsewhere.
  reading?: Panel;
  duplicate?: () => void;
  // "Als Untereintrag duplizieren" (#1939): in databases with a parent property.
  duplicateBelow?: () => void;
  // "Erinnern …" (#810): a reminder of the record for oneself.
  remind?: () => void;
  move?: () => void;
  copy?: () => void;
  select?: Panel;
  exports?: RecordExports;
  // The record's QR code, or the labels of several (#448).
  qr?: () => void;
  // "Vorlage anwenden …" (components/apply-template.tsx).
  applyTemplate?: () => void;
  toPage?: () => void;
  // "Titel mit KI vorschlagen" (#805, components/ai-title-suggest.tsx).
  suggestTitle?: () => void;
  summarize?: { disabled: boolean; run: () => void };
  // "Termin entfernen" (#970): in a timeline or calendar.
  unschedule?: () => void;
  icon?: { set: boolean; run: () => void };
  cover?: { set: boolean; run: () => void };
  access?: Panel;
  arrange?: Panel;
  layout?: Panel;
  fullWidth?: Panel & { title?: string; disabled?: boolean };
  remove?: () => void;
};

export type RecordMenuModel = { first: RecordMenuEntry[][]; more: RecordMenuEntry[][]; remove: RecordMenuEntry | null };

type T = ReturnType<typeof useT>;
type Maybe = RecordMenuEntry | false | undefined;
const groups = (...list: Maybe[][]) => list.map((group) => group.filter((entry): entry is RecordMenuEntry => !!entry)).filter((group) => group.length);

export function recordMenu(t: T, a: RecordMenuActions, exports: RecordMenuEntry[] = []): RecordMenuModel {
  const n = a.count ?? 1,
    many = n > 1;
  const { open, done, status, reading, select, summarize, icon, cover, access, arrange, layout, fullWidth } = a;
  const qr: Maybe = a.qr && { id: "qr", icon: <QrCode />, label: many ? t(`QR-Etiketten für ${n} drucken …`, `Print QR labels for ${n} …`) : t("QR-Code", "QR code"), run: a.qr };
  const first = groups(
    [
      open && !many && {
        id: "open",
        icon: <ArrowSquareOut />,
        label: t("Öffnen", "Open"),
        run: () => open("center"),
        ...(a.opensOneWay ? {} : { entries: openAsItems(t, { beside: true }, open).flatMap((item, i) => (item === "separator" ? [] : [{ id: `open-${i}`, icon: item.icon, label: item.label, run: item.run }])) }),
      },
      done && { id: "done", icon: <CheckCircle />, ...done },
      status && { id: "status", icon: <CircleHalf />, ...status },
      reading && { id: "reading", icon: reading.on ? <PencilSimple /> : <BookOpen />, label: reading.on ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode"), run: reading.run },
    ],
    [
      a.duplicate && { id: "duplicate", icon: <CopySimple />, label: many ? t(`${n} duplizieren`, `Duplicate ${n}`) : t("Duplizieren", "Duplicate"), run: a.duplicate },
      a.duplicateBelow && !many && { id: "duplicate-below", icon: <TreeStructure />, label: t("Als Untereintrag duplizieren", "Duplicate as sub-record"), run: a.duplicateBelow },
      a.remind && !many && { id: "remind", icon: <BellRinging />, label: t("Erinnern …", "Remind me …"), run: a.remind },
      a.move && { id: "move", icon: <ArrowsLeftRight />, label: many ? t(`${n} verschieben nach …`, `Move ${n} to …`) : t("Verschieben nach …", "Move to …"), run: a.move },
      a.copy && { id: "copy", icon: <Copy />, label: many ? t(`${n} kopieren nach …`, `Copy ${n} to …`) : t("Kopieren nach …", "Copy to …"), run: a.copy },
      // Alone it needs no level of its own.
      many && qr,
    ],
  );
  const more = many
    ? []
    : groups(
        [select && { id: "select", icon: <CheckSquare />, label: select.on ? t("Auswahl aufheben", "Deselect") : t("Auswählen", "Select"), run: select.run }],
        exports,
        [
          qr,
          a.applyTemplate && { id: "template", icon: <SquaresFour />, label: t("Vorlage anwenden …", "Apply template …"), run: a.applyTemplate },
          a.toPage && { id: "to-page", icon: <NotePencil />, label: t("In Seite umwandeln …", "Turn into page …"), run: a.toPage },
          a.suggestTitle && { id: "suggest-title", icon: <Sparkle />, label: t("Titel mit KI vorschlagen", "Suggest a title with AI"), run: a.suggestTitle },
          summarize && { id: "summary", icon: <Sparkle />, label: t("Mit KI zusammenfassen", "Summarise with AI"), ...summarize },
          a.unschedule && { id: "unschedule", icon: <CalendarX />, label: t("Termin entfernen", "Unschedule"), run: a.unschedule },
        ],
        [
          icon && { id: "icon", icon: <Smiley />, label: icon.set ? t("Symbol ändern …", "Change icon …") : t("Symbol hinzufügen …", "Add icon …"), run: icon.run },
          cover && { id: "cover", icon: <ImageIcon />, label: cover.set ? t("Cover ändern …", "Change cover …") : t("Cover hinzufügen …", "Add cover …"), run: cover.run },
          access && { id: "access", icon: <UsersThree />, label: t("Rechte des Eintrags", "Record permissions"), checked: access.on, run: access.run },
          arrange && { id: "arrange", icon: <ArrowsDownUp />, label: t("Eigenschaften anordnen", "Arrange properties"), checked: arrange.on, run: arrange.run },
          layout && { id: "layout", icon: <SlidersHorizontal />, label: t("Layout anpassen", "Adjust layout"), checked: layout.on, run: layout.run },
          fullWidth && { id: "full-width", icon: <ArrowsOutLineHorizontal />, label: t("Volle Breite", "Full width"), checked: fullWidth.on, toggle: true, title: fullWidth.title, disabled: fullWidth.disabled, run: fullWidth.run },
        ],
      );
  return {
    first,
    more,
    remove: a.remove ? { id: "delete", icon: <Trash />, label: many ? t(`${n} in den Papierkorb`, `Move ${n} to trash`) : t("In den Papierkorb", "Move to trash"), danger: true, run: a.remove } : null,
  };
}

/** The menu of one place; `busy` while a file is being made for it. */
export function useRecordMenu(actions: RecordMenuActions) {
  const t = useT();
  const { items, busy } = useRecordExports(actions.exports);
  return { menu: recordMenu(t, actions, items), busy };
}

function Entry({ entry }: { entry: RecordMenuEntry }) {
  const props = {
    className: `dropdown-item${entry.danger ? " danger" : ""}`,
    disabled: entry.disabled,
    title: entry.title,
    onSelect: entry.run,
  };
  if (entry.entries)
    return (
      <Menu.Sub label={entry.label} icon={entry.icon}>
        {entry.entries.map((way) => (
          <Entry key={way.id} entry={way} />
        ))}
      </Menu.Sub>
    );
  if (entry.checked === undefined)
    return (
      <Menu.Item {...props}>
        {entry.icon}
        <span>{entry.label}</span>
      </Menu.Item>
    );
  if (entry.toggle)
    return (
      <Menu.SwitchItem className={props.className} disabled={entry.disabled} title={entry.title} on={entry.checked} onSwitch={entry.run}>
        {entry.icon}
        <span>{entry.label}</span>
      </Menu.SwitchItem>
    );
  return (
    <Menu.CheckboxItem {...props} checked={entry.checked}>
      {entry.icon}
      <span>{entry.label}</span>
      {entry.checked && <Check size={14} className="dropdown-hint" aria-hidden />}
    </Menu.CheckboxItem>
  );
}

function Groups({ groups }: { groups: RecordMenuEntry[][] }) {
  return groups.map((group, i) => (
    <Menu.Group key={group[0].id}>
      {i > 0 && <Menu.Separator className="dropdown-separator" />}
      {group.map((entry) => (
        <Entry key={entry.id} entry={entry} />
      ))}
    </Menu.Group>
  ));
}

type ContentProps = Omit<Parameters<typeof Menu.Content>[0], "sheet" | "children">;

// The content of a dropdown menu; on phones a sheet with "Mehr" as a level.
export function RecordMenuContent({ menu, ...props }: { menu: RecordMenuModel } & ContentProps) {
  const sheet = useMedia(SHEET_MEDIA);
  // The ways to open it are a level of their own, outside First.
  const [ways] = menu.first.flat().filter((entry) => entry.entries);
  const first = menu.first.map((group) => group.filter((entry) => entry !== ways)).filter((group) => group.length);
  return (
    <Menu.Content sheet={sheet} className="dropdown" sideOffset={4} collisionPadding={safeCollisionPadding()} {...props}>
      {ways && <Entry entry={ways} />}
      <Menu.First>
        {ways && first.length > 0 && <Menu.Separator className="dropdown-separator" />}
        <Groups groups={first} />
      </Menu.First>
      {menu.more.length > 0 && (
        <Menu.More>
          <Groups groups={menu.more} />
        </Menu.More>
      )}
      {menu.remove && (
        <Menu.First>
          <Menu.Separator className="dropdown-separator" />
          <Entry entry={menu.remove} />
        </Menu.First>
      )}
    </Menu.Content>
  );
}

/** The same, for a menu whose button knows nothing of it (a card's ⋯). */
export function RecordMenu({ actions, ...props }: { actions: RecordMenuActions } & ContentProps) {
  return <RecordMenuContent menu={useRecordMenu(actions).menu} {...props} />;
}

/** At the pointer: a right click on a record, or on one of several selected. */
export function RecordContextMenu({ x, y, actions, onClose }: { x: number; y: number; actions: RecordMenuActions; onClose: () => void }) {
  const t = useT();
  // Opened with nothing focused: nowhere to go back to.
  const [opener] = useState(() => (document.activeElement === document.body ? [] : markFocus()));
  return (
    <Dropdown.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Dropdown.Trigger asChild>
        <span className="context-anchor" style={{ left: x, top: y }} aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <RecordMenu
          actions={actions}
          align="start"
          sideOffset={2}
          aria-label={t("Eintrag", "Record")}
          onCloseAutoFocus={(e) => {
            // Its trigger is a point on the screen.
            e.preventDefault();
            returnFocus(opener);
          }}
        />
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

/** "Weitere Aktionen" in the head of the open record. */
export function RecordMoreMenu({ actions }: { actions: RecordMenuActions }) {
  const t = useT();
  const { menu, busy } = useRecordMenu(actions);
  const label = t("Weitere Aktionen", "More actions");
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button type="button" className="icon-button" aria-label={label} title={label} aria-busy={busy || undefined}>
          <DotsThree size={17} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <RecordMenuContent menu={menu} align="end" />
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

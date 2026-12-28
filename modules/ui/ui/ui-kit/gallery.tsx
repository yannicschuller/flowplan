"use client";
// Every building block of modules/ui/ui/ui-kit in its variants and states on
// one page (/ui-kit, app/ui-kit/page.tsx) – for the UI gallery (scene
// "ui-kit") and for looking at a change of app/ui-kit.css. Not linked from
// the app; it holds no data. The headings are the components' names and the
// captions their props (code, not UI text); the samples reuse the app's
// translated texts.
import {
  Archive,
  CalendarBlank,
  Copy,
  DotsThree,
  FileText,
  Funnel,
  Gear,
  House,
  MagnifyingGlass,
  PaperPlaneTilt,
  PencilSimple,
  Plus,
  SortAscending,
  Star,
  Tag as TagIcon,
  Trash,
  Tray,
  CheckSquare,
} from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { ConfirmButton, CopyButton } from "../confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { Button, Chip, CountBadge, IconButton } from "./controls";
import { DialogHeader, EmptyState, SheetHeader } from "./panels";
import { ListRow, SectionHeader } from "./rows";

const SIZES = ["sm", "md", "lg"] as const;
const VARIANTS = ["primary", "secondary", "ghost", "danger"] as const;

function Line({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="ui-kit-line">
      <code>{caption}</code>
      {children}
    </div>
  );
}

function Section({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="ui-kit-section" aria-labelledby={`ui-kit-${name}`}>
      <h2 id={`ui-kit-${name}`}>{name}</h2>
      {children}
    </section>
  );
}

export function UiKitGallery() {
  const t = useT();
  const [filterOn, setFilterOn] = useState(true);
  const [starred, setStarred] = useState(true);
  const [openFolder, setOpenFolder] = useState(true);
  const [favouritesFolded, setFavouritesFolded] = useState(false);
  const none = () => {};
  const rowActions = (
    <>
      <IconButton size="sm" label={t("Mehr", "More")} icon={<DotsThree weight="bold" />} />
      <IconButton size="sm" label={t("Neue Seite", "New page")} icon={<Plus />} />
    </>
  );
  return (
    <main className="ui-kit-page">
      <h1>modules/ui/ui/ui-kit</h1>

      <Section name="Button">
        {VARIANTS.map((variant) => (
          <Line key={variant} caption={`variant="${variant}"`}>
            {SIZES.map((size) => (
              <Button key={size} variant={variant} size={size} icon={variant === "danger" ? <Trash /> : <Plus />}>
                {variant === "danger" ? t("Löschen", "Delete") : t("Neue Seite", "New page")}
              </Button>
            ))}
          </Line>
        ))}
        <Line caption="shortcut">
          <Button variant="primary" icon={<Plus />} shortcut="⌘N">
            {t("Neu", "New")}
          </Button>
          <Button icon={<MagnifyingGlass />} shortcut="⌘K">
            {t("Suchen", "Search")}
          </Button>
        </Line>
        <Line caption="loading / disabled">
          <Button variant="primary" loading>
            {t("Speichern", "Save")}
          </Button>
          <Button loading>{t("Speichern", "Save")}</Button>
          <Button variant="primary" disabled>
            {t("Speichern", "Save")}
          </Button>
          <Button disabled>{t("Abbrechen", "Cancel")}</Button>
          <Button variant="ghost" disabled>
            {t("Abbrechen", "Cancel")}
          </Button>
        </Line>
      </Section>

      <Section name="ConfirmButton / CopyButton">
        {(["idle", "busy", "done"] as const).map((state) => (
          <Line key={state} caption={`state="${state}"`}>
            <ConfirmButton className="button" state={state} icon={<Copy />} done={t("Kopiert", "Copied")}>
              {t("Kopieren", "Copy")}
            </ConfirmButton>
            <ConfirmButton className="button primary" state={state} done={t("Gespeichert", "Saved")}>
              {t("Speichern", "Save")}
            </ConfirmButton>
            <ConfirmButton className="button compact" state={state} icon={<PaperPlaneTilt />} done={t("Gesendet", "Sent")}>
              {t("Testnachricht senden", "Send test message")}
            </ConfirmButton>
            <ConfirmButton className="icon-button" state={state} icon={<Copy size={16} />} done={t("Kopiert", "Copied")} label={t("Link kopieren", "Copy link")} />
          </Line>
        ))}
        <Line caption="CopyButton">
          <CopyButton className="button" value="https://example.org" />
        </Line>
      </Section>

      <Section name="IconButton">
        {SIZES.map((size) => (
          <Line key={size} caption={`size="${size}"`}>
            <IconButton size={size} label={t("Einstellungen", "Settings")} icon={<Gear />} />
            <IconButton size={size} label={t("Mehr", "More")} icon={<DotsThree weight="bold" />} />
            <IconButton size={size} label={t("Favoriten", "Favourites")} icon={<Star weight={starred ? "fill" : "regular"} />} pressed={starred} onClick={() => setStarred(!starred)} />
            <IconButton size={size} label={t("Bearbeiten", "Edit")} icon={<PencilSimple />} active />
            <IconButton size={size} label={t("Löschen", "Delete")} icon={<Trash />} disabled />
          </Line>
        ))}
      </Section>

      <Section name="Chip">
        <Line caption="plain / icon / caret">
          <Chip>{t("Web", "Web")}</Chip>
          <Chip icon={<Funnel />} onClick={none} caret>
            {t("Filter", "Filter||noun")}
          </Chip>
          <Chip icon={<SortAscending />} onClick={none} caret expanded>
            {t("Sortieren", "Sort")}
          </Chip>
        </Line>
        <Line caption="pressed">
          <Chip icon={<Funnel />} onClick={() => setFilterOn(!filterOn)} pressed={filterOn}>
            {t("Ungelesen", "Unread")}
          </Chip>
          <Chip icon={<CheckSquare />} pressed>
            {t("Fertig", "Done")}
          </Chip>
        </Line>
        <Line caption="onRemove">
          <Chip icon={<TagIcon />} onRemove={none} removeLabel={t("Entfernen", "Remove")}>
            {t("Roadmap", "Roadmap")}
          </Chip>
          <Chip icon={<Funnel />} onClick={none} pressed onRemove={none} removeLabel={t("Filter entfernen", "Remove filter")}>
            {t("Stand", "Status")}: {t("Fertig", "Done")}
          </Chip>
          <Chip onRemove={none} removeLabel={t("Entfernen", "Remove")} disabled>
            {t("Archiviert", "Archived")}
          </Chip>
        </Line>
      </Section>

      <Section name="CountBadge">
        <Line caption="quiet / emphasis">
          <CountBadge count={7} />
          <CountBadge count={128} />
          <CountBadge count={3} emphasis />
          <CountBadge count={240} emphasis />
          <CountBadge count={0} showZero />
        </Line>
      </Section>

      <Section name="ListRow · SectionHeader">
        <div className="ui-kit-grid">
          <div className="ui-kit-panel">
            <ListRow icon={<MagnifyingGlass />} title={t("Suchen", "Search")} count={<kbd>⌘K</kbd>} onClick={none} />
            <ListRow icon={<House />} title={t("Startseite", "Home")} active href="#ui-kit" />
            <ListRow icon={<Tray />} title={t("Posteingang", "Inbox")} count={<CountBadge count={4} emphasis />} onClick={none} />
            <ListRow icon={<CheckSquare />} title={t("Aufgaben", "Tasks")} count={12} onClick={none} />
            <SectionHeader
              label={t("Favoriten", "Favourites")}
              collapsed={favouritesFolded}
              onToggle={() => setFavouritesFolded(!favouritesFolded)}
              actions={<IconButton size="sm" label={t("Mehr", "More")} icon={<DotsThree weight="bold" />} />}
            />
            {!favouritesFolded && (
              <>
                <ListRow icon={<Star />} title={t("Roadmap", "Roadmap")} actions={rowActions} onClick={none} />
                <ListRow icon={<CalendarBlank />} title={t("Meeting-Notizen", "Meeting notes")} subtitle={t("Heute", "Today")} onClick={none} />
              </>
            )}
          </div>
          <div className="ui-kit-panel">
            <SectionHeader label={t("Teamspace", "Teamspace")} actions={<IconButton size="sm" label={t("Neue Seite", "New page")} icon={<Plus />} />} />
            <ListRow icon={<FileText />} title={t("Projekte", "Projects")} count={3} expanded={openFolder} onToggle={() => setOpenFolder(!openFolder)} actions={rowActions} onClick={none} />
            {openFolder && (
              <>
                <ListRow level={1} icon={<FileText />} title={t("Projektplanung", "Project plan")} expanded onToggle={none} onClick={none} />
                <ListRow level={2} leaf icon={<FileText />} title={t("Erste Schritte", "Getting started")} active onClick={none} />
                <ListRow level={2} leaf icon={<FileText />} title={t("Ideen", "Ideas")} actions={rowActions} onClick={none} />
                <ListRow level={1} leaf icon={<Archive />} title={t("Archiviert", "Archived")} muted onClick={none} />
              </>
            )}
            <ListRow leaf icon={<FileText />} title={t("Seiten durchsuchen", "Search pages")} disabled />
          </div>
        </div>
      </Section>

      <Section name="EmptyState">
        <div className="ui-kit-grid">
          <div className="ui-kit-panel">
            <EmptyState
              icon={<TagIcon />}
              title={t("Noch keine Tags", "No tags yet")}
              text={t("Unter dem Titel einer Seite fügst du mit „+ Tag“ einen hinzu.", "Add one under a page's title with “+ Tag”.")}
              action={
                <Button variant="primary" icon={<Plus />}>
                  {t("Tag hinzufügen", "Add a tag")}
                </Button>
              }
            />
          </div>
          <div className="ui-kit-panel">
            <EmptyState size="sm" icon={<Trash />} title={t("Dein Papierkorb ist leer.", "Your trash is empty.")} />
          </div>
        </div>
      </Section>

      <Section name="DialogHeader · SheetHeader">
        <div className="ui-kit-grid">
          <div className="ui-kit-dialog">
            <DialogHeader title={t("Einstellungen", "Settings")} onClose={none} />
            <p>{t("Seiten durchsuchen", "Search pages")}</p>
          </div>
          <div className="ui-kit-dialog">
            <DialogHeader
              title={t("Projektplanung", "Project plan")}
              subtitle={t("Teamspace", "Teamspace")}
              onClose={none}
              stuck
              actions={<IconButton label={t("Mehr", "More")} icon={<DotsThree weight="bold" />} />}
            />
            <p>{t("Seiten durchsuchen", "Search pages")}</p>
          </div>
          <div className="ui-kit-dialog">
            <SheetHeader title={t("Filter", "Filter||noun")} onClose={none} />
            <p>{t("Seiten durchsuchen", "Search pages")}</p>
          </div>
        </div>
      </Section>
    </main>
  );
}

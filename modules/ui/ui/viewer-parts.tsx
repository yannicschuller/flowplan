// The frame the file viewers share (Tailwind, the fork, unit U2): the
// spreadsheet, office, HTML, 3D and drawing viewers are a screen over the
// page with a bar (icon, name, format, actions), an optional row of tools,
// a note, the stage and a footer. These were the 3D viewer's classes
// (`viewer3d-*` of viewer3d.css), which the other viewers borrowed.
// Clear of the safe areas (#721): the app's tokens (zero in the Android
// app), never raw env() – the sides and the bottom here, the top in the bar.
// `viewer3d-format` and `viewer3d-stage` stay as hooks for the tests, without styles.
import type { ComponentProps, ReactNode, Ref } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";

type Children = { className?: string; children?: ReactNode };

// The screen itself, focused when it opens (use-viewer-dialog.ts): no ring round it.
export function ViewerDialog({ label, dialogRef, className, children }: Children & { label: string; dialogRef: Ref<HTMLDivElement> }) {
  return (
    <div
      className={cn("position-fixed inset-0 z-(--z-viewer) flex flex-col pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) bg-background text-foreground animate-fade-in focus:outline-none print:hidden", className)}
      data-window-view=""
      role="dialog"
      aria-modal="true"
      aria-label={label}
      ref={dialogRef}
      tabIndex={-1}
    >
      {children}
    </div>
  );
}

// The bar: the file's icon, its name, its format (hidden on a phone) and the actions on the right
// (no-select: the chrome rule of globals.css, which matched the old `viewer3d-actions`).
export function ViewerBar({ icon, name, format, children }: { icon: ReactNode; name: string; format: ReactNode; children: ReactNode }) {
  return (
    <header data-window-bar="" className="flex items-center gap-2.5 min-h-[calc(3.25rem+var(--safe-top,0rem))] pt-[calc(0.375rem+var(--safe-top,0rem))] pr-3 pb-1.5 pl-4 border-b border-b-border bg-surface [&>svg]:shrink-0 [&>svg]:text-primary">
      {icon}
      <strong className="min-w-0 truncate text-base" title={name}>
        {name}
      </strong>
      <span className="viewer3d-format shrink-0 py-px px-1.75 border border-border rounded-control text-secondary-text text-xs font-semibold tracking-[0.03em] max-sm:hidden">{format}</span>
      <span className="no-select flex items-center gap-0.5 ml-auto">{children}</span>
    </header>
  );
}

// A row of tools under the bar; on a phone two rows rather than tools out of sight.
export function ViewerTools({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1 py-1.5 px-3 border-b border-b-border bg-surface overflow-x-auto scrollbar-none max-sm:flex-wrap max-sm:gap-y-1.5 max-sm:px-2" role="toolbar" aria-label={label}>
      {children}
    </div>
  );
}

// A tool: an icon, or an icon and a word (`labelled`: the word, and any
// other text in it, hidden on a phone). Pressed or open: the accent, also under the
// pointer; the hover colour only on an enabled tool that is neither.
export function ViewerTool({ labelled, className, ...props }: ComponentProps<"button"> & { labelled?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1.5 min-w-8.5 h-8.5 py-0 px-2 rounded-[0.5rem] bg-transparent text-secondary-text text-md cursor-pointer [&:hover:not(:disabled):not([aria-pressed=true]):not([aria-expanded=true])]:bg-hover [&:hover:not(:disabled):not([aria-pressed=true]):not([aria-expanded=true])]:text-foreground aria-pressed:bg-blue-light aria-pressed:text-accent-strong aria-expanded:bg-blue-light aria-expanded:text-accent-strong disabled:opacity-(--disabled-opacity) disabled:cursor-default focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
        labelled && "max-sm:[&_span]:hidden",
        className,
      )}
      {...props}
    />
  );
}

export function ViewerDivider() {
  return <span className="shrink-0 w-px h-5.5 mx-1 bg-border max-sm:hidden" aria-hidden />;
}

// A note under the bar (#726): an icon and a line of text (`div`: with controls in it).
export function ViewerNote({ div, className, children }: Children & { div?: boolean }) {
  const Tag = div ? "div" : "p";
  return <Tag className={cn("flex items-center gap-2 m-0 py-1.75 px-4 border-b border-b-border bg-surface text-secondary-text text-md leading-snug [&_svg]:shrink-0 max-sm:py-1.5 max-sm:px-3 max-sm:text-sm", className)}>{children}</Tag>;
}

// The stage: what the viewer shows, filling the rest of the screen. The 3D
// viewer's soft light behind the model, or (`plain`) the page's background.
// --viewcube-size: the 3D viewer's view cube and the hint that keeps clear of it.
export function ViewerStage({ plain, stageRef, className, children, ...props }: Children & { plain?: boolean; stageRef?: Ref<HTMLDivElement> } & Omit<ComponentProps<"div">, "ref">) {
  return (
    <div
      className={cn("viewer3d-stage relative flex-1 min-h-0 overflow-hidden [--viewcube-size:4.75rem] max-sm:[--viewcube-size:3.625rem]", plain ? "bg-background" : "bg-viewer-stage", className)}
      ref={stageRef}
      {...props}
    >
      {children}
    </div>
  );
}

// A message in the middle of the stage: loading, empty, or (`error`) what went wrong.
export function ViewerMessage({ error, className, children, ...props }: Children & { error?: boolean } & ComponentProps<"p">) {
  return (
    <p className={cn("absolute inset-0 flex items-center justify-center m-0 p-6 text-secondary-text text-center leading-normal", error && "text-foreground", className)} {...props}>
      {children}
    </p>
  );
}

// Why a preview route (…/html, …/sheet, …/office) did not answer with the file.
export type PreviewProblem = "large" | "missing" | "unreadable" | "failed";
export const previewProblem = (status: number): PreviewProblem =>
  status === 413 ? "large" : status === 422 ? "unreadable" : [403, 404, 410, 415].includes(status) ? "missing" : "failed";

// What went wrong, with the download below it unless the file is gone (an
// alert). `text`: the viewer's own words for it, in place of the general ones.
export function ViewerProblem({ problem, text, src, name }: { problem: PreviewProblem; text?: string; src: string; name: string }) {
  const t = useT();
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 m-0 p-6 text-foreground text-center leading-normal [&_p]:max-w-105 [&_p]:m-0" role="alert">
      <p>
        {text ||
          (problem === "large"
            ? t("Die Datei ist zu groß für die Vorschau. Du kannst sie herunterladen.", "The file is too large for the preview. You can download it.")
            : problem === "missing"
              ? t("Diese Datei ist nicht (mehr) verfügbar.", "This file is not available (any more).")
              : t("Die Vorschau konnte nicht geladen werden. Du kannst die Datei herunterladen.", "The preview could not be loaded. You can download the file."))}
      </p>
      {problem !== "missing" && (
        <a className="button" href={src} download={name}>
          <DownloadSimple size={16} aria-hidden /> {t("Herunterladen", "Download")}
        </a>
      )}
    </div>
  );
}

// The hint over the canvas while measuring: centred at the top, clear of
// the view cube in the corner; on a phone at the bottom, in lines.
export function ViewerHint({ children }: { children: ReactNode }) {
  return (
    <p
      className="absolute top-3 left-1/2 max-w-[calc(100%-2*(var(--viewcube-size)*1.75+0.75rem))] m-0 py-1.5 px-3 border border-border rounded-control bg-background text-foreground text-md shadow-hint [transform:translateX(-50%)] whitespace-nowrap pointer-events-none max-sm:top-auto max-sm:bottom-3 max-sm:max-w-[calc(100%-2rem)] max-sm:whitespace-normal max-sm:w-max max-sm:text-center"
      role="status"
    >
      {children}
    </p>
  );
}

// The footer with the model's or drawing's details.
export function ViewerInfo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <footer className="flex flex-wrap items-center gap-y-1.5 gap-x-4 py-2 px-4 border-t border-t-border bg-surface text-md [&_strong]:tabular-nums" aria-label={label}>
      {children}
    </footer>
  );
}

// The measured distances in the footer, each with its remove button.
export function ViewerMeasurements({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ol className="flex flex-wrap gap-y-1 gap-x-3 m-0 p-0 list-none [&>li]:inline-flex [&>li]:items-center [&>li]:gap-1" aria-label={label} aria-live="polite">
      {children}
    </ol>
  );
}

// A distance: orange, lighter on dark. `viewer3d-distance` stays as a hook for the tests.
export function ViewerDistance({ children }: { children: ReactNode }) {
  return <strong className="viewer3d-distance text-measure dark:text-measure-dark">{children}</strong>;
}

import type { Icon } from "@phosphor-icons/react";
import { cn } from "@/modules/ui/cn";
import type { Tone } from "@/modules/ui/ui/form-primitives";
import { iconColors } from "./monitoring-icon-colors";
import { TONE_ICON } from "./monitoring-parts";

export type HealthTile = { key: string; title: string; tone: Tone; detail: string; href: string; icon: Icon };

export function HealthTiles({ tiles, label, word, calls = false }: {
  tiles: HealthTile[];
  label: string;
  word: (tone: Tone) => string;
  calls?: boolean;
}) {
  const list = (
    <ul className="display-grid grid-cols-3 figures-small:grid-cols-2 figures-single:grid-cols-1 gap-2.5 m-0 mb-3.5 p-0 list-none">
      {tiles.map(({ key, title, tone, detail, href, icon: ServiceIcon }) => {
        const StatusIcon = TONE_ICON[tone];
        return (
          <li key={key} className="flex min-w-0 inbox-narrow:last:col-span-full">
            <a
              className={cn(
                "mon-health-tile flex items-center gap-2.5 w-full min-h-15.5 m-0 px-3 py-[0.6875rem] health-compact:gap-2 health-compact:p-2.5 border rounded-[0.75rem] bg-background bg-position-[initial] text-foreground [font-size:inherit] no-underline",
                tone,
                tone === "error" ? "border-tile-alert-edge" : "border-border hover-any:border-tile-edge-strong",
              )}
              href={href}
            >
              <span className={cn("display-grid place-items-center flex-none size-7.5 rounded-[0.5625rem] bg-position-[initial]", iconColors[tone])} aria-hidden>
                {tone === "ok" || tone === "off" ? <ServiceIcon size={18} /> : <StatusIcon size={18} weight="bold" />}
              </span>
              <span className="display-grid gap-[0.0625rem] min-w-0">
                <strong className="text-md-plus font-semibold hyphens-auto wrap-anywhere">
                  {title}
                  <span className="sr-only">: {word(tone)}</span>
                </strong>
                <small className="text-secondary-text text-sm leading-[1.35] wrap-anywhere">{detail}</small>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
  return calls ? (
    <div className="mon-health mon-comms-health mb-3.5" role="group" aria-label={label}>{list}</div>
  ) : (
    <section id="health" className="mon-health" aria-label={label}>
      <h2 className="sr-only">{label}</h2>
      {list}
    </section>
  );
}

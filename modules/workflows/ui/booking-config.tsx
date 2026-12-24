"use client";
// The settings of the workflow triggers about bookings (#1657): whose
// booking page – the person's own or a team page they manage – and which of
// its appointment types. What it offers comes from
// GET /api/workflows/{id}/resources.
import { useCallback, useId } from "react";
import { z } from "zod";
import type { FollowablePage } from "@/modules/workflows/booking-triggers";
import type { WorkflowNode } from "@/modules/workflows/graph";
import { Select } from "@/modules/ui/ui/select";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Labeled, useResources, type FormContext } from "./config-form";
import { useStableT } from "./model";
import { CHECK, CHECKS } from "./styles";

const stored = z.object({
  team: z.string().optional().catch(undefined),
  types: z.array(z.string()).optional().catch(undefined),
  fields: z.array(z.object({ name: z.string() })).optional().catch(undefined),
});

export function BookingConfig({ ctx, onChange }: { ctx: FormContext; onChange: (config: WorkflowNode["config"]) => void }) {
  const t = useStableT();
  const id = useId();
  const { res } = useResources(ctx.pageId);
  const c = stored.parse(ctx.node.config);
  const pages = res?.bookingPages ?? [];
  const own = pages.find((p) => !p.id);
  const teams = pages.filter((p) => p.id);
  const team = c.team ?? "";
  const page = pages.find((p) => p.id === team);
  const chosen = c.types ?? [];
  // The questions of the chosen types go along, for the placeholder picker.
  const choose = (next: { team: string; types: string[] }) => onChange({ ...next, fields: questionsOf(pages.find((p) => p.id === next.team), next.types) });
  // A fresh trigger, before anything was chosen: those of the person's page.
  const fresh = !ctx.disabled && !c.fields && !!page && questionsOf(page, chosen).length > 0;
  // Once: what was kept stays until the choice changes.
  const start = useCallback(async () => fresh, [fresh]);
  useAbortableTask(start, {
    onSuccess: (now) => {
      if (now && fresh) choose({ team, types: chosen });
    },
    onError: console.error,
  });
  const lost = page ? chosen.filter((x) => !page.types.some((y) => y.id === x)) : [];
  return (
    <div className="flex flex-col gap-3">
      <Labeled id={`${id}-page`} label={t("Buchungsseite", "Booking page")}>
        <Select id={`${id}-page`} value={team} disabled={ctx.disabled} onChange={(e) => choose({ team: e.target.value, types: [] })}>
          <option value="">{t("Meine Buchungsseite", "My booking page")}</option>
          {res && team && !page && <option value={team}>{t("Nicht (mehr) verfügbar", "Not available (any more)")}</option>}
          {teams.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <small className="muted">
          {team
            ? t("Läuft bei jeder Buchung auf der Team-Buchungsseite, solange du sie verwaltest.", "Runs for every booking on the team booking page, as long as you manage it.")
            : t("Gemeint ist die Seite der Person, die den Workflow aktiviert. Er sieht nur ihre Buchungen.", "This is the page of the person who activates the workflow. It only sees their bookings.")}
        </small>
      </Labeled>
      {res && !team && !own && <p className="muted small">{t("Du hast hier noch keine Buchungsseite. Du richtest sie in den Einstellungen unter „Terminbuchung“ ein.", "You do not have a booking page here yet. You set it up in the settings under “Appointments”.")}</p>}
      {!!page && page.types.length + lost.length > 0 && (
        <fieldset className={CHECKS}>
          <legend>{t("Nur diese Terminarten (leer: alle)", "Only these appointment types (empty: all)")}</legend>
          {[...page.types, ...lost.map((x) => ({ id: x, name: t("Nicht (mehr) verfügbar", "Not available (any more)") }))].map((type) => (
            <label key={type.id} className={CHECK}>
              <input type="checkbox" checked={chosen.includes(type.id)} disabled={ctx.disabled} onChange={(e) => choose({ team, types: e.target.checked ? [...chosen, type.id] : chosen.filter((x) => x !== type.id) })} />
              <span>{type.name}</span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
const questionsOf = (page: FollowablePage | undefined, types: string[]) => [...new Set((page?.types ?? []).filter((x) => !types.length || types.includes(x.id)).flatMap((x) => x.questions))].slice(0, 100).map((name) => ({ name }));

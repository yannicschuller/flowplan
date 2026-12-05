// How this instance is updated, for the update hint (components/settings/
// admin/update-hint.tsx): from the install method of lib/diagnostics.ts –
// FLOWPLAN_INSTALL_METHOD as the operator set it ("docker-compose", "helm",
// "coolify" …), otherwise detected ("docker", "kubernetes", "podman",
// "no container"). A command only where the docs name one for that way of
// running Flowplan; otherwise the docs page alone. Shared by server and
// browser: no imports.
export type UpdateHowTo = {
  kind: "docker" | "helm" | "coolify" | "other";
  // The command to copy; "" when there is none.
  command: string;
  // The docs page (docs.flowplan.org/<lang>/<page>) and its anchor per language.
  page: string;
  anchorDe?: string;
  anchorEn?: string;
};

export const DOCKER_UPDATE_COMMAND = "docker compose pull && docker compose up -d";
export const HELM_UPDATE_COMMAND = "helm upgrade flowplan deploy/helm/flowplan -n flowplan -f my-values.yaml";

export function updateHowTo(method: string | null | undefined): UpdateHowTo {
  const m = (method || "").trim().toLowerCase();
  if (/\b(helm|kubernetes|k8s|k3s)\b/.test(m)) return { kind: "helm", command: HELM_UPDATE_COMMAND, page: "kubernetes", anchorDe: "updates", anchorEn: "updates" };
  if (/\bcoolify\b/.test(m)) return { kind: "coolify", command: "", page: "updates", anchorDe: "coolify-portainer-und-casaos", anchorEn: "coolify-portainer-and-casaos" };
  if (/\b(casaos|portainer)\b/.test(m)) return { kind: "other", command: "", page: "updates", anchorDe: "coolify-portainer-und-casaos", anchorEn: "coolify-portainer-and-casaos" };
  if (/^(docker|docker[ -]?compose|compose)$/.test(m)) return { kind: "docker", command: DOCKER_UPDATE_COMMAND, page: "updates" };
  return { kind: "other", command: "", page: "updates" };
}

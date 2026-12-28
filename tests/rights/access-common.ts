// What the cases of tests/rights/access-*.ts share.
import type { Identity } from "../../modules/shared/types";
import { editor, workspace, type Who } from "./world";
import type { JsonMembers } from "../../modules/shared/json-value";
const { id, onTransactionRollback, run } = await import("../../modules/platform/db");
const { saveInstanceSettings } = await import("../../modules/instance/instance-settings");

export const OWNER: readonly Who[] = ["owner"];
export const ADMIN: readonly Who[] = ["admin"];
// Members, but no guests.
export const TEAM: readonly Who[] = ["owner", "editor", "viewer"];
// With coOwner(): both own the workspace, only the first sees the private space.
export const OWNERS: readonly Who[] = ["owner", "editor"];
export const NOBODY: readonly Who[] = [];
export const inWorkspace = { workspaceId: workspace };

// The editor owns the workspace too: they manage every space, but managing
// never opens a private one (docs/content/docs/en/workspaces-and-permissions.md,
// "How permissions work together").
export const coOwner = async () => { await run("UPDATE members SET role='owner' WHERE workspace_id=? AND user_id=?", workspace, editor.id); };

// For `before`: values that end with the case – its transaction is always
// rolled back (tests/rights/matrix.ts undone()).
export function forCase<T extends object>(target: T, values: { [K in keyof T]?: T[K] }) {
  for (const key in values) {
    const had = key in target,
      old = target[key];
    target[key] = values[key]!;
    onTransactionRollback(() => {
      if (had) target[key] = old;
      else delete target[key];
    });
  }
}
export const withEnv = (values: Record<string, string>) => forCase(process.env, values);
// E-mail counts as set up: messages are queued in the database (and undone
// with it); nobody listens at this address, so nothing is sent.
export const withMail = () => withEnv({ SMTP_HOST: "127.0.0.1", SMTP_PORT: "9" });
export const signedIn = (me: Identity, values: Partial<Identity>) => forCase(me, values);
export const withSettings = async (settings: JsonMembers) => { await saveInstanceSettings(settings); };

// Another account that is a member of nothing.
export async function newPerson(name: string, local: { password?: string; verified?: boolean } = {}) {
  const uid = id();
  const verified = local.verified === false ? 0 : 1;
  await run("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,?,?)", uid, uid, name, `${name}@example.test`, verified, 1);
  await run("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,created_at) VALUES(?,?,?,0,?,?)", uid, `${name}@example.test`, local.password ?? "-", verified, 1);
  return uid;
}
export const join = async (workspaceId: string, userId: string, role: string) => { await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", workspaceId, userId, role); };

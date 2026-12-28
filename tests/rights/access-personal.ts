// Rights matrix: what belongs to one account – tokens, app passwords,
// emergency access, the inactivity message – and end-to-end encryption.
import { randomBytes } from "node:crypto";
import type { Area, Case } from "./matrix";
import { EDITORS, EVERYONE } from "./matrix";
import { coOwner, inWorkspace, NOBODY, OWNER, OWNERS, signedIn, TEAM, withSettings } from "./access-common";
import { as, editor, extend, guest, open, owner, viewer, type Content, type Who } from "./world";
const { id, one, run } = await import("../../modules/platform/db");

// ---- Encrypted content ----
// The server never opens a key: the right shape is enough here.
const bytes = (n: number) => randomBytes(n).toString("base64");
const sealed = () => ({ alg: "X25519-HKDF-SHA256/AES-256-GCM", v: 1, epk: bytes(32), salt: bytes(16), iv: bytes(12), ct: bytes(48) });
const wrapped = () => ({ alg: "PBKDF2-SHA256/AES-256-GCM", v: 1, salt: bytes(16), iterations: 600_000, iv: bytes(12), ct: bytes(64) });
const recovery = () => ({ alg: "HKDF-SHA256/AES-256-GCM", v: 1, salt: bytes(16), iv: bytes(12), ct: bytes(64) });
const identity = () => ({ publicKey: bytes(32), wrappedPrivate: wrapped(), recoveryWrapped: recovery() });
const ciphertext = (first = 1) => Buffer.concat([Buffer.from([first]), randomBytes(60)]).toString("base64");
const TITLE = JSON.stringify({ v: 1, d: bytes(40) });

for (const who of [owner, editor, viewer, guest]) await as(who, { action: "e2ee.identity.setup", ...identity() });
const addMember = async (vault: string, userId: string, role: string) => void (await as(owner, { action: "e2ee.member.add", spaceId: vault, userId, role, keys: [{ version: 1, sealed: sealed() }] }));
await extend(async (side) => {
  const vault = id();
  await as(owner, { action: "space.create", ...inWorkspace, id: vault, name: `${side.word} vault`, private: true, encrypted: { key: sealed() } });
  const page = async (title: string, kind: string) => (await as(owner, { action: "page.create", ...inWorkspace, spaceId: vault, title: `${side.word} ${title}`, kind })).id;
  const vaultDoc = await page("encrypted document", "document"),
    vaultFolder = await page("encrypted folder", "folder"),
    vaultFolder2 = await page("other encrypted folder", "folder"),
    vaultFile = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by,in_folder,cipher) VALUES(?,?,'encrypted.bin','application/octet-stream',20,?,1,?)", vaultFile, vaultFolder, owner.id, TITLE);
  return { vault, vaultDoc, vaultFolder, vaultFolder2, vaultFile };
});
await addMember(open.vault, editor.id, "editor");
await addMember(open.vault, viewer.id, "viewer");
const update = (pageId: string) => ({ pageId, version: 1, data: ciphertext() });
const written = async (c: Content) => void (await as(owner, { action: "e2ee.append", ...update(c.vaultDoc) }));
const lastSeq = async () => (await one<{ seq: number }>("SELECT max(seq) seq FROM e2ee_updates"))!.seq;
const encryptedTitles = async (c: Content) => void (await run("UPDATE spaces SET encrypt_titles=1 WHERE id=?", c.vault));
const holders = (c: Content) => (c.vault === open.vault ? [owner, editor, viewer] : [owner]);
const newKeys = (c: Content) => ({ spaceId: c.vault, version: 2, keys: holders(c).map((u) => ({ userId: u.id, sealed: sealed() })) });

// ---- Emergency access ----
const LINK = id();
const DAY = 86_400_000;
// The owner is the holder, the editor their contact.
const link = (status: string) => async () => {
  const at = status === "requested" || status === "granted" ? Date.now() : null;
  await run(
    "INSERT INTO emergency_contacts(id,holder_id,contact_id,wait_days,status,created_at,accepted_at,requested_at,grant_at,granted_at) VALUES(?,?,?,7,?,?,?,?,?,?)",
    LINK, owner.id, editor.id, status, Date.now(), Date.now(), at, at && at + 7 * DAY, status === "granted" ? at : null,
  );
};
const linked = (who: Who, status: string, more: Partial<Case> = {}): Case => ({ as: [who], before: link(status), body: () => ({ linkId: LINK }), ...more });
const contactKey = async () => (await one<{ public_key: string }>("SELECT public_key FROM e2ee_identities WHERE user_id=?", editor.id))!.public_key;

const withIdentity = (stepUp: boolean): Case["before"] => async (_, me) => {
  await run("DELETE FROM e2ee_identities WHERE user_id=?", me.id);
  await as(me, { action: "e2ee.identity.setup", ...identity() });
  signedIn(me, { stepUp });
};
const message = { ...inWorkspace, enabled: false, note: "A note" };

export const accessPersonal: Area = {
  "token.create": { as: EVERYONE, body: () => ({ name: "Token", scope: "read" }) },
  // Only ever one's own; somebody else's: tests/rights-access.test.ts.
  "token.revoke": { as: EVERYONE, body: () => ({ id: id() }) },
  "webdav.create": [
    { as: EVERYONE, before: async () => await withSettings({ webdav: true }), body: () => ({ name: "Drive", scope: "write", spaces: null }) },
    { name: "for one space", as: TEAM, before: async () => await withSettings({ webdav: true }), body: (c) => ({ name: "Drive", scope: "write", spaces: [c.space] }) },
  ],
  "webdav.revoke": { as: EVERYONE, body: () => ({ id: id() }) },

  // The message goes to colleagues: full members only.
  "deadman.save": { as: TEAM, body: () => message },
  "deadman.preview": { as: TEAM, body: () => message },
  // One's own message and nobody else's: tests/rights-access.test.ts.
  "deadman.remove": { as: EVERYONE, body: () => inWorkspace },
  "deadman.checkin": { as: EVERYONE, body: () => inWorkspace },

  "emergency.designate": { as: EVERYONE, body: (_, me) => ({ email: me.id === viewer.id ? guest.email : viewer.email }) },
  "emergency.accept": linked("editor", "invited", { refusal: { status: 409, why: "the holder cannot accept their own invitation" } }),
  "emergency.leave": linked("editor", "accepted"),
  "emergency.request": linked("editor", "accepted"),
  "emergency.cancel": linked("editor", "requested"),
  "emergency.deny": linked("owner", "requested"),
  "emergency.revoke": linked("owner", "granted"),
  "emergency.remove": linked("owner", "granted"),
  "emergency.keys": [
    linked("owner", "accepted", { body: async (c) => ({ linkId: LINK, publicKey: await contactKey(), keys: [{ spaceId: c.vault, version: 1, sealed: sealed() }] }) }),
    linked("owner", "accepted", {
      name: "of a space that is somebody else's",
      as: NOBODY,
      before: async (c) => {
        await link("accepted")();
        await run("UPDATE spaces SET owner_id=? WHERE id=?", editor.id, c.vault);
      },
      body: async (c) => ({ linkId: LINK, publicKey: await contactKey(), keys: [{ spaceId: c.vault, version: 1, sealed: sealed() }] }),
    }),
  ],

  "e2ee.identity.setup": { as: EVERYONE, before: async (_, me) => void (await run("DELETE FROM e2ee_identities WHERE user_id=?", me.id)), body: identity },
  // Only after signing in again (POST /api/auth/…): a session alone is not enough.
  "e2ee.identity.update": [
    { as: NOBODY, before: withIdentity(false), body: () => ({ version: 1, wrappedPrivate: wrapped() }) },
    { name: "after signing in again", as: EVERYONE, before: withIdentity(true), body: () => ({ version: 1, wrappedPrivate: wrapped() }) },
  ],
  "e2ee.identity.reset": [
    { as: NOBODY, before: withIdentity(false), body: () => ({}) },
    { name: "after signing in again", as: EVERYONE, before: withIdentity(true), body: () => ({}) },
  ],
  "e2ee.member.add": [
    // Another owner of the workspace manages the space, but passes on only
    // keys they hold.
    { as: OWNERS, before: coOwner, body: (c) => ({ spaceId: c.vault, userId: guest.id, role: "viewer", keys: [{ version: 1, sealed: sealed() }] }) },
    { name: "without managing the space", as: OWNER, body: (c) => ({ spaceId: c.vault, userId: guest.id, role: "viewer", keys: [{ version: 1, sealed: sealed() }] }) },
  ],
  "e2ee.member.remove": [
    { as: OWNER, body: (c, me) => ({ spaceId: c.vault, userId: me.id === viewer.id ? editor.id : viewer.id }) },
    { name: "oneself", as: ["editor", "viewer"], refusal: { status: 409, why: "the space's owner stays a member" }, body: (c, me) => ({ spaceId: c.vault, userId: me.id }) },
  ],
  "e2ee.rotate": [
    { as: OWNERS, before: coOwner, body: newKeys },
    { name: "without managing the space", as: OWNER, body: newKeys },
    { name: "after a member left", as: EDITORS, before: async (c) => void (await run("UPDATE spaces SET rotate_pending=1 WHERE id=?", c.vault)), body: newKeys },
  ],
  "e2ee.append": { as: EDITORS, body: (c) => update(c.vaultDoc) },
  "e2ee.compact": { as: EDITORS, before: written, body: async (c) => ({ ...update(c.vaultDoc), upto: await lastSeq() }) },
  "e2ee.title": { as: EDITORS, before: encryptedTitles, body: (c) => ({ pageId: c.vaultDoc, cipher: TITLE }) },
  "e2ee.file.meta": { as: EDITORS, body: (c) => ({ pageId: c.vaultFolder, fileId: c.vaultFile, cipher: TITLE }) },
  "e2ee.file.move": { as: EDITORS, body: (c) => ({ pageId: c.vaultFolder2, fileIds: [c.vaultFile] }) },
};

// What the settings and the server both know of folders over WebDAV (#1663).
export const WEBDAV_PATH = "/api/webdav";
export const webdavAddress = (origin: string) => `${origin.replace(/\/$/, "")}${WEBDAV_PATH}/`;
export const MAX_WEBDAV_PASSWORDS = 20;
export const WEBDAV_NAME_MAX = 80;
export type WebdavScope = "read" | "write";
export type WebdavPassword = {
  id: string;
  name: string;
  scope: WebdavScope;
  // The chosen spaces by name; null: all of them, new ones too. One that is
  // gone or no longer theirs is not named.
  spaces: string[] | null;
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
};
// GET /api/webdav-passwords. on: the instance's switch.
export type WebdavSettings = {
  on: boolean;
  address: string;
  username: string;
  passwords: WebdavPassword[];
  // To choose from: every space with folders over WebDAV.
  spaces: { id: string; name: string; workspace: string }[];
};

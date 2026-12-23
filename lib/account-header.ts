// Text kept on a device belongs to one account (#1561). What is sent later
// names it: signed in as someone else in the meantime (another tab, a
// shared device), the server refuses the request instead of saving one
// person's text under the other's name, and it goes on waiting.
export const ACCOUNT_HEADER = "X-Flowplan-Account";
export const ACCOUNT_CHANGED = "account_changed";
export const otherAccount = (headers: Headers, userId: string) => {
  const meant = headers.get(ACCOUNT_HEADER);
  return !!meant && meant !== userId;
};

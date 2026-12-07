// A device's identity in a LiveKit room (lib/calls/livekit.ts), pure – the
// browser's transport (components/calls/livekit-transport.ts) maps it back
// to the id the call's state knows the device by (lib/calls/store.ts
// "Devices"): the account's id for a person's main device (as before
// devices could be added – the apps map it to the person), and
// "<account>:<device>" for a device they added beside it.
export const deviceIdentity = (accountId: string, device: string | null = null) => (device ? `${accountId}:${device}` : accountId);
// The person and device an identity names (device null: the main one).
export function identityOwner(identity: string): { person: string; device: string | null } {
  const at = identity.indexOf(":");
  return at < 0 ? { person: identity, device: null } : { person: identity.slice(0, at), device: identity.slice(at + 1) || null };
}
// The id a device has in the call's state: the account's id (main device)
// or the added device's peer id.
export const peerOfIdentity = (identity: string) => identityOwner(identity).device ?? identity;
// The participant's metadata: which person a device belongs to.
export const identityMetadata = (accountId: string, device: string | null = null) => JSON.stringify({ person: accountId, device: device ?? accountId });

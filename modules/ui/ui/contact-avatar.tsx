// A person's picture, or their initials on a colour of their own: the
// contact card on a contact's page (modules/contacts/ui/contacts.tsx) and
// the preview of a link to a contact (modules/documents/ui/link-preview.tsx).
export function initials(name: string) {
  const words = name.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  return ((words[0]?.[0] || "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase() || "?";
}
const HUES = [210, 160, 25, 280, 340, 45, 190, 0];
export function avatarHue(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}
export function ContactAvatar({ name, photo, size = 64 }: { name: string; photo?: string | null; size?: number }) {
  if (photo && /^\/api\/(?:files|share\/[\w-]+\/files)\/[\w-]+$/.test(photo))
    return <img className="contact-avatar" src={photo} alt="" style={{ width: size, height: size }} />;
  return (
    <span className="contact-avatar contact-initials place-items-center [font-weight:600] [letter-spacing:0.02em] [user-select:none]" aria-hidden style={{ width: size, height: size, fontSize: size * 0.38, ["--contact-hue" as string]: avatarHue(name) }}>
      {initials(name)}
    </span>
  );
}

// "⌘B" on a Mac, "Strg+B" / "Ctrl+B" elsewhere, for the toolbar's tooltips.
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const shortcutLabel = (name: string, key: string, ctrl: string) => `${name} (${mac ? `⌘${key}` : `${ctrl}+${key}`})`;

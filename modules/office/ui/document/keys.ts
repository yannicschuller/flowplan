// "⌘B" on a Mac, "Strg+B" / "Ctrl+B" elsewhere, for the toolbar's tooltips.
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const shortcut = (key: string, ctrl: string) => (mac ? `⌘${key}` : `${ctrl}+${key}`);

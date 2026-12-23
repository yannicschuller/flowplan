// The device of a session or a sign-in from its user agent: the Flowplan
// app, the browser and the system (modules/auth/my-sessions.ts, modules/auth/security-events.ts).
export function deviceName(agent: string) {
  const app = /FlowplanMobile\//.test(agent) ? "Flowplan app" : /FlowplanDesktop\/|Electron\//.test(agent) ? "Flowplan desktop" : "";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "";
  const system = /iPad/.test(agent)
    ? "iPad"
    : /iPhone/.test(agent)
      ? "iPhone"
      : /Android/.test(agent)
        ? "Android"
        : /Mac OS X|Macintosh/.test(agent)
          ? "macOS"
          : /Windows/.test(agent)
            ? "Windows"
            : /Linux/.test(agent)
              ? "Linux"
              : "";
  return { app, browser, system };
}

// One line: "Chrome · macOS", "Flowplan app · iPhone".
export function deviceLabel(agent: string) {
  const d = deviceName(agent);
  return [d.app || d.browser, d.system].filter(Boolean).join(" · ");
}

// A device as people read it. The name itself stays "Flowplan app": sign-ins
// are compared by it, a new one would report every app as a new device.
export const shownDevice = (device: string) => device.replace(/^Flowplan (app|desktop)\b/, "K-Note $1");

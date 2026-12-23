// The biometrics bridge (modules/ui/app-biometric.ts): the phone app's for every
// slot, the Mac app's Touch ID (window.FlowplanDesktop.touchId, answers
// instead of errors) for the mail vault only.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { appBiometric, appBiometricStatus, biometricCode, biometricName, newBiometricSecret } from "../modules/ui/app-biometric";

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});
const setWindow = <T>(window: T) => Object.defineProperty(globalThis, "window", { value: window, configurable: true });
const t = (de: string) => de;

function macApp(answer: string | null = null) {
  const slots = new Map<string, string>();
  const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value });
  setWindow({
    FlowplanDesktop: {
      platform: "desktop",
      os: "darwin",
      touchId: {
        version: 1,
        status: () => ok({ available: true, kind: "fingerprint", slots: [...slots.keys()] }),
        save: (slot: string, secret: string) => {
          slots.set(slot, secret);
          return ok(undefined);
        },
        read: (slot: string) => (answer ? Promise.resolve({ ok: false as const, error: answer }) : ok(slots.get(slot))),
        remove: (slot: string) => {
          slots.delete(slot);
          return ok(undefined);
        },
      },
    },
  });
}

test("the Mac app: Touch ID for the mail vault, nothing for the other locks", async () => {
  macApp();
  assert.equal(appBiometric("unlock"), null);
  assert.equal(await appBiometricStatus("unlock"), null);
  const secret = newBiometricSecret();
  await appBiometric("mail")!.save("mail", secret);
  const status = await appBiometricStatus("mail");
  assert.deepEqual(status, { kind: "fingerprint", slots: ["mail"], platform: "mac" });
  assert.equal(biometricName(status!.kind, status!.platform, t), "Touch ID");
  assert.equal(await appBiometric("mail")!.read("mail"), secret);
  await appBiometric("mail")!.remove("mail");
  assert.deepEqual((await appBiometricStatus("mail"))!.slots, []);
});

test("the Mac app's refusals arrive as errors with their code", async () => {
  for (const code of ["cancelled", "missing", "busy"]) {
    macApp(code);
    await assert.rejects(appBiometric("mail")!.read("mail"), (error) => biometricCode(error) === code);
  }
});

test("a browser and an older desktop app have none, the phone app serves every slot", () => {
  assert.equal(appBiometric("mail"), null);
  setWindow({ FlowplanDesktop: { platform: "desktop", os: "darwin" } });
  assert.equal(appBiometric("mail"), null);
  const phone = { version: 1, status: async () => ({ available: true, kind: "face", slots: [] }) };
  setWindow({ FlowplanApp: { platform: "ios", biometricUnlock: phone } });
  assert.equal(appBiometric("mail"), phone);
  assert.equal(appBiometric("unlock"), phone);
});

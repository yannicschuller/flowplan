import { test } from "node:test";
import assert from "node:assert/strict";
import { localProviderUrl } from "../lib/ai/local-provider";
import { isLocalProvider } from "../lib/ai/resolve";

test("the provider form and the server agree on what stays in the own network", () => {
  const cases: [string, boolean][] = [
    ["http://localhost:1234/v1", true],
    ["http://ollama:11434", true],
    ["http://ki.lan/v1", true],
    ["http://nas.local:8080/v1", true],
    ["http://192.168.178.20:1234/v1", true],
    ["http://10.0.0.5/v1", true],
    ["http://172.20.0.3/v1", true],
    ["http://100.101.1.2/v1", true],
    ["http://127.0.0.1:1234/v1", true],
    ["http://[::1]:1234/v1", true],
    ["http://[fd00::12]/v1", true],
    ["https://api.openai.com/v1", false],
    ["http://172.32.0.1/v1", false],
    ["https://8.8.8.8/v1", false],
    ["http://[2606:4700::1111]/v1", false],
    ["", false],
  ];
  for (const [baseUrl, local] of cases) {
    assert.equal(localProviderUrl(baseUrl), local, baseUrl);
    assert.equal(isLocalProvider({ kind: "openai", baseUrl }), local, `${baseUrl} on the server`);
  }
});

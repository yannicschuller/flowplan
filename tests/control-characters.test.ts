import { test } from "node:test";
import assert from "node:assert/strict";
import { PACKAGE_EXTENSION, packageFileName } from "../modules/shared/marketplace-handover";
import { cleanName } from "../modules/shared/page-properties";
import { cleanTitle } from "../modules/shared/title-shared";
import { sanitizeFileName } from "../modules/shared/file-name";
import { clip } from "../modules/files/image-provider";
import { directoryGroupName } from "../modules/auth/directory-groups";
import { groupName } from "../modules/workspaces/workspace-groups";
import { controls } from "../modules/shared/record-sections-schema";
import { replicaPrefixFrom } from "../scripts/litestream-replica-reset.mjs";

const units = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code));
const c0 = (text: string) => text.charCodeAt(0) <= 0x1f;
const cc = (text: string) => c0(text) || (text.charCodeAt(0) >= 0x7f && text.charCodeAt(0) <= 0x9f);
const del = (text: string) => text.charCodeAt(0) === 0x7f;

test("packageFileName turns a run of C0, DEL and path characters into one dash", () => {
  for (const unit of units) {
    const expected = c0(unit) || del(unit) || '\\/:*?"<>|'.includes(unit) ? "a-b" : `a${unit}${unit}b`;
    assert.equal(packageFileName(`a${unit}${unit}b`), expected + PACKAGE_EXTENSION, `U+${unit.charCodeAt(0).toString(16)}`);
  }
});

test("cleanName turns C0 characters into spaces and nothing else", () => {
  for (const unit of units) {
    const expected = c0(unit) || /\s/.test(unit) ? "a b" : `a${unit}b`;
    assert.equal(cleanName(`a${unit}b`, 10), expected, `U+${unit.charCodeAt(0).toString(16)}`);
  }
});

test("clip of the image providers turns C0 and DEL into spaces and nothing else", () => {
  for (const unit of units) {
    const expected = c0(unit) || del(unit) ? "a b" : `a${unit}b`;
    assert.equal(clip(`a${unit}b`, 10), expected, `U+${unit.charCodeAt(0).toString(16)}`);
  }
});

test("sanitizeFileName drops C0, DEL, C1 and path separators and nothing else", () => {
  for (const unit of units) {
    const name = `a${unit}b`.toWellFormed().normalize("NFC");
    const expected = [...name].filter((part) => !cc(part) && part !== "/" && part !== "\\").join("");
    assert.equal(sanitizeFileName(`a${unit}b`), expected, `U+${unit.charCodeAt(0).toString(16)}`);
  }
});

test("cleanTitle turns control and direction characters into spaces", () => {
  const direction = [[0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]];
  for (const unit of units) {
    const code = unit.charCodeAt(0);
    if (cc(unit) || direction.some(([from, to]) => code >= from && code <= to)) assert.equal(cleanTitle(`Wort${unit}Wort`), "Wort Wort", `U+${code.toString(16)}`);
  }
  for (const code of [0xa1, 0x2010, 0x2065, 0x206a, 0xfefe, 0xff00]) {
    const unit = String.fromCharCode(code);
    assert.equal(cleanTitle(`Wort${unit}Wort`), `Wort${unit}Wort`, `U+${code.toString(16)}`);
  }
});

test("group names, record section names and the replica prefix reject C0 and DEL and nothing else", () => {
  for (const unit of units) {
    const rejected = c0(unit) || del(unit);
    const name = `a${unit}b`;
    const label = `U+${unit.charCodeAt(0).toString(16)}`;
    assert.equal(controls.test(name), rejected, label);
    if (rejected) {
      assert.throws(() => directoryGroupName(name), /Steuerzeichen/u, label);
      assert.throws(() => groupName(name), /Steuerzeichen/u, label);
    } else if (name.trim() === name && !/\s/u.test(unit)) {
      assert.equal(directoryGroupName(name), name, label);
      assert.equal(groupName(name), name, label);
    }
    assert.equal(replicaPrefixFrom({ S3_PREFIX: name }).error?.includes("control") ?? false, rejected || unit === "\\", label);
  }
});

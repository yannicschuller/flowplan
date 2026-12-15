import assert from "node:assert/strict"
import { test } from "node:test"
import { readNumbers } from "../modules/files/sheet-numbers"
import { NUMBERS_SHEETS, numbersFile } from "./helpers/numbers.fixture"

test("a Numbers fixture written in Tokyo preserves date-only and timed cells", async () => {
  const zone = process.env.TZ
  let book: Buffer
  try {
    process.env.TZ = "Asia/Tokyo"
    book = numbersFile(NUMBERS_SHEETS)
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }

  const { rows } = await readNumbers(book, 0)
  assert.deepEqual(rows[1].slice(2, 4), ["2026-01-15", "2026-01-15 09:30"])
})

import { test } from "node:test";
import assert from "node:assert/strict";
import { financialYearStart, presetRange, favouriteRange } from "./reportsMath.ts";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const localDay = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
};

test("financial year starts 1 April, same year from April onward", () => {
  assert.equal(financialYearStart(utc("2026-07-18")).toISOString().slice(0, 10), "2026-04-01");
  assert.equal(financialYearStart(utc("2026-04-01")).toISOString().slice(0, 10), "2026-04-01");
});

test("financial year rolls back to previous April before April", () => {
  assert.equal(financialYearStart(utc("2026-03-31")).toISOString().slice(0, 10), "2025-04-01");
  assert.equal(financialYearStart(utc("2026-01-10")).toISOString().slice(0, 10), "2025-04-01");
});

test("this-month stops today and last-month spans the whole month", () => {
  assert.deepEqual(presetRange("this-month", localDay("2026-07-18")), { start: "2026-07-01", end: "2026-07-18" });
  assert.deepEqual(presetRange("last-month", localDay("2026-01-15")), { start: "2025-12-01", end: "2025-12-31" });
});

test("this-quarter starts at the quarter boundary and stops today", () => {
  assert.deepEqual(presetRange("this-quarter", localDay("2026-07-18")), { start: "2026-07-01", end: "2026-07-18" });
  assert.deepEqual(presetRange("this-quarter", localDay("2026-02-02")), { start: "2026-01-01", end: "2026-02-02" });
});

test("this financial year stops today and the previous year stays complete", () => {
  assert.deepEqual(presetRange("this-financial-year", localDay("2026-07-18")), { start: "2026-04-01", end: "2026-07-18" });
  assert.deepEqual(presetRange("last-financial-year", localDay("2026-07-18")), { start: "2025-04-01", end: "2026-03-31" });
  // Before April, "this" FY is the one that began the previous April.
  assert.deepEqual(presetRange("this-financial-year", localDay("2026-02-01")), { start: "2025-04-01", end: "2026-02-01" });
});

test("custom preset has no computed range", () => {
  assert.equal(presetRange("custom", localDay("2026-07-18")), null);
});
test("current report presets handle first days, leap day and completed boundaries", () => {
  assert.deepEqual(presetRange("this-month", localDay("2026-01-01")), { start: "2026-01-01", end: "2026-01-01" });
  assert.deepEqual(presetRange("this-quarter", localDay("2026-04-01")), { start: "2026-04-01", end: "2026-04-01" });
  assert.deepEqual(presetRange("this-financial-year", localDay("2026-04-01")), { start: "2026-04-01", end: "2026-04-01" });
  assert.deepEqual(presetRange("this-month", localDay("2024-02-29")), { start: "2024-02-01", end: "2024-02-29" });
  assert.deepEqual(presetRange("last-month", localDay("2024-03-01")), { start: "2024-02-01", end: "2024-02-29" });
});

test("report presets follow the local day before and after UTC midnight", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "Pacific/Auckland";
    assert.deepEqual(presetRange("this-month", new Date("2026-12-31T12:00:00Z")), { start: "2027-01-01", end: "2027-01-01" });
    process.env.TZ = "America/Los_Angeles";
    assert.deepEqual(presetRange("this-month", new Date("2027-01-01T01:00:00Z")), { start: "2026-12-01", end: "2026-12-31" });
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test("a favourite covers whole periods, stepped back from the one today is in", () => {
  // Monday 14 December 2026.
  const ref = new Date(2026, 11, 14);
  assert.deepEqual(favouriteRange("month", ref, 0), { start: "2026-12-01", end: "2026-12-31" });
  assert.deepEqual(favouriteRange("month", ref, -1), { start: "2026-11-01", end: "2026-11-30" });
  assert.deepEqual(favouriteRange("month", ref, -12), { start: "2025-12-01", end: "2025-12-31" });
  assert.deepEqual(favouriteRange("week", ref, 0), { start: "2026-12-14", end: "2026-12-20" });
  assert.deepEqual(favouriteRange("week", ref, -1), { start: "2026-12-07", end: "2026-12-13" });
  assert.deepEqual(favouriteRange("quarter", ref, -1), { start: "2026-07-01", end: "2026-09-30" });
  assert.deepEqual(favouriteRange("financial-year", ref, 0), { start: "2026-04-01", end: "2027-03-31" });
  assert.deepEqual(favouriteRange("financial-year", ref, -1), { start: "2025-04-01", end: "2026-03-31" });
});

test("a favourite week starts on Monday even when today is Sunday", () => {
  assert.deepEqual(favouriteRange("week", new Date(2026, 11, 20), 0), { start: "2026-12-14", end: "2026-12-20" });
});

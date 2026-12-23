import assert from "node:assert/strict";
import test from "node:test";

import { addHireDays, cleanHireDate, hireDatesProblem, hireDays, hireOverlaps, hireTotal, todayIn } from "./hire-dates.mts";

test("a hire counts both its first and last day", () => {
  assert.equal(hireDays("2026-12-24", "2026-12-24"), 1);
  assert.equal(hireDays("2026-12-24", "2026-12-26"), 3);
  // Across a month, a year and a clock change.
  assert.equal(hireDays("2026-12-30", "2027-01-02"), 4);
  assert.equal(hireDays("2026-09-26", "2026-09-28"), 3);
});

test("dates that make no sense are no hire at all", () => {
  assert.equal(hireDays("2026-12-26", "2026-12-24"), 0);
  assert.equal(hireDays("", "2026-12-24"), 0);
  assert.equal(cleanHireDate("2026-02-30"), "");
  assert.equal(cleanHireDate("24/12/2026"), "");
  assert.equal(cleanHireDate("2026-12-24T10:00:00Z"), "2026-12-24");
});

test("the price is the day price times the days", () => {
  assert.equal(hireTotal(89.5, 3), 268.5);
  assert.equal(hireTotal(0.1, 3), 0.3);
});

test("a hire can't start in the past or run too long", () => {
  assert.equal(hireDatesProblem("2026-12-24", "2026-12-26", "2026-12-24"), "");
  assert.match(hireDatesProblem("2026-12-23", "2026-12-26", "2026-12-24"), /past/);
  assert.match(hireDatesProblem("2026-12-24", "2027-06-01", "2026-12-24"), /up to/);
  assert.match(hireDatesProblem("", "", "2026-12-24"), /Choose/);
  // Staff can write down a hire that has already started.
  assert.equal(hireDatesProblem("2026-12-01", "2026-12-03", ""), "");
});

test("two hires clash when they share a day, and not when they only touch", () => {
  const hire = { startDate: "2026-12-24", endDate: "2026-12-26" };
  assert.equal(hireOverlaps(hire, { startDate: "2026-12-26", endDate: "2026-12-28" }), true);
  assert.equal(hireOverlaps(hire, { startDate: "2026-12-27", endDate: "2026-12-28" }), false);
  assert.equal(hireOverlaps(hire, { startDate: "2026-12-20", endDate: "2026-12-23" }), false);
});

test("today is the business's day, not the server's", () => {
  const lateUtc = new Date("2026-12-23T22:30:00Z");
  assert.equal(todayIn("Pacific/Auckland", lateUtc), "2026-12-24");
  assert.equal(todayIn("UTC", lateUtc), "2026-12-23");
  assert.equal(todayIn("Not/AZone", lateUtc), "2026-12-23");
});

test("days can be counted on from a date", () => {
  assert.equal(addHireDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addHireDays("2026-12-24", -30), "2026-11-24");
});

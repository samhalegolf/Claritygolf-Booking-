import assert from "node:assert/strict";
import test from "node:test";

import { hireDatesLabel, hireDayRange, hireIsFree, hireMonthDays, hireMonthLabel, hireMonthOf, hireMonthShift, hireOn, type HireBooking } from "./hireModel";

const taken = [{ itemId: "van-1", startDate: "2026-12-24", endDate: "2026-12-26", extras: [] }];

test("an item is free only when none of the days are taken", () => {
  assert.equal(hireIsFree(taken, "van-1", "2026-12-27", "2026-12-28"), true);
  assert.equal(hireIsFree(taken, "van-1", "2026-12-26", "2026-12-28"), false);
  // Another van is not held up by this one.
  assert.equal(hireIsFree(taken, "van-2", "2026-12-24", "2026-12-26"), true);
  // No dates yet is not "free".
  assert.equal(hireIsFree(taken, "van-1", "", ""), false);
});

test("a one-day hire reads as one date", () => {
  assert.equal(hireDatesLabel("2026-12-24", "2026-12-24", "en-NZ"), "24 Dec");
  assert.equal(hireDatesLabel("2026-12-24", "2026-12-26", "en-NZ"), "24 Dec - 26 Dec");
});

test("the planner finds who has an item on a day", () => {
  const booking = { id: "b1", itemId: "van-1", startDate: "2026-12-24", endDate: "2026-12-26", status: "booked" } as HireBooking;
  assert.equal(hireOn([booking], "van-1", "2026-12-25")?.id, "b1");
  assert.equal(hireOn([booking], "van-1", "2026-12-27"), undefined);
  assert.equal(hireOn([{ ...booking, status: "cancelled" }], "van-1", "2026-12-25"), undefined);
  assert.deepEqual(hireDayRange("2026-12-30", 3), ["2026-12-30", "2026-12-31", "2027-01-01"]);
});

test("a calendar month knows its days, where its first falls and its neighbours", () => {
  // 1 December 2026 is a Tuesday: one empty square before it in a Monday week.
  const december = hireMonthDays("2026-12");
  assert.equal(december.blanks, 1);
  assert.equal(december.days.length, 31);
  assert.deepEqual([december.days[0], december.days[30]], ["2026-12-01", "2026-12-31"]);
  assert.equal(hireMonthDays("2028-02").days.length, 29);
  assert.equal(hireMonthOf("2026-12-24"), "2026-12");
  assert.equal(hireMonthShift("2026-12", 1), "2027-01");
  assert.equal(hireMonthShift("2027-01", -1), "2026-12");
  assert.equal(hireMonthLabel("2026-12", "en-NZ"), "December 2026");
});

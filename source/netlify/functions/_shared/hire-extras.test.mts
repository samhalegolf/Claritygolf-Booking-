import assert from "node:assert/strict";
import test from "node:test";

import { cleanExtraChoices, extraLeft, extraLineTotal, extraShortfall, extrasTotal, hireExtraLines, type HireExtra } from "./hire-extras.mts";

const cable: HireExtra = { id: "cable", name: "Charger cable", description: "", price: 10, priceMode: "day", stock: 3, active: true };
const clean: HireExtra = { id: "clean", name: "Valet", description: "", price: 45, priceMode: "hire", stock: null, active: true };
const retired: HireExtra = { ...clean, id: "old", active: false };

test("an extra is priced per day or once per hire", () => {
  assert.equal(extraLineTotal(10, "day", 2, 3), 60);
  assert.equal(extraLineTotal(45, "hire", 2, 3), 90);
});

test("chosen extras are priced, and anything unknown is dropped", () => {
  const lines = hireExtraLines([cable, clean, retired], [{ extraId: "cable", quantity: 2 }, { extraId: "clean", quantity: 1 }, { extraId: "nope", quantity: 1 }, { extraId: "old", quantity: 1 }], 3, true);
  assert.deepEqual(lines.map((line) => [line.extraId, line.lineTotal]), [["cable", 60], ["clean", 45]]);
  assert.equal(extrasTotal(lines), 105);
  // Staff can still add one that is not offered online.
  assert.equal(hireExtraLines([retired], [{ extraId: "old", quantity: 1 }], 1, false).length, 1);
});

test("choices are tidied: no zeros, no nonsense, repeats added up", () => {
  assert.deepEqual(cleanExtraChoices([{ extraId: "a", quantity: 1 }, { extraId: "a", quantity: 2 }, { extraId: "b", quantity: 0 }, { extraId: "", quantity: 4 }, { extraId: "c", quantity: -1 }, null]), [{ extraId: "a", quantity: 3 }]);
  assert.deepEqual(cleanExtraChoices("x"), []);
});

test("stock is counted day by day", () => {
  const holders = [
    { startDate: "2026-12-21", endDate: "2026-12-22", extras: [{ extraId: "cable", quantity: 2 }] },
    { startDate: "2026-12-24", endDate: "2026-12-26", extras: [{ extraId: "cable", quantity: 2 }] },
  ];
  // The two hires never overlap each other, so the busiest day has two out.
  assert.equal(extraLeft(cable, holders, "2026-12-21", "2026-12-26"), 1);
  assert.equal(extraLeft(cable, holders, "2026-12-23", "2026-12-23"), 3);
  assert.equal(extraLeft(clean, holders, "2026-12-21", "2026-12-26"), null);
});

test("asking for more than are left is caught", () => {
  const holders = [{ startDate: "2026-12-24", endDate: "2026-12-26", extras: [{ extraId: "cable", quantity: 2 }] }];
  assert.equal(extraShortfall([cable, clean], [{ extraId: "cable", quantity: 1 }, { extraId: "clean", quantity: 50 }], holders, "2026-12-25", "2026-12-25"), null);
  const short = extraShortfall([cable], [{ extraId: "cable", quantity: 2 }], holders, "2026-12-25", "2026-12-25");
  assert.equal(short?.left, 1);
});

import assert from "node:assert/strict";
import test from "node:test";

import { resolveExpenseGst, transactionGstSignal } from "./expense-gst.mts";
import type { BusinessProfile } from "./business-profiles.mts";

function profile(id: string, name: string, matchText: string, gstStatus: BusinessProfile["gstStatus"]): BusinessProfile {
  return {
    id,
    name,
    logoUrl: "",
    gstStatus,
    expenseCategoryId: "",
    expenseCategoryName: "",
    incomeCategoryId: "",
    approveOut: "off",
    approveIn: "off",
    aliases: [{ id: `${id}-alias`, matchText, excludeTerms: [], autoApprove: false, expenseCategoryId: "", expenseCategoryName: "" }],
  };
}

const vendors: BusinessProfile[] = [
  profile("bunnings", "Bunnings", "bunnings", "paid"),
  profile("netlify", "Netlify", "netlify", "none"),
  profile("golf", "Golf clubs", "golf", "paid"),
  profile("dot", "NZ Golf", "dot golf", "none"),
  profile("baku", "Cafe Baku", "cafe baku", "unknown"),
];

test("the business profile answers for a business with no receipt", () => {
  const gst = resolveExpenseGst({ amount: 115, description: "BUNNINGS - 9510 MT ROSKILL" }, vendors, 15);
  assert.deepEqual(gst, { status: "paid", basis: "profile", amount: 15 });
});

test("a receipt outranks the business profile", () => {
  const gst = resolveExpenseGst(
    { amount: 61.77, description: "NETLIFY 33.00USD", receipt: { gstStatus: "paid", gstAmount: 4.3, total: 33 } },
    vendors,
    15,
  );
  assert.equal(gst.status, "paid");
  assert.equal(gst.basis, "receipt");
  // The receipt's own share (4.30 of 33.00), applied to the NZD charged.
  assert.equal(gst.amount, 8.05);
});

test("a receipt with no GST means none, even from a business whose profile says it charges it", () => {
  const gst = resolveExpenseGst(
    { amount: 50, vendor: "Bunnings", receipt: { gstStatus: "none", gstAmount: 0, total: 50 } },
    vendors,
    15,
  );
  assert.deepEqual([gst.status, gst.basis, gst.amount], ["none", "receipt", 0]);
});

test("the coach's own answer outranks everything", () => {
  const gst = resolveExpenseGst(
    { amount: 23, vendor: "Bunnings", gstOverride: "none", receipt: { gstStatus: "paid", gstAmount: 3, total: 23 } },
    vendors,
    15,
  );
  assert.deepEqual([gst.status, gst.basis, gst.amount], ["none", "manual", 0]);
});

test("the most specific alias answers", () => {
  assert.equal(resolveExpenseGst({ amount: 10, description: "DOT GOLF AUCKLAND" }, vendors, 15).status, "none");
  assert.equal(resolveExpenseGst({ amount: 10, description: "PIRONGIA GOLF CLUB" }, vendors, 15).status, "paid");
});

test("the bank's wording: interest and foreign-currency charges carry no GST", () => {
  assert.equal(transactionGstSignal("INTEREST DEBIT"), "none");
  assert.equal(transactionGstSignal("POS W/D 20.01USD @ 0.5808 conversion rate (INC. $0.64 INTERNATIONAL TRANSACTION FEE)"), "none");
  assert.equal(transactionGstSignal("USD 34.35 SUPABASEat 0.5581*"), "none");
  // An international fee alone is not enough: Apple bills NZD from Sydney, with GST.
  assert.equal(transactionGstSignal("POS W/D APPLE.COM/BILL SYDNEY AU (INC. $0.03 INTERNATIONAL TRANSACTION FEE)"), null);
  assert.equal(transactionGstSignal("CAFE BAKU TAUPO"), null);
});

test("nothing to go on is unknown, and claims no GST", () => {
  const gst = resolveExpenseGst({ amount: 48, description: "MCDONALDS" }, vendors, 15);
  assert.deepEqual([gst.status, gst.basis, gst.amount], ["unknown", "unknown", 0]);
});

test("a profile that does not say whether it charges GST answers nothing", () => {
  const gst = resolveExpenseGst({ amount: 48, description: "Cafe Baku Taupo" }, vendors, 15);
  assert.deepEqual([gst.status, gst.basis, gst.amount], ["unknown", "unknown", 0]);
  // The bank's own wording still answers for it.
  assert.equal(resolveExpenseGst({ amount: 48, description: "CAFE BAKU INTEREST" }, vendors, 15).basis, "transaction");
});

test("a receipt that does not say either way leaves it to the business profile", () => {
  const gst = resolveExpenseGst(
    { amount: 23, description: "BUNNINGS", receipt: { gstStatus: "unknown", gstAmount: 0, total: 23 } },
    vendors,
    15,
  );
  assert.deepEqual([gst.status, gst.basis, gst.amount], ["paid", "profile", 3]);
});

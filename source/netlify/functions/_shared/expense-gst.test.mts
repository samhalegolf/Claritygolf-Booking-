import assert from "node:assert/strict";
import test from "node:test";

import { findGstVendor, resolveExpenseGst, transactionGstSignal, type GstVendor } from "./expense-gst.mts";

const vendors: GstVendor[] = [
  { id: "bunnings", name: "Bunnings", matchText: "bunnings", excludeTerms: [], gstStatus: "paid" },
  { id: "netlify", name: "Netlify", matchText: "netlify", excludeTerms: [], gstStatus: "none" },
  { id: "golf", name: "Golf clubs", matchText: "golf", excludeTerms: [], gstStatus: "paid" },
  { id: "dot", name: "NZ Golf", matchText: "dot golf", excludeTerms: [], gstStatus: "none" },
];

test("the register answers for a business with no receipt", () => {
  const gst = resolveExpenseGst({ amount: 115, description: "BUNNINGS - 9510 MT ROSKILL" }, vendors, 15);
  assert.deepEqual(gst, { status: "paid", basis: "register", amount: 15, vendorId: "bunnings", vendorName: "Bunnings" });
});

test("a receipt outranks the register", () => {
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

test("a receipt with no GST means none, even from a business the register says charges it", () => {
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

test("the most specific register wording wins", () => {
  assert.equal(findGstVendor(vendors, "DOT GOLF AUCKLAND")?.id, "dot");
  assert.equal(findGstVendor(vendors, "PIRONGIA GOLF CLUB")?.id, "golf");
  assert.equal(findGstVendor(vendors, "MCDONALDS"), null);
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
  const gst = resolveExpenseGst({ amount: 48, description: "Cafe Baku Taupo" }, vendors, 15);
  assert.deepEqual([gst.status, gst.basis, gst.amount], ["unknown", "unknown", 0]);
});

test("a receipt that does not say either way leaves it to the register", () => {
  const gst = resolveExpenseGst(
    { amount: 23, description: "BUNNINGS", receipt: { gstStatus: "unknown", gstAmount: 0, total: 23 } },
    vendors,
    15,
  );
  assert.deepEqual([gst.status, gst.basis, gst.amount], ["paid", "register", 3]);
});

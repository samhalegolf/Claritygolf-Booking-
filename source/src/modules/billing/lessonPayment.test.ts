import assert from "node:assert/strict";
import test from "node:test";

import { lessonPayment, paidLabel } from "./lessonPayment";
import type { PosBookingPayment } from "./types";

const sale = (over: Partial<PosBookingPayment> = {}): PosBookingPayment => ({
  id: "sale_1",
  receiptNumber: "POS-0007",
  amount: 90,
  currency: "NZD",
  paymentMethodName: "Cash",
  paymentMethodKind: "custom",
  paidAt: "2026-12-10T02:00:00.000Z",
  ...over,
});

test("a lesson paid online at booking reads as paid online, not by hand", () => {
  const payment = lessonPayment("b1", {}, { b1: { invoiceId: "inv_1", invoiceNumber: "INV-12", paid: true, paidVia: "stripe" } });
  assert.ok(payment);
  assert.equal(paidLabel(payment), "Paid · Online");
  assert.deepEqual(payment.record, { kind: "invoice", id: "inv_1" });
  assert.ok(payment.detail.includes("Invoice INV-12"));
});

test("an invoice marked paid by hand is just Paid, and the hover says so", () => {
  const payment = lessonPayment("b1", {}, { b1: { invoiceId: "inv_1", invoiceNumber: "INV-12", paid: true, paidVia: "manual" } });
  assert.ok(payment);
  assert.equal(paidLabel(payment), "Paid");
  assert.equal(payment.detail[0], "Invoice marked as paid by hand");
});

test("a till sale names its method and opens its receipt", () => {
  const payment = lessonPayment("b1", { b1: sale() }, {});
  assert.ok(payment);
  assert.equal(paidLabel(payment), "Paid · Cash");
  assert.deepEqual(payment.record, { kind: "sale", id: "sale_1" });
  assert.ok(payment.detail.includes("Receipt POS-0007"));
});

test("a pass is not a sale of nothing", () => {
  const payment = lessonPayment("b1", { b1: sale({ amount: 0, paymentMethodName: "Pass", paymentMethodKind: "pass" }) }, {});
  assert.ok(payment);
  assert.equal(paidLabel(payment), "Paid · Pass");
  assert.ok(!payment.detail.join(" ").includes("0.00"));
});

test("the till sale wins over an invoice the lesson is also on", () => {
  const payment = lessonPayment("b1", { b1: sale() }, { b1: { invoiceId: "inv_1", invoiceNumber: "INV-12", paid: false } });
  assert.equal(payment?.record.kind, "sale");
});

test("an unpaid invoice, or no record at all, is not a payment", () => {
  assert.equal(lessonPayment("b1", {}, { b1: { invoiceId: "inv_1", invoiceNumber: "INV-12", paid: false } }), null);
  assert.equal(lessonPayment("b1", {}, {}), null);
});

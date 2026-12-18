import assert from "node:assert/strict";
import test from "node:test";

import { invoicePaidVia, invoiceStripeReference, stripeDashboardUrl } from "./payment-origin.mts";

test("a lesson paid at booking is a Stripe payment, not a manual one", () => {
  const row = { id: "inv_1", reference: "pi_3Abc123" };
  assert.equal(invoicePaidVia(row), "stripe");
  assert.equal(invoiceStripeReference(row), "pi_3Abc123");
});

test("an invoice paid through its pay link is a Stripe payment", () => {
  assert.equal(invoicePaidVia({ id: "inv_1", reference: "March lessons", stripe_payment_intent_id: "pi_9Xyz" }), "stripe");
});

test("a bank match wins, even on an invoice mirrored from Stripe", () => {
  const row = { id: "in_1Abc", reconciled_locally: true, reconciled_bank_txn_id: "txn_1" };
  assert.equal(invoicePaidVia(row), "bank");
  assert.equal(invoiceStripeReference(row), "");
});

test("an invoice mirrored from Stripe was paid in Stripe", () => {
  assert.equal(invoicePaidVia({ id: "in_1Abc", reconciled_locally: false }), "stripe");
});

test("anything else was marked paid by hand", () => {
  assert.equal(invoicePaidVia({ id: "inv_1", reference: "PO 4471" }), "manual");
  assert.equal(invoicePaidVia({ id: "inv_1" }), "manual");
});

test("the Stripe link opens the payment, in the right mode", () => {
  assert.equal(stripeDashboardUrl("pi_3Abc", true), "https://dashboard.stripe.com/payments/pi_3Abc");
  assert.equal(stripeDashboardUrl("pi_3Abc", false), "https://dashboard.stripe.com/test/payments/pi_3Abc");
  assert.equal(stripeDashboardUrl("in_1Abc", true), "https://dashboard.stripe.com/invoices/in_1Abc");
});

test("no link for something Stripe has no page for", () => {
  assert.equal(stripeDashboardUrl("cs_test_123", true), "");
  assert.equal(stripeDashboardUrl("", true), "");
  assert.equal(stripeDashboardUrl("pi_3Abc/../x", true), "");
});

// Where a payment came from, and where to look at it.
//
// "Paid" on its own says nothing about how the money arrived. An invoice is
// paid one of three ways: through Stripe (a lesson paid at booking, a pay link,
// a Stripe invoice), by a bank transfer matched to it, or by somebody pressing
// Mark Paid. This is the one place that reads a row and says which.
//
// Pure: no database, no Node API.

export type InvoicePaidVia = "stripe" | "bank" | "manual";

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** The Stripe object that paid this invoice: a payment (pi_), a checkout (cs_) or a Stripe invoice (in_). Empty when Stripe did not. */
export function invoiceStripeReference(row: Record<string, unknown>): string {
  const intent = text(row.stripe_payment_intent_id);
  if (/^pi_[A-Za-z0-9]+$/.test(intent)) return intent;
  // A lesson paid at booking keeps the payment's id as the invoice's reference.
  const reference = text(row.reference);
  if (/^(pi|cs)_[A-Za-z0-9_]+$/.test(reference)) return reference;
  // An invoice mirrored from Stripe is paid there, unless a bank credit was matched to it here.
  const id = text(row.id);
  if (/^in_[A-Za-z0-9]+$/.test(id) && row.reconciled_locally !== true) return id;
  return "";
}

/** How a paid invoice was paid. Only meaningful for an invoice whose status is paid. */
export function invoicePaidVia(row: Record<string, unknown>): InvoicePaidVia {
  if (text(row.reconciled_bank_txn_id) || row.reconciled_locally === true) return "bank";
  return invoiceStripeReference(row) ? "stripe" : "manual";
}

/** The page in the business's Stripe dashboard for a payment or a Stripe invoice. Empty when there is no page to open. */
export function stripeDashboardUrl(reference: unknown, livemode: boolean): string {
  const id = text(reference);
  const base = `https://dashboard.stripe.com/${livemode ? "" : "test/"}`;
  if (/^pi_[A-Za-z0-9]+$/.test(id)) return `${base}payments/${id}`;
  if (/^in_[A-Za-z0-9]+$/.test(id)) return `${base}invoices/${id}`;
  return "";
}

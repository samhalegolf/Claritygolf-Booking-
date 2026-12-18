// How a lesson was paid, said one way everywhere.
//
// A lesson is settled by a till sale (cash, card, a pass) or by a paid invoice
// (paid online at booking, through a pay link, by bank transfer, or marked
// paid by hand). Each screen used to word that for itself; they all read it
// from here now, and show it with PaidTag.

import { readerLocale, t } from "../../lib/i18n";
import { formatMoney } from "../../lib/money";
import type { InvoicedBookingLink } from "../clients/clientProfileModel";
import type { PosBookingPayment } from "./types";

/** The record behind a payment: a till sale's receipt, or a paid invoice. */
export type PaymentRecord = { kind: "sale" | "invoice"; id: string };

export type LessonPayment = {
  record: PaymentRecord;
  /** One or two words after "Paid": Card, Pass, Online. Empty when there is nothing more to say. */
  how: string;
  /** What hovering adds: how it was paid in a sentence, the amount, the document and the day. */
  detail: string[];
};

function paidOn(value: string | undefined) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleDateString(readerLocale(), { day: "numeric", month: "short", year: "numeric" })
    : "";
}

/**
 * The payment that settled this lesson, or null when nothing on record did.
 *
 * A till sale is read before an invoice: a lesson can be on an invoice and
 * then paid at the counter, and the sale is where the money actually arrived.
 *
 * Null is not "unpaid". A lesson with no record may predate any of this, or
 * have been settled in a way the app never saw.
 */
export function lessonPayment(
  bookingId: string,
  posPaidBookings: Record<string, PosBookingPayment>,
  invoicedBookingIds: Record<string, InvoicedBookingLink>,
): LessonPayment | null {
  const sale = posPaidBookings[bookingId];
  if (sale) {
    const receipt = t("Receipt {receiptNumber}", { receiptNumber: sale.receiptNumber });
    // A pass settles a lesson through a sale of nothing: the amount is not a price.
    if (sale.paymentMethodKind === "pass") {
      return { record: { kind: "sale", id: sale.id }, how: t("Pass"), detail: [t("Covered by a pass"), receipt, paidOn(sale.paidAt)] };
    }
    const method = sale.paymentMethodKind === "clarity_pay" ? t("Card") : sale.paymentMethodName;
    return {
      record: { kind: "sale", id: sale.id },
      how: method,
      detail: [[method, formatMoney(sale.amount, sale.currency)].filter(Boolean).join(" · "), receipt, paidOn(sale.paidAt)],
    };
  }

  const invoice = invoicedBookingIds[bookingId];
  if (!invoice?.paid) return null;
  const record: PaymentRecord = { kind: "invoice", id: invoice.invoiceId };
  const document = invoice.invoiceNumber ? t("Invoice {invoiceNumber}", { invoiceNumber: invoice.invoiceNumber }) : "";
  const day = paidOn(invoice.paidAt);
  if (invoice.paidVia === "stripe") return { record, how: t("Online"), detail: [t("Paid online by card, through Stripe"), document, day] };
  if (invoice.paidVia === "bank") return { record, how: t("Bank transfer"), detail: [t("Paid by bank transfer, matched to the invoice"), document, day] };
  return { record, how: "", detail: [t("Invoice marked as paid by hand"), document, day] };
}

/** "Paid · Card", or just "Paid". */
export function paidLabel(payment: LessonPayment) {
  return payment.how ? `${t("Paid")} · ${payment.how}` : t("Paid");
}

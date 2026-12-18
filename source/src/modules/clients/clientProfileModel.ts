import { t } from "../../lib/i18n";

/**
 * The invoice a lesson is on. `paid` is that invoice's own state: a lesson paid
 * online is on a paid one. On a paid one, `paidVia` is how the money arrived
 * (through Stripe, by a matched bank transfer, or marked paid by hand) and
 * `paidAt` is when.
 */
export type InvoicedBookingLink = {
  invoiceId: string;
  invoiceNumber: string;
  paid?: boolean;
  paidVia?: "stripe" | "bank" | "manual";
  paidAt?: string;
};

/** How a lesson on an invoice nobody has paid yet reads. A paid one gets a PaidTag instead. */
export function unpaidInvoiceLabel(link: InvoicedBookingLink) {
  const invoice = link.invoiceNumber ? t("Invoice {invoiceNumber}", { invoiceNumber: link.invoiceNumber }) : t("On an invoice");
  return t("Unpaid · {invoice}", { invoice });
}

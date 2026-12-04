import { t } from "../../lib/i18n";

/** The invoice a lesson is on. `paid` is that invoice's own state: a lesson paid online is on a paid one. */
export type InvoicedBookingLink = { invoiceId: string; invoiceNumber: string; paid?: boolean };

/**
 * How an invoiced lesson reads on a lesson card: paid or not, and on which
 * invoice. A lesson the booker paid for online is on a paid invoice.
 */
export function invoicedBookingBadge(link: InvoicedBookingLink) {
  const invoice = link.invoiceNumber ? t("Invoice {invoiceNumber}", { invoiceNumber: link.invoiceNumber }) : t("On an invoice");
  return link.paid
    ? { tone: "money", label: t("Paid · {invoice}", { invoice }) }
    : { tone: "invoiced", label: t("Unpaid · {invoice}", { invoice }) };
}

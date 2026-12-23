// A quote as the Leads screen reads it. The server prices it
// (netlify/functions/billing-api.mts) and stores it (_shared/quotes.mts).

import { t } from "../../lib/i18n";

export type QuoteStatus = "draft" | "sent" | "accepted" | "declined";

export type Quote = {
  id: string;
  leadId: string;
  quoteNumber: string;
  status: QuoteStatus;
  items: { description: string; quantity: number; unitPrice: number; lineTotal: number }[];
  taxInclusive: boolean;
  currency: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  depositPercent: number;
  customerNote: string;
  validUntil: string;
  createdAt: string;
};

/** A line as it is typed: text boxes, so a half-typed number is not thrown away. */
export type QuoteLineDraft = { description: string; quantity: string; unitPrice: string };

export function emptyQuoteLine(): QuoteLineDraft {
  return { description: "", quantity: "1", unitPrice: "" };
}

/** The lines worth sending: described, with a quantity above zero and a price that is a number. */
export function quoteLinesFilled(lines: QuoteLineDraft[]): QuoteLineDraft[] {
  return lines.filter((line) => {
    const quantity = Number(line.quantity);
    const price = Number(line.unitPrice);
    return Boolean(line.description.trim()) && quantity > 0 && line.unitPrice.trim() !== "" && Number.isFinite(price) && price >= 0;
  });
}

export function quoteStatusLabel(status: QuoteStatus): string {
  switch (status) {
    case "draft":
      return t("Draft");
    case "sent":
      return t("Sent");
    case "accepted":
      return t("Accepted");
    case "declined":
      return t("Declined");
  }
}

/** Each lead's most recent quote. The server lists newest first. */
export function latestQuoteByLead(quotes: Quote[]): Map<string, Quote> {
  const byLead = new Map<string, Quote>();
  for (const quote of quotes) if (quote.leadId && !byLead.has(quote.leadId)) byLead.set(quote.leadId, quote);
  return byLead;
}

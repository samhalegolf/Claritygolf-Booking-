/**
 * Quotes: a priced offer made to a lead. Storage only -- the pricing, the PDF
 * and the email live with the invoice code in billing-api.mts, so a quote is
 * priced exactly as the invoice it becomes. See the migration for why a quote
 * is its own table and not a kind of invoice.
 */
import { randomBytes } from "node:crypto";

import { db } from "./settings-store.mts";

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "declined"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** One priced line, in the shape the invoice code computes. */
export type QuoteLine = {
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  taxAmount: number;
  lineTotal: number;
};

export type Quote = {
  id: string;
  leadId: string;
  quoteNumber: string;
  status: QuoteStatus;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  items: QuoteLine[];
  taxInclusive: boolean;
  currency: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  depositPercent: number;
  customerNote: string;
  validUntil: string;
  invoiceId: string;
  /** The customer's link is /quote/<token>. */
  token: string;
  depositLinkUrl: string;
  sentAt: string;
  acceptedAt: string;
  createdAt: string;
  updatedAt: string;
};

/** Everything a save sets. The number, token and status are the store's to manage. */
export type QuoteContent = Pick<
  Quote,
  | "leadId"
  | "customerName"
  | "customerEmail"
  | "customerPhone"
  | "customerAddress"
  | "items"
  | "taxInclusive"
  | "currency"
  | "subtotal"
  | "taxTotal"
  | "total"
  | "depositPercent"
  | "customerNote"
  | "validUntil"
>;

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? "");
}

function day(value: unknown): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").slice(0, 10);
}

function rowToQuote(row: Record<string, unknown>): Quote {
  return {
    id: String(row.id),
    leadId: String(row.lead_id ?? ""),
    quoteNumber: String(row.quote_number),
    status: QUOTE_STATUSES.includes(row.status as QuoteStatus) ? (row.status as QuoteStatus) : "draft",
    customerName: String(row.customer_name ?? ""),
    customerEmail: String(row.customer_email ?? ""),
    customerPhone: String(row.customer_phone ?? ""),
    customerAddress: String(row.customer_address ?? ""),
    items: Array.isArray(row.items) ? (row.items as QuoteLine[]) : [],
    taxInclusive: row.tax_inclusive === true,
    currency: String(row.currency ?? ""),
    subtotal: Number(row.subtotal) || 0,
    taxTotal: Number(row.tax_total) || 0,
    total: Number(row.total) || 0,
    depositPercent: Number(row.deposit_percent) || 0,
    customerNote: String(row.customer_note ?? ""),
    validUntil: row.valid_until ? day(row.valid_until) : "",
    invoiceId: String(row.invoice_id ?? ""),
    token: String(row.token ?? ""),
    depositLinkUrl: String(row.deposit_link_url ?? ""),
    sentAt: row.sent_at ? iso(row.sent_at) : "",
    acceptedAt: row.accepted_at ? iso(row.accepted_at) : "",
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function requireAccount(accountId: string, action: string) {
  if (!accountId) throw new Error(`${action}: accountId is required`);
}

/** "Q-0007" after "Q-0006". The highest number used so far, plus one. */
export function nextQuoteNumber(existing: string[]): string {
  let highest = 0;
  for (const number of existing) {
    const match = /^Q-(\d+)$/.exec(number);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `Q-${String(highest + 1).padStart(4, "0")}`;
}

export async function listQuotes(accountId: string, leadId = ""): Promise<Quote[]> {
  requireAccount(accountId, "listQuotes");
  const rows = leadId
    ? await db().sql`SELECT * FROM quotes WHERE account_id = ${accountId} AND lead_id = ${leadId} ORDER BY created_at DESC`
    : await db().sql`SELECT * FROM quotes WHERE account_id = ${accountId} ORDER BY created_at DESC LIMIT 500`;
  return rows.map(rowToQuote);
}

export async function readQuote(accountId: string, id: string): Promise<Quote | null> {
  requireAccount(accountId, "readQuote");
  const rows = await db().sql`SELECT * FROM quotes WHERE account_id = ${accountId} AND id = ${id}`;
  return rows[0] ? rowToQuote(rows[0]) : null;
}

export async function createQuote(accountId: string, content: QuoteContent): Promise<Quote> {
  requireAccount(accountId, "createQuote");
  const numbers = await db().sql`SELECT quote_number FROM quotes WHERE account_id = ${accountId}`;
  const rows = await db().sql`
    INSERT INTO quotes (
      id, account_id, lead_id, quote_number, token,
      customer_name, customer_email, customer_phone, customer_address,
      items, tax_inclusive, currency, subtotal, tax_total, total,
      deposit_percent, customer_note, valid_until
    ) VALUES (
      ${`quote-${randomBytes(9).toString("hex")}`}, ${accountId}, ${content.leadId || null},
      ${nextQuoteNumber(numbers.map((row) => String(row.quote_number)))}, ${randomBytes(24).toString("base64url")},
      ${content.customerName}, ${content.customerEmail}, ${content.customerPhone}, ${content.customerAddress},
      ${JSON.stringify(content.items)}::jsonb, ${content.taxInclusive}, ${content.currency},
      ${content.subtotal}, ${content.taxTotal}, ${content.total},
      ${content.depositPercent}, ${content.customerNote}, ${content.validUntil || null}
    )
    RETURNING *
  `;
  return rowToQuote(rows[0]);
}

/** Replace a quote's content. An accepted quote is a record of what was agreed and does not change. */
export async function updateQuote(accountId: string, id: string, content: QuoteContent): Promise<Quote | null> {
  requireAccount(accountId, "updateQuote");
  const rows = await db().sql`
    UPDATE quotes SET
      customer_name = ${content.customerName}, customer_email = ${content.customerEmail},
      customer_phone = ${content.customerPhone}, customer_address = ${content.customerAddress},
      items = ${JSON.stringify(content.items)}::jsonb, tax_inclusive = ${content.taxInclusive},
      currency = ${content.currency}, subtotal = ${content.subtotal}, tax_total = ${content.taxTotal},
      total = ${content.total}, deposit_percent = ${content.depositPercent},
      customer_note = ${content.customerNote}, valid_until = ${content.validUntil || null},
      updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} AND status <> 'accepted'
    RETURNING *
  `;
  return rows[0] ? rowToQuote(rows[0]) : null;
}

export async function markQuoteSent(accountId: string, id: string): Promise<Quote | null> {
  requireAccount(accountId, "markQuoteSent");
  const rows = await db().sql`
    UPDATE quotes SET status = 'sent', sent_at = NOW(), updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} AND status IN ('draft', 'sent')
    RETURNING *
  `;
  return rows[0] ? rowToQuote(rows[0]) : null;
}

/** The quote a customer's link opens, and the business it belongs to. A draft has not been offered to anyone. */
export async function readQuoteByToken(token: string): Promise<{ accountId: string; quote: Quote } | null> {
  if (!token) return null;
  const rows = await db().sql`SELECT * FROM quotes WHERE token = ${token} AND status <> 'draft'`;
  return rows[0] ? { accountId: String(rows[0].account_id), quote: rowToQuote(rows[0]) } : null;
}

/**
 * Sent to accepted, once. Returns null when it was not waiting to be accepted
 * -- which is also what a second click, or a second tab, gets.
 */
export async function claimQuoteAcceptance(accountId: string, id: string): Promise<Quote | null> {
  requireAccount(accountId, "claimQuoteAcceptance");
  const rows = await db().sql`
    UPDATE quotes SET status = 'accepted', accepted_at = NOW(), updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} AND status = 'sent'
    RETURNING *
  `;
  return rows[0] ? rowToQuote(rows[0]) : null;
}

/** The invoice could not be raised: the quote goes back to waiting, so accepting can be tried again. */
export async function releaseQuoteAcceptance(accountId: string, id: string): Promise<void> {
  requireAccount(accountId, "releaseQuoteAcceptance");
  await db().sql`
    UPDATE quotes SET status = 'sent', accepted_at = NULL, updated_at = NOW()
    WHERE account_id = ${accountId} AND id = ${id} AND status = 'accepted' AND invoice_id IS NULL
  `;
}

export async function setQuoteInvoice(accountId: string, id: string, invoiceId: string): Promise<void> {
  requireAccount(accountId, "setQuoteInvoice");
  await db().sql`UPDATE quotes SET invoice_id = ${invoiceId}, updated_at = NOW() WHERE account_id = ${accountId} AND id = ${id}`;
}

export async function setQuoteDepositLink(accountId: string, id: string, url: string): Promise<void> {
  requireAccount(accountId, "setQuoteDepositLink");
  await db().sql`UPDATE quotes SET deposit_link_url = ${url}, updated_at = NOW() WHERE account_id = ${accountId} AND id = ${id}`;
}

/** What the deposit comes to in money. */
export function quoteDepositAmount(quote: Pick<Quote, "total" | "depositPercent">): number {
  return Math.round(quote.total * quote.depositPercent) / 100;
}

/** Past its valid-until day. A quote with no such day does not run out. */
export function quoteExpired(quote: Pick<Quote, "validUntil">, today: string): boolean {
  return Boolean(quote.validUntil) && quote.validUntil < today;
}

/** Remove a quote. An accepted one stays: it is what the invoice was raised from. */
export async function deleteQuote(accountId: string, id: string): Promise<boolean> {
  requireAccount(accountId, "deleteQuote");
  const rows = await db().sql`
    DELETE FROM quotes WHERE account_id = ${accountId} AND id = ${id} AND status <> 'accepted' RETURNING id
  `;
  return rows.length > 0;
}

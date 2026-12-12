// Was GST paid on an expense?
//
// Pure. The expense list and the reports both ask this module, so the badge
// on an expense and the GST figure in a report can never disagree.
//
// The answer comes from the best evidence there is, in this order:
//   1. manual       the coach said so on the expense itself
//   2. receipt      the expense's own receipt shows GST, or shows none
//                   (a receipt that does not say either way is skipped)
//   3. register     the GST register row for the business it was bought from
//   4. transaction  the bank's wording: interest, or a foreign-currency charge
//   5. unknown      nothing to go on
//
// A register row is matched by wording, the same way Auto Approve rules are:
// every word of its match text must be in the expense's vendor or description.

import { bankExpenseRuleMatches, ruleWords } from "./bank-expense-rules.mts";

export type GstStatus = "paid" | "none" | "unknown";
export type GstBasis = "manual" | "receipt" | "register" | "transaction" | "unknown";

export type GstVendor = {
  id: string;
  name: string;
  matchText: string;
  excludeTerms: string[];
  gstStatus: "paid" | "none";
};

export type GstExpenseInput = {
  amount: number;
  vendor?: string | null;
  description?: string | null;
  gstOverride?: string | null;
  receipt?: { gstStatus: string; gstAmount: number; total: number } | null;
};

export type ExpenseGst = {
  status: GstStatus;
  basis: GstBasis;
  /** GST inside the expense amount, in the expense's currency. 0 unless paid. */
  amount: number;
  /** The register row that answered, when basis is "register". */
  vendorId: string;
  vendorName: string;
};

function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** The register row for an expense: the most specific wording that matches. */
export function findGstVendor<V extends GstVendor>(vendors: V[], text: string): V | null {
  let best: V | null = null;
  let bestWords = 0;
  for (const vendor of vendors) {
    if (!bankExpenseRuleMatches(vendor, text)) continue;
    const words = ruleWords(vendor.matchText).length;
    if (words > bestWords) {
      best = vendor;
      bestWords = words;
    }
  }
  return best;
}

/**
 * What the bank's own wording says. Only ever "none":
 *   - interest is a financial service, which carries no GST
 *   - "33.00USD @ 0.5441 conversion rate" or "USD 20.00 NETLIFYat 0.5583*" is
 *     a charge in another currency by an overseas business. One that did add
 *     NZ GST would show it on its receipt, and a receipt outranks this.
 */
export function transactionGstSignal(description: string | null | undefined): "none" | null {
  const text = String(description ?? "");
  if (/\binterest\b/i.test(text)) return "none";
  if (/conversion rate/i.test(text)) return "none";
  if (/^[A-Z]{3} \d+(\.\d+)? .*at \d+\.\d+/.test(text)) return "none";
  return null;
}

export function resolveExpenseGst(expense: GstExpenseInput, vendors: GstVendor[], taxRate: number): ExpenseGst {
  const amount = Number(expense.amount) || 0;
  // The GST share of a GST-inclusive price: 15% is 3/23 of the total.
  const inclusiveShare = taxRate > 0 ? taxRate / (100 + taxRate) : 0;
  const receipt = expense.receipt || null;
  const receiptPaid = receipt?.gstStatus === "paid";

  const answer = (status: GstStatus, basis: GstBasis, vendor?: GstVendor | null): ExpenseGst => {
    let gst = 0;
    if (status === "paid") {
      // A receipt's own split is exact. It is applied as a share, because the
      // receipt may be in another currency or cover several expenses.
      gst =
        receiptPaid && receipt && receipt.total > 0 && receipt.gstAmount > 0
          ? amount * (receipt.gstAmount / receipt.total)
          : amount * inclusiveShare;
    }
    return { status, basis, amount: round2(gst), vendorId: vendor?.id || "", vendorName: vendor?.name || "" };
  };

  if (expense.gstOverride === "paid" || expense.gstOverride === "none") return answer(expense.gstOverride, "manual");
  if (receipt && (receipt.gstStatus === "paid" || receipt.gstStatus === "none")) return answer(receipt.gstStatus, "receipt");

  const vendor = findGstVendor(vendors, [expense.vendor, expense.description].filter(Boolean).join(" "));
  if (vendor) return answer(vendor.gstStatus, "register", vendor);

  if (transactionGstSignal(expense.description)) return answer("none", "transaction");
  return answer("unknown", "unknown");
}

// Was GST paid on an expense?
//
// Pure. The expense list and the reports both ask this module, so the badge
// on an expense and the GST figure in a report can never disagree.
//
// The answer comes from the best evidence there is, in this order:
//   1. manual       the coach said so on the expense itself
//   2. receipt      the expense's own receipt shows GST, or shows none
//                   (a receipt that does not say either way is skipped)
//   3. profile      the business profile it was bought from
//   4. transaction  the bank's wording: interest, or a foreign-currency charge
//   5. unknown      nothing to go on
//
// The business is the profile whose alias matches the expense's vendor or
// description (see business-profiles.mts). A profile that does not yet say
// whether it charges GST answers nothing.

import { findBusiness, type BusinessProfile } from "./business-profiles.mts";

export type GstStatus = "paid" | "none" | "unknown";
export type GstBasis = "manual" | "receipt" | "profile" | "transaction" | "unknown";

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
};

function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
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

/** The text an expense is matched to a business profile on. */
export function expenseBusinessText(expense: { vendor?: string | null; description?: string | null }): string {
  return [expense.vendor, expense.description].filter(Boolean).join(" ");
}

export function resolveExpenseGst(expense: GstExpenseInput, profiles: BusinessProfile[], taxRate: number): ExpenseGst {
  const amount = Number(expense.amount) || 0;
  // The GST share of a GST-inclusive price: 15% is 3/23 of the total.
  const inclusiveShare = taxRate > 0 ? taxRate / (100 + taxRate) : 0;
  const receipt = expense.receipt || null;
  const receiptPaid = receipt?.gstStatus === "paid";

  const answer = (status: GstStatus, basis: GstBasis): ExpenseGst => {
    let gst = 0;
    if (status === "paid") {
      // A receipt's own split is exact. It is applied as a share, because the
      // receipt may be in another currency or cover several expenses.
      gst =
        receiptPaid && receipt && receipt.total > 0 && receipt.gstAmount > 0
          ? amount * (receipt.gstAmount / receipt.total)
          : amount * inclusiveShare;
    }
    return { status, basis, amount: round2(gst) };
  };

  if (expense.gstOverride === "paid" || expense.gstOverride === "none") return answer(expense.gstOverride, "manual");
  if (receipt && (receipt.gstStatus === "paid" || receipt.gstStatus === "none")) return answer(receipt.gstStatus, "receipt");

  const business = findBusiness(profiles, expenseBusinessText(expense))?.profile;
  if (business && business.gstStatus !== "unknown") return answer(business.gstStatus, "profile");

  if (transactionGstSignal(expense.description)) return answer("none", "transaction");
  return answer("unknown", "unknown");
}

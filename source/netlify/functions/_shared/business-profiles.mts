// Business profiles: which business is a transaction from, and is it approved
// without review?
//
// A profile is one real business (Golf HQ): its name, logo, whether it charges
// GST, and the wordings it shows up as on a bank statement (its aliases). A
// transaction or expense belongs to the profile whose alias it matches. That
// is worked out here every time it is read, never saved on the transaction, so
// adding an alias or merging two profiles re-labels everything already there.
//
// Pure. The bank feed, the expense list, the GST answer and auto approval all
// ask this module, so they cannot disagree about whose a transaction is.

import { parseExcludeTerms, ruleMatchesWords, ruleWords, type BankExpenseRuleMatcher } from "./bank-expense-rules.mts";

/** "off": never. "all": whichever alias matched. "alias": only aliases that say so. */
export type ApproveMode = "off" | "all" | "alias";
export type BankDirection = "in" | "out";

export type BusinessAlias = BankExpenseRuleMatcher & {
  id: string;
  autoApprove: boolean;
  /** Its own expense category; "" follows the profile's. */
  expenseCategoryId: string;
  expenseCategoryName: string;
};

export type BusinessProfile = {
  id: string;
  name: string;
  /** The coach's own logo, else the bank feed's, else "". */
  logoUrl: string;
  gstStatus: "paid" | "none" | "unknown";
  expenseCategoryId: string;
  expenseCategoryName: string;
  incomeCategoryId: string;
  approveOut: ApproveMode;
  approveIn: ApproveMode;
  aliases: BusinessAlias[];
};

/** What a row shows of its business: enough for the logo, the name and the GST mark. */
export type BusinessTag = { id: string; name: string; logoUrl: string; gstStatus: BusinessProfile["gstStatus"] };

/** An Auto Approve keyword: wording that approves what no profile does. */
export type ApprovalKeyword = BankExpenseRuleMatcher & {
  label: string;
  categoryId: string | null;
  categoryName: string | null;
};

function approveMode(value: unknown): ApproveMode {
  return value === "all" || value === "alias" ? value : "off";
}

/** A billing_business_profiles row, read with its aliases embedded. */
export function businessProfileFromRow(row: Record<string, any>): BusinessProfile {
  const aliases = Array.isArray(row.aliases) ? row.aliases : [];
  return {
    id: String(row.id),
    name: String(row.name || ""),
    logoUrl: String(row.logo_url || row.bank_logo_url || ""),
    gstStatus: row.gst_status === "paid" || row.gst_status === "none" ? row.gst_status : "unknown",
    expenseCategoryId: String(row.expense_category_id || ""),
    expenseCategoryName: String(row.expense_category_name || ""),
    incomeCategoryId: String(row.income_category_id || ""),
    approveOut: approveMode(row.approve_out),
    approveIn: approveMode(row.approve_in),
    aliases: aliases.map((alias: Record<string, any>) => ({
      id: String(alias.id),
      matchText: String(alias.match_text || ""),
      excludeTerms: parseExcludeTerms(alias.exclude_terms),
      autoApprove: alias.auto_approve === true,
      expenseCategoryId: String(alias.expense_category_id || ""),
      expenseCategoryName: String(alias.expense_category_name || ""),
    })),
  };
}

export function businessTag(profile: BusinessProfile): BusinessTag {
  return { id: profile.id, name: profile.name, logoUrl: profile.logoUrl, gstStatus: profile.gstStatus };
}

export type BusinessMatch<P extends BusinessProfile = BusinessProfile> = { profile: P; alias: P["aliases"][number] };

/** The business a piece of transaction text belongs to: the alias with the
 *  most words that matches, so "golf hq" beats a catch-all "golf". */
export function findBusiness<P extends BusinessProfile>(profiles: P[], text: string): BusinessMatch<P> | null {
  const present = new Set(ruleWords(text));
  if (!present.size) return null;
  let best: BusinessMatch<P> | null = null;
  let bestWords = 0;
  for (const profile of profiles) {
    for (const alias of profile.aliases) {
      if (!ruleMatchesWords(alias, present)) continue;
      const words = ruleWords(alias.matchText).length;
      if (words > bestWords) {
        best = { profile, alias };
        bestWords = words;
      }
    }
  }
  return best;
}

/** Does this business approve a transaction that matched this alias? */
export function businessApproves(match: BusinessMatch, direction: BankDirection): boolean {
  const mode = direction === "in" ? match.profile.approveIn : match.profile.approveOut;
  return mode === "all" || (mode === "alias" && match.alias.autoApprove);
}

export type AutoApproval = {
  /** Who it is from or paid to: the business's name, else the keyword's label. */
  label: string;
  categoryId: string;
  categoryName: string;
  /** What approved it, for the note on the expense. */
  approvedBy: string;
};

/**
 * Should a waiting bank transaction be approved without review, and as what?
 *
 * It is approved when its business profile approves it, or failing that when
 * an Auto Approve keyword matches. Either way a transaction that belongs to a
 * business is named after the business and takes its category when it has
 * one: for an expense the matched alias's own, else the profile's.
 */
export function autoApproval(
  profiles: BusinessProfile[],
  keywords: ApprovalKeyword[],
  text: string,
  direction: BankDirection,
): AutoApproval | null {
  const match = findBusiness(profiles, text);
  const byBusiness = match !== null && businessApproves(match, direction);
  const present = new Set(ruleWords(text));
  const keyword = byBusiness ? undefined : keywords.find((candidate) => ruleMatchesWords(candidate, present));
  if (!byBusiness && !keyword) return null;
  // An income category is looked up by id when the income is approved, so it has no name here.
  const business = !match
    ? { id: "", name: "" }
    : direction === "in"
      ? { id: match.profile.incomeCategoryId, name: "" }
      : match.alias.expenseCategoryId
        ? { id: match.alias.expenseCategoryId, name: match.alias.expenseCategoryName }
        : { id: match.profile.expenseCategoryId, name: match.profile.expenseCategoryName };
  return {
    label: match ? match.profile.name : keyword!.label,
    categoryId: business.id || keyword?.categoryId || "",
    categoryName: business.id ? business.name : keyword?.categoryName || "",
    approvedBy: byBusiness ? `business profile "${match!.profile.name}"` : `keyword "${keyword!.label}"`,
  };
}

/**
 * A first guess at an alias from one transaction's wording: the words that are
 * likely to be there every time. Numbers (card suffixes, dates, amounts) and
 * the bank's own lead-in words are dropped. The coach edits it before saving.
 */
const BANK_NOISE_WORDS = new Set(["pos", "w", "d", "card", "eftpos", "visa", "debit", "purchase", "payment", "to", "from", "inc"]);

export function suggestAliasText(text: string): string {
  const words = ruleWords(text).filter((word) => !/^\d+$/.test(word) && !BANK_NOISE_WORDS.has(word));
  return words.slice(0, 4).join(" ");
}

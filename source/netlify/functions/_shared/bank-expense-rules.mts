// Auto Expense favourites: does a saved rule match a bank transaction?
//
// Pure, and shared with the app (the popup previews a rule against the
// transactions waiting for review with the same function the server approves
// with, so what the preview counts is what gets approved).
//
// Matching is by whole word, not by position: the coach deletes the one-off
// parts of a transaction's text (card numbers, dates, references) and every
// word left must appear somewhere in a transaction. "BP" therefore never
// matches "BPAY", and deleting a number from the middle of the text still works.

export type BankExpenseRuleMatcher = {
  matchText: string;
  excludeTerms: string[];
};

/** Lower-cased words of a piece of text; punctuation and spacing ignored. */
export function ruleWords(text: unknown): string[] {
  return String(text ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** "a, b c ,, d" → ["a", "b c", "d"]: the exclude box, one term per comma. */
export function parseExcludeTerms(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : String(value ?? "").split(/[,\n]/);
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of parts) {
    const term = ruleWords(part).join(" ");
    if (!term || seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
  }
  return terms.slice(0, 30);
}

/** The transaction text with its all-digit words dropped (the usual one-offs). */
export function stripNumbers(text: string): string {
  return text
    .split(/\s+/)
    .filter((word) => word && !/^[\d\W_]+$/.test(word))
    .join(" ");
}

/** True when the transaction should be auto-approved by this rule. A rule with
 *  no words left to match never matches: it would approve everything. */
export function bankExpenseRuleMatches(rule: BankExpenseRuleMatcher, transactionText: string): boolean {
  const needed = ruleWords(rule.matchText);
  if (!needed.length) return false;
  const present = new Set(ruleWords(transactionText));
  if (!needed.every((word) => present.has(word))) return false;
  for (const term of rule.excludeTerms) {
    const words = ruleWords(term);
    if (words.length && words.every((word) => present.has(word))) return false;
  }
  return true;
}

/** What a rule is matched against: the bank's description plus the merchant. */
export function bankTransactionRuleText(txn: { description?: string | null; merchant?: string | null }): string {
  return [txn.description, txn.merchant].filter(Boolean).join(" ");
}

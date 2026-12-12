// Auto Approve favourites (expenses and income): does a saved rule match a bank transaction?
//
// Pure. The server uses it both to count what a wording would cover and to
// approve, so what the count shows is what gets approved.
//
// Matching is by whole word, not by position: every word of the wording must
// appear somewhere in a transaction. "BP" therefore never matches "BPAY", and
// "Golf Club" matches a transaction with a card number between the two words.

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

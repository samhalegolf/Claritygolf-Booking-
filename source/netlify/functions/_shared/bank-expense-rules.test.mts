import assert from "node:assert/strict";
import test from "node:test";

import { bankExpenseRuleMatches, parseExcludeTerms, stripNumbers } from "./bank-expense-rules.mts";

test("every word left in the match text must be in the transaction, in any position", () => {
  const rule = { matchText: "CARD BP CONNECT AUCKLAND", excludeTerms: [] };
  assert.equal(bankExpenseRuleMatches(rule, "CARD 4821 BP CONNECT 5567 AUCKLAND"), true);
  assert.equal(bankExpenseRuleMatches(rule, "CARD 4821 BP CONNECT 5567 HAMILTON"), false);
});

test("words match whole, so BP is not BPAY", () => {
  const rule = { matchText: "bp", excludeTerms: [] };
  assert.equal(bankExpenseRuleMatches(rule, "BPAY 123 POWER CO"), false);
  assert.equal(bankExpenseRuleMatches(rule, "BP-Connect"), true);
});

test("an exclude term stops the approval", () => {
  const rule = { matchText: "spark", excludeTerms: ["refund", "home broadband"] };
  assert.equal(bankExpenseRuleMatches(rule, "SPARK NZ MOBILE"), true);
  assert.equal(bankExpenseRuleMatches(rule, "SPARK NZ REFUND"), false);
  assert.equal(bankExpenseRuleMatches(rule, "SPARK HOME 22 BROADBAND"), false);
  assert.equal(bankExpenseRuleMatches(rule, "SPARK HOME PHONE"), true);
});

test("a rule with nothing to match never matches", () => {
  assert.equal(bankExpenseRuleMatches({ matchText: " 123-- ".replace(/\d/g, ""), excludeTerms: [] }, "anything"), false);
});

test("exclude box parsing and number stripping", () => {
  assert.deepEqual(parseExcludeTerms("Refund, home  broadband,, REFUND"), ["refund", "home broadband"]);
  assert.equal(stripNumbers("CARD 4821 BP CONNECT 12/03 AUCKLAND"), "CARD BP CONNECT AUCKLAND");
});

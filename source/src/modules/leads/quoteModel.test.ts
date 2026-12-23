import assert from "node:assert/strict";
import test from "node:test";

import { latestQuoteByLead, quoteLinesFilled, type Quote } from "./quoteModel";

test("only lines with a description, a quantity and a price go on the quote", () => {
  const filled = quoteLinesFilled([
    { description: "Heat pump circuit", quantity: "1", unitPrice: "230" },
    { description: "Free safety check", quantity: "1", unitPrice: "0" },
    { description: "", quantity: "1", unitPrice: "50" },
    { description: "No price yet", quantity: "1", unitPrice: "" },
    { description: "Half typed", quantity: "1", unitPrice: "12x" },
    { description: "None of these", quantity: "0", unitPrice: "10" },
  ]);
  assert.deepEqual(filled.map((line) => line.description), ["Heat pump circuit", "Free safety check"]);
});

test("a lead shows its most recent quote", () => {
  const quote = (id: string, leadId: string) => ({ id, leadId }) as Quote;
  const byLead = latestQuoteByLead([quote("new", "a"), quote("old", "a"), quote("other", "b"), quote("loose", "")]);
  assert.equal(byLead.get("a")?.id, "new");
  assert.equal(byLead.get("b")?.id, "other");
  assert.equal(byLead.size, 2);
});
